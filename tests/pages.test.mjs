// Cloudflare Pages adapter and Web Push library.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto as wc } from 'node:crypto';

import { onRequest, HANDLERS } from '../functions/api/[[route]].js';
import { encryptPayload, vapidAuthorization, sendNotification, b64urlEncode, b64urlDecode } from '../lib/webpush.js';

const ctx = (path, init = {}, env = {}) => ({
  request: new Request('https://homehub.test/api/' + path, init),
  env,
  params: { route: path.split('?')[0].split('/') },
});

test('unknown route is a 404 and never reaches a handler', async () => {
  const r = await onRequest(ctx('__proto__'));
  assert.equal(r.status, 404);
  assert.equal((await onRequest(ctx('nope'))).status, 404);
});

test('every Vercel handler is routed', async () => {
  const { readdir } = await import('node:fs/promises');
  const files = (await readdir(new URL('../api/', import.meta.url))).filter(f => f.endsWith('.js'));
  assert.deepEqual(Object.keys(HANDLERS).sort(), files.map(f => f.slice(0, -3)).sort());
});

test('OPTIONS gets 204 with CORS headers', async () => {
  const r = await onRequest(ctx('health', { method: 'OPTIONS' }));
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
});

test('env bindings reach process.env and JSON bodies are parsed', async () => {
  const r = await onRequest(ctx('push-notifications', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'send', household_id: 'hh1', title: 'Test' }),
  }, { SUPABASE_URL: 'https://sb.test', SUPABASE_SERVICE_ROLE_KEY: 'svc', SOME_BINDING: {} }));
  assert.equal(process.env.SUPABASE_URL, 'https://sb.test');
  assert.equal(process.env.SOME_BINDING, undefined);
  assert.equal(r.status, 401); // no session token
  assert.match(r.headers.get('content-type'), /application\/json/);
});

test('bad JSON is a 400 and an oversized body a 413', async () => {
  const bad = await onRequest(ctx('push-notifications', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' }));
  assert.equal(bad.status, 400);
  const big = await onRequest(ctx('push-notifications', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x'.repeat(300 * 1024) }));
  assert.equal(big.status, 413);
});

// Receiver side of RFC 8291, written with Web Crypto's own HKDF so it
// checks the sender's hand-rolled HMAC derivation independently.
async function decrypt(body, uaKeys, authSecret) {
  const s = wc.subtle, te = new TextEncoder();
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const ct = body.subarray(21 + idlen);
  const uaPublic = new Uint8Array(await s.exportKey('raw', uaKeys.publicKey));
  const asKey = await s.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = await s.deriveBits({ name: 'ECDH', public: asKey }, uaKeys.privateKey, 256);
  const hk = (ikm) => s.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const info = new Uint8Array([...te.encode('WebPush: info\0'), ...uaPublic, ...asPublic]);
  const ikm = await s.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: authSecret, info }, await hk(ecdh), 256);
  const cek = await s.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('Content-Encoding: aes128gcm\0') }, await hk(ikm), 128);
  const nonce = await s.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('Content-Encoding: nonce\0') }, await hk(ikm), 96);
  const key = await s.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const pt = new Uint8Array(await s.decrypt({ name: 'AES-GCM', iv: new Uint8Array(nonce) }, key, ct));
  assert.equal(pt[pt.length - 1], 2);
  return new TextDecoder().decode(pt.subarray(0, -1));
}

test('push payload round-trips through aes128gcm', async () => {
  const ua = await wc.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const auth = wc.getRandomValues(new Uint8Array(16));
  const p256dh = b64urlEncode(new Uint8Array(await wc.subtle.exportKey('raw', ua.publicKey)));
  const msg = JSON.stringify({ title: 'Severe thunderstorm warning', body: 'Until 9 PM ✓' });
  const body = await encryptPayload(msg, p256dh, b64urlEncode(auth));
  assert.equal(new DataView(body.buffer, body.byteOffset).getUint32(16), 4096);
  assert.equal(await decrypt(body, ua, auth), msg);
  await assert.rejects(encryptPayload('x'.repeat(4000), p256dh, b64urlEncode(auth)), /limit/);
});

test('VAPID header carries a verifiable ES256 token for the push origin', async () => {
  const kp = await wc.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = b64urlEncode(new Uint8Array(await wc.subtle.exportKey('raw', kp.publicKey)));
  const priv = (await wc.subtle.exportKey('jwk', kp.privateKey)).d;
  const h = await vapidAuthorization('https://updates.push.services.mozilla.com/wpush/v2/abc', { subject: 'mailto:a@b.c', publicKey: pub, privateKey: priv }, 1_000_000);
  const [, t, k] = h.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, pub);
  const [a, b, sig] = t.split('.');
  const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(b)));
  assert.deepEqual(claims, { aud: 'https://updates.push.services.mozilla.com', exp: 1_000_000 + 43200, sub: 'mailto:a@b.c' });
  assert.ok(await wc.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, kp.publicKey, b64urlDecode(sig), new TextEncoder().encode(`${a}.${b}`)));
});

test('sendNotification reports gone subscriptions with their status', async () => {
  const kp = await wc.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const vapid = { subject: 'mailto:a@b.c', publicKey: b64urlEncode(new Uint8Array(await wc.subtle.exportKey('raw', kp.publicKey))), privateKey: (await wc.subtle.exportKey('jwk', kp.privateKey)).d };
  const ua = await wc.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const sub = { endpoint: 'https://push.test/x', keys: { p256dh: b64urlEncode(new Uint8Array(await wc.subtle.exportKey('raw', ua.publicKey))), auth: b64urlEncode(new Uint8Array(16)) } };
  let seen;
  const ok = await sendNotification(sub, 'hi', { vapid, fetchImpl: async (u, o) => { seen = o; return new Response(null, { status: 201 }); } });
  assert.equal(ok.statusCode, 201);
  assert.equal(seen.headers['Content-Encoding'], 'aes128gcm');
  await assert.rejects(sendNotification(sub, 'hi', { vapid, fetchImpl: async () => new Response('', { status: 410 }) }), (e) => e.statusCode === 410);
});
