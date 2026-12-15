// Small iCalendar (.ics) reader for the calendar card.
// Handles what Google, iCloud and Outlook feeds actually use: folded lines,
// time zones by name, all-day events, simple repeat rules (RRULE), skipped
// dates (EXDATE), moved or cancelled single dates (RECURRENCE-ID) and
// cancelled events. It returns events in the same shape the Google Calendar
// API used, so the existing calendar card can draw them unchanged.

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const MAX_STEPS = 5000;

// Outlook feeds often name Windows zones instead of IANA ones.
const WINDOWS_ZONES = {
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Alaskan Standard Time': 'America/Anchorage',
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'GMT Standard Time': 'Europe/London',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Romance Standard Time': 'Europe/Paris',
  'UTC': 'UTC',
};

/** Split a feed into unfolded content lines. */
function unfold(text) {
  return String(text).replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

function unescapeText(v) {
  return v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
}

/** "DTSTART;TZID=America/New_York;VALUE=DATE" → { name, params } */
function parseLine(line) {
  const colon = findValueColon(line);
  if (colon < 0) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const parts = head.split(';');
  const params = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name: parts[0].toUpperCase(), params, value };
}

// The first colon that isn't inside a quoted parameter value.
function findValueColon(line) {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (c === ':' && !quoted) return i;
  }
  return -1;
}

function validZone(tz) {
  if (!tz) return null;
  const name = WINDOWS_ZONES[tz] || tz;
  try { new Intl.DateTimeFormat('en-US', { timeZone: name }); return name; } catch { return null; }
}

/** Parse an ICS date or date-time value into a wall-clock time and zone. */
export function parseDateValue(value, params = {}, fallbackZone = 'UTC') {
  const v = String(value).trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
  if (!m) return null;
  const wall = { y: +m[1], mo: +m[2], d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0), s: +(m[6] || 0) };
  if (params.VALUE === 'DATE' || m[4] === undefined) return { allDay: true, wall, zone: null };
  const zone = m[7] ? 'UTC' : (validZone(params.TZID) || fallbackZone);
  return { allDay: false, wall, zone };
}

// ── Time zone arithmetic ──────────────────────────────────────────────

const fmtCache = new Map();
function partsIn(zone, ms) {
  let f = fmtCache.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    fmtCache.set(zone, f);
  }
  const o = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = +p.value || 0;
  return Date.UTC(o.year, o.month - 1, o.day, o.hour % 24, o.minute, o.second);
}

/** Wall-clock time in a zone → UTC milliseconds. */
export function wallToUtc(wall, zone) {
  const asUtc = Date.UTC(wall.y, wall.mo - 1, wall.d, wall.h, wall.mi, wall.s);
  if (!zone || zone === 'UTC') return asUtc;
  // Two passes settle the offset, including across a daylight-saving change.
  let guess = asUtc - (partsIn(zone, asUtc) - asUtc);
  guess = asUtc - (partsIn(zone, guess) - guess);
  return guess;
}

// Wall-clock helpers that treat a wall time as if it were UTC for date math.
const wallMs = (w) => Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
function msToWall(ms) {
  const d = new Date(ms);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() };
}
const daysInMonth = (y, mo) => new Date(Date.UTC(y, mo, 0)).getUTCDate();
const weekday = (y, mo, d) => new Date(Date.UTC(y, mo - 1, d)).getUTCDay();

// ── Reading the feed ──────────────────────────────────────────────────

/** Read a feed into its name and raw events. */
export function parseICS(text, fallbackZone = 'UTC') {
  const lines = unfold(text);
  const events = [];
  let calName = null;
  let calZone = null;
  let cur = null;
  let depth = 0; // nested blocks inside a VEVENT, such as VALARM

  for (const raw of lines) {
    if (!raw) continue;
    const line = parseLine(raw);
    if (!line) continue;
    const { name, params, value } = line;

    if (name === 'BEGIN') {
      if (value.toUpperCase() === 'VEVENT' && !cur) { cur = { exdates: [] }; depth = 0; }
      else if (cur) depth++;
      continue;
    }
    if (name === 'END') {
      if (cur && depth > 0) { depth--; continue; }
      if (cur && value.toUpperCase() === 'VEVENT') { events.push(cur); cur = null; }
      continue;
    }
    if (!cur) {
      if (name === 'X-WR-CALNAME' && !calName) calName = unescapeText(value).slice(0, 80);
      if (name === 'X-WR-TIMEZONE' && !calZone) calZone = validZone(value);
      continue;
    }
    if (depth > 0) continue;

    const zoneFor = () => calZone || fallbackZone;
    switch (name) {
      case 'UID': cur.uid = value; break;
      case 'SUMMARY': cur.summary = unescapeText(value); break;
      case 'LOCATION': cur.location = unescapeText(value); break;
      case 'STATUS': cur.status = value.toUpperCase(); break;
      case 'DTSTART': cur.start = parseDateValue(value, params, zoneFor()); break;
      case 'DTEND': cur.end = parseDateValue(value, params, zoneFor()); break;
      case 'DURATION': cur.duration = parseDuration(value); break;
      case 'RRULE': cur.rrule = parseRRule(value, params, zoneFor()); break;
      case 'RECURRENCE-ID': cur.recurrenceId = parseDateValue(value, params, zoneFor()); break;
      case 'EXDATE':
        for (const one of value.split(',')) {
          const d = parseDateValue(one, params, zoneFor());
          if (d) cur.exdates.push(d);
        }
        break;
      default: break;
    }
  }
  return { name: calName, zone: calZone, events: events.filter((e) => e.start) };
}

export function parseDuration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v).trim());
  if (!m) return null;
  const ms = (((+(m[2] || 0) * 7 + +(m[3] || 0)) * 24 + +(m[4] || 0)) * 60 + +(m[5] || 0)) * 60000 + +(m[6] || 0) * 1000;
  return m[1] === '-' ? -ms : ms;
}

export function parseRRule(value, params, fallbackZone) {
  const r = {};
  for (const part of String(value).split(';')) {
    const [k, v] = part.split('=');
    if (k && v !== undefined) r[k.toUpperCase()] = v;
  }
  const out = {
    freq: (r.FREQ || '').toUpperCase(),
    interval: Math.max(1, parseInt(r.INTERVAL || '1', 10) || 1),
    count: r.COUNT ? parseInt(r.COUNT, 10) : null,
    until: null,
    byday: [],
    bymonthday: r.BYMONTHDAY ? r.BYMONTHDAY.split(',').map(Number).filter((n) => n && Math.abs(n) <= 31) : [],
    bymonth: r.BYMONTH ? r.BYMONTH.split(',').map(Number).filter((n) => n >= 1 && n <= 12) : [],
    bysetpos: r.BYSETPOS ? parseInt(r.BYSETPOS, 10) : null,
  };
  if (r.UNTIL) out.until = parseDateValue(r.UNTIL, {}, fallbackZone);
  if (r.BYDAY) {
    for (const d of r.BYDAY.split(',')) {
      const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(d.trim().toUpperCase());
      if (m) out.byday.push({ n: m[1] ? parseInt(m[1], 10) : 0, day: DAY_CODES.indexOf(m[2]) });
    }
  }
  return out;
}

// ── Repeats ───────────────────────────────────────────────────────────

/** Days of one month that match BYDAY / BYMONTHDAY (or the start's own day). */
function daysInMonthMatching(y, mo, rule, startDay) {
  const last = daysInMonth(y, mo);
  let days = [];
  if (rule.byday.length) {
    for (const { n, day } of rule.byday) {
      const all = [];
      for (let d = 1; d <= last; d++) if (weekday(y, mo, d) === day) all.push(d);
      if (n === 0) days.push(...all);
      else {
        const pick = n > 0 ? all[n - 1] : all[all.length + n];
        if (pick) days.push(pick);
      }
    }
    if (rule.bymonthday.length) {
      const want = new Set(rule.bymonthday.map((x) => (x > 0 ? x : last + 1 + x)));
      days = days.filter((d) => want.has(d));
    }
  } else if (rule.bymonthday.length) {
    for (const x of rule.bymonthday) {
      const d = x > 0 ? x : last + 1 + x;
      if (d >= 1 && d <= last) days.push(d);
    }
  } else if (startDay <= last) {
    days.push(startDay);
  }
  days = [...new Set(days)].sort((a, b) => a - b);
  if (rule.bysetpos) {
    const p = rule.bysetpos > 0 ? days[rule.bysetpos - 1] : days[days.length + rule.bysetpos];
    days = p ? [p] : [];
  }
  return days;
}

/**
 * Wall-clock start times of an event's repeats, in order, from its first
 * date up to `untilWallMs`. Calls `emit(wall)` for each; emit returns false
 * to stop early.
 */
function eachRepeat(start, rule, untilWallMs, emit) {
  const s = start.wall;
  const time = { h: s.h, mi: s.mi, s: s.s };
  const startMs = wallMs(s);
  let steps = 0;
  const step = (y, mo, d) => {
    if (++steps > MAX_STEPS) return false;
    const w = { y, mo, d, ...time };
    const ms = wallMs(w);
    if (ms < startMs) return true;
    if (ms > untilWallMs) return false;
    return emit(w);
  };

  if (rule.freq === 'DAILY') {
    for (let k = 0; ; k += rule.interval) {
      const w = msToWall(startMs + k * 86400000);
      if (rule.bymonth.length && !rule.bymonth.includes(w.mo)) { if (++steps > MAX_STEPS || wallMs(w) > untilWallMs) return; continue; }
      if (rule.byday.length && !rule.byday.some((b) => b.day === weekday(w.y, w.mo, w.d))) { if (++steps > MAX_STEPS || wallMs(w) > untilWallMs) return; continue; }
      if (step(w.y, w.mo, w.d) === false) return;
    }
  }
  if (rule.freq === 'WEEKLY') {
    const days = rule.byday.length ? rule.byday.map((b) => b.day) : [weekday(s.y, s.mo, s.d)];
    // Week starts Monday (the RFC default).
    const offset = (weekday(s.y, s.mo, s.d) + 6) % 7;
    const weekStart = Date.UTC(s.y, s.mo - 1, s.d) - offset * 86400000;
    const order = [...new Set(days)].map((d) => (d + 6) % 7).sort((a, b) => a - b);
    for (let k = 0; ; k += rule.interval) {
      for (const o of order) {
        const w = msToWall(weekStart + (k * 7 + o) * 86400000);
        if (step(w.y, w.mo, w.d) === false) return;
      }
    }
  }
  if (rule.freq === 'MONTHLY') {
    for (let k = 0; ; k += rule.interval) {
      const total = s.mo - 1 + k;
      const y = s.y + Math.floor(total / 12);
      const mo = (total % 12) + 1;
      if (Date.UTC(y, mo - 1, 1) > untilWallMs || ++steps > MAX_STEPS) return;
      if (rule.bymonth.length && !rule.bymonth.includes(mo)) continue;
      for (const d of daysInMonthMatching(y, mo, rule, s.d)) if (step(y, mo, d) === false) return;
    }
  }
  if (rule.freq === 'YEARLY') {
    const months = rule.bymonth.length ? rule.bymonth : [s.mo];
    const byRules = rule.byday.length || rule.bymonthday.length;
    for (let k = 0; ; k += rule.interval) {
      const y = s.y + k;
      if (Date.UTC(y, 0, 1) > untilWallMs || ++steps > MAX_STEPS) return;
      for (const mo of [...months].sort((a, b) => a - b)) {
        const days = byRules ? daysInMonthMatching(y, mo, rule, s.d) : (s.d <= daysInMonth(y, mo) ? [s.d] : []);
        for (const d of days) if (step(y, mo, d) === false) return;
      }
    }
  }
}

// ── Putting it together ───────────────────────────────────────────────

const pad = (n) => String(n).padStart(2, '0');
const dateStr = (w) => `${w.y}-${pad(w.mo)}-${pad(w.d)}`;

function instantOf(p) {
  // All-day dates count from local midnight in the household's zone.
  return p.allDay ? null : wallToUtc(p.wall, p.zone);
}

function keyOf(p, zone) {
  // A stable key for matching EXDATE / RECURRENCE-ID to a repeat.
  return p.allDay ? dateStr(p.wall) : String(wallToUtc(p.wall, p.zone || zone));
}

/**
 * Events from one parsed feed that overlap [fromMs, toMs).
 * `zone` is the household's own zone, used for all-day events.
 */
export function expandEvents(parsed, fromMs, toMs, zone = 'UTC', limit = 200) {
  const out = [];
  const overrides = new Map(); // uid → Map(key → event)
  for (const e of parsed.events) {
    if (e.recurrenceId && e.uid) {
      if (!overrides.has(e.uid)) overrides.set(e.uid, new Map());
      overrides.get(e.uid).set(keyOf(e.recurrenceId, zone), e);
    }
  }

  const push = (e, startP) => {
    if (e.status === 'CANCELLED') return;
    let startMs; let endMs; let allDay = startP.allDay;
    const length = lengthOf(e);
    if (allDay) {
      startMs = wallToUtc(startP.wall, zone);
      endMs = startMs + Math.max(length, 86400000);
    } else {
      startMs = wallToUtc(startP.wall, startP.zone);
      endMs = startMs + Math.max(length, 0);
    }
    if (endMs <= fromMs || startMs >= toMs) return;
    if (endMs === startMs && startMs < fromMs) return;
    out.push(toGoogleShape(e, startP, startMs, endMs, length, zone));
  };

  for (const e of parsed.events) {
    if (e.recurrenceId) continue; // drawn through its parent below (or alone, if orphaned)
    const own = overrides.get(e.uid);
    if (!e.rrule || !e.rrule.freq) { push(e, e.start); continue; }

    const exKeys = new Set(e.exdates.map((x) => keyOf(x, e.start.zone || zone)));
    const rule = e.rrule;
    let untilWall = wallMs(msToWall(toMs)) + 2 * 86400000;
    let untilUtc = null;
    if (rule.until) {
      untilUtc = rule.until.allDay ? wallToUtc({ ...rule.until.wall, h: 23, mi: 59, s: 59 }, e.start.zone || zone) : wallToUtc(rule.until.wall, rule.until.zone);
    }
    let n = 0;
    eachRepeat(e.start, rule, untilWall, (wall) => {
      const p = { allDay: e.start.allDay, wall, zone: e.start.zone };
      const at = e.start.allDay ? wallToUtc(wall, zone) : wallToUtc(wall, e.start.zone);
      if (untilUtc !== null && at > untilUtc) return false;
      n++;
      if (rule.count && n > rule.count) return false;
      const key = keyOf(p, e.start.zone || zone);
      if (exKeys.has(key)) return true;
      const moved = own && own.get(key);
      if (moved) { push(moved, moved.start); own.delete(key); } else push(e, p);
      return out.length < limit * 4;
    });
  }
  // Moved dates whose parent never produced them (or has no rule) still show.
  for (const map of overrides.values()) for (const e of map.values()) {
    if (!parsed.events.some((p) => p.uid === e.uid && p.rrule && !p.recurrenceId)) push(e, e.start);
  }

  out.sort((a, b) => a._at - b._at);
  return out.slice(0, limit).map(({ _at, ...rest }) => rest);
}

function lengthOf(e) {
  if (e.end) {
    const s = e.start.allDay ? wallMs(e.start.wall) : instantOf(e.start);
    const en = e.end.allDay ? wallMs(e.end.wall) : instantOf(e.end);
    if (en > s) return en - s;
  }
  if (e.duration) return Math.max(0, e.duration);
  return e.start.allDay ? 86400000 : 0;
}

function toGoogleShape(e, startP, startMs, endMs, length, zone) {
  const id = `${e.uid || 'event'}:${startMs}`;
  const base = { id, summary: e.summary || 'Untitled', _at: startMs };
  if (e.location) base.location = e.location;
  if (startP.allDay) {
    const endWall = msToWall(wallMs(startP.wall) + Math.max(length, 86400000));
    // No "Z": the browser reads these as local midnight, so the day is right.
    return { ...base, start: { date: `${dateStr(startP.wall)}T00:00:00` }, end: { date: `${dateStr(endWall)}T00:00:00` }, allDay: true };
  }
  return { ...base, start: { dateTime: new Date(startMs).toISOString() }, end: { dateTime: new Date(endMs).toISOString() } };
}

/** A short, safe label for a secret link: its host and the last few characters. */
export function feedHint(url) {
  try {
    const u = new URL(url);
    const tail = u.pathname.replace(/\/(basic|full)\.ics$/i, '').replace(/\.ics$/i, '').replace(/\/+$/, '');
    return `${u.host} …${tail.slice(-4)}`;
  } catch { return 'calendar link'; }
}

/** Accept https:// and webcal:// links to a public host; returns the https URL or null. */
export function normalizeFeedUrl(input) {
  let s = String(input || '').trim();
  if (!s || s.length > 2048) return null;
  s = s.replace(/^webcals?:\/\//i, 'https://');
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':') || host.startsWith('[')) return null;
  if (!host.includes('.')) return null;
  return u.toString();
}
