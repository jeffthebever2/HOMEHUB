# HomeHub

A family kiosk dashboard: weather, chores, calendar, grocery list, dog tracker, photos, radio, and a Tools page (timers, family notes, countdowns, sunrise and moon, a fair picker, a stopwatch), all behind a Supabase-backed login.

It runs on Cloudflare Pages at `homehub.scotthome.xyz` behind Cloudflare Access, and still runs on Vercel until the switch-over is done. The same `api/` handlers serve both.

---

## Quick start

```bash
npm install
vercel dev          # local dev at http://localhost:3000
vercel --prod       # deploy
```

---

## Environment variables (set in Vercel Dashboard → Settings → Environment Variables)

| Variable | Required | Description |
|---|---|---|
| `SUPABASE_URL` | ✅ | Your Supabase project URL |
| `SUPABASE_ANON_KEY` | ✅ | Supabase anon/public key |
| `SUPABASE_SERVICE_ROLE_KEY` | ✅ | Used by cron jobs and the manual chore reset endpoint |
| `HOMEHUB_TZ` | ✅ | Timezone for cron (e.g. `America/New_York`) |
| `CLOUDFLARE_ACCOUNT_ID` | ✅ | Cloudflare account ID — Dashboard → Workers & Pages → Account ID |
| `CLOUDFLARE_AI_TOKEN` | ✅ | Cloudflare API token with "Workers AI" permission |
| `TOMORROW_KEY` | optional | Tomorrow.io API key (Tier-2 weather enrichment) |
| `VISUAL_CROSSING_KEY` | optional | Visual Crossing key (Tier-2 weather enrichment) |
| `CLOUDINARY_API_KEY` | for Cloudinary photos | Cloudinary Admin API key |
| `CLOUDINARY_API_SECRET` | for Cloudinary photos | Cloudinary Admin API secret |
| `CLOUDINARY_CLOUD_NAME` | optional | Defaults to `divxoofka` |
| `CLOUDINARY_TAG` | optional | Tag to pull photos from, defaults to `homehub` |
| `VAPID_PUBLIC_KEY` | for push alerts | Web-push public key (must match `VAPID_PUBLIC` in `public/assets/notifications.js`) |
| `VAPID_PRIVATE_KEY` | for push alerts | Web-push private key, never commit it |
| `VAPID_SUBJECT` | optional | e.g. `mailto:you@example.com` |
| `CRON_SECRET` | recommended | Any long random string. Vercel Cron sends it automatically; other callers of `/api/cron-chores-reset` get 401 |

> **Secrets live in env vars, not in code.** Generate push keys with
> `npx web-push generate-vapid-keys`. If a key was ever committed to this
> (public) repo, rotate it: it stays readable in git history.

Weather core (Open-Meteo, Weather.gov, RainViewer) is **free with no API key**.

> **Google Photos removed (March 2025):** Google shut down the Library API's
> read/browse access for normal user albums on March 31, 2025. The
> `photoslibrary.readonly` scope and `albums.list` / `mediaItems.search`
> endpoints return 403 for existing user libraries. HomeHub now uses
> **Imgur** (public album, zero config) and **Immich** (local NAS) for
> photo slideshows. Set your preferred source in Settings → Photos.
> The `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, and `GOOGLE_AI_KEY`
> variables are no longer needed and can be removed from Vercel.

---

## Frontend config

Edit `public/config.js` before deploying:

```js
window.HOME_HUB_CONFIG = {
  householdDisplayName: 'Your Family',
  familyMembers: ['...'],
  supabaseUrl:     'https://xxx.supabase.co',
  supabaseAnonKey: 'eyJ...',
  defaultLocation: { name: 'Your City', lat: 00.0, lon: -00.0 },
  // Firebase is for the dog treat tracker — update if you use your own project
  firebase: { ... }
};
```

---

## Database setup

See **`database-setup.md`** for full schema + Supabase SQL to run.

Individual migration files (run in order if starting fresh):

1. `migration-add-chore-columns.sql`
2. `migration-add-grocery-requested-by.sql`
3. `migration-add-household-last-chore-reset.sql`
4. `migration-site-control.sql`
5. `supabase-migration-photo-provider.sql`
6. `migration-security-and-perf-hardening.sql`
7. `migration-household-notes.sql` (family notes board; without it notes stay on each device)

---

## Look and feel

`public/assets/meta.css` is the design system: Meta's product style (flat
neutral surfaces, one blue for actions, system fonts, colour only for state).
Dark is the default; Settings → Display → Theme switches to light or follows the
device.

---

## Architecture

```
Vercel (static + serverless)
├── public/           ← SPA (vanilla JS, Tailwind CDN)
│   ├── index.html
│   ├── config.js     ← edit before deploy
│   └── assets/       ← one JS module per feature
└── api/              ← Vercel serverless functions
    ├── weather-aggregate.js   ← tiered weather fetch
    ├── weather-alerts.js
    ├── weather-ai.js
    ├── weather-ai-summary.js
    ├── health.js
    ├── cloudinary-album.js    ← Cloudinary photos (env credentials)
    ├── immich-album.js
    ├── push-notifications.js  ← subscribe / unsubscribe / send (members only)
    ├── token-refresh.js
    ├── cron-chores-reset.js   ← Vercel Cron, 05:00 UTC daily
    └── chores-reset-my-household.js
```

---

## Weather stack

**Tier 1 — always fetched (free, no key needed)**
- Open-Meteo — current, hourly, daily, 15-min forecast
- Weather.gov — NWS text forecasts + active alerts
- RainViewer — animated radar

**Tier 2 — only if API key is set**
- Tomorrow.io
- Visual Crossing

---

## Cron job

`/api/cron-chores-reset` fires at `0 5 * * *` UTC (see `vercel.json`): midnight
Eastern in winter, 1 AM Eastern in summer. The handler is idempotent: it stamps
`last_chore_reset_date` per household, so a repeat run the same day does nothing.
Set `CRON_SECRET` so only Vercel Cron can trigger it.

---

## Cloudflare Pages

- Project `homehub`, built from this repo. No build command; output directory `public`.
  `functions/api/[[route]].js` serves every `/api/*` handler, so the handlers
  keep their Vercel `(req, res)` shape.
- `wrangler.toml` holds the public settings (Supabase URL, anon key, time zone).
  Set the private ones as Pages secrets (Settings → Variables and Secrets, or
  `wrangler pages secret put NAME --project-name homehub`):
  `SUPABASE_SERVICE_ROLE_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
  `VAPID_SUBJECT`, `CRON_SECRET`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`,
  `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and whichever weather and AI keys
  you use (`TOMORROW_KEY`, `VISUAL_CROSSING_KEY`, `AI_API_KEY` or
  `ANTHROPIC_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_TOKEN`).
- Sign-in on the new domain needs `https://homehub.scotthome.xyz` in Supabase
  (Authentication → URL Configuration → Redirect URLs) and in Firebase
  (Authentication → Settings → Authorized domains).
- Pages has no cron. The daily chore reset stays on Vercel Cron until the
  switch-over adds a small scheduled Worker that calls it with `CRON_SECRET`
  and an Access service token.
- Push notifications use `lib/webpush.js` (Web Crypto, RFC 8291 + VAPID), which
  runs on both Node and Workers.

Local check: `npx wrangler pages dev` serves `public/` and the functions on
port 8788.

---

## Tests

```bash
npm test
```

Runs the API handler, Pages adapter and Web Push tests in `tests/` with Node's
built-in test runner (Node 18+). They mock `fetch`, so no network or Supabase
is needed.

---

## Admin panel

Access by clicking the HomeHub title 7 times. See `docs/admin-panel.md` for full feature docs.

