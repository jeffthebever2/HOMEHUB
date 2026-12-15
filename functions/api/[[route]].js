// functions/api/[[route]].js — runs the existing /api handlers on
// Cloudflare Pages Functions. The handlers stay written in the Vercel
// (req, res) style so the Vercel deployment keeps working unchanged;
// this file turns a Pages request into that shape and back.

import health from '../../api/health.js';
import weatherAggregate from '../../api/weather-aggregate.js';
import weatherAlerts from '../../api/weather-alerts.js';
import weatherAi from '../../api/weather-ai.js';
import weatherAiSummary from '../../api/weather-ai-summary.js';
import cloudinaryAlbum from '../../api/cloudinary-album.js';
import immichAlbum from '../../api/immich-album.js';
import pushNotifications from '../../api/push-notifications.js';
import tokenRefresh from '../../api/token-refresh.js';
import choresResetMyHousehold from '../../api/chores-reset-my-household.js';
import cronChoresReset from '../../api/cron-chores-reset.js';

export const HANDLERS = {
  'health': health,
  'weather-aggregate': weatherAggregate,
  'weather-alerts': weatherAlerts,
  'weather-ai': weatherAi,
  'weather-ai-summary': weatherAiSummary,
  'cloudinary-album': cloudinaryAlbum,
  'immich-album': immichAlbum,
  'push-notifications': pushNotifications,
  'token-refresh': tokenRefresh,
  'chores-reset-my-household': choresResetMyHousehold,
  'cron-chores-reset': cronChoresReset,
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const MAX_BODY_BYTES = 256 * 1024;

// Copy string bindings (vars and secrets) into process.env, where the
// handlers read their configuration.
function loadEnv(env) {
  globalThis.process ??= { env: {} };
  process.env ??= {};
  for (const [k, v] of Object.entries(env || {})) {
    if (typeof v === 'string') process.env[k] = v;
  }
}

async function readBody(request) {
  if (request.method === 'GET' || request.method === 'HEAD') return undefined;
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BODY_BYTES) throw Object.assign(new Error('Body too large'), { status: 413 });
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw Object.assign(new Error('Body too large'), { status: 413 });
  if (!text) return undefined;
  const type = request.headers.get('content-type') || '';
  if (type.includes('application/json')) {
    try { return JSON.parse(text); } catch { throw Object.assign(new Error('Invalid JSON body'), { status: 400 }); }
  }
  if (type.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text));
  return text;
}

// A small Vercel-style response object that resolves to a Web Response.
function makeRes() {
  let statusCode = 200;
  const headers = new Headers(CORS);
  let response = null;
  const finish = (body) => {
    if (!response) response = new Response(statusCode === 204 || statusCode === 304 ? null : body, { status: statusCode, headers });
  };
  const res = {
    get statusCode() { return statusCode; },
    status(code) { statusCode = code; return res; },
    setHeader(k, v) { headers.set(k, Array.isArray(v) ? v.join(', ') : String(v)); return res; },
    getHeader(k) { return headers.get(k); },
    json(obj) {
      if (!headers.has('content-type')) headers.set('content-type', 'application/json; charset=utf-8');
      finish(JSON.stringify(obj));
      return res;
    },
    send(body) {
      if (body !== null && typeof body === 'object' && !(body instanceof Uint8Array) && !(body instanceof ArrayBuffer)) return res.json(body);
      finish(body ?? null);
      return res;
    },
    end(body) { finish(body ?? null); return res; },
  };
  return { res, result: () => response || new Response(null, { status: statusCode, headers }) };
}

export async function onRequest(context) {
  const { request, env, params } = context;
  const route = Array.isArray(params?.route) ? params.route.join('/') : String(params?.route || '');
  const handler = Object.prototype.hasOwnProperty.call(HANDLERS, route) ? HANDLERS[route] : null;
  if (!handler) {
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { ...CORS, 'content-type': 'application/json' } });
  }

  loadEnv(env);
  const url = new URL(request.url);
  let body;
  try { body = await readBody(request); }
  catch (e) {
    return new Response(JSON.stringify({ error: e.message }), { status: e.status || 400, headers: { ...CORS, 'content-type': 'application/json' } });
  }

  const req = {
    method: request.method,
    url: url.pathname + url.search,
    headers: Object.fromEntries([...request.headers].map(([k, v]) => [k.toLowerCase(), v])),
    query: Object.fromEntries(url.searchParams),
    body,
  };

  const { res, result } = makeRes();
  try {
    await handler(req, res);
    // A handler that returns without responding gets an empty response
    // with whatever status it set.
    return result();
  } catch (e) {
    console.error(`[api/${route}]`, e);
    return new Response(JSON.stringify({ error: 'Internal error' }), { status: 500, headers: { ...CORS, 'content-type': 'application/json' } });
  }
}

