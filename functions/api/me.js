// GET /api/me — who is signed in (from Cloudflare Access) and their household.
import { requireMember, errorResponse, json } from '../../lib/pagesauth.js';

export async function onRequestGet({ request, env }) {
  try {
    const me = await requireMember(request, env);
    return json({ user: { id: me.user_id, email: me.email, name: me.name }, household_id: me.household_id, role: me.role, household_name: me.household_name });
  } catch (e) { return errorResponse(e); }
}
