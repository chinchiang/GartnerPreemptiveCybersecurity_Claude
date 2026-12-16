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
  constructor(ctx) {
    this.storage = ctx.storage;
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS hits (at INTEGER, ip TEXT, subject TEXT, org TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS approvals (id TEXT PRIMARY KEY, expires INTEGER, state TEXT, consumed_at INTEGER, record TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS usage_log (id TEXT PRIMARY KEY, at INTEGER, subject TEXT, lease INTEGER, cost INTEGER, input_rate INTEGER, output_rate INTEGER, input_tokens INTEGER, output_tokens INTEGER)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS usage_at ON usage_log(at)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS expiry ON approvals(expires)');
  }

  clean(now) {
    this.sql.exec('DELETE FROM hits WHERE at <= ?', now - minute);
    this.sql.exec('DELETE FROM approvals WHERE expires <= ?', now);
    this.sql.exec('DELETE FROM usage_log WHERE at <= ? AND lease <= ?', now - 32 * day, now);
  }

  async alarm() {
    this.clean(Date.now());
    if (this.sql.exec('SELECT 1 FROM usage_log LIMIT 1').toArray().length ||
        this.sql.exec('SELECT 1 FROM approvals LIMIT 1').toArray().length ||
        this.sql.exec('SELECT 1 FROM hits LIMIT 1').toArray().length)
      await this.storage.setAlarm(Date.now() + day);
  }

  async fetch(request) {
    const q = await request.json();
    if (await this.storage.getAlarm() === null) await this.storage.setAlarm(Date.now() + day);
    const result = this.storage.transactionSync(() => this.apply(q, Date.now()));
    return Response.json(result);
  }

  apply(q, now) {
    this.clean(now);
    const one = (sql, ...params) => this.sql.exec(sql, ...params).toArray()[0];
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

    const { p, subject, ip, approval: a } = q;
    for (const [field, value, limit] of [['ip', ip, p.ip_minute], ['subject', subject, p.service_minute],
      ['org', p.organization, p.org_minute], [null, null, p.global_minute]]) {
      const hit = one('SELECT count(*) AS n, min(at) AS first FROM hits' + (field ? ' WHERE ' + field + '=?' : ''),
        ...(field ? [value] : []));
      if (hit.n >= limit) return blocked(hit.first + minute, now);
    }
    this.sql.exec('INSERT INTO hits VALUES(?,?,?,?)', now, ip, subject, p.organization);
    if (q.action === 'preview') return { status: 200 };
    if (q.action !== 'reserve' || !validApproval(a, q, now)) return { status: 403 };
    if (one('SELECT 1 FROM approvals WHERE id=?', a.approval_id)) return { status: 403 };
    if (a.status === 'revoked') {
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
