// ============================================================
// public/sw.js — HomeHub Service Worker
// Strategy:
//   - Pages, JS and CSS: network-first, saved copy only when offline
//   - Other same-origin files (images, fonts): cache-first with background revalidation
//   - /api/* and CDN fetches: network-first (no caching)
//   - Images: cache-first with 7-day TTL
// ============================================================

const CACHE_NAME  = 'homehub-v23';
const CACHE_SHELL = 'homehub-shell-v23';

// Static app-shell assets to pre-cache on install
const SHELL_URLS = [
  '/',
  '/index.html',
  '/config.js',
  '/assets/tailwind.css',
  '/assets/meta.css',
  '/assets/apple.css',
  '/fonts/inter-var.woff2',
  '/ui/hub-ui.css',
  '/ui/hub-ui.js',
  '/assets/tools.js',
  '/assets/liquid-glass.js',
  '/assets/utils.js',
  '/assets/cfdb.js',
  '/assets/supabase.js',
  '/assets/router.js',
  '/assets/ui.js',
  '/assets/app.js',
  '/assets/weather.js',
  '/assets/ai.js',
  '/assets/calendar.js',
  '/assets/chores.js',
  '/assets/treats.js',
  '/assets/control.js',
  '/assets/grocery.js',
  '/assets/standby.js',
  '/assets/immich.js',
  '/assets/googlePhotos.js',
  '/assets/photos.js',
  '/assets/player.js',
  '/assets/radio.js',
  '/assets/music.js',
  '/assets/icons.js',
  '/assets/notifications.js',
  '/assets/siteControl.js',
  '/manifest.webmanifest',
  '/favicon.svg',
];

// ── Install: pre-cache app shell ─────────────────────────
self.addEventListener('install', (evt) => {
  evt.waitUntil(
    caches.open(CACHE_SHELL).then(cache =>
      // Use individual try/catch so one bad URL doesn't break the whole install
      Promise.allSettled(SHELL_URLS.map(url =>
        cache.add(url).catch(e => console.warn('[SW] Pre-cache skip:', url, e.message))
      ))
    ).then(() => self.skipWaiting())
  );
});

// ── Activate: delete old caches ──────────────────────────
self.addEventListener('activate', (evt) => {
  evt.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k !== CACHE_SHELL && k !== CACHE_NAME)
          .map(k => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

// ── Host matcher: exact hostname or proper subdomain only ─
// hostname.includes('googleapis.com') would wrongly match 'googleapis.com.evil.com'
// and 'fakegoogleapis.com'. This helper anchors to the hostname boundary.
function hostMatches(hostname, domain) {
  return hostname === domain || hostname.endsWith('.' + domain);
}
function hostMatchesAny(hostname, domains) {
  return domains.some(d => hostMatches(hostname, d));
}

// Domain allowlists
const API_DOMAINS = [
  'supabase.co',
  'googleapis.com',
  'open-meteo.com',
  'weather.gov',
  'rainviewer.com',
  'api.imgur.com',
];
const CDN_DOMAINS = [
  'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net',
  'unpkg.com',
];

// ── Fetch: route strategy ─────────────────────────────────
self.addEventListener('fetch', (evt) => {
  const { request } = evt;
  const url = new URL(request.url);

  // Skip non-GET and cross-origin API/auth requests
  if (request.method !== 'GET') return;

  // Network-only: API calls, Supabase auth, external APIs
  const isApi = url.pathname.startsWith('/api/')
             || hostMatchesAny(url.hostname, API_DOMAINS);

  if (isApi) {
    // Let the network handle it — don't cache
    return;
  }

  // Pages, scripts and styles: network-first, so a new version shows up on
  // the next load instead of an old saved copy. The saved copy is only used
  // when the network is down.
  const isCode = request.mode === 'navigate'
              || /\.(?:html|js|mjs|css|webmanifest)$/.test(url.pathname)
              || url.pathname === '/';
  if (url.origin === location.origin && isCode) {
    evt.respondWith(
      fetch(request).then(resp => {
        if (resp.ok) {
          const clone = resp.clone();
          caches.open(CACHE_SHELL).then(c => c.put(request, clone));
        }
        return resp;
      }).catch(() => caches.match(request).then(c => c || caches.match('/index.html')))
    );
    return;
  }

  // Cache-first for other same-origin static assets (images, fonts)
  if (url.origin === location.origin) {
    evt.respondWith(
      caches.match(request).then(cached => {
        const networkFetch = fetch(request).then(resp => {
          if (resp.ok) {
            const clone = resp.clone();
            caches.open(CACHE_SHELL).then(c => c.put(request, clone));
          }
          return resp;
        }).catch(() => cached); // offline fallback

        return cached || networkFetch;
      })
    );
    return;
  }

  // CDN assets (Leaflet, etc.) — cache-first, no background update
  const isCdn = hostMatchesAny(url.hostname, CDN_DOMAINS);
  if (isCdn) {
    evt.respondWith(
      caches.match(request).then(cached => cached || fetch(request).then(resp => {
        if (resp.ok) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then(c => c.put(request, clone));
        }
        return resp;
      }))
    );
  }
  // All other cross-origin: pass through
});

// ── Push notification handler ─────────────────────────────
self.addEventListener('push', event => {
  if (!event.data) return;
  let data = {};
  try { data = event.data.json(); } catch (_) { data = { title: 'HomeHub Alert', body: event.data.text() }; }

  const options = {
    body:    data.body    || '',
    icon:    data.icon    || '/icons/icon-192.png',
    badge:   data.badge   || '/icons/icon-192.png',
    tag:     data.tag     || 'homehub',
    data:    data.data    || {},
    vibrate: [200, 100, 200],
    requireInteraction: (data.data?.severity === 'Extreme' || data.data?.severity === 'Severe'),
  };

  event.waitUntil(self.registration.showNotification(data.title || 'HomeHub', options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      const existing = list.find(c => c.url.includes(self.location.origin));
      if (existing) { existing.focus(); existing.navigate(existing.url.split('#')[0] + '#' + url.replace('/', '')); }
      else clients.openWindow(url);
    })
  );
});
