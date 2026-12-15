// Cloudflare Access identity for Pages Functions.
// Access puts a signed JWT on every request that passed its login
// (Cf-Access-Jwt-Assertion). We verify it against the team's public keys and
// this app's audience tag, so a request that reached the pages.dev address
// without going through Access gets no identity.

const certCache = { keys: null, at: 0 };

function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const decodeJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

async function teamKeys(teamDomain, force = false) {
  if (!force && certCache.keys && Date.now() - certCache.at < 10 * 60 * 1000) return certCache.keys;
  const r = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error(`Access certs HTTP ${r.status}`);
  const { keys = [] } = await r.json();
  certCache.keys = keys;
  certCache.at = Date.now();
  return keys;
}

export async function verifyAccessJwt(token, { teamDomain, aud }) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  const header = decodeJson(parts[0]);
  const payload = decodeJson(parts[1]);
  if (header.alg !== 'RS256') throw new Error('Unexpected algorithm');

  let keys = await teamKeys(teamDomain);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) { keys = await teamKeys(teamDomain, true); jwk = keys.find((k) => k.kid === header.kid); }
  if (!jwk) throw new Error('Unknown signing key');

  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new Error('Bad signature');

  const now = Math.floor(Date.now() / 1000);
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) throw new Error('Wrong audience');
  if (payload.exp && payload.exp < now - 30) throw new Error('Token expired');
  if (payload.nbf && payload.nbf > now + 30) throw new Error('Token not yet valid');
  if (payload.iss && payload.iss !== `https://${teamDomain}`) throw new Error('Wrong issuer');
  if (!payload.email) throw new Error('No email in token');
  return { email: String(payload.email).toLowerCase(), sub: payload.sub };
}

/** Returns { email } for a request that came through Access, or null. */
export async function accessIdentity(request, env) {
  const token = request.headers.get('Cf-Access-Jwt-Assertion')
    || (request.headers.get('Cookie') || '').match(/(?:^|;\s*)CF_Authorization=([^;]+)/)?.[1];
  if (token && env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD) {
    try { return await verifyAccessJwt(token, { teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD }); }
    catch (e) { console.warn('[access] rejected:', e.message); return null; }
  }
  // Local development only: `wrangler pages dev` on localhost with DEV_ACCESS_EMAIL set.
  const host = new URL(request.url).hostname;
  if (env.DEV_ACCESS_EMAIL && (host === 'localhost' || host === '127.0.0.1')) {
    return { email: String(env.DEV_ACCESS_EMAIL).toLowerCase(), sub: 'dev' };
  }
  return null;
}
