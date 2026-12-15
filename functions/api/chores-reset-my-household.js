// POST /api/chores-reset-my-household — daily chore reset on D1 (Pages).
// The Vercel version in api/ still talks to Supabase for the old site.
import { requireMember, errorResponse, json, readJson, sameOrigin } from '../../lib/pagesauth.js';
import { resetChores, localDay } from '../../lib/d1data.js';

export async function onRequestPost({ request, env }) {
  try {
    if (!sameOrigin(request)) return json({ error: 'Cross-site request refused' }, 403);
    const me = await requireMember(request, env);
    const body = await readJson(request);
    const day = localDay(env.HOMEHUB_TZ || 'America/New_York');
    const r = await resetChores(env.DB, me.household_id, day, !!body.force);
    return json({ didReset: !r.skipped, reset: r.reset, dayName: day.dayName, date: day.today, reason: r.skipped ? 'already reset today' : undefined });
  } catch (e) { return errorResponse(e); }
}
