// lib/webpush.js — Web Push (RFC 8291, aes128gcm) with VAPID (RFC 8292),
// written on Web Crypto only so the same code runs on Vercel (Node 18+)
// and on Cloudflare Pages Functions. Replaces the `web-push` package,
// which needs Node's https module and does not run on Workers.

const te = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;

export class WebPushError extends Error {
  constructor(message, statusCode, body) {
    super(message);
    this.name = 'WebPushError';
    this.statusCode = statusCode;
    this.body = body;
  }
}

export function b64urlEncode(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(str) {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

async function hmac(key, data) {
  const k = await subtle().importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await subtle().sign('HMAC', k, data));
}

// ── VAPID ────────────────────────────────────────────────────────────────
const vapidKeyCache = new Map();

async function vapidSigningKey(publicKey, privateKey) {
  const id = publicKey + '|' + privateKey;
  if (vapidKeyCache.has(id)) return vapidKeyCache.get(id);
  const pub = b64urlDecode(publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('VAPID public key must be a 65-byte uncompressed P-256 point');
  if (b64urlDecode(privateKey).length !== 32) throw new Error('VAPID private key must be 32 bytes');
  const jwk = {
    kty: 'EC', crv: 'P-256', ext: true,
    x: b64urlEncode(pub.subarray(1, 33)),
    y: b64urlEncode(pub.subarray(33, 65)),
    d: privateKey.replace(/=+$/, ''),
  };
  const key = await subtle().importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  vapidKeyCache.set(id, key);
  return key;
}

export async function vapidAuthorization(endpoint, { subject, publicKey, privateKey }, nowSec = Math.floor(Date.now() / 1000)) {
  const aud = new URL(endpoint).origin;
  const header = b64urlEncode(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64urlEncode(te.encode(JSON.stringify({ aud, exp: nowSec + 12 * 3600, sub: subject })));
  const unsigned = `${header}.${claims}`;
  const key = await vapidSigningKey(publicKey, privateKey);
  // Web Crypto returns the raw r||s form that JWS ES256 expects.
  const sig = new Uint8Array(await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(unsigned)));
  return `vapid t=${unsigned}.${b64urlEncode(sig)}, k=${publicKey.replace(/=+$/, '')}`;
}

// ── Payload encryption (RFC 8291 / RFC 8188 aes128gcm, one record) ───────
export const MAX_PAYLOAD_BYTES = 3993; // 4096 − 86-byte header − 16-byte tag − 1 delimiter

export async function encryptPayload(payload, p256dh, auth, { salt, localKeys } = {}) {
  const plaintext = typeof payload === 'string' ? te.encode(payload) : new Uint8Array(payload);
  if (plaintext.length > MAX_PAYLOAD_BYTES) throw new Error(`Push payload is ${plaintext.length} bytes; the limit is ${MAX_PAYLOAD_BYTES}`);

  const uaPublic = b64urlDecode(p256dh);
  const authSecret = b64urlDecode(auth);
  if (uaPublic.length !== 65) throw new Error('Subscription p256dh key must be 65 bytes');
  if (authSecret.length !== 16) throw new Error('Subscription auth secret must be 16 bytes');

  const keys = localKeys || await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await subtle().exportKey('raw', keys.publicKey));
  const uaKey = await subtle().importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: uaKey }, keys.privateKey, 256));

  // IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info\0" || ua_public || as_public, 32)
  const prkKey = await hmac(authSecret, ecdhSecret);
  const keyInfo = concat(te.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1]));
  const ikm = await hmac(prkKey, keyInfo);

  const s = salt || globalThis.crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(s, ikm);
  const cek = (await hmac(prk, concat(te.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).subarray(0, 16);
  const nonce = (await hmac(prk, concat(te.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).subarray(0, 12);

  const aesKey = await subtle().importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const record = concat(plaintext, new Uint8Array([2])); // 0x02 = last record, no padding
  const ciphertext = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, record));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concat(s, rs, new Uint8Array([asPublic.length]), asPublic, ciphertext);
}

// Same shape as web-push's sendNotification(subscription, payload, options).
export async function sendNotification(subscription, payload, { vapid, ttl = 86400, urgency, topic, fetchImpl } = {}) {
  const endpoint = subscription?.endpoint;
  if (!endpoint || !/^https:\/\//.test(endpoint)) throw new Error('Subscription endpoint must be an https URL');
  if (!vapid?.publicKey || !vapid?.privateKey) throw new Error('VAPID keys are not set');

  const headers = {
    TTL: String(ttl),
    Authorization: await vapidAuthorization(endpoint, vapid),
  };
  if (urgency) headers.Urgency = urgency;
  if (topic) headers.Topic = topic;

  let body;
  if (payload != null && payload !== '') {
    body = await encryptPayload(payload, subscription.keys?.p256dh, subscription.keys?.auth);
    headers['Content-Encoding'] = 'aes128gcm';
    headers['Content-Type'] = 'application/octet-stream';
  } else {
    headers['Content-Length'] = '0';
  }

  const resp = await (fetchImpl || fetch)(endpoint, { method: 'POST', headers, body });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new WebPushError(`Push service answered ${resp.status}`, resp.status, text.slice(0, 300));
  }
  return { statusCode: resp.status };
}
