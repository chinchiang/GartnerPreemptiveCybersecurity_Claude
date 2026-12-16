// 每個呼叫端各有獨立的隨機權杖。只在伺服器端保存摘要與授權，不接受請求自訂權限。
const hex256 = /^[a-f0-9]{64}$/;
const validName = s => typeof s === 'string' && s.trim() === s && s.length > 0 && s.length <= 128;

function validGrant(g) {
  return g && Object.keys(g).length === 5 && validName(g.subject) && typeof g.sha256 === 'string' && hex256.test(g.sha256) &&
    typeof g.expires_at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(g.expires_at) &&
    Number.isFinite(Date.parse(g.expires_at)) &&
    new Date(g.expires_at).toISOString() === g.expires_at.replace('Z', '.000Z') &&
    Array.isArray(g.permissions) && g.permissions.length > 0 &&
    g.permissions.every(p => ['demo', 'preview', 'analyze'].includes(p)) &&
    Array.isArray(g.references) && g.references.every(validName);
}

const roles = {
  analyst: ['preview', 'analyze', 'report'], approver: ['preview', 'approve', 'revoke', 'report', 'review', 'publish'],
  viewer: ['report'], auditor: ['report', 'audit'], admin: ['settings']
};

function decode(segment) {
  if (!/^[\w-]+$/.test(segment)) throw Error();
  return Uint8Array.from(atob(segment.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}

// 只信任部署者釘選的 OAuth 存取權杖簽章金鑰，不依權杖提供的網址下載。
async function enterprise(request, config) {
  let p;
  try {
    p = JSON.parse(config);
    if (!validName(p.issuer) || new URL(p.issuer).protocol !== 'https:' || !validName(p.audience) ||
        !Array.isArray(p.keys) || !p.keys.length || !p.keys.every(k => validName(k.kid) && k.kty === 'RSA' && !k.d &&
          decode(k.n).length >= 256 && k.e === 'AQAB') || new Set(p.keys.map(k => k.kid)).size !== p.keys.length ||
        !Array.isArray(p.revoked) || !p.revoked.every(validName) ||
        !Array.isArray(p.members) || !p.members.every(m => validName(m.sub) && Object.hasOwn(roles, m.role) &&
          typeof m.role === 'string' && Array.isArray(m.references) && m.references.every(validName)) ||
        new Set(p.members.map(m => m.sub)).size !== p.members.length) throw Error();
  } catch { return { status: 503 }; }
  try {
    const token = request.headers.get('authorization') || '';
    if (token.length > 16384) throw Error();
    const [, head, payload, sig] = /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(token);
    const parse = s => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decode(s)));
    const h = parse(head);
    if (h.alg !== 'RS256' || h.typ !== 'at+jwt' || h.crit !== undefined) throw Error();
    const key = await crypto.subtle.importKey('jwk', p.keys.find(k => k.kid === h.kid),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const bytes = s => new TextEncoder().encode(s);
    if (key.algorithm.modulusLength < 2048 || !await crypto.subtle.verify(key.algorithm.name, key, decode(sig), bytes(head + '.' + payload))) throw Error();
    const c = parse(payload), now = Math.floor(Date.now() / 1000);
    if (c.iss !== p.issuer || c.aud !== p.audience || !validName(c.jti) || p.revoked.includes(c.jti) ||
        !Array.isArray(c.amr) || !c.amr.includes('mfa') || typeof c.scope !== 'string' || !c.scope.split(' ').includes('analysis') ||
        !Number.isSafeInteger(c.iat) || !Number.isSafeInteger(c.exp) || c.iat > now || c.exp <= now || c.exp - c.iat > 900 ||
        (c.nbf !== undefined && (!Number.isSafeInteger(c.nbf) || c.nbf > now))) throw Error();
    const m = p.members.find(v => v.sub === c.sub);
    if (!m) throw Error();
    const hash = await crypto.subtle.digest('SHA-256', bytes(JSON.stringify([p.issuer, m.sub])));
    const subject = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    return { grant: { subject, issuer: p.issuer, permissions: roles[m.role], references: m.references, role: m.role } };
  } catch { return { status: 401 }; }
}

export function authenticate(request, config, identity) {
  if (identity !== undefined) return enterprise(request, identity);
  let grants;
  try { grants = JSON.parse(config); } catch { return { status: 503 }; }
  if (!Array.isArray(grants) || !grants.length || !grants.every(validGrant) ||
      new Set(grants.map(g => g.sha256)).size !== grants.length) return { status: 503 };
  const token = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('authorization') || '')?.[1];
  if (!token) return { status: 401 };
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)).then(bytes => {
    const hash = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
    const grant = grants.find(g => g.sha256 === hash);
    return grant && Date.parse(grant.expires_at) > Date.now() ? { grant } : { status: 401 };
  });
}

export function permits(grant, production, body) {
  if (!production) return grant.permissions.includes('demo');
  const ref = body.bundle.scope.authorized_scope.authorization_reference;
  return grant.permissions.includes(body.action ?? (body.preview === true ? 'preview' : 'analyze')) && grant.references.includes(ref);
}
