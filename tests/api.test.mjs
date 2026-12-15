// Run with: npm test   (Node 18+; uses the built-in node:test runner)
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import pushHandler from '../api/push-notifications.js';
import cloudinaryHandler from '../api/cloudinary-album.js';
import cronHandler, { isAuthorizedCron } from '../api/cron-chores-reset.js';
import resetHandler, { isValidTimeZone } from '../api/chores-reset-my-household.js';

// ── Tiny Vercel-style req/res doubles ────────────────────────────────────
function mockRes() {
  const res = { statusCode: 200, body: undefined, headers: {} };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.end = () => res;
  res.setHeader = (k, v) => { res.headers[k] = v; };
  return res;
}
const jsonResp = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const realFetch = globalThis.fetch;
const savedEnv = { ...process.env };
let calls;

beforeEach(() => {
  calls = [];
  process.env.SUPABASE_URL = 'https://sb.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'svc';
  process.env.SUPABASE_ANON_KEY = 'anon';
});
afterEach(() => {
  globalThis.fetch = realFetch;
  process.env = { ...savedEnv };
});

// Fake Supabase: token "good" belongs to a member of household "hh1".
function fakeSupabase(extra = () => null) {
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    const u = String(url);
    const auth = opts.headers?.Authorization || '';
    if (u.endsWith('/auth/v1/user')) {
      return auth === 'Bearer good'
        ? jsonResp({ id: 'u1', email: 'will@example.com' })
        : jsonResp({ msg: 'bad jwt' }, 401);
    }
    if (u.includes('/rest/v1/household_members')) return jsonResp([{ household_id: 'hh1' }]);
    return extra(u, opts) || jsonResp([]);
  };
}

// ── push-notifications ───────────────────────────────────────────────────
test('push send without a token is rejected and sends nothing', async () => {
  fakeSupabase();
  const res = mockRes();
  await pushHandler({ method: 'POST', headers: {}, body: { action: 'send', household_id: 'hh1', title: 'Fake tornado' } }, res);
  assert.equal(res.statusCode, 401);
  assert.ok(!calls.some(c => c.url.includes('push_subscriptions')));
});

test('push send to another household is rejected', async () => {
  fakeSupabase();
  const res = mockRes();
  await pushHandler({ method: 'POST', headers: { authorization: 'Bearer good' },
    body: { action: 'send', household_id: 'someone-else', title: 'x' } }, res);
  assert.equal(res.statusCode, 403);
  assert.ok(!calls.some(c => c.url.includes('push_subscriptions')));
});

test('push send for own household needs VAPID env vars', async () => {
  delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
  fakeSupabase();
  const res = mockRes();
  await pushHandler({ method: 'POST', headers: { authorization: 'Bearer good' },
    body: { action: 'send', household_id: 'hh1', title: 'x' } }, res);
  assert.equal(res.statusCode, 500);
  assert.match(res.body.error, /VAPID/);
});

test('push send for own household with no subscribers returns sent 0', async () => {
  process.env.VAPID_PUBLIC_KEY = 'BDTOG1Io2qVKPDuDOV-aat7wlTow6_I004jpwcNpwX4YRrglV1To2AaWlT3YyY9lZcuKZWdHrVa28QWKeQxS-4o';
  process.env.VAPID_PRIVATE_KEY = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'; // 32-byte test value
  fakeSupabase();
  const res = mockRes();
  await pushHandler({ method: 'POST', headers: { authorization: 'Bearer good' },
    body: { action: 'send', household_id: 'hh1', title: 'Storm' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.sent, 0);
});

test('push subscribe with a bad token is rejected', async () => {
  fakeSupabase();
  const res = mockRes();
  await pushHandler({ method: 'POST', headers: { authorization: 'Bearer nope' },
    body: { action: 'subscribe', subscription: { endpoint: 'https://push.test/1' } } }, res);
  assert.equal(res.statusCode, 401);
});

test('push subscribe stores the subscription under the caller household', async () => {
  fakeSupabase();
  const res = mockRes();
  await pushHandler({ method: 'POST', headers: { authorization: 'Bearer good' },
    body: { action: 'subscribe', subscription: { endpoint: 'https://push.test/1', keys: { p256dh: 'p', auth: 'a' } } } }, res);
  assert.equal(res.statusCode, 200);
  const insert = calls.find(c => c.url.endsWith('/rest/v1/push_subscriptions') && c.opts.method === 'POST');
  assert.equal(JSON.parse(insert.opts.body).household_id, 'hh1');
});

// ── cloudinary-album ─────────────────────────────────────────────────────
test('cloudinary reports missing credentials instead of using hardcoded ones', async () => {
  delete process.env.CLOUDINARY_API_KEY; delete process.env.CLOUDINARY_API_SECRET;
  globalThis.fetch = async () => { throw new Error('should not be called'); };
  const res = mockRes();
  await cloudinaryHandler({ method: 'GET', query: {} }, res);
  assert.equal(res.statusCode, 500);
  assert.match(res.body.error, /CLOUDINARY_API_KEY/);
});

test('cloudinary uses env credentials and builds photo URLs', async () => {
  process.env.CLOUDINARY_API_KEY = 'k'; process.env.CLOUDINARY_API_SECRET = 's';
  let seenAuth;
  globalThis.fetch = async (url, opts) => {
    seenAuth = opts.headers.Authorization;
    return jsonResp({ resources: [{ version: 1, public_id: 'a/b', format: 'jpg' }] });
  };
  const res = mockRes();
  await cloudinaryHandler({ method: 'GET', query: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(seenAuth, 'Basic ' + Buffer.from('k:s').toString('base64'));
  assert.deepEqual(res.body.photos, ['https://res.cloudinary.com/divxoofka/image/upload/v1/a/b.jpg']);
});

// ── cron-chores-reset ────────────────────────────────────────────────────
test('cron auth: open when CRON_SECRET unset, strict when set', () => {
  assert.equal(isAuthorizedCron({ headers: {} }, undefined), true);
  assert.equal(isAuthorizedCron({ headers: {} }, 's3cret'), false);
  assert.equal(isAuthorizedCron({ headers: { authorization: 'Bearer wrong!' } }, 's3cret'), false);
  assert.equal(isAuthorizedCron({ headers: { authorization: 'Bearer s3cret' } }, 's3cret'), true);
});

test('cron rejects callers without the secret and touches no data', async () => {
  process.env.CRON_SECRET = 's3cret';
  globalThis.fetch = async (url) => { calls.push({ url }); return jsonResp([]); };
  const res = mockRes();
  await cronHandler({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 0);
});

test('cron with the secret resets and stamps a household', async () => {
  process.env.CRON_SECRET = 's3cret';
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    const u = String(url);
    if (u.includes('/households?select=')) return jsonResp([{ id: 'hh1', name: 'Home' }]);
    if (u.includes('/chores?')) return new Response(null, { status: 204, headers: { 'content-range': '*/3' } });
    return new Response(null, { status: 204 });
  };
  const res = mockRes();
  await cronHandler({ method: 'GET', headers: { authorization: 'Bearer s3cret' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.totalRowsUpdated, 3);
  // ilike wildcard must stay a literal % (not %25)
  const chorePatch = calls.find(c => c.url.includes('/chores?'));
  assert.ok(/ilike\.[A-Za-z]+day%(\)|%29)/.test(chorePatch.url), chorePatch.url);
  assert.ok(calls.some(c => c.url.includes('/households?id=eq.hh1') && c.opts.method === 'PATCH'));
});

// ── chores-reset-my-household ────────────────────────────────────────────
test('isValidTimeZone', () => {
  assert.equal(isValidTimeZone('America/New_York'), true);
  assert.equal(isValidTimeZone('Not/AZone'), false);
  assert.equal(isValidTimeZone(''), false);
  assert.equal(isValidTimeZone(42), false);
});

test('manual reset with a bad tz falls back instead of crashing', async () => {
  fakeSupabase((u) => {
    if (u.includes('/households?select=')) return jsonResp([{ last_chore_reset_date: null }]);
    if (u.includes('/chores?')) return new Response(null, { status: 204, headers: { 'content-range': '*/2' } });
    return null;
  });
  const res = mockRes();
  await resetHandler({ method: 'POST', headers: { authorization: 'Bearer good' }, body: { tz: 'Mars/Olympus' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.tz, 'America/New_York');
  assert.equal(res.body.rowsUpdated, 2);
});

test('manual reset returns 403 (not a crash) when the user has no household', async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/auth/v1/user')) return jsonResp({ id: 'u2', email: 'x@example.com' });
    return jsonResp([]); // no membership rows at all
  };
  const res = mockRes();
  await resetHandler({ method: 'POST', headers: { authorization: 'Bearer good' }, body: {} }, res);
  assert.equal(res.statusCode, 403);
});

test('manual reset uses the email-filtered fallback when the plain lookup is empty', async () => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/auth/v1/user')) return jsonResp({ id: 'u1', email: 'will@example.com' });
    if (u.includes('/household_members') && u.includes('email=eq.')) return jsonResp([{ household_id: 'hh1', role: 'admin' }]);
    if (u.includes('/household_members')) return jsonResp([]);
    if (u.includes('/households?select=')) return jsonResp([{}]);
    if (u.includes('/chores?')) return new Response(null, { status: 204, headers: { 'content-range': '*/1' } });
    return new Response(null, { status: 204 });
  };
  const res = mockRes();
  await resetHandler({ method: 'POST', headers: { authorization: 'Bearer good' }, body: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.householdId, 'hh1');
});
