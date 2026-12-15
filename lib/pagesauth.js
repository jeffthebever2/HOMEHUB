// Shared helpers for the D1-backed Pages Functions.
import { accessIdentity } from './access.js';
import { ensureMember, DbError } from './d1data.js';

export const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
});

/** Resolve the signed-in household member, or throw a Response. */
export async function requireMember(request, env) {
  if (!env.DB) throw json({ error: 'Database not connected (D1 binding DB is missing)' }, 500);
  const id = await accessIdentity(request, env);
  if (!id) throw json({ error: 'Not signed in through Cloudflare Access' }, 401);
  return ensureMember(env.DB, id.email, env);
}

export function errorResponse(e) {
  if (e instanceof Response) return e;
  if (e instanceof DbError) return json({ error: { message: e.message, code: e.code || null } }, e.status);
  console.error('[d1]', e?.stack || e);
  const msg = String(e?.message || e);
  // D1 constraint errors are the caller's fault, not a server fault.
  if (/constraint|NOT NULL|CHECK/i.test(msg)) return json({ error: { message: msg, code: '23514' } }, 400);
  return json({ error: { message: 'Database error', code: null } }, 500);
}

export async function readJson(request, max = 256 * 1024) {
  const text = await request.text();
  if (text.length > max) throw json({ error: 'Body too large' }, 413);
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw json({ error: 'Invalid JSON body' }, 400); }
}

/** Same-origin check for state-changing requests (Access cookies ride along cross-site). */
export function sameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  return origin === new URL(request.url).origin;
}
