// 正式代理每個部署共用同一個 SQLite Durable Object。費用一律使用整數奈美元。
const minute = 60000, day = 86400000;
const positive = n => Number.isSafeInteger(n) && n > 0;
const label = s => typeof s === 'string' && s.length > 0 && s.length <= 128 && s.trim() === s;
const required = ['ip_minute', 'service_minute', 'org_minute', 'global_minute', 'service_day',
  'concurrent', 'input_limit', 'output_limit', 'day_budget', 'month_budget', 'warn_percent'];

export function usageConfig(raw, provider, model, maxOutput) {
  const p = JSON.parse(raw);
  const rates = p.prices.filter(r => r.provider === provider && r.model === model);
  if (!label(p.version) || !label(p.organization) || !required.every(k => positive(p[k])) ||
      p.warn_percent > 100 || maxOutput > p.output_limit || rates.length !== 1 ||
      !positive(rates[0].input) || !positive(rates[0].output)) throw Error('用量政策或費率不合格');
  const rate = rates[0];
  const hold = rate.input * p.input_limit + rate.output * maxOutput;
  if (!positive(hold) || p.month_budget > Number.MAX_SAFE_INTEGER / 2) throw Error('金額超出範圍');
  return { p, rate, hold };
}

function validApproval(a, q, now) {
  return a && Object.keys(a).length === 10 && typeof a.approval_id === 'string' && /^[a-zA-Z0-9_-]{16,96}$/.test(a.approval_id) &&
    label(a.approved_by) && a.approved_by !== q.subject && a.subject === q.subject &&
    a.provider === q.rate.provider && a.model === q.rate.model && a.policy_version === q.p.version &&
    a.request_hash === q.hash && positive(a.issued_at) && positive(a.expires_at) &&
    a.issued_at <= now && now < a.expires_at && a.expires_at - a.issued_at <= 900000;
}

function blocked(until, now) {
  return { status: 429, retry: Math.max(1, Math.ceil((until - now) / 1000)) };
}

// 字串、負數、遺漏用量或額外快取費用不釋回保留額度。
export function measuredUsage(content, provider) {
  if (!content) return null;
  try {
    const u = JSON.parse(content).usage;
    const [input, output] = provider === 'anthropic' ? [u.input_tokens, u.output_tokens] :
      [u.prompt_tokens, u.completion_tokens];
    if (!positive(input) || !positive(output) || u.cache_creation_input_tokens || u.cache_read_input_tokens ||
        (u.total_tokens !== undefined && u.total_tokens !== input + output)) return null;
    return { input, output };
  } catch { return null; }
}

export class UsageLedger {
  constructor(ctx, env = {}) {
    const r = JSON.parse(env.RETENTION_POLICY === undefined ? '{"reports":30,"audit":180,"hold":false}' : env.RETENTION_POLICY);
    if (!positive(r.reports) || !positive(r.audit) || Math.max(r.reports, r.audit) > 3650 ||
        typeof r.hold !== 'boolean' || Object.keys(r).length !== 3) throw Error('保存政策不合格');
    this.retention = r;
    this.storage = ctx.storage;
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS hits (at INTEGER, ip TEXT, subject TEXT, org TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS approvals (id TEXT PRIMARY KEY, expires INTEGER, state TEXT, consumed_at INTEGER, record TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS usage_log (id TEXT PRIMARY KEY, at INTEGER, subject TEXT, lease INTEGER, cost INTEGER, input_rate INTEGER, output_rate INTEGER, input_tokens INTEGER, output_tokens INTEGER)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS usage_at ON usage_log(at)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS expiry ON approvals(expires)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS submissions (id TEXT PRIMARY KEY, expires INTEGER, requester TEXT, hash TEXT, reviewer TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, at INTEGER, ref TEXT, requester TEXT, published INTEGER, output TEXT)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS report_time ON reports(at)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS submission_expiry ON submissions(expires)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS audit (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, event TEXT, actor TEXT, status INTEGER, amount INTEGER, trace TEXT)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS audit_time ON audit(at)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS configuration (id INTEGER PRIMARY KEY, fingerprint TEXT)');
  }

  record(now, event, q, status, amount = null) {
    this.sql.exec('INSERT INTO audit(at,event,actor,status,amount,trace) VALUES(?,?,?,?,?,?)',
      now, event, q.actor ?? null, status, amount, q.trace ?? null);
  }

  clean(now) {
    this.sql.exec('DELETE FROM submissions WHERE expires<=?', now);
    if (!this.retention.hold) {
      for (const table of ['reports', 'audit']) {
        const cutoff = now - day * this.retention[table];
        const count = this.sql.exec('SELECT count(*) AS n FROM ' + table + ' WHERE at<=?', cutoff).toArray()[0].n;
        if (count) this.sql.exec('DELETE FROM ' + table + ' WHERE at<=?', cutoff);
        if (count) this.record(now, 'purge_' + table, {}, 200, count);
      }
    }
    this.sql.exec('DELETE FROM hits WHERE at <= ?', now - minute);
    this.sql.exec('DELETE FROM approvals WHERE expires <= ?', now);
    this.sql.exec('DELETE FROM usage_log WHERE at <= ? AND lease <= ?', now - 32 * day, now);
  }

  async alarm() {
    this.clean(Date.now());
    const pending = this.sql.exec('SELECT min(expires) AS next FROM submissions').toArray()[0].next;
    if (pending) {
      await this.storage.setAlarm(pending);
      return;
    }
    if (this.sql.exec('SELECT 1 FROM audit LIMIT 1').toArray().length ||
        this.sql.exec('SELECT 1 FROM reports LIMIT 1').toArray().length ||
        this.sql.exec('SELECT 1 FROM usage_log LIMIT 1').toArray().length ||
        this.sql.exec('SELECT 1 FROM approvals LIMIT 1').toArray().length ||
        this.sql.exec('SELECT 1 FROM hits LIMIT 1').toArray().length)
      await this.storage.setAlarm(Date.now() + day);
  }

  async fetch(request) {
    const q = await request.json();
    const alarm = await this.storage.getAlarm();
    const next = Date.now() + (q.action === 'submit' ? 900000 : day);
    if (alarm === null || next < alarm) await this.storage.setAlarm(next);
    const result = this.storage.transactionSync(() => {
      const now = Date.now();
      const response = this.apply(q, now);
      if (q.action !== 'event') this.record(now, q.action, q, response.status, response.cost ?? (response.id ? q.hold : null));
      return response;
    });
    return Response.json(result);
  }

  apply(q, now) {
    this.clean(now);
    const one = (sql, ...params) => this.sql.exec(sql, ...params).toArray()[0];
    if (q.action === 'event') {
      if (q.fingerprint && one('SELECT fingerprint FROM configuration')?.fingerprint !== q.fingerprint) {
        this.sql.exec('INSERT OR REPLACE INTO configuration VALUES(1,?)', q.fingerprint);
        this.record(now, 'policy_change', {}, 200);
      }
      this.record(now, q.event, q, q.status);
      return { status: 200 };
    }
    if (q.action === 'audit') return { status: 200, events: this.sql.exec(
      'SELECT * FROM audit WHERE seq>? ORDER BY seq LIMIT 100', q.after).toArray() };
    if (q.action === 'settings') return { status: 200, retention: this.retention };
    if (q.action === 'store') {
      this.sql.exec('INSERT INTO reports VALUES(?,?,?,?,0,?)', q.id, now, q.ref, q.actor, JSON.stringify(q.output));
      return { status: 200 };
    }
    if (['review', 'publish', 'report'].includes(q.action)) {
      const row = one('SELECT * FROM reports WHERE id=? AND ref=?', q.id, q.ref);
      if (!row || (q.action === 'report' ? !row.published : row.requester === q.actor)) return { status: 403 };
      if (q.action === 'publish') {
        this.sql.exec('UPDATE reports SET published=1 WHERE id=?', q.id);
        return { status: 200 };
      }
      return { status: 200, output: JSON.parse(row.output) };
    }
    if (q.action === 'settle') {
      const row = one('SELECT * FROM usage_log WHERE id = ?', q.id);
      if (!row || !row.lease) return { status: 409 };
      const u = q.usage;
      const actual = u && u.input * row.input_rate + u.output * row.output_rate;
      const cost = positive(actual) ? actual : row.cost;
      this.sql.exec('UPDATE usage_log SET lease=0, cost=?, input_tokens=?, output_tokens=? WHERE id=?',
        cost, u?.input ?? null, u?.output ?? null, q.id);
      return { status: 200, cost };
    }

    const { p, subject, ip } = q;
    let a = q.approval;
    for (const [field, value, limit] of [['ip', ip, p.ip_minute], ['subject', subject, p.service_minute],
      ['org', p.organization, p.org_minute], [null, null, p.global_minute]]) {
      const hit = one('SELECT count(*) AS n, min(at) AS first FROM hits' + (field ? ' WHERE ' + field + '=?' : ''),
        ...(field ? [value] : []));
      if (hit.n >= limit) return blocked(hit.first + minute, now);
    }
    this.sql.exec('INSERT INTO hits VALUES(?,?,?,?)', now, ip, subject, p.organization);
    if (q.action === 'submit') {
      this.sql.exec('INSERT INTO submissions VALUES(?,?,?,?,NULL)', q.id, now + 900000, subject, q.hash);
      return { status: 200, submission: q.id };
    }
    if (q.action === 'preview') return { status: 200 };
    if (q.enterprise) {
      const s = one('SELECT * FROM submissions WHERE id=? AND hash=?', q.submission, q.hash);
      if (!s || one('SELECT 1 FROM approvals WHERE id=?', s.id)) return { status: 403 };
      if (q.action === 'approve' || q.action === 'revoke') {
        if (subject === s.requester || (q.action === 'approve' && s.reviewer)) return { status: 403 };
        if (q.action === 'approve') this.sql.exec('UPDATE submissions SET reviewer=? WHERE id=?', subject, s.id);
        else this.sql.exec('DELETE FROM submissions WHERE id=?', s.id);
        return { status: 200 };
      }
      a = { approval_id: s.id, approved_by: s.reviewer, subject: s.requester, provider: q.rate.provider,
        model: q.rate.model, policy_version: p.version, request_hash: s.hash, issued_at: s.expires - 900000,
        expires_at: s.expires, status: 'approved' };
    }
    if (q.action !== 'reserve' || !validApproval(a, q, now)) return { status: 403 };
    if (one('SELECT 1 FROM approvals WHERE id=?', a.approval_id)) return { status: 403 };
    if (a.status === 'revoked') {
      this.record(now, 'revoke', q, 200);
      this.sql.exec('INSERT INTO approvals VALUES(?,?,?,?,?)', a.approval_id, a.expires_at, 'revoked', null, JSON.stringify(a));
      return { status: 403 };
    }
    if (a.status !== 'approved') return { status: 403 };
    const start = Math.floor(now / day) * day;
    const date = new Date(now);
    const month = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    const next = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    const active = one('SELECT count(*) AS n, min(lease) AS first FROM usage_log WHERE lease>?', now);
    if (active.n >= p.concurrent) return blocked(Math.min(now + 5000, active.first), now);
    if (one('SELECT count(*) AS n FROM usage_log WHERE at>=? AND subject=?', start, subject).n >= p.service_day)
      return blocked(start + day, now);
    const sum = since => one('SELECT coalesce(sum(cost),0) AS cost FROM usage_log WHERE at>=?', since).cost;
    const daily = sum(start) + q.hold, monthly = sum(month) + q.hold;
    if (monthly > p.month_budget) return blocked(next, now);
    if (daily > p.day_budget) return blocked(start + day, now);

    this.sql.exec('INSERT INTO approvals VALUES(?,?,?,?,?)', a.approval_id, a.expires_at, 'consumed', now, JSON.stringify(a));
    this.sql.exec('INSERT INTO usage_log VALUES(?,?,?,?,?,?,?,NULL,NULL)', q.id, now, subject, now + q.timeout + 5000,
      q.hold, q.rate.input, q.rate.output);
    return { status: 200, id: q.id, warning: Math.max(daily / p.day_budget, monthly / p.month_budget) * 100 >= p.warn_percent };
  }
}

// 只有後端可呼叫這個繫結，請求資料與金鑰不進用量帳本。
export function ledgerCall(env, command) {
  const ns = env.USAGE_LEDGER;
  const stub = ns.get(ns.idFromName('analysis-v1'));
  return stub.fetch('https://ledger.internal/', { method: 'POST', body: JSON.stringify(command) }).then(async res => {
    if (!res.ok) throw Error('帳本服務異常');
    const result = await res.json();
    if (![200, 403, 429].includes(result.status) ||
        (command.action === 'reserve' && result.status === 200 && result.id !== command.id))
      throw Error('帳本回應不合格');
    return result;
  });
}
