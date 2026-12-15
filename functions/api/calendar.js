// GET /api/calendar — upcoming events from the household's iCal link(s).
// The link lives in the Pages secret ICAL_URL (one link, or several
// separated by commas, spaces or new lines). It is never sent to the
// browser or written to a log: the page only ever sees a short hint.
import { requireMember, errorResponse, json } from '../../lib/pagesauth.js';
import { parseICS, expandEvents, feedHint, normalizeFeedUrl } from '../../lib/ical.js';

const MAX_FEED_BYTES = 5 * 1024 * 1024;
const CACHE_SECONDS = 300;
const DAYS_AHEAD = 30;

export function feedUrls(env) {
  return String(env.ICAL_URL || '')
    .split(/[\s,]+/)
    .map(normalizeFeedUrl)
    .filter(Boolean)
    .slice(0, 5);
}

async function readCapped(res) {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_FEED_BYTES) { reader.cancel(); throw new Error('feed too large'); }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Fetch one feed's text, cached briefly at the edge under a hash of its link. */
async function loadFeed(url) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(`https://homehub-cache.invalid/ical/${await sha256(url)}`);
  if (cache) {
    const hit = await cache.match(key).catch(() => null);
    if (hit) return hit.text();
  }
  const res = await fetch(url, {
    headers: { Accept: 'text/calendar, */*;q=0.5', 'User-Agent': 'HomeHub-Calendar/1.0' },
    redirect: 'follow',
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`feed answered ${res.status}`);
  const text = await readCapped(res);
  if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 2000))) throw new Error('not a calendar');
  if (cache) {
    await cache.put(key, new Response(text, { headers: { 'Cache-Control': `max-age=${CACHE_SECONDS}` } })).catch(() => {});
  }
  return text;
}

function startOfTodayIn(zone, now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric' })
    .formatToParts(new Date(now)).map((x) => [x.type, +x.value || 0]));
  // Local midnight, give or take the zone offset: good enough to keep
  // today's earlier events and all-day items on the card.
  return Date.UTC(p.year, p.month - 1, p.day) - 14 * 3600000;
}

export async function onRequestGet({ request, env }) {
  try {
    const me = await requireMember(request, env);
    const urls = feedUrls(env);
    if (!urls.length) return json({ linked: false, events: [] });

    const zone = env.HOUSEHOLD_TZ || 'America/New_York';
    const now = Date.now();
    const url = new URL(request.url);
    const max = Math.min(100, Math.max(1, parseInt(url.searchParams.get('max') || '50', 10) || 50));
    const from = Math.max(startOfTodayIn(zone, now), now - 36 * 3600000);
    const to = now + DAYS_AHEAD * 86400000;

    const feeds = [];
    const events = [];
    await Promise.all(urls.map(async (u, i) => {
      const hint = feedHint(u);
      try {
        const parsed = parseICS(await loadFeed(u), zone);
        const list = expandEvents(parsed, from, to, zone, max);
        for (const e of list) events.push({ ...e, calendar: parsed.name || null, feed: i });
        feeds[i] = { hint, name: parsed.name || null, ok: true, count: list.length };
      } catch (e) {
        // Say what went wrong without the link itself.
        console.warn('[calendar] feed', i, 'failed:', String(e?.message || e).slice(0, 80));
        feeds[i] = { hint, name: null, ok: false, error: String(e?.message || e).replace(/https?:\/\/\S+/g, '[link]').slice(0, 60) };
      }
    }));

    // One status line per load, without the link, so problems can be read later.
    const t0 = Date.now() - now;
    env.DB.prepare('INSERT INTO system_logs (id, household_id, source, service, status, message, latency_ms) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), me.household_id, 'server', 'calendar', feeds.every((f) => f?.ok) ? 'ok' : 'error',
        feeds.map((f, i) => `feed ${i}: ${f?.ok ? `${f.count} events` : 'failed'}${f?.error ? ` (${f.error})` : ''}`).join('; ').slice(0, 300), t0)
      .run().catch(() => {});

    events.sort((a, b) => Date.parse(a.start.dateTime || a.start.date) - Date.parse(b.start.dateTime || b.start.date));
    // Drop timed events that already ended earlier today.
    const live = events.filter((e) => e.allDay || Date.parse(e.end?.dateTime || e.start.dateTime) > now);
    return json({ linked: true, feeds, events: live.slice(0, max) }, 200, { 'Cache-Control': 'private, max-age=60' });
  } catch (e) { return errorResponse(e); }
}
