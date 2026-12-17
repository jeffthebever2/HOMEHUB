// ============================================================
// assets/ui.js — Shared UI helpers
// ============================================================
window.Hub = window.Hub || {};

Hub.ui = {
  /** Close a modal by ID */
  closeModal(id) {
    Hub.utils.$(id)?.classList.add('hidden');
  },

  /** Open a modal by ID */
  openModal(id) {
    Hub.utils.$(id)?.classList.remove('hidden');
  },

  /** Alert banner auto-dismiss watchdog interval */
  _bannerWatchdog: null,

  /**
   * showBanner(threats, severity)
   * threats: string | string[] — event names to scroll in the ticker
   * severity: 'warning' | 'watch' | 'advisory'
   * Renders a scrolling ticker with a ✕ close button.
   * Starts a watchdog that re-checks live alerts every 2 min and
   * hides the banner automatically when all alerts have expired.
   */
  // showBanner() is retired — Hub.weather._renderAlertBanner() handles all alert display now.
  // Kept as a no-op so any stale call sites don't throw.
  showBanner() {},

  /** Hide alert banner and cancel its watchdog */
  hideBanner() {
    Hub.utils.$('alertBanner')?.classList.add('hidden');
    if (this._bannerWatchdog) {
      clearInterval(this._bannerWatchdog);
      this._bannerWatchdog = null;
    }
  },

  /**
   * showAlertPopup(alerts)
   * alerts: raw alert objects from fetchAlerts() — already expiry-filtered.
   * Shows a modal for the highest-severity active alert if not already acknowledged.
   */
  async showAlertPopup(alerts) {
    if (!alerts || !alerts.length) return;

    // Quiet hours — suppress non-severe alerts
    const s       = Hub.state.settings || {};
    const isQuiet = Hub.utils.isQuietHours(s.quiet_hours_start, s.quiet_hours_end);

    const sevOrder = { extreme: 0, severe: 1, moderate: 2, minor: 3, unknown: 4 };
    const sorted   = [...alerts].sort((a, b) =>
      (sevOrder[(a.severity||'').toLowerCase()] ?? 4) - (sevOrder[(b.severity||'').toLowerCase()] ?? 4)
    );
    const top = sorted[0];
    if (isQuiet && !['extreme','severe'].includes((top.severity||'').toLowerCase())) return;

    // Idempotency — don't re-show an already-acknowledged alert
    const alertId = (top.id || top.event || top.headline || 'alert').slice(0, 200);
    if (Hub.state.user) {
      try {
        const seen = await Hub.db.isAlertSeen(Hub.state.user.id, alertId);
        if (seen) return;
      } catch (e) {}
    }

    // Expiry guard
    if (top.expires) {
      const msLeft = new Date(top.expires).getTime() - Date.now();
      if (msLeft <= 0) return;
      // Auto-close when it expires
      setTimeout(() => {
        const popup = Hub.utils.$('alertPopup');
        if (popup && !popup.classList.contains('hidden')) popup.classList.add('hidden');
      }, msLeft);
    }

    // ── Per-severity theming ─────────────────────────────────────────────
    const THEME = {
      Extreme:  { bar: '#e41e3f', pill: '#e41e3f', icon: '🚨' },
      Severe:   { bar: '#f5793b', pill: '#f5793b', icon: '⚠️' },
      Moderate: { bar: '#f7b928', pill: '#f7b928', icon: '🌦️' },
      Minor:    { bar: '#2374e1', pill: '#2374e1', icon: 'ℹ️' },
      Unknown:  { bar: '#65676b', pill: '#65676b', icon: '📢' },
    };
    const th = THEME[top.severity] || THEME.Unknown;

    // ── Populate modal ───────────────────────────────────────────────────
    const $ = id => document.getElementById(id);

    // Store alert id for dismissal (using alertPopupCard as data carrier)
    const popupCard = Hub.utils.$('alertPopupCard');
    if (popupCard) popupCard.dataset.alertId = alertId;

    // Colour bar + pill
    const bar = $('alertPopupBar');
    if (bar) bar.style.background = th.bar;
    const pill = $('alertPopupSeverityPill');
    if (pill) { pill.textContent = top.severity || 'Alert'; pill.style.background = th.pill; }
    const icon = $('alertPopupIcon');
    if (icon) icon.textContent = th.icon;

    // Event name
    const evEl = $('alertPopupEvent');
    if (evEl) evEl.textContent = top.event || 'Weather Alert';

    // Area + expires
    const areaEl = $('alertPopupArea');
    if (areaEl) areaEl.textContent = top.area || '';
    const expEl = $('alertPopupExpires');
    if (expEl && top.expires) {
      expEl.textContent = 'Until ' + new Date(top.expires)
        .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
    } else if (expEl) {
      expEl.textContent = '';
    }

    // Full NWS text
    const descEl = $('alertPopupDesc');
    if (descEl) descEl.textContent = top.description || '';
    const instrEl = $('alertPopupInstr');
    if (instrEl) {
      instrEl.textContent = top.instruction ? '⚡ What to do: ' + top.instruction : '';
    }

    // Reset full-text toggle
    const fullWrap = $('alertPopupFullWrap');
    const toggleBtn = $('alertPopupToggleFull');
    if (fullWrap) fullWrap.classList.add('hidden');
    if (toggleBtn) toggleBtn.textContent = 'View full alert ↓';

    // Hide full text button if nothing to show
    if (toggleBtn) {
      toggleBtn.style.visibility = (top.description || top.instruction) ? 'visible' : 'hidden';
    }

    // Show modal
    Hub.utils.$('alertPopup')?.classList.remove('hidden');

    // ── Synchronous NWS text summary (no AI call) ───────────────────────
    const aiText = $('alertPopupAiText');
    if (aiText) {
      const summary = Hub.ai?.alertSummary?.(top) || top.headline || top.event || '';
      const sents   = summary.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
      aiText.innerHTML = sents.length > 1
        ? Hub.utils.esc(sents[0]) + ' <span style="color:var(--text-2);">' + Hub.utils.esc(sents[1]) + '</span>'
        : Hub.utils.esc(summary);
    }
  },

  /** Toggle full NWS text in alert popup */
  toggleAlertPopupFull() {
    const wrap = document.getElementById('alertPopupFullWrap');
    const btn  = document.getElementById('alertPopupToggleFull');
    if (!wrap) return;
    const hidden = wrap.classList.toggle('hidden');
    if (btn) btn.textContent = hidden ? 'View full alert ↓' : 'Hide full alert ↑';
  },
  /** Dismiss alert popup and mark as seen */
  async dismissAlert() {
    const popupCard = Hub.utils.$('alertPopupCard');
    const alertId   = popupCard?.dataset?.alertId || '';
    Hub.utils.$('alertPopup')?.classList.add('hidden');
    if (Hub.state.user && alertId) {
      try { await Hub.db.markAlertSeen(Hub.state.user.id, alertId, 'acknowledged'); } catch (e) {}
    }
  },

  /** Render a simple toast message */
  toast(msg, type) {
    const el = document.createElement('div');
    // Meta-style snackbar: neutral bar, state shown by a leading dot rather than a colour flood
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.style.cssText = 'position:fixed;bottom:calc(var(--nav-h,64px) + 16px);left:50%;transform:translateX(-50%);z-index:9600;display:flex;align-items:center;gap:10px;max-width:min(92vw,520px);padding:12px 16px;border-radius:8px;font:600 15px/1.3 var(--font);background:#323436;color:#fff;box-shadow:0 8px 24px rgba(0,0,0,.35);transition:opacity .3s;';
    const dot = document.createElement('span');
    dot.style.cssText = 'flex:none;width:8px;height:8px;border-radius:50%;background:' + (type === 'error' ? 'var(--negative)' : type === 'info' ? 'var(--accent-text)' : 'var(--positive)');
    el.appendChild(dot);
    el.appendChild(document.createTextNode(String(msg)));
    document.body.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 2500);
  },

  /** Update dashboard date */
  updateDashboardDate() {
    const el = Hub.utils.$('dashboardDate');
    if (el) el.textContent = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  },

  /** Update dashboard greeting with household name */
  updateDashboardGreeting() {
    const el = Hub.utils.$('dashboardGreeting');
    if (!el) return;
    
    const displayName = window.HOME_HUB_CONFIG?.householdDisplayName || Hub.utils.getUserFirstName();
    if (displayName) {
      const hour = new Date().getHours();
      let greeting = 'Good morning';
      if (hour >= 12 && hour < 17) greeting = 'Good afternoon';
      else if (hour >= 17) greeting = 'Good evening';
      
      el.textContent = greeting;
      const hh = Hub.utils.$('homeHubTitle');
      if (hh && window.HOME_HUB_CONFIG?.householdDisplayName) hh.textContent = window.HOME_HUB_CONFIG.householdDisplayName;
    } else {
      el.textContent = '';
    }
  },

  // ── Touchscreen Mode ─────────────────────────────────────
  getTouchscreenMode() {
    try { return JSON.parse(localStorage.getItem('hub_ts_mode') || 'null') || {}; } catch (e) { return {}; }
  },

  /** With no argument, reads the Settings checkboxes; with an object, uses it. */
  applyTouchscreenMode(opts) {
    const o = opts && typeof opts === 'object' ? opts : {
      larger:    document.getElementById('tsLargerUI')?.checked,
      noHover:   document.getElementById('tsDisableHover')?.checked,
      largeHits: document.getElementById('tsLargeHits')?.checked,
      reduceMot: document.getElementById('tsReduceMotion')?.checked,
    };
    const larger = !!o.larger, noHover = !!o.noHover, largeHits = !!o.largeHits, reduceMot = !!o.reduceMot;

    document.body.classList.toggle('touchscreen-mode', !!(larger || noHover || largeHits));
    document.body.classList.toggle('reduce-motion', !!reduceMot);

    // Save preferences
    localStorage.setItem('hub_ts_mode', JSON.stringify({ larger, noHover, largeHits, reduceMot }));
  },

  loadTouchscreenMode() {
    try {
      const saved = JSON.parse(localStorage.getItem('hub_ts_mode') || 'null');
      if (!saved) return;
      if (document.getElementById('tsLargerUI'))    document.getElementById('tsLargerUI').checked    = !!saved.larger;
      if (document.getElementById('tsDisableHover')) document.getElementById('tsDisableHover').checked = !!saved.noHover;
      if (document.getElementById('tsLargeHits'))  document.getElementById('tsLargeHits').checked   = !!saved.largeHits;
      if (document.getElementById('tsReduceMotion')) document.getElementById('tsReduceMotion').checked = !!saved.reduceMot;
      this.applyTouchscreenMode(saved);
    } catch (e) { /* ignore */ }
  },

  // ── Fullscreen ───────────────────────────────────────────
  enterFullscreen() {
    const el = document.documentElement;
    const fn = el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen;
    if (fn) {
      fn.call(el).then(() => {
        const s = document.getElementById('fullscreenStatus');
        if (s) s.textContent = '✓ Fullscreen active';
      }).catch(err => {
        const s = document.getElementById('fullscreenStatus');
        if (s) s.textContent = `Error: ${err.message}`;
      });
    } else {
      const s = document.getElementById('fullscreenStatus');
      if (s) s.textContent = 'Fullscreen not supported';
    }
  },

  exitFullscreen() {
    const fn = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen;
    if (fn) {
      fn.call(document).then(() => {
        const s = document.getElementById('fullscreenStatus');
        if (s) s.textContent = '✓ Exited fullscreen';
      }).catch(() => {});
    }
  },

  // ── Accordion ────────────────────────────────────────────
  toggleAccordion(headerEl) {
    const body = headerEl.nextElementSibling;
    if (!body) return;
    const isOpen = body.classList.contains('open');
    body.classList.toggle('open', !isOpen);
    headerEl.classList.toggle('open', !isOpen);
  },

  // ── Confetti burst ───────────────────────────────────────
  confettiBurst(x, y) {
    const colors = ['#2374e1','#31a24c','#f7b928','#e41e3f','#a076f9','#ec4899'];
    for (let i = 0; i < 12; i++) {
      const dot = document.createElement('div');
      dot.className = 'confetti-dot';
      dot.style.cssText = `
        left:${x - 4}px; top:${y - 4}px;
        background:${colors[i % colors.length]};
        transform-origin:center;
        margin-left:${(Math.random()-0.5)*40}px;
      `;
      document.body.appendChild(dot);
      setTimeout(() => dot.remove(), 900);
    }
  }
};
