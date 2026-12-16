import { DatabaseSync } from 'node:sqlite';
import { UsageLedger } from '../backend/usage.js';

export { policy };
import policy from './fixtures/usage-policy.json' with { type: 'json' };

export function approval(hash, now = Date.now()) {
  return { approval_id: crypto.randomUUID(), subject: 'test-service', approved_by: 'reviewer',
    request_hash: hash, provider: 'openai', model: 'test-model', policy_version: 'v1', status: 'approved',
    issued_at: now, expires_at: now + 900000 };
}

// 用與正式部署相同的 SQL，模擬跨執行個體共用同一個具交易能力的物件。
export function store(path = ':memory:') {
  const db = new DatabaseSync(path);
  let alarm = null;
  const storage = {
    sql: { exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      return { toArray: () => rows };
    } },
    transactionSync(callback) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const value = callback();
        db.exec('COMMIT');
        return value;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    getAlarm: () => alarm,
    setAlarm: t => { alarm = t; }
  };
  const ledger = new UsageLedger({ storage });
  return { db, ledger, storage, binding: {
    idFromName: name => name,
    get: () => ({ fetch: (url, init) => ledger.fetch(new Request(url, init)) })
  } };
}

export function controls() {
  return { USAGE_POLICY: JSON.stringify(policy), USAGE_LEDGER: store().binding };
}
