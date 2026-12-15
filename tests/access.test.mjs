// Cloudflare Access token checks used by the D1 functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyAccessJwt, accessIdentity } from '../lib/access.js';

const TEAM = 'team.cloudflareaccess.com';
const AUD = 'aud-123';
const b64u = (buf) => Buffer.from(buf).toString('base64url');

const { publicKey, privateKey } = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'k1' };

async function sign(payload, key = privateKey, kid = 'k1') {
  const h = b64u(JSON.stringify({ alg: 'RS256', kid }));
  const p = b64u(JSON.stringify(payload));
  const s = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(s)}`;
}
const now = () => Math.floor(Date.now() / 1000);
const good = () => ({ aud: [AUD], email: 'Will@Example.com', iss: `https://${TEAM}`, exp: now() + 600, iat: now() });

globalThis.fetch = async (url) => {
  assert.equal(String(url), `https://${TEAM}/cdn-cgi/access/certs`);
  return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
};

test('accepts a token signed by the team for this app', async () => {
  const id = await verifyAccessJwt(await sign(good()), { teamDomain: TEAM, aud: AUD });
  assert.equal(id.email, 'will@example.com');
});

test('rejects another app, an expired token, a forged signature and an unknown key', async () => {
  const opts = { teamDomain: TEAM, aud: AUD };
  await assert.rejects(verifyAccessJwt(await sign({ ...good(), aud: ['other'] }), opts), /audience/);
  await assert.rejects(verifyAccessJwt(await sign({ ...good(), exp: now() - 3600 }), opts), /expired/);
  const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign']);
  await assert.rejects(verifyAccessJwt(await sign(good(), other.privateKey), opts), /signature/);
  await assert.rejects(verifyAccessJwt(await sign(good(), privateKey, 'nope'), opts), /Unknown signing key/);
  await assert.rejects(verifyAccessJwt('not.a.jwt.at.all', opts), /Malformed/);
});

test('requests without a valid token get no identity, and the dev bypass only works on localhost', async () => {
  const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, DEV_ACCESS_EMAIL: 'dev@example.com' };
  assert.equal(await accessIdentity(new Request('https://homehub.scotthome.xyz/api/me'), env), null);
  assert.equal(await accessIdentity(new Request('https://homehub.scotthome.xyz/api/me', { headers: { 'Cf-Access-Jwt-Assertion': 'x.y.z' } }), env), null);
  assert.equal((await accessIdentity(new Request('http://localhost:8788/api/me'), env)).email, 'dev@example.com');
  const tok = await sign(good());
  assert.equal((await accessIdentity(new Request('https://homehub.scotthome.xyz/api/me', { headers: { 'Cf-Access-Jwt-Assertion': tok } }), env)).email, 'will@example.com');
  assert.equal((await accessIdentity(new Request('https://homehub.scotthome.xyz/api/me', { headers: { Cookie: `a=b; CF_Authorization=${tok}` } }), env)).email, 'will@example.com');
});
