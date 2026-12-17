// /api/push-notifications.js — Unified push notification endpoint
// POST with action in body:
//   action: "subscribe"   — save a browser push subscription
//   action: "unsubscribe" — remove a subscription
//   action: "send"        — fire notification to all household subscribers
//
// Merged from push-subscribe.js + push-alert.js to stay within
// Vercel Hobby's 12 serverless function limit.

import { sendNotification } from '../lib/webpush.js';

// VAPID keys come from environment variables (Vercel env or Cloudflare Pages
// secrets). The private key must never live in the repo: anyone holding it
// can sign pushes to every subscriber. Set VAPID_PUBLIC_KEY /
// VAPID_PRIVATE_KEY (and update VAPID_PUBLIC in
// public/assets/notifications.js to the new public key).
function vapidDetails() {
  const publicKey  = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return null;
  return { subject: process.env.VAPID_SUBJECT || 'mailto:admin@homehub.local', publicKey, privateKey };
}

// Resolve the caller from their Supabase session and return their household.
// Returns { user, householdId } or { error, status }.
async function resolveMember(req, SB_URL, apikey) {
  const auth  = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return { status: 401, error: 'Missing token' };

  const userResp = await fetch(`${SB_URL}/auth/v1/user`, {
    headers: { apikey, Authorization: `Bearer ${token}` },
  });
  if (!userResp.ok) return { status: 401, error: 'Invalid session' };
  const user = await userResp.json();
  if (!user?.email) return { status: 401, error: 'Invalid session' };

  const memResp = await fetch(
    `${SB_URL}/rest/v1/household_members?select=household_id&email=eq.${encodeURIComponent(user.email)}&limit=1`,
    { headers: { apikey, Authorization: `Bearer ${token}` } }
  );
  const rows = memResp.ok ? await memResp.json().catch(() => null) : null;
  const householdId = Array.isArray(rows) ? rows[0]?.household_id : null;
  if (!householdId) return { status: 403, error: 'No household' };

  return { user, householdId };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST')   return res.status(405).end();

  const SB_URL  = process.env.SUPABASE_URL;
  const SB_SVC  = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const SB_ANON = process.env.SUPABASE_ANON_KEY;
  if (!SB_URL || !SB_SVC) return res.status(500).json({ error: 'Missing env' });

  const { action } = req.body || {};

  // ── Subscribe / Unsubscribe ────────────────────────────────────────────
  if (action === 'subscribe' || action === 'unsubscribe') {
    const who = await resolveMember(req, SB_URL, SB_ANON || SB_SVC);
    if (who.error) return res.status(who.status).json({ error: who.error });
    const { user } = who;
    const mem = { household_id: who.householdId };

    const { subscription } = req.body;
    const endpoint = subscription?.endpoint;
    if (!endpoint) return res.status(400).json({ error: 'Missing subscription endpoint' });

    if (action === 'unsubscribe') {
      await fetch(
        `${SB_URL}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}&user_id=eq.${user.id}`,
        { method: 'DELETE', headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` } }
      ).catch(() => {});
      return res.status(200).json({ ok: true });
    }

    // subscribe — upsert
    await fetch(`${SB_URL}/rest/v1/push_subscriptions`, {
      method:  'POST',
      headers: {
        apikey:         SB_SVC,
        Authorization:  `Bearer ${SB_SVC}`,
        'Content-Type': 'application/json',
        Prefer:         'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        user_id:      user.id,
        household_id: mem.household_id,
        endpoint,
        p256dh:       subscription.keys?.p256dh,
        auth:         subscription.keys?.auth,
      }),
    });
    return res.status(200).json({ ok: true });
  }

  // ── Send notification ──────────────────────────────────────────────────
  if (action === 'send') {
    const { household_id, title, body, severity } = req.body;
    if (!household_id || !title) return res.status(400).json({ error: 'Missing household_id or title' });

    // Only a signed-in member may push, and only to their own household.
    // Before this check anyone on the internet could send a fake alert to
    // every device in any household.
    const who = await resolveMember(req, SB_URL, SB_ANON || SB_SVC);
    if (who.error) return res.status(who.status).json({ error: who.error });
    if (String(who.householdId) !== String(household_id)) {
      return res.status(403).json({ error: 'Not a member of that household' });
    }
    const vapid = vapidDetails();
    if (!vapid) {
      return res.status(500).json({ error: 'Missing VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY env vars' });
    }

    const subsResp = await fetch(
      `${SB_URL}/rest/v1/push_subscriptions?household_id=eq.${encodeURIComponent(household_id)}&select=endpoint,p256dh,auth`,
      { headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` } }
    );
    const subs = await subsResp.json();
    if (!subs?.length) return res.status(200).json({ sent: 0, message: 'No subscribers' });

    const payload = JSON.stringify({
      title: String(title).slice(0, 120), body: String(body || '').slice(0, 300),
      icon: '/icons/icon-192.png', badge: '/icons/icon-192.png',
      tag: 'weather-alert', data: { severity, url: '/#/weather' },
    });

    let sent = 0, failed = 0;
    const stale = [];

    await Promise.allSettled(subs.map(async sub => {
      try {
        await sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
          { vapid, urgency: severity === 'warning' ? 'high' : 'normal' }
        );
        sent++;
      } catch (e) {
        failed++;
        if (e.statusCode === 404 || e.statusCode === 410) stale.push(sub.endpoint);
      }
    }));

    for (const ep of stale) {
      await fetch(
        `${SB_URL}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(ep)}`,
        { method: 'DELETE', headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` } }
      ).catch(() => {});
    }

    return res.status(200).json({ sent, failed, staleRemoved: stale.length });
  }

  return res.status(400).json({ error: 'Missing or invalid action. Use: subscribe, unsubscribe, send' });
}
