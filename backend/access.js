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

export function authenticate(request, config) {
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
  return grant.permissions.includes(body.preview === true ? 'preview' : 'analyze') && grant.references.includes(ref);
}
