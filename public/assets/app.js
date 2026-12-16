// ============================================================
// assets/app.js — Main application init & orchestration (v5)
//
// v5 changes:
//  - Immediate session check at boot (no waiting 3s for existing sessions)
//  - OAuth code= in URL → never show login from fallback timers
//  - _callChoreResetEndpoint → calls secure /api/chores-reset-my-household
//  - Admin FAB NOT shown globally; only Settings page has admin button
//  - Photo provider settings saved/loaded
// ============================================================
window.Hub = window.Hub || {};

// PWA install event — captured globally, UI lives ONLY in Admin Panel
window.Hub = window.Hub || {};
Hub.pwa = { bipEvent: null, installed: false };

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  Hub.pwa.bipEvent = e;
  console.log('[PWA] beforeinstallprompt captured');
  window.dispatchEvent(new Event('homehub:pwa-available'));
  // If admin panel is currently open, re-render the install card
  if (Hub.router?.current === 'admin') {
    Hub.control?.load?.();
  }
});

window.addEventListener('appinstalled', () => {
  console.log('[PWA] App installed');
  Hub.pwa.installed = true;
  Hub.pwa.bipEvent  = null;
  Hub.ui?.toast?.('HomeHub installed on this device ✅', 'success');
  if (Hub.router?.current === 'admin') Hub.control?.load?.();
});

const APP_CONFIG = {
  VERSION: '2.1.0',
  SECRET_CLICK_COUNT: 7,
  SECRET_KEY_TIMEOUT_MS: 1500,
  IDLE_DEBOUNCE_MS: 100
};

Hub.state = {
  user: null,
  household_id: null,
  userRole: null,
  settings: {}
};

Hub.app = {
  _idleTimer: null,
  _idleListenersBound: false,   // prevents stacking listeners on re-login
  _loggedIn: false,
  _pageLoadedAt: {},          // { pageName: timestamp } — staleness guard
  _STALE_MS: 3 * 60 * 1000,  // 3 min — re-fetch if page data is older than this
  _authHandled: false,
  _loginInProgress: false,
  _lastPage: null,

  async init() {
    console.log('[App] init() v' + APP_CONFIG.VERSION);
    this._bindUI();
    Hub.router.init();
    Hub.treats.init();
    Hub.player?.init?.();
    Hub.radio?.init?.();
    Hub.music?.init?.();
    Hub.control?.init?.();
    Hub.grocery?.init?.();
    Hub.ui?.loadTouchscreenMode?.();
    this._initAdminGesture();

    // Start keepalive AFTER all modules are loaded (was incorrectly auto-started
    // at supabase.js script load in v5, before Hub.app existed)
    Hub._startKeepAlive?.();

    // ── DEV BYPASS ─────────────────────────────────────────
    if (window.location.hash === '#letmein') {
      const isDev = ['localhost','127.0.0.1'].includes(window.location.hostname)
                  || window.location.hostname.includes('preview')
                  || window.location.hostname.includes('.vercel.app');
      if (!isDev) {
        alert('Debug mode is disabled in production');
        window.location.hash = '';
        return;
      }
      console.log('[Auth] ⚠️ BYPASS MODE');
      this._loggedIn   = true;
      this._authHandled = true;
      Hub.state.user         = { id: 'test', email: 'bypass@test' };
      Hub.state.household_id = 'd49c4c5b-1ffd-42db-9b3e-bec70545bf87';
      Hub.state.userRole     = 'admin';
      Hub.state.settings     = {};
      document.getElementById('loadingScreen').style.display = 'none';
      document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
      document.getElementById('dashboardPage').classList.add('active');
      return;
    }

    // ── STEP 1: If OAuth code= is in URL, show "Finishing sign-in…"
    //    and wait longer — do NOT flash login from fallback timers.
    const oauthInProgress = window.location.search.includes('code=')
                         || window.location.hash.includes('access_token');
    if (oauthInProgress) {
      const loadingMsg = document.getElementById('loadingText');
      if (loadingMsg) loadingMsg.textContent = 'Finishing sign-in…';
      console.log('[Auth] OAuth exchange in progress — suppressing fast fallbacks');
    }

    // ── STEP 2: Immediately try existing session BEFORE any timers.
    //    This is the primary path for page refreshes + kiosk use.
    //    IMPORTANT: Do NOT return here — auth listener + idle timer must still start.
    let immediateLoginDone = false;
    if (!oauthInProgress) {
      try {
        const existingSession = await Hub.auth.getSession();
        if (existingSession?.user) {
          console.log('[Auth] ✓ Immediate session found:', existingSession.user.email);
          // Capture provider_refresh_token if present on the existing session
          if (existingSession.provider_refresh_token && existingSession.user?.id) {
            Hub.auth._saveGoogleRefreshToken(existingSession.user.id, existingSession.provider_refresh_token).catch(() => {});
          }
          await this._onLogin(existingSession.user);
          immediateLoginDone = true;
          // Fall through to register auth listener + idle timer
        }
      } catch (e) {
        console.warn('[Auth] Immediate session check error:', e.message);
      }
    }

    // ── STEP 3: Auth state change listener (primary for OAuth return)
    // ALWAYS registered — even after immediate login — so TOKEN_REFRESHED,
    // SIGNED_OUT, and TOKEN_REFRESH_FAILED are handled during the session lifetime.
    Hub.auth.onAuthChange(async (event, session) => {
      console.log('[Auth] Event:', event, session?.user?.email || 'none', 'loggedIn:', this._loggedIn);

      if (this._loggedIn && event !== 'SIGNED_OUT') {
        // Already logged in — suppress login screen flashing
        const loginScreen = document.getElementById('loginScreen');
        if (loginScreen?.classList.contains('active')) {
          loginScreen.classList.remove('active');
        }
        return;
      }

      if (event === 'SIGNED_OUT') {
        if (this._loginInProgress) return;

        // ⚠️ NEVER automatically sign out unless explicitSignOut is true!
        if (!Hub.auth?._explicitSignOut) {
          console.log('[Auth] SIGNED_OUT event received but explicit sign out is false. Ignoring event to prevent automatic signout.');
          return;
        }

        // First check: session might still exist despite SIGNED_OUT event
        try {
          const s = await Hub.auth.getSession();
          if (s?.user) return; // still have session — ignore spurious event
        } catch (e) {
          // Error checking session = transient issue, don't logout
          console.warn('[Auth] SIGNED_OUT recheck error — ignoring:', e.message);
          return;
        }
        // Grace period: wait and recheck to avoid race conditions
        // (background→foreground transitions, token refresh timing)
        await new Promise(r => setTimeout(r, 3000));
        try {
          const s2 = await Hub.auth.getSession();
          if (s2?.user) {
            console.log('[Auth] SIGNED_OUT: session restored after grace period — ignoring');
            return;
          }
        } catch (e) {
          console.warn('[Auth] SIGNED_OUT grace recheck error — keeping session:', e.message);
          return;
        }
        // Confirmed: truly signed out
        this._loggedIn        = false;
        this._authHandled     = true;
        this._loginInProgress = false;
        Hub.state.user        = null;
        Hub.router.showScreen('login');
        return;
      }

      if (event === 'SIGNED_IN') {
        console.log('[Auth] Ignoring SIGNED_IN (waiting for INITIAL_SESSION)');
        return;
      }

      if (event === 'TOKEN_REFRESH_FAILED') {
        console.warn('[Auth] TOKEN_REFRESH_FAILED — keeping session, will retry');
        try { Hub.ui.toast('Session refresh failed (network?). Keeping you signed in…', 'error'); } catch {}
        return;
      }

      if ((event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') && session?.user) {
        if (this._loggedIn) return;
        this._authHandled = true;
        await this._onLogin(session.user);
        return;
      }

      if (event === 'INITIAL_SESSION' && !session) {
        this._authHandled = true;
        if (!immediateLoginDone) {
          Hub.router.showScreen('login');
        }
      }
    });

    // ── STEP 4: Fallback timers — ONLY if not already logged in and not in OAuth flow
    if (!oauthInProgress && !immediateLoginDone) {
      // 4s fallback: try getSession one more time
      setTimeout(async () => {
        if (this._loggedIn || this._authHandled || this._loginInProgress) return;
        console.log('[Auth] 4s fallback — getSession()');
        try {
          const session = await Hub.auth.getSession();
          if (session?.user && !this._loggedIn) {
            await this._onLogin(session.user);
          } else if (!this._loggedIn) {
            Hub.router.showScreen('login');
          }
        } catch (e) {
          if (!this._loggedIn) Hub.router.showScreen('login');
        }
      }, 4000);

      // 10s absolute safety net
      setTimeout(() => {
        if (this._loggedIn || this._authHandled || this._loginInProgress) return;
        const el = document.getElementById('loadingScreen');
        if (el && el.style.display !== 'none') {
          console.warn('[Auth] 10s HARD fallback → login');
          Hub.router.showScreen('login');
        }
      }, 10000);
    } else if (oauthInProgress) {
      // OAuth in progress: 30s safety net only (enough for slow connections)
      setTimeout(() => {
        if (this._loggedIn) return;
        const el = document.getElementById('loadingScreen');
        if (el && el.style.display !== 'none') {
          console.warn('[Auth] 30s OAuth safety net → login');
          Hub.router.showScreen('login');
        }
      }, 30000);
    }

    this._startIdleTimer();
  },

  async _onLogin(user) {
    if (this._loginInProgress || this._loggedIn) {
      console.log('[Auth] Login already in progress or completed, skip');
      return;
    }
    this._loginInProgress = true;

    try {
      console.log('[Auth] _onLogin:', user.email);
      if (this._loggedIn) return;

      const allowed = await Hub.auth.checkAccess(user);
      if (this._loggedIn) return;

      if (!allowed) {
        Hub.utils.$('deniedEmail').textContent = user.email;
        Hub.router.showScreen('accessDenied');
        return;
      }

      this._loggedIn   = true;
      Hub.state.user   = user;

      // Reset explicit signout flag upon successful login
      if (Hub.auth) Hub.auth._explicitSignOut = false;

      try {
        const s = await Hub.db.loadSettings(user.id);
        Hub.state.settings = s || {};
        if (s?.selected_calendars) Hub.calendar?.clearCache?.();
      } catch (e) {
        console.warn('[Auth] Settings load failed:', e.message);
        Hub.state.settings = {};
      }

      // Load member names from DB so the whole app can reference them
      // without depending solely on config.js familyMembers array
      try {
        const members = await Hub.db.loadMemberNames(Hub.state.household_id);
        Hub.state.members = members; // [{name, email, role}]
        // Keep config.js familyMembers in sync with DB names so old call sites still work
        // Only replace the family list when the database actually has names;
        // members saved without a name used to leave the chore picker empty.
        const named = members.map(m => m.name).filter(Boolean);
        if (named.length && window.HOME_HUB_CONFIG) {
          window.HOME_HUB_CONFIG.familyMembers = named;
        }
      } catch (e) {
        console.warn('[Auth] Member names load failed:', e.message);
      }

      this._showApp();
    } catch (e) {
      console.error('[Auth] _onLogin error:', e);
      this._loggedIn = false;
      Hub.router.showScreen('login');
    } finally {
      this._loginInProgress = false;
    }
  },

  _showApp() {
    // Clear page-load timestamps so first navigation after login always loads fresh
    this._pageLoadedAt = {};

    const loadingScreen = document.getElementById('loadingScreen');
    if (loadingScreen) loadingScreen.style.display = 'none';

    // Show bottom navigation now that user is authenticated
    document.body.classList.add('show-nav');

    document.querySelectorAll('.page').forEach(p => {
      p.classList.remove('active');
      p.style.display = 'none';
    });

    if (window.location.search.includes('code=')) {
      const cleanUrl = window.location.origin + window.location.pathname + window.location.hash;
      window.history.replaceState({}, document.title, cleanUrl);
    }

    const hash = window.location.hash.replace('#/', '').replace('#', '');
    const page = Hub.router.VALID_PAGES.includes(hash) ? hash : 'dashboard';
    const el   = Hub.utils.$(page + 'Page');

    if (el) {
      el.classList.add('active');
      el.style.display = 'block';
    } else {
      const dashboard = document.getElementById('dashboardPage');
      dashboard.classList.add('active');
      dashboard.style.display = 'block';
    }

    Hub.router.current = page;
    this.onPageEnter(page);

    // Trigger chore reset check in background (never blocks login)
    setTimeout(() => this._callChoreResetEndpoint().catch(() => {}), 2000);

    // Init push notifications if permission already granted
    setTimeout(() => Hub.notifications?.init?.().catch(() => {}), 3000);
  },

  /** Called by router BEFORE switching away from a page */
  onPageLeave(page) {
    // Close any pop-up sheet so it can't sit over the next page (or standby).
    document.querySelectorAll('.modal-overlay:not(.hidden)').forEach(m => {
      if (m.id === 'noteComposer' || m.dataset.closeOnNav !== 'false') m.classList.add('hidden');
    });
    switch (page) {
      case 'admin':   Hub.control?.onLeave?.();        break;
      case 'standby': Hub.standby?.onLeave?.();        break;
      case 'grocery': Hub.grocery?.onLeave?.();        break;
      case 'radio':   Hub.radio?.onLeave?.();          break;
      case 'music':   Hub.music?.onLeave?.();          break;
      case 'weather': Hub.weather?.onLeave?.();        break;
      case 'control': Hub.siteControl?.onLeave?.();    break;
      case 'treats':  Hub.treats?.cleanup?.();          break;
    }
  },

  onPageEnter(page) {
    this._lastPage = page;
    this._resetIdleTimer();
    if (page !== 'weather' && Hub.weather) Hub.weather.stopRadarAnimation?.();

    // ── Admin gate ─────────────────────────────────────────
    if (page === 'admin' && Hub.state.userRole !== 'admin') {
      Hub.ui?.toast?.('Admin access only', 'error');
      Hub.router.go('settings');
      return;
    }

    switch (page) {
      case 'dashboard': this._loadDashboard(); break;
      case 'weather':   this._loadWeatherPage(); break;
      case 'chores': {
        const now = Date.now();
        const last = this._pageLoadedAt['chores'] || 0;
        if ((now - last) >= this._STALE_MS) {
          this._pageLoadedAt['chores'] = now;
          Hub.chores.load();
        }
        break;
      }
      case 'treats':    Hub.treats.loadDogs(); break;
      case 'standby':   Hub.standby.start(); break;
      case 'radio':     Hub.radio?.onEnter?.(); break;
      case 'music':     Hub.music?.onEnter?.(); break;
      case 'settings':  this._loadSettingsForm(); break;
      case 'status':    this._loadStatusPage(); break;
      case 'control':   Hub.siteControl?.load?.(); break;
      case 'admin':     Hub.control?.load?.(); break;
      case 'grocery':   Hub.grocery?.onEnter?.(); break;
      case 'tools':     Hub.tools?.render?.(); break;
    }
  },

  async _loadDashboard(forceRefresh = false) {
    // Staleness guard: skip full reload if recently loaded (unless forced)
    const now = Date.now();
    const lastLoad = this._pageLoadedAt['dashboard'] || 0;
    if (!forceRefresh && (now - lastLoad) < this._STALE_MS) {
      console.log('[Dashboard] Skipping reload — loaded', Math.round((now - lastLoad)/1000), 's ago');
      return;
    }
    this._pageLoadedAt['dashboard'] = now;
    Hub.ui.updateDashboardDate();
    Hub.ui.updateDashboardGreeting();
    Hub.chores?.renderDashboard?.().catch(e => console.warn('[Dashboard] Chores:', e));
    this._loadDashboardWeather();
    Hub.calendar?.renderDashboard?.().catch(() => {});
    Hub.treats?.renderDashboardWidget?.().catch(() => {});
    Hub.tools?.renderDashboard?.();
    Hub.photos?.renderDashboardWidget?.().catch(() => {});
    Hub.player?.updateUI?.();
    this._loadChoreLeaderboard().catch(() => {});
  },

  async _loadDashboardWeather() {
    try {
      await Hub.weather.renderDashboard();
      // fetchAlerts() already filters out expired alerts client-side
      const alerts = await Hub.weather.fetchAlerts();
      if (alerts.length > 0) {
        // Use the unified AI-summarized banner instead of the old ticker
        Hub.weather._renderAlertBanner(alerts);
        // Show popup for highest-severity unacknowledged alert
        Hub.ui.showAlertPopup(alerts).catch(() => {});
        // Push notify for Severe/Extreme alerts
        const severeAlerts = alerts.filter(a => ['Extreme','Severe'].includes(a.severity));
        if (severeAlerts.length) Hub.notifications?.notifyAlert?.(severeAlerts[0]).catch(() => {});
      } else {
        Hub.ui.hideBanner();
      }
    } catch (e) { console.error('Dashboard weather error:', e); }
  },

  async _loadWeatherPage(forceRefresh = false) {
    const now = Date.now();
    const lastLoad = this._pageLoadedAt['weather'] || 0;
    if (!forceRefresh && (now - lastLoad) < this._STALE_MS) {
      console.log('[Weather] Skipping reload — loaded', Math.round((now - lastLoad)/1000), 's ago');
      return;
    }
    this._pageLoadedAt['weather'] = now;
    try {
      await Hub.weather.renderWeatherPage();
    } catch (e) {
      const el = Hub.utils.$('weatherContent');
      if (el) el.innerHTML = '<p class="text-yellow-400">Error loading weather data.</p>';
    }
  },

  async _loadStatusPage() {
    const el = Hub.utils.$('statusContent');
    if (!el) return;
    el.innerHTML = '<p class="text-gray-400">Checking services…</p>';
    const base = Hub.utils.apiBase();
    const checks = [
      { name: 'Supabase', key: 'supabase' }, { name: 'Weather', key: 'weather' },
      { name: 'AI Summary', key: 'ai' },     { name: 'Immich', key: 'immich' }
    ];
    try {
      const resp = await fetch(`${base}/api/health`);
      const data = resp.ok ? await resp.json() : {};
      const svcData = data.services || data;
      el.innerHTML = '<div class="space-y-4">' + checks.map(c => {
        const svc = svcData[c.key]; const ok = svc?.status === 'ok';
        return `<div class="card flex items-center justify-between"><div class="flex items-center gap-3"><span class="status-dot ${ok?'green':'red'}"></span><span class="font-medium">${Hub.utils.esc(c.name)}</span></div><div class="text-right"><span class="text-sm ${ok?'text-green-400':'text-red-400'}">${ok?'OK':svc?.error||'Error'}</span>${svc?.latency_ms?`<span class="text-xs text-gray-500 ml-2">${svc.latency_ms}ms</span>`:''}</div></div>`;
      }).join('') + '</div>' + `<p class="text-xs text-gray-500 mt-4">Last checked: ${new Date().toLocaleTimeString()}</p>`;
    } catch (e) { el.innerHTML = '<div class="card"><p class="text-red-400">Unable to reach health endpoint</p></div>'; }
  },

  /** Values the Settings page shows. The Astryx Settings page (ui/) reads this. */
  settingsValues() {
    const s   = Hub.state.settings || {};
    const cfg = window.HOME_HUB_CONFIG || {};
    return {
      location_name:       s.location_name || cfg.defaultLocation?.name || '',
      location_lat:        s.location_lat  ?? cfg.defaultLocation?.lat ?? '',
      location_lon:        s.location_lon  ?? cfg.defaultLocation?.lon ?? '',
      standby_timeout_min: s.standby_timeout_min || 10,
      quiet_hours_start:   s.quiet_hours_start || '22:00',
      quiet_hours_end:     s.quiet_hours_end   || '07:00',
      selected_calendars:  s.selected_calendars || ['primary'],
      isAdmin:             Hub.state.userRole === 'admin',
    };
  },

  _loadSettingsForm() {
    // The Astryx Settings page loads its own values when it is mounted.
    if (document.documentElement.classList.contains('has-astryx-settings')) {
      window.dispatchEvent(new CustomEvent('hub:settings-open'));
      return;
    }
    const s   = Hub.state.settings || {};
    const cfg = window.HOME_HUB_CONFIG || {};
    Hub.utils.$('settingLocationName').value  = s.location_name     || cfg.defaultLocation?.name || '';
    Hub.utils.$('settingLat').value           = s.location_lat      || cfg.defaultLocation?.lat  || '';
    Hub.utils.$('settingLon').value           = s.location_lon      || cfg.defaultLocation?.lon  || '';
    // Immich fields were removed from the Photos settings section.
    // Values are preserved in DB state untouched; no inputs to populate.
    Hub.utils.$('settingIdleTimeout').value   = s.standby_timeout_min || 10;
    Hub.utils.$('settingQuietStart').value    = s.quiet_hours_start || '22:00';
    Hub.utils.$('settingQuietEnd').value      = s.quiet_hours_end   || '07:00';

    // Sync idle timeout range slider display
    const idleRange = document.getElementById('settingIdleTimeout');
    const idleVal   = document.getElementById('idleTimeoutVal');
    if (idleRange && idleVal) {
      idleRange.value    = s.standby_timeout_min || 10;
      idleVal.textContent = idleRange.value + 'm';
      // Guard: only bind once (prevents listener stacking on repeated page visits)
      if (!idleRange._hubBound) {
        idleRange._hubBound = true;
        idleRange.addEventListener('input', () => { idleVal.textContent = idleRange.value + 'm'; });
      }
    }

    // Refresh push notification status display
    Hub.notifications?.refreshSettingsUI?.().catch(() => {});

    // Photo sources are hardcoded in config.js (Cloudflare R2 + Imgur) —
    // no UI to load or sync here anymore.


    this._loadCalendarSelection();

    // Gate admin button by role
    const adminBtnEl = document.getElementById('settingsAdminBtn');
    if (adminBtnEl) {
      if (Hub.state.userRole === 'admin') {
        adminBtnEl.innerHTML = `<button onclick="Hub.router.go('admin')"
          class="btn btn-primary px-6 py-3 text-base font-bold" style="background:var(--negative);">
          Open Admin →
        </button>`;
      } else {
        adminBtnEl.innerHTML = `<span class="text-gray-500 text-sm italic">Admin only</span>`;
      }
    }
  },

  _updatePhotoProviderUI() { /* deprecated — photo sources are now hardcoded in config.js */ },

  async _loadCalendarSelection() {
    const container = Hub.utils.$('calendarCheckboxes');
    if (!container) return;
    container.innerHTML = '<p class="text-gray-400 text-sm">Click "Load My Calendars" to select which calendars to display</p>';
  },

  async _fetchAndDisplayCalendars() {
    const container = Hub.utils.$('calendarCheckboxes');
    const btn       = Hub.utils.$('btnLoadCalendars');
    if (!container) return;

    btn.disabled = true;
    btn.textContent = 'Loading…';
    container.innerHTML = '<p class="text-gray-400 text-sm animate-pulse">Fetching your calendars…</p>';

    const calendars = await Hub.calendar.getCalendarList();
    btn.disabled = false;
    btn.textContent = 'Reload Calendars';

    if (calendars.error) {
      container.innerHTML = `<div class="text-red-400 text-sm"><p class="font-semibold">⚠️ Error: ${Hub.utils.esc(calendars.error)}</p><button onclick="Hub.auth.signInGoogle()" class="btn btn-secondary mt-2 text-xs">Reconnect Google</button></div>`;
      Hub.ui.toast('Failed to load calendars', 'error');
      return;
    }

    if (!calendars?.length) {
      container.innerHTML = '<p class="text-gray-400 text-sm">No calendars found. Try signing out and back in.</p>';
      return;
    }

    const saved = Hub.state?.settings?.selected_calendars || ['primary'];
    container.innerHTML = calendars.map(cal => {
      const colorStyle = cal.backgroundColor ? `background:${cal.backgroundColor}` : 'background:var(--accent)';
      return `<label class="flex items-center gap-3 p-2 rounded hover:bg-gray-700 cursor-pointer">
        <input type="checkbox" class="calendar-checkbox w-4 h-4" data-calendar-id="${Hub.utils.esc(cal.id)}" ${saved.includes(cal.id)?'checked':''}>
        <div class="w-3 h-3 rounded-full flex-shrink-0" style="${colorStyle}"></div>
        <div class="flex-1 min-w-0"><p class="font-medium text-sm truncate">${Hub.utils.esc(cal.summary||'Untitled')}</p></div>
      </label>`;
    }).join('');
    Hub.ui.toast(`Loaded ${calendars.length} calendars`, 'success');
  },

  async _saveSettings() {
    const selectedCalendars = [];
    document.querySelectorAll('.calendar-checkbox:checked').forEach(cb => selectedCalendars.push(cb.dataset.calendarId));
    return this.saveSettingsValues({
      location_name:       Hub.utils.$('settingLocationName')?.value ?? '',
      location_lat:        Hub.utils.$('settingLat')?.value,
      location_lon:        Hub.utils.$('settingLon')?.value,
      standby_timeout_min: Hub.utils.$('settingIdleTimeout')?.value,
      quiet_hours_start:   Hub.utils.$('settingQuietStart')?.value,
      quiet_hours_end:     Hub.utils.$('settingQuietEnd')?.value,
      selected_calendars:  selectedCalendars,
    });
  },

  /** Save settings from plain values. Returns true when the database took them. */
  async saveSettingsValues(v) {
    if (!Hub.state.user || !Hub.state.household_id) return false;

    // Photo sources are hardcoded in config.js now — no settings to save.
    // Legacy DB columns are preserved (set to whatever's already in state)
    // so older rows don't get overwritten with null.
    const legacy = Hub.state.settings || {};
    const selectedCalendars = Array.isArray(v.selected_calendars) ? v.selected_calendars.filter(Boolean) : [];

    const payload = {
      location_name:              String(v.location_name || '').trim(),
      location_lat:               parseFloat(v.location_lat) || 40.029059,
      location_lon:               parseFloat(v.location_lon) || -82.863462,
      standby_timeout_min:        parseInt(v.standby_timeout_min) || 10,
      quiet_hours_start:          v.quiet_hours_start || '22:00',
      quiet_hours_end:            v.quiet_hours_end   || '07:00',
      immich_base_url:            legacy.immich_base_url || '',
      immich_api_key:             legacy.immich_api_key  || '',
      immich_album_id:            legacy.immich_album_id || '',
      selected_calendars:         selectedCalendars.length > 0 ? selectedCalendars : (legacy.selected_calendars || ['primary']),
      photo_provider:             legacy.photo_provider  || 'mixed',
      imgur_album_id:             legacy.imgur_album_id  || ''
    };

    try {
      const saved = await Hub.db.saveSettings(Hub.state.user.id, Hub.state.household_id, payload);
      Hub.state.settings = saved;
      Hub.weather._cache = null;
      Hub.ai._cache      = null;
      Hub.calendar._cache = null;
      if (selectedCalendars.length > 0) localStorage.setItem('selected_calendars', JSON.stringify(selectedCalendars));
      Hub.ui.toast('Settings saved', 'success');
      Hub.router.go('dashboard');
      return true;
    } catch (e) {
      console.error('[Settings] Save error:', e.message);
      Hub.ui.toast('Saved locally (DB sync failed — will retry on next load)', 'error');
      return false;
    }
  },

  _useCurrentLocation() {
    navigator.geolocation.getCurrentPosition(
      pos => {
        Hub.utils.$('settingLat').value = pos.coords.latitude.toFixed(6);
        Hub.utils.$('settingLon').value = pos.coords.longitude.toFixed(6);
        Hub.ui.toast('Location updated');
      },
      () => Hub.ui.toast('Location access denied', 'error')
    );
  },

  _bindUI() {
    Hub.utils.$('btnGoogleLogin')?.addEventListener('click',      () => Hub.auth.signInGoogle());
    Hub.utils.$('btnCheckSupabase')?.addEventListener('click',    () => Hub.debug.checkSupabase());
    Hub.utils.$('btnSignOut')?.addEventListener('click',          () => Hub.auth.signOut());
    Hub.utils.$('btnSignOutDenied')?.addEventListener('click',    () => Hub.auth.signOut());
    Hub.utils.$('btnDismissAlert')?.addEventListener('click',     () => Hub.ui.dismissAlert());
    Hub.utils.$('btnAddChore')?.addEventListener('click',         () => Hub.chores.showAdd());
    Hub.utils.$('btnSaveChore')?.addEventListener('click',        () => Hub.chores.add());
    // Treat quick-add is handled via Hub.treats.showQuickAdd() dynamic modal
    Hub.utils.$('btnSaveSettings')?.addEventListener('click',     () => Hub.app._saveSettings());
    Hub.utils.$('btnUseLocation')?.addEventListener('click',      () => Hub.app._useCurrentLocation());
    Hub.utils.$('btnRefreshStatus')?.addEventListener('click',    () => Hub.app._loadStatusPage());
    Hub.utils.$('btnManualResetChores')?.addEventListener('click', () => Hub.app._forceResetChores());
    Hub.utils.$('btnLoadCalendars')?.addEventListener('click',    () => Hub.app._fetchAndDisplayCalendars());
    Hub.utils.$('btnTestSlideshow2')?.addEventListener('click',  () => Hub.app._testSlideshow());

    // Photo provider changes handled by _selectPhotoProvider() card buttons

    this._bindSecretControlEntry();
  },

  async _testSlideshow() {
    Hub.router.go('standby');
    setTimeout(() => Hub.router.go('settings'), 8000);
    Hub.ui?.toast?.('Test slideshow — returning to Settings in 8s', 'info');
  },

  _bindSecretControlEntry() {
    const title = document.getElementById('homeHubTitle');
    if (title && !title._controlBound) {
      title._controlBound = true;
      let clicks = 0, timer = null;
      title.addEventListener('click', () => {
        clicks++;
        clearTimeout(timer);
        timer = setTimeout(() => { clicks = 0; }, 1200);
        if (clicks >= APP_CONFIG.SECRET_CLICK_COUNT) {
          clicks = 0;
          if (Hub.state?.userRole === 'admin') {
            Hub.router.go('control');
            Hub.ui?.toast?.('Control Center unlocked', 'success');
          } else {
            Hub.ui?.toast?.('Admin only', 'error');
          }
        }
      });
    }
    if (!window._hubControlKeySeqBound) {
      window._hubControlKeySeqBound = true;
      let buf = '', last = 0;
      window.addEventListener('keydown', (e) => {
        if (!Hub.state?.user) return;
        const now = Date.now();
        if (now - last > APP_CONFIG.SECRET_KEY_TIMEOUT_MS) buf = '';
        last = now;
        const k = (e.key || '').toLowerCase();
        if (k.length !== 1) return;
        buf = (buf + k).slice(-7);
        if (buf === 'control') {
          buf = '';
          if (Hub.state?.userRole === 'admin') Hub.router.go('control');
          else Hub.ui?.toast?.('Admin only', 'error');
        }
      });
    }
  },

  _debounce(func, wait) {
    let timeout;
    return function(...args) {
      clearTimeout(timeout);
      timeout = setTimeout(() => func.apply(this, args), wait);
    };
  },

  // ── Idle → standby ─────────────────────────────────────────
  // Idle is measured from the last real touch, key or mouse move, and checked
  // on a slow tick, so a throttled or frozen setTimeout can't lose it.
  _lastActivity: Date.now(),
  _idleTick: null,
  _wakeLock: null,

  _startIdleTimer() {
    if (!this._idleListenersBound) {
      this._idleListenersBound = true;
      const mark = (e) => { if (e && e.isTrusted === false) return; this._lastActivity = Date.now(); };
      ['pointerdown', 'touchstart', 'keydown', 'wheel'].forEach(ev =>
        window.addEventListener(ev, mark, { passive: true, capture: true }));
      // A mouse that only jitters a pixel or two (or a touch screen's fake
      // mousemove) must not keep the screen awake forever.
      let lx = null, ly = null;
      window.addEventListener('mousemove', (e) => {
        if (!e.isTrusted) return;
        if (lx !== null && Math.abs(e.clientX - lx) + Math.abs(e.clientY - ly) < 12) return;
        lx = e.clientX; ly = e.clientY; mark(e);
      }, { passive: true, capture: true });
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) return;
        this._keepScreenOn();
        this._checkIdle();
      });
    }
    this._lastActivity = Date.now();
    clearInterval(this._idleTick);
    this._idleTick = setInterval(() => this._checkIdle(), 5000);
    this._keepScreenOn();
  },

  _idleTimeoutMs() {
    const s = Hub.state?.settings || {};
    const normal = (Number(s.standby_timeout_min) || 10) * 60 * 1000;
    // During quiet hours, dim within 2 minutes regardless of the setting.
    const quiet = Hub.standby?._isQuietHours?.() || false;
    return quiet ? Math.min(normal, 2 * 60 * 1000) : normal;
  },

  _checkIdle() {
    if (document.hidden) return;
    if (!Hub.state?.user) return;
    if (Hub.router?.current === 'standby') return;
    if (Date.now() - this._lastActivity >= this._idleTimeoutMs()) Hub.router.go('standby');
  },

  // Kept for callers (page changes): counts as activity.
  _resetIdleTimer() { this._lastActivity = Date.now(); },

  // Hold a screen wake lock while HomeHub is visible, so the tablet's own
  // screen timeout doesn't turn the display off before standby can start.
  async _keepScreenOn() {
    if (!('wakeLock' in navigator) || document.hidden) return;
    if (this._wakeLock && !this._wakeLock.released) return;
    try {
      this._wakeLock = await navigator.wakeLock.request('screen');
    } catch (e) {
      console.warn('[Idle] Screen wake lock not available:', e.message);
    }
  },

  /**
   * _onWakeRefresh — called when screen wakes or tab refocuses while ALREADY logged in.
   * Refreshes only stale visible data without triggering a full _onLogin/_showApp cycle.
   * This is the key to keeping the Pi kiosk alive indefinitely without reloading everything.
   */
  _onWakeRefresh() {
    const page = Hub.router?.current;
    if (!page || page === 'standby') return; // standby manages its own refresh

    const now = Date.now();
    const lastLoad = this._pageLoadedAt[page] || 0;
    const stale = (now - lastLoad) >= this._STALE_MS;

    if (!stale) {
      console.log(`[Wake] ${page} is fresh (${Math.round((now - lastLoad)/1000)}s old) — no reload`);
      return;
    }

    console.log(`[Wake] ${page} is stale — soft refreshing data`);

    // Invalidate only data caches, not the full page render
    if (Hub.weather?._cache) {
      const weatherAge = now - Hub.weather._cacheTime;
      if (weatherAge > Hub.weather.CACHE_TTL) Hub.weather._cache = null;
    }

    // Soft-reload just the data for the current visible page
    switch (page) {
      case 'dashboard':
        this._pageLoadedAt['dashboard'] = 0; // force reload
        this._loadDashboard(true);
        break;
      case 'weather':
        this._pageLoadedAt['weather'] = 0;
        this._loadWeatherPage(true);
        break;
      case 'chores':
        this._pageLoadedAt['chores'] = 0;
        Hub.chores?.load?.();
        break;
      case 'grocery':
        Hub.grocery?.onEnter?.();
        break;
      // Radio, treats, settings, etc. don't need wake refresh
    }
  },

  /** Secure per-household chore reset (called on login, not public cron) */
  /** Load and render the chore completion leaderboard for the dashboard */
  async _loadChoreLeaderboard() {
    const el = document.getElementById('choreLeaderboard');
    if (!el || !Hub.state?.household_id) return;

    try {
      const data = await Hub.db.loadChoreLeaderboard(Hub.state.household_id, 7);

      if (!data.length) {
        el.innerHTML = '<p class="empty">Nobody has finished a chore this week yet.</p>';
        return;
      }

      const medals = [];
      const max    = data[0].count;

      el.innerHTML = data.map((entry, i) => {
        const pct   = max > 0 ? Math.round((entry.count / max) * 100) : 0;
        const medal = medals[i] || '';
        const bar   = i === 0 ? 'lb-lead' : 'lb-rest';
        return `
          <div class="flex items-center gap-3 mb-3 last:mb-0">
            <span class="text-lg w-6 text-center flex-shrink-0">${medal || `<span class="text-gray-600 text-sm font-bold">${i+1}</span>`}</span>
            <div class="flex-1 min-w-0">
              <div class="flex items-center justify-between mb-0.5">
                <span class="text-sm font-semibold">${Hub.utils.esc(entry.name)}</span>
                <span class="text-xs text-gray-400">${entry.count} done</span>
              </div>
              <div class="rounded-full overflow-hidden" style="height:5px;background:var(--surface-2);">
                <div class="${bar} rounded-full" style="width:${pct}%;height:100%;transition:width .6s ease;"></div>
              </div>
            </div>
          </div>`;
      }).join('');
    } catch (e) {
      console.warn('[Leaderboard] Load failed:', e.message);
      const el2 = document.getElementById('choreLeaderboard');
      if (el2) el2.innerHTML = '';
    }
  },

  async _callChoreResetEndpoint() {
    if (!Hub.state.household_id) return;

    try {
      const session = await Hub.auth.getSession();
      const token   = session?.access_token;
      if (!token) return;

      const apiBase = window.HOME_HUB_CONFIG?.apiBase || '';
      const resp = await fetch(`${apiBase}/api/chores-reset-my-household`, {
        method:  'POST',
        headers: {
          'Content-Type':  'application/json',
          'Authorization': 'Bearer ' + token
        },
        body: JSON.stringify({ tz: 'America/New_York' })
      });

      if (!resp.ok) {
        let errBody = '';
        try { errBody = JSON.stringify(await resp.json()); } catch (_) { errBody = await resp.text().catch(() => ''); }
        console.error('[App] Chore reset HTTP error:', resp.status, errBody);
        // Non-blocking toast so user knows something went wrong without interrupting flow
        Hub.ui?.toast?.(`Chore reset error (${resp.status}) — chores may not have reset`, 'error');
        return;
      }

      const result = await resp.json();
      if (result.error) {
        console.error('[App] Chore reset returned error:', result.error, result.detail || '');
        Hub.ui?.toast?.('Chore reset failed: ' + result.error, 'error');
        return;
      }

      console.log('[App] Chore reset:', result.didReset ? `Reset (${result.dayName})` : result.reason || 'already reset today');

      if (result.didReset && Hub.router.current === 'chores') {
        Hub.chores?.load?.();
      }
    } catch (e) {
      console.warn('[App] Chore reset failed (non-critical):', e.message);
    }
  },

  /**
   * Manual chore reset — bypasses "already reset today" guard.
   * Called by "🔄 Reset Today" button on the Chores page.
   */
  async _forceResetChores() {
    const btn = Hub.utils.$('btnManualResetChores');
    if (btn) { btn.disabled = true; btn.textContent = 'Resetting…'; }

    try {
      const session = await Hub.auth.getSession();
      const token   = session?.access_token;
      if (!token) { Hub.ui?.toast?.('Not signed in', 'error'); return; }

      const apiBase = window.HOME_HUB_CONFIG?.apiBase || '';
      const resp = await fetch(`${apiBase}/api/chores-reset-my-household`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
        body: JSON.stringify({ tz: 'America/New_York', force: true })
      });

      const result = await resp.json().catch(() => ({}));

      if (!resp.ok) {
        console.error('[App] Force reset failed:', resp.status, result);
        Hub.ui?.toast?.('Reset failed: ' + (result.error || resp.status), 'error');
        return;
      }

      console.log('[App] Force reset result:', result);
      Hub.ui?.toast?.(result.didReset ? '✅ Chores reset!' : (result.reason === 'already_reset_today' ? 'Already reset today — use force' : '✅ Done'), 'success');
      Hub.chores?.load?.();
    } catch (e) {
      console.error('[App] Force reset error:', e.message);
      Hub.ui?.toast?.('Reset error: ' + e.message, 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🔄 Reset Today'; }
    }
  },

  _initAdminGesture() {
    // FAB is display:none by default — do NOT show it globally.
    // Settings page has the admin button. Three-finger tap stays but
    // only routes to settings (where admin button is visible).
    let tapCount = 0, tapTimer = null;
    document.addEventListener('touchstart', (e) => {
      if (e.touches.length === 3) {
        clearTimeout(tapTimer);
        tapCount++;
        tapTimer = setTimeout(() => { tapCount = 0; }, 600);
        if (tapCount >= 1) {
          tapCount = 0;
          // Route to settings where admin button lives
          Hub.router.go('settings');
          Hub.ui?.toast?.('Settings opened — tap Admin Panel to enter', 'info');
        }
      }
    }, { passive: true });
  },

  /** Switch settings section pill nav */
  _settingsSection(section) {
    document.querySelectorAll('.settings-section').forEach(el => el.classList.add('hidden'));
    document.querySelectorAll('.settings-pill').forEach(el => el.classList.remove('active'));
    const sec = document.getElementById(`ssec-${section}`);
    const pill = document.getElementById(`spill-${section}`);
    if (sec)  sec.classList.remove('hidden');
    if (pill) pill.classList.add('active');
    // Hide save button on display and system sections (no DB-persisted settings)
    const saveRow = document.getElementById('settingsSaveRow');
    if (saveRow) saveRow.style.display = ['display','system'].includes(section) ? 'none' : '';
  },

  _updatePhotoProviderUI() { /* deprecated — photo sources are now hardcoded in config.js */ },

  /** deprecated — kept as a no-op so any stray reference doesn't crash */
  _selectPhotoProvider() { /* no-op */ },
};

window.addEventListener('DOMContentLoaded', () => Hub.app.init());
