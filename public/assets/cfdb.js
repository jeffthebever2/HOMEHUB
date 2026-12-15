// cfdb.js — HomeHub on Cloudflare: Cloudflare Access is the login and D1 is
// the database. On the Cloudflare site this replaces the Supabase client with
// a small stand-in that speaks the same query style (from().select().eq()...)
// but sends each query to /api/db, so the rest of the app is unchanged.
// The old Vercel site keeps using real Supabase.
(function () {
  const CFG = (window.HOME_HUB_CONFIG = window.HOME_HUB_CONFIG || {});
  const host = location.hostname;
  let override = null;
  try { override = localStorage.getItem('hub.backend'); } catch (_) { /* storage blocked */ }
  const onCloudflare = /(^|\.)scotthome\.xyz$/.test(host) || /\.pages\.dev$/.test(host);
  CFG.backend = override || CFG.backend || (onCloudflare ? 'd1' : 'supabase');
  if (CFG.backend !== 'd1') return;

  const api = (path, body) => fetch((CFG.apiBase || '') + path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  async function call(path, body) {
    let r;
    try { r = await api(path, body); } catch (e) { return { data: null, error: { message: 'Network error: ' + e.message } }; }
    let j = null;
    try { j = await r.json(); } catch (_) { /* not JSON */ }
    if (!r.ok) {
      const err = j?.error;
      return { data: null, error: typeof err === 'object' && err ? err : { message: String(err || `HTTP ${r.status}`) }, status: r.status };
    }
    return { data: j?.data ?? null, error: null, status: r.status };
  }

  // ── Query builder (the subset of supabase-js that HomeHub uses) ──────────
  class Query {
    constructor(table) { this.q = { table, action: 'select', columns: '*', filters: [], order: [] }; this._single = null; }
    select(columns) {
      if (this.q.action === 'select') this.q.columns = columns || '*';
      else { this.q.returning = true; this.q.columns = columns || '*'; }
      return this;
    }
    insert(values) { this.q.action = 'insert'; this.q.values = values; return this; }
    upsert(values, opts) { this.q.action = 'upsert'; this.q.values = values; this.q.onConflict = opts?.onConflict || 'id'; return this; }
    update(values) { this.q.action = 'update'; this.q.values = values; return this; }
    delete() { this.q.action = 'delete'; return this; }
    _f(col, op, val) { this.q.filters.push({ col, op, val }); return this; }
    eq(c, v) { return this._f(c, 'eq', v); }
    neq(c, v) { return this._f(c, 'neq', v); }
    gt(c, v) { return this._f(c, 'gt', v); }
    gte(c, v) { return this._f(c, 'gte', v); }
    lt(c, v) { return this._f(c, 'lt', v); }
    lte(c, v) { return this._f(c, 'lte', v); }
    like(c, v) { return this._f(c, 'like', v); }
    ilike(c, v) { return this._f(c, 'ilike', v); }
    in(c, v) { return this._f(c, 'in', v); }
    is(c, v) { return this._f(c, 'is', v); }
    not(c, op, v) { return this._f(c, 'not.' + op, v); }
    filter(c, op, v) { return this._f(c, op, v); }
    match(obj) { Object.entries(obj || {}).forEach(([c, v]) => this.eq(c, v)); return this; }
    order(col, opts) { this.q.order.push({ col, asc: opts?.ascending !== false }); return this; }
    limit(n) { this.q.limit = n; return this; }
    range(from, to) { this.q.limit = to - from + 1; return this; }
    single() { this._single = 'single'; if (this.q.action !== 'select') this.q.returning = true; return this; }
    maybeSingle() { this._single = 'maybe'; if (this.q.action !== 'select') this.q.returning = true; return this; }
    async _run() {
      const res = await call('/api/db', this.q);
      if (res.error) return { data: null, error: res.error, count: null };
      let data = res.data;
      if (this._single) {
        const rows = Array.isArray(data) ? data : (data == null ? [] : [data]);
        if (rows.length > 1) return { data: null, error: { message: 'More than one row returned', code: 'PGRST116' } };
        if (!rows.length) {
          return this._single === 'single'
            ? { data: null, error: { message: 'No rows returned', code: 'PGRST116' } }
            : { data: null, error: null };
        }
        data = rows[0];
      }
      return { data, error: null, count: Array.isArray(data) ? data.length : null };
    }
    then(ok, fail) { return this._run().then(ok, fail); }
    catch(fail) { return this._run().catch(fail); }
  }

  // ── Who is signed in (Cloudflare Access) ─────────────────────────────────
  let mePromise = null;
  async function fetchMe() {
    let r;
    try { r = await api('/api/me'); } catch (_) { return null; }
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    if (!j?.user?.email) return null;
    const user = {
      id: j.user.id, email: j.user.email, aud: 'authenticated', app_metadata: { provider: 'cloudflare-access' },
      user_metadata: { full_name: j.user.name || null, name: j.user.name || null, email: j.user.email },
    };
    CFG._household = { id: j.household_id, role: j.role, name: j.household_name };
    return { user, access_token: 'cf-access', token_type: 'bearer', expires_at: Math.floor(Date.now() / 1000) + 86400 * 365 };
  }
  function session() {
    if (!mePromise) mePromise = fetchMe().then((s) => { if (!s) mePromise = null; return s; });
    return mePromise;
  }

  const listeners = new Set();
  const auth = {
    async getSession() { return { data: { session: await session() }, error: null }; },
    async getUser() { const s = await session(); return { data: { user: s?.user || null }, error: null }; },
    async refreshSession() { return { data: { session: await session() }, error: null }; },
    startAutoRefresh() {}, stopAutoRefresh() {},
    onAuthStateChange(cb) {
      listeners.add(cb);
      session().then((s) => { try { cb('INITIAL_SESSION', s); } catch (e) { console.error(e); } });
      return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } };
    },
    async signInWithOAuth() { location.reload(); return { data: null, error: null }; },
    async signOut() { location.href = '/cdn-cgi/access/logout'; return { error: null }; },
  };

  // Live updates: D1 has no push channel, so poll the callback's table.
  function channel() {
    const subs = [];
    let timer = null;
    const ch = {
      on(_type, _filter, cb) { if (typeof cb === 'function') subs.push(cb); return ch; },
      subscribe(statusCb) {
        clearInterval(timer);
        timer = setInterval(() => { if (!document.hidden) subs.forEach((cb) => { try { cb({ eventType: 'POLL' }); } catch (_) {} }); }, 20000);
        if (typeof statusCb === 'function') setTimeout(() => statusCb('SUBSCRIBED'), 0);
        return ch;
      },
      unsubscribe() { clearInterval(timer); return Promise.resolve('ok'); },
      _stop() { clearInterval(timer); },
    };
    return ch;
  }

  const client = {
    from: (table) => new Query(table),
    rpc: (name, args) => ({ then: (ok, fail) => call('/api/rpc', { name, args }).then(({ data, error }) => ({ data, error })).then(ok, fail) }),
    channel,
    removeChannel: (ch) => { ch?._stop?.(); return Promise.resolve('ok'); },
    auth,
  };

  window.supabase = { createClient: () => client };

  // Send browser errors to HomeHub's own log in D1 (system_logs), so a blank
  // or broken screen on a phone can be looked into. At most 8 per page load.
  let reported = 0;
  window.HubReportError = function (where, err) {
    if (reported >= 8) return;
    reported++;
    const msg = String((err && (err.stack || err.message)) || err || 'unknown').slice(0, 900);
    const ua = (navigator.userAgent || '').slice(0, 160);
    client.from('system_logs').insert({
      source: 'browser', service: String(where || 'error').slice(0, 60), status: 'error',
      message: msg + ' | ' + location.hash + ' | ' + ua,
    }).then(() => {}, () => {});
  };
  window.addEventListener('error', (e) => window.HubReportError('window', e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => window.HubReportError('promise', e.reason));
  window.HubCloudflare = {
    client,
    /** Called at the end of supabase.js to swap in the Access-based login. */
    patchAuth(Hub) {
      const a = Hub.auth;
      a.signInGoogle = async () => { location.reload(); };
      a.signOut = async () => {
        try { localStorage.removeItem('hub_google_token'); localStorage.removeItem('hub_google_token_exp'); } catch (_) {}
        location.href = '/cdn-cgi/access/logout';
      };
      // Calendar sign-in comes later; until then there is no Google token.
      a.getGoogleAccessToken = async () => null;
      a._saveGoogleRefreshToken = async () => {};
      a._fetchGoogleTokenFromServer = async () => null;
      a.checkAccess = async (user) => {
        await session();
        const hh = CFG._household;
        if (!hh?.id || !user?.email) return false;
        Hub.state.household_id = hh.id;
        Hub.state.userRole = hh.role;
        return true;
      };
    },
  };
})();
