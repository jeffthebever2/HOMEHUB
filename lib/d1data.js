// HomeHub's data layer on Cloudflare D1.
//
// The browser keeps its Supabase-style query calls (Hub.sb.from(...).select()...);
// public/assets/cfdb.js turns each one into a small JSON description and posts
// it to /api/db. This file checks it against the real table schema and runs it
// with bound parameters, always limited to the caller's own household (and,
// for per-person tables, to the caller's own rows).

const NOW = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();

// scope: the column that ties a row to the household.
// own:   a column that must equal the caller (their email).
// admin: writes need the admin role.
export const TABLES = {
  households:        { scope: 'id', admin: true, noInsert: true, noDelete: true },
  household_members: { scope: 'household_id', admin: true },
  allowed_emails:    { scope: 'household_id', admin: true },
  user_settings:     { scope: 'household_id', own: 'user_id' },
  chores:            { scope: 'household_id' },
  chore_logs:        { scope: 'household_id' },
  grocery_items:     { scope: 'household_id' },
  household_notes:   { scope: 'household_id' },
  site_controls:     { scope: 'household_id', adminWrite: true },
  system_logs:       { scope: 'household_id', noUpdate: true, noDelete: true },
  seen_alerts:       { own: 'user_id' },
};

const BOOL = {
  grocery_items: ['done'],
  site_controls: ['maintenance', 'public_read'],
};
const JSON_COLS = {
  user_settings: ['selected_calendars'],
};
const OPS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'LIKE', ilike: 'LIKE' };
const IDENT = /^[a-z_][a-z0-9_]*$/;

export class DbError extends Error {
  constructor(message, status = 400, code) { super(message); this.status = status; this.code = code; }
}

const schemaCache = new Map();
async function columnsOf(db, table) {
  if (schemaCache.has(table)) return schemaCache.get(table);
  const { results } = await db.prepare(`PRAGMA table_info(${table})`).all();
  const cols = new Set(results.map((r) => r.name));
  if (!cols.size) throw new DbError(`Unknown table ${table}`, 400, '42P01');
  schemaCache.set(table, cols);
  return cols;
}

/** Make sure the one household exists and the caller is a member. */
export async function ensureMember(db, email, env = {}) {
  email = String(email).toLowerCase();
  let hh = await db.prepare('SELECT id, name FROM households ORDER BY created_at LIMIT 1').first();
  if (!hh) {
    hh = { id: uuid(), name: env.HOUSEHOLD_NAME || 'Home' };
    await db.prepare('INSERT INTO households (id, name) VALUES (?, ?)').bind(hh.id, hh.name).run();
  }
  let m = await db.prepare('SELECT household_id, email, name, role FROM household_members WHERE email = ? LIMIT 1')
    .bind(email).first();
  if (!m) {
    const count = await db.prepare('SELECT COUNT(*) AS n FROM household_members WHERE household_id = ?').bind(hh.id).first();
    const role = Number(count?.n || 0) === 0 ? 'admin' : 'member';
    await db.batch([
      db.prepare('INSERT OR IGNORE INTO household_members (id, household_id, user_id, email, role) VALUES (?, ?, ?, ?, ?)')
        .bind(uuid(), hh.id, email, email, role),
      db.prepare('INSERT OR IGNORE INTO allowed_emails (id, household_id, email) VALUES (?, ?, ?)')
        .bind(uuid(), hh.id, email),
    ]);
    m = { household_id: hh.id, email, name: null, role };
  }
  return { email, user_id: email, household_id: m.household_id, role: m.role, name: m.name, household_name: hh.name };
}

function toDb(table, col, v) {
  if (v === undefined) return null;
  if ((BOOL[table] || []).includes(col)) return v ? 1 : 0;
  if ((JSON_COLS[table] || []).includes(col)) return v == null ? null : JSON.stringify(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  return v;
}
function fromDb(table, row) {
  if (!row) return row;
  for (const c of BOOL[table] || []) if (c in row) row[c] = !!row[c];
  for (const c of JSON_COLS[table] || []) {
    if (typeof row[c] === 'string') { try { row[c] = JSON.parse(row[c]); } catch { /* leave as text */ } }
  }
  return row;
}

function checkCols(cols, names, what) {
  for (const n of names) {
    if (!IDENT.test(n) || !cols.has(n)) throw new DbError(`Unknown ${what} "${n}"`, 400, '42703');
  }
}

function buildWhere(table, cols, filters, me, conf) {
  const parts = [];
  const args = [];
  if (conf.scope) { parts.push(`${conf.scope} = ?`); args.push(me.household_id); }
  if (conf.own) { parts.push(`${conf.own} = ?`); args.push(me.user_id); }
  for (const f of filters || []) {
    const { col, op } = f;
    checkCols(cols, [col], 'column');
    if (op === 'in') {
      const vals = Array.isArray(f.val) ? f.val : [];
      if (!vals.length) { parts.push('0'); continue; }
      if (vals.length > 200) throw new DbError('Too many values in filter');
      parts.push(`${col} IN (${vals.map(() => '?').join(',')})`);
      args.push(...vals.map((v) => toDb(table, col, v)));
    } else if (op === 'is') {
      if (f.val === null) parts.push(`${col} IS NULL`);
      else if (f.val === true || f.val === false) { parts.push(`${col} = ?`); args.push(f.val ? 1 : 0); }
      else throw new DbError('Unsupported "is" value');
    } else if (op === 'not.is' && f.val === null) {
      parts.push(`${col} IS NOT NULL`);
    } else if (OPS[op]) {
      parts.push(op === 'ilike' ? `${col} LIKE ? COLLATE NOCASE` : `${col} ${OPS[op]} ?`);
      args.push(toDb(table, col, f.val));
    } else {
      throw new DbError(`Unsupported filter "${op}"`);
    }
  }
  return { sql: parts.length ? ' WHERE ' + parts.join(' AND ') : '', args };
}

function selectList(cols, columns) {
  const raw = String(columns || '*').trim();
  if (raw === '*' || raw === '') return '*';
  const names = raw.split(',').map((s) => s.trim()).filter(Boolean);
  checkCols(cols, names, 'column');
  return names.join(', ');
}

function cleanRow(table, cols, conf, row, me, { keepId }) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new DbError('Each row must be an object');
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (!cols.has(k)) continue;               // ignore columns this table doesn't have
    if (k === 'id' && !keepId) continue;
    out[k] = toDb(table, k, v);
  }
  if (conf.scope && conf.scope !== 'id') out[conf.scope] = me.household_id;
  if (conf.own) out[conf.own] = me.user_id;
  if (keepId && !out.id && cols.has('id')) out.id = uuid();
  if (cols.has('updated_at') && !('updated_at' in row)) out.updated_at = NOW();
  return out;
}

/** Run one query description from /api/db. Returns { data, count }. */
export async function runQuery(db, me, q) {
  const table = String(q?.table || '');
  const conf = TABLES[table];
  if (!conf) throw new DbError(`Table "${table}" is not available`, 403, '42501');
  const cols = await columnsOf(db, table);
  const action = q.action || 'select';
  const isAdmin = me.role === 'admin';
  if (action !== 'select' && (conf.admin || conf.adminWrite) && !isAdmin) {
    throw new DbError('Only a household admin can change this', 403, '42501');
  }

  let sql; let args = [];
  const ret = action === 'select' || q.returning;
  const retCols = ret ? selectList(cols, q.columns) : null;

  if (action === 'select') {
    const w = buildWhere(table, cols, q.filters, me, conf);
    sql = `SELECT ${retCols} FROM ${table}${w.sql}`; args = w.args;
    const order = (q.order || []).map((o) => { checkCols(cols, [o.col], 'order column'); return `${o.col} ${o.asc === false ? 'DESC' : 'ASC'}`; });
    if (order.length) sql += ' ORDER BY ' + order.join(', ');
    const limit = Math.max(1, Math.min(Number(q.limit) || 1000, 1000));
    sql += ` LIMIT ${limit}`;
  } else if (action === 'insert' || action === 'upsert') {
    if (conf.noInsert) throw new DbError('Rows cannot be added to this table', 403, '42501');
    const rows = (Array.isArray(q.values) ? q.values : [q.values]).slice(0, 200);
    if (!rows.length) throw new DbError('Nothing to insert');
    const target = action === 'upsert'
      ? String(q.onConflict || 'id').split(',').map((s) => s.trim()).filter(Boolean)
      : null;
    if (target) checkCols(cols, target, 'conflict column');
    const keepId = true;
    const clean = rows.map((r) => cleanRow(table, cols, conf, r, me, { keepId }));
    const names = [...new Set(clean.flatMap((r) => Object.keys(r)))];
    const stmts = clean.map((r) => {
      let s = `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`;
      if (target) {
        const upd = Object.keys(r).filter((n) => n !== 'id' && !target.includes(n));
        s += ` ON CONFLICT (${target.join(', ')}) DO ` + (upd.length ? `UPDATE SET ${upd.map((n) => `${n} = excluded.${n}`).join(', ')}` : 'NOTHING');
      }
      if (ret) s += ` RETURNING ${retCols}`;
      return db.prepare(s).bind(...names.map((n) => (n in r ? r[n] : null)));
    });
    const res = await db.batch(stmts);
    const data = ret ? res.flatMap((x) => x.results || []).map((r) => fromDb(table, r)) : null;
    return { data };
  } else if (action === 'update') {
    if (conf.noUpdate) throw new DbError('Rows in this table cannot be changed', 403, '42501');
    const vals = q.values || {};
    const set = Object.entries(vals).filter(([k]) => cols.has(k) && k !== 'id' && k !== conf.scope && k !== conf.own);
    if (cols.has('updated_at') && !('updated_at' in vals)) set.push(['updated_at', NOW()]);
    if (!set.length) throw new DbError('Nothing to update');
    const w = buildWhere(table, cols, q.filters, me, conf);
    sql = `UPDATE ${table} SET ${set.map(([k]) => `${k} = ?`).join(', ')}${w.sql}`;
    args = [...set.map(([k, v]) => toDb(table, k, v)), ...w.args];
    if (ret) sql += ` RETURNING ${retCols}`;
  } else if (action === 'delete') {
    if (conf.noDelete) throw new DbError('Rows in this table cannot be removed', 403, '42501');
    const w = buildWhere(table, cols, q.filters, me, conf);
    sql = `DELETE FROM ${table}${w.sql}`; args = w.args;
    if (ret) sql += ` RETURNING ${retCols}`;
  } else {
    throw new DbError(`Unknown action "${action}"`);
  }

  const stmt = db.prepare(sql).bind(...args);
  if (ret) {
    const { results } = await stmt.all();
    return { data: (results || []).map((r) => fromDb(table, r)) };
  }
  await stmt.run();
  return { data: null };
}

/** The two Postgres functions the app called through supabase.rpc(). */
export async function runRpc(db, me, name, args = {}) {
  if (name === 'get_household_members') {
    const { results } = await db.prepare(
      'SELECT user_id, email, name, role FROM household_members WHERE household_id = ? ORDER BY created_at'
    ).bind(me.household_id).all();
    return results || [];
  }
  if (name === 'get_chore_leaderboard') {
    const days = Math.max(1, Math.min(Number(args.p_days) || 7, 366));
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const { results } = await db.prepare(
      `SELECT CASE WHEN notes LIKE 'Completed by %' THEN substr(notes, 14) ELSE COALESCE(completed_by, 'Someone') END AS name,
              COUNT(*) AS count
         FROM chore_logs WHERE household_id = ? AND completed_at >= ?
        GROUP BY 1 ORDER BY count DESC`
    ).bind(me.household_id, since).all();
    return results || [];
  }
  throw new DbError(`Unknown function ${name}`, 404, '42883');
}

/** Today's date, weekday number and weekday name in the household's time zone. */
export function localDay(tz = 'America/New_York', now = new Date()) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now);
  const short = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(now);
  const dow = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[short] ?? now.getDay();
  const dayName = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][dow];
  return { today, dow, dayName };
}

/** Daily chore reset for one household: today's chores (Daily, or this
 *  weekday's) go back to pending. Runs at most once a day unless forced. */
export async function resetChores(db, householdId, { today, dow, dayName }, force = false) {
  const hh = await db.prepare('SELECT last_chore_reset_date FROM households WHERE id = ?').bind(householdId).first();
  if (!force && hh?.last_chore_reset_date === today) return { reset: 0, skipped: true };
  const r = await db.prepare(
    `UPDATE chores SET status = 'pending', completed_by_name = NULL, completer_email = NULL, updated_at = ?
      WHERE household_id = ? AND status <> 'pending'
        AND (category = 'Daily' OR day_of_week = ? OR category LIKE ?)`
  ).bind(NOW(), householdId, dow, `${dayName}%`).run();
  await db.prepare('UPDATE households SET last_chore_reset_date = ? WHERE id = ?').bind(today, householdId).run();
  return { reset: r.meta?.changes ?? 0, skipped: false };
}
