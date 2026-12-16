// 只在測試程序產生權杖，與供應商憑證完全分開。
import { createHash, randomBytes } from 'node:crypto';

const token = randomBytes(32).toString('hex');
export const authorization = 'Bearer ' + token;
export const grant = {
  subject: 'test-service', sha256: createHash('sha256').update(token).digest('hex'),
  expires_at: '9999-12-31T23:59:59Z', permissions: ['demo', 'preview', 'analyze'], references: ['SYN-AUTH-2026-09']
};
export const ACCESS_GRANTS = JSON.stringify([grant]);
