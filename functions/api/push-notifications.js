// POST /api/push-notifications on Pages: subscriptions live in D1.
//   { action: 'subscribe', subscription }   save this browser
//   { action: 'unsubscribe', subscription } forget it
//   { action: 'send', title, body, severity } notify every device in the household
import { requireMember, errorResponse, json, readJson, sameOrigin } from '../../lib/pagesauth.js';
import { sendNotification } from '../../lib/webpush.js';

export async function onRequestPost({ request, env }) {
  try {
    if (!sameOrigin(request)) return json({ error: 'Cross-site request refused' }, 403);
    const me = await requireMember(request, env);
    const body = await readJson(request);
    const db = env.DB;

    if (body.action === 'subscribe' || body.action === 'unsubscribe') {
      const sub = body.subscription || {};
      const endpoint = String(sub.endpoint || '');
      if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000) return json({ error: 'Missing subscription endpoint' }, 400);
      if (body.action === 'unsubscribe') {
        await db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND household_id = ?').bind(endpoint, me.household_id).run();
        return json({ ok: true });
      }
      const p256dh = String(sub.keys?.p256dh || ''); const auth = String(sub.keys?.auth || '');
      if (!p256dh || !auth) return json({ error: 'Missing subscription keys' }, 400);
      await db.prepare(
        `INSERT INTO push_subscriptions (id, household_id, user_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (endpoint) DO UPDATE SET household_id = excluded.household_id, user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`
      ).bind(crypto.randomUUID(), me.household_id, me.user_id, endpoint, p256dh, auth).run();
      return json({ ok: true });
    }

    if (body.action === 'send') {
      if (!body.title) return json({ error: 'Missing title' }, 400);
      if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return json({ error: 'Missing VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY' }, 500);
      const vapid = { subject: env.VAPID_SUBJECT || 'mailto:admin@homehub.local', publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
      const { results: subs = [] } = await db.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE household_id = ?').bind(me.household_id).all();
      if (!subs.length) return json({ sent: 0, message: 'No subscribers' });
      const payload = JSON.stringify({
        title: String(body.title).slice(0, 120), body: String(body.body || '').slice(0, 300),
        icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', tag: 'weather-alert',
        data: { severity: body.severity, url: '/#/weather' },
      });
      let sent = 0, failed = 0; const stale = [];
      await Promise.allSettled(subs.map(async (s) => {
        try {
          await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
            { vapid, urgency: body.severity === 'warning' ? 'high' : 'normal' });
          sent++;
        } catch (e) { failed++; if (e.statusCode === 404 || e.statusCode === 410) stale.push(s.endpoint); }
      }));
      for (const ep of stale) await db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(ep).run();
      return json({ sent, failed, staleRemoved: stale.length });
    }
    return json({ error: 'Missing or invalid action. Use: subscribe, unsubscribe, send' }, 400);
  } catch (e) { return errorResponse(e); }
}
