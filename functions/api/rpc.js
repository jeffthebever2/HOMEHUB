// POST /api/rpc — the two database functions the app used to call in Postgres.
import { requireMember, errorResponse, json, readJson, sameOrigin } from '../../lib/pagesauth.js';
import { runRpc } from '../../lib/d1data.js';

export async function onRequestPost({ request, env }) {
  try {
    if (!sameOrigin(request)) return json({ error: { message: 'Cross-site request refused' } }, 403);
    const me = await requireMember(request, env);
    const { name, args } = await readJson(request);
    return json({ data: await runRpc(env.DB, me, String(name || ''), args || {}), error: null });
  } catch (e) { return errorResponse(e); }
}
