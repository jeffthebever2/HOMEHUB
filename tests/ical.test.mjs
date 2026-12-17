import test from 'node:test';
import assert from 'node:assert/strict';
import { parseICS, expandEvents, wallToUtc, feedHint, normalizeFeedUrl } from '../lib/ical.js';
import { feedUrls } from '../functions/api/calendar.js';

const NY = 'America/New_York';
const feed = (body) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Family\r\nX-WR-TIMEZONE:America/New_York\r\n${body}\r\nEND:VCALENDAR\r\n`;
const at = (s) => Date.parse(s);

test('time zones convert across daylight saving', () => {
  assert.equal(new Date(wallToUtc({ y: 2026, mo: 12, d: 15, h: 9, mi: 0, s: 0 }, NY)).toISOString(), '2026-12-15T14:00:00.000Z');
  assert.equal(new Date(wallToUtc({ y: 2026, mo: 7, d: 1, h: 9, mi: 0, s: 0 }, NY)).toISOString(), '2026-07-01T13:00:00.000Z');
});

test('one-off, all-day, folded lines and alarms', () => {
  const p = parseICS(feed([
    'BEGIN:VEVENT', 'UID:a', 'DTSTART;TZID=America/New_York:20261216T183000', 'DTEND;TZID=America/New_York:20261216T193000',
    'SUMMARY:Swim prac', ' tice', 'LOCATION:Pool\\, lane 3', 'BEGIN:VALARM', 'TRIGGER:-PT10M', 'SUMMARY:alarm', 'END:VALARM', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:b', 'DTSTART;VALUE=DATE:20261218', 'DTEND;VALUE=DATE:20261219', 'SUMMARY:Last day of school', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:c', 'DTSTART:20261217T150000Z', 'DURATION:PT1H', 'SUMMARY:Cancelled thing', 'STATUS:CANCELLED', 'END:VEVENT',
  ].join('\r\n')), NY);
  assert.equal(p.name, 'Family');
  const ev = expandEvents(p, at('2026-12-15T05:00:00Z'), at('2027-01-15T05:00:00Z'), NY);
  assert.equal(ev.length, 2);
  assert.equal(ev[0].summary, 'Swim practice');
  assert.equal(ev[0].location, 'Pool, lane 3');
  assert.equal(ev[0].start.dateTime, '2026-12-16T23:30:00.000Z');
  assert.equal(ev[1].start.date, '2026-12-18T00:00:00');
  assert.equal(ev[1].allDay, true);
});

test('weekly repeat with skipped and moved dates', () => {
  const p = parseICS(feed([
    'BEGIN:VEVENT', 'UID:w', 'DTSTART;TZID=America/New_York:20261101T170000', 'DTEND;TZID=America/New_York:20261101T180000',
    'RRULE:FREQ=WEEKLY;BYDAY=TU,TH', 'EXDATE;TZID=America/New_York:20261217T170000', 'SUMMARY:Lifeguard shift', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:w', 'RECURRENCE-ID;TZID=America/New_York:20261222T170000', 'DTSTART;TZID=America/New_York:20261222T190000',
    'DTEND;TZID=America/New_York:20261222T200000', 'SUMMARY:Lifeguard shift (late)', 'END:VEVENT',
  ].join('\r\n')), NY);
  const ev = expandEvents(p, at('2026-12-15T05:00:00Z'), at('2026-12-25T05:00:00Z'), NY);
  assert.deepEqual(ev.map((e) => [e.start.dateTime, e.summary]), [
    ['2026-12-15T22:00:00.000Z', 'Lifeguard shift'],
    ['2026-12-23T00:00:00.000Z', 'Lifeguard shift (late)'],
    ['2026-12-24T22:00:00.000Z', 'Lifeguard shift'],
  ]);
});

test('count, until, monthly by weekday and yearly', () => {
  const p = parseICS(feed([
    'BEGIN:VEVENT', 'UID:d', 'DTSTART;TZID=America/New_York:20261214T070000', 'RRULE:FREQ=DAILY;COUNT=3', 'SUMMARY:Daily', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:u', 'DTSTART;TZID=America/New_York:20261210T120000', 'RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261218T170000Z', 'SUMMARY:Every other', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:m', 'DTSTART;TZID=America/New_York:20260901T190000', 'RRULE:FREQ=MONTHLY;BYDAY=3WE', 'SUMMARY:Club', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:y', 'DTSTART;VALUE=DATE:20200103', 'RRULE:FREQ=YEARLY', 'SUMMARY:Birthday', 'END:VEVENT',
  ].join('\r\n')), NY);
  const ev = expandEvents(p, at('2026-12-15T05:00:00Z'), at('2027-01-31T05:00:00Z'), NY);
  const by = (s) => ev.filter((e) => e.summary === s).map((e) => e.start.dateTime || e.start.date);
  assert.deepEqual(by('Daily'), ['2026-12-15T12:00:00.000Z', '2026-12-16T12:00:00.000Z']);
  assert.deepEqual(by('Every other'), ['2026-12-16T17:00:00.000Z', '2026-12-18T17:00:00.000Z']);
  assert.deepEqual(by('Club'), ['2026-12-17T00:00:00.000Z', '2027-01-21T00:00:00.000Z']);
  assert.deepEqual(by('Birthday'), ['2027-01-03T00:00:00']);
});

test('links are checked and only a hint is shown', () => {
  assert.equal(normalizeFeedUrl('webcal://p01-caldav.icloud.com/published/2/abc'), 'https://p01-caldav.icloud.com/published/2/abc');
  assert.equal(normalizeFeedUrl('http://example.com/a.ics'), null);
  assert.equal(normalizeFeedUrl('https://127.0.0.1/a.ics'), null);
  assert.equal(normalizeFeedUrl('https://localhost/a.ics'), null);
  const g = 'https://calendar.google.com/calendar/ical/someone%40gmail.com/private-0123456789abcdef/basic.ics';
  assert.equal(feedHint(g), 'calendar.google.com …cdef');
  assert.ok(!feedHint(g).includes('someone'));
  assert.deepEqual(feedUrls({ ICAL_URL: `${g}, webcal://x.example.org/cal.ics\nnot a link` }), [g, 'https://x.example.org/cal.ics']);
  assert.deepEqual(feedUrls({}), []);
});

test('GET /api/calendar reads ICAL_URL and never returns the link', async () => {
  const { onRequestGet } = await import('../functions/api/calendar.js');
  const fakeDb = {
    prepare: (sql) => ({
      bind() { return this; },
      run: async () => ({}),
      first: async () => (sql.includes('households') ? { id: 'hh1', name: 'Home' } : { household_id: 'hh1', email: 'will@example.com', role: 'admin' }),
    }),
  };
  const secret = 'https://calendar.google.com/calendar/ical/x%40gmail.com/private-feedfeedfeed1234/basic.ics';
  const realFetch = globalThis.fetch;
  const start = new Date(Date.now() + 3 * 3600000);
  const stamp = start.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  let fetched = null;
  globalThis.fetch = async (u) => { fetched = String(u); return new Response(feed(`BEGIN:VEVENT\r\nUID:t\r\nDTSTART:${stamp}\r\nDURATION:PT1H\r\nSUMMARY:Practice\r\nEND:VEVENT`)); };
  try {
    const req = new Request('http://localhost/api/calendar');
    const env = { DB: fakeDb, DEV_ACCESS_EMAIL: 'will@example.com', ICAL_URL: secret };
    const res = await onRequestGet({ request: req, env });
    const text = await res.text();
    assert.equal(res.status, 200);
    assert.equal(fetched, secret);
    assert.ok(!text.includes('private-feed') && !text.includes('gmail'), 'link must not leak');
    const body = JSON.parse(text);
    assert.equal(body.linked, true);
    assert.equal(body.feeds[0].hint, 'calendar.google.com …1234');
    assert.equal(body.events[0].summary, 'Practice');

    const none = await onRequestGet({ request: req, env: { ...env, ICAL_URL: '' } });
    assert.deepEqual(await none.json(), { linked: false, events: [] });
  } finally { globalThis.fetch = realFetch; }
});
