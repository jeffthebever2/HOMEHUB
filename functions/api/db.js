// POST /api/db — one query from the browser's Supabase-style client (cfdb.js),
// run against D1 and limited to the caller's household. See lib/d1data.js.
import { requireMember, errorResponse, json, readJson, sameOrigin } from '../../lib/pagesauth.js';
import { runQuery } from '../../lib/d1data.js';

export async function onRequestPost({ request, env }) {
  try {
    if (!sameOrigin(request)) return json({ error: { message: 'Cross-site request refused' } }, 403);
    const me = await requireMember(request, env);
    const q = await readJson(request);
    const { data } = await runQuery(env.DB, me, q);
    return json({ data, error: null });
  } catch (e) { return errorResponse(e); }
}
