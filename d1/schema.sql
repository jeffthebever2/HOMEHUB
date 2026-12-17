-- HomeHub on Cloudflare D1. Replaces the Supabase tables on the Pages site.
-- Sign-in is Cloudflare Access: a user is their Access email, and every
-- Access user is a member of the one household.
-- Apply with: wrangler d1 execute homehub-d1 --remote --file d1/schema.sql

CREATE TABLE IF NOT EXISTS households (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  last_chore_reset_date TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS household_members (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id TEXT,
  email TEXT NOT NULL,
  name TEXT,
  role TEXT NOT NULL DEFAULT 'member',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (household_id, email)
);

CREATE TABLE IF NOT EXISTS allowed_emails (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (household_id, email)
);

CREATE TABLE IF NOT EXISTS user_settings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE,
  household_id TEXT REFERENCES households(id) ON DELETE CASCADE,
  location_name TEXT,
  location_lat REAL,
  location_lon REAL,
  standby_timeout_min INTEGER,
  quiet_hours_start TEXT,
  quiet_hours_end TEXT,
  immich_base_url TEXT,
  immich_api_key TEXT,
  immich_album_id TEXT,
  selected_calendars TEXT,               -- JSON array
  photo_provider TEXT,
  google_photos_album_id TEXT,
  google_photos_album_title TEXT,
  imgur_album_id TEXT,
  google_refresh_token TEXT,
  google_token_updated_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS chores (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  category TEXT NOT NULL DEFAULT 'Daily',
  day_of_week INTEGER,
  priority INTEGER NOT NULL DEFAULT 0,
  completed_by_name TEXT,
  completer_email TEXT,
  assigned_to TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS chores_household ON chores (household_id, created_at);

CREATE TABLE IF NOT EXISTS chore_logs (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  chore_id TEXT,
  chore_title TEXT,
  completed_by TEXT,
  notes TEXT,
  completed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS chore_logs_household ON chore_logs (household_id, completed_at);

CREATE TABLE IF NOT EXISTS grocery_items (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  added_by TEXT,
  added_by_name TEXT,
  requested_by TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS grocery_household ON grocery_items (household_id, position);

CREATE TABLE IF NOT EXISTS household_notes (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 500),
  color TEXT NOT NULL DEFAULT 'blue' CHECK (color IN ('blue','green','yellow','red','purple')),
  author TEXT CHECK (author IS NULL OR length(author) <= 80),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS notes_household ON household_notes (household_id, created_at);

CREATE TABLE IF NOT EXISTS site_controls (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  site_name TEXT NOT NULL,
  base_url TEXT,
  maintenance INTEGER NOT NULL DEFAULT 0,
  banner_message TEXT,
  banner_severity TEXT DEFAULT 'info',
  disabled_paths TEXT,
  public_read INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (household_id, site_name)
);

CREATE TABLE IF NOT EXISTS seen_alerts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  alert_id TEXT NOT NULL,
  severity TEXT,
  seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, alert_id)
);

CREATE TABLE IF NOT EXISTS system_logs (
  id TEXT PRIMARY KEY,
  household_id TEXT,
  source TEXT,
  service TEXT,
  status TEXT,
  message TEXT,
  latency_ms INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  household_id TEXT REFERENCES households(id) ON DELETE CASCADE,
  user_id TEXT,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
