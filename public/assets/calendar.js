// ============================================================
// assets/calendar.js — Google Calendar Integration
// Uses Google Calendar API via Supabase OAuth provider token
// ============================================================
window.Hub = window.Hub || {};

Hub.calendar = {
  _cache: null,
  _cacheTime: 0,
  CACHE_TTL: 5 * 60 * 1000, // 5 minutes

  // Clear cache manually (e.g., when settings change)
  clearCache() {
    this._cache = null;
    this._cacheTime = 0;
    console.log('[Calendar] Cache cleared');
  },

  // --- Token helpers: keep Google Calendar auth alive ---
  // Delegates to Hub.auth.getGoogleAccessToken() which has a 3-tier fallback:
  //   localStorage cache → /api/token-refresh (stored refresh_token)
  //   → session.provider_token (fallback — may be stale past 1hr)
  async _getProviderToken() {
    return Hub.auth?.getGoogleAccessToken?.() || null;
  },

  async _googleFetch(url, init = {}, retry = true) {
    if (!Hub.sb) return { error: 'App not initialized - please refresh the page' };
    let token = await this._getProviderToken();
    if (!token) {
      const expired = Hub.state?._googleAuthExpired;
      return { error: expired
        ? 'Google Calendar access expired. Please reconnect Google to restore access.'
        : 'Not authenticated with Google. Please reconnect Google to grant calendar access.'
      };
    }

    const headers = Object.assign({
      'Authorization': `Bearer ${token}`,
      'Accept': 'application/json'
    }, (init.headers || {}));

    let response = await fetch(url, Object.assign({}, init, { headers }));

    // 401 → force-refresh token and retry once
    if (response.status === 401 && retry) {
      console.warn('[Calendar] 401 from Google — force-refreshing token');
      // Clear the cached token so getGoogleAccessToken skips the cache
      try { localStorage.removeItem('hub_google_token'); localStorage.removeItem('hub_google_token_exp'); } catch (_) {}
      token = await this._getProviderToken();
      if (!token) {
        return { error: Hub.state?._googleAuthExpired
          ? 'Google Calendar access expired. Please reconnect Google.'
          : 'Could not refresh Google token. Please reconnect Google.'
        };
      }
      const headers2 = Object.assign({}, headers, { 'Authorization': `Bearer ${token}` });
      response = await fetch(url, Object.assign({}, init, { headers: headers2 }));
    }

    return response;
  },

  /**
   * Fetch upcoming events from user's primary calendar
   * @param {number} maxResults - Maximum number of events to fetch
   * @returns {Array|Object} Array of events or error object
   */
  /**
   * Get list of user's calendars
   * @returns {Array|Object} Array of calendars or error object
   */
  async getCalendarList() {
    try {
      console.log('[Calendar] Getting calendar list...');

      const url = 'https://www.googleapis.com/calendar/v3/users/me/calendarList';
      console.log('[Calendar] Fetching from:', url);

      const response = await this._googleFetch(url);
      if (response?.error) return response;

      console.log('[Calendar] Response status:', response.status);

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[Calendar] Error response:', errorText);

        if (response.status === 401) {
          return { error: 'Calendar token expired. Please reconnect Google.' };
        }
        if (response.status === 403) {
          return { error: 'Calendar API access denied (403). Please reconnect Google and grant calendar scopes.' };
        }
        throw new Error(`Calendar list error: ${response.status} - ${errorText}`);
      }

      const data = await response.json();
      console.log('[Calendar] Found', data.items?.length || 0, 'calendars:', data.items?.map(c => c.summary));

      return data.items || [];
    } catch (error) {
      console.error('[Calendar] Error fetching calendar list:', error);
      return { error: `Failed to load calendars: ${error.message}` };
    }
  },

  _getLocalEventsCache() {
    try {
      const stored = localStorage.getItem('hub_cached_calendar_events');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && Array.isArray(parsed.events)) {
          const events = parsed.events;
          events.isOfflineCache = true;
          events.cachedAt = parsed.timestamp;
          return events;
        }
      }
    } catch (_) {}
    return null;
  },

  /**
   * On the Cloudflare site, events come from the household's iCal link,
   * read on the server by /api/calendar. The link itself never reaches here.
   */
  async _getFeedEvents(maxResults = 10) {
    const now = Date.now();
    if (this._cache && (now - this._cacheTime) < this.CACHE_TTL) return this._cache;
    try {
      const res = await fetch(`/api/calendar?max=${Math.max(maxResults, 20)}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('status ' + res.status);
      const data = await res.json();
      if (!data.linked) return { error: 'not-linked', notLinked: true };
      const events = (data.events || []).slice(0, maxResults);
      this.feedStatus = data.feeds || [];
      if (!events.length && this.feedStatus.length && this.feedStatus.every((f) => !f.ok)) {
        return { error: "Couldn't read your calendar link. Check that the iCal address is still current." };
      }
      this._cache = events; this._cacheTime = now;
      try { localStorage.setItem('hub_cached_calendar_events', JSON.stringify({ events, timestamp: now })); } catch (_) {}
      return events;
    } catch (e) {
      console.warn('[Calendar] Feed fetch failed:', e?.message || e);
      const cached = this._getLocalEventsCache();
      if (cached) return cached;
      return { error: "Couldn't reach the calendar right now." };
    }
  },

  /**
   * Fetch upcoming events from user's selected calendars
   * @param {number} maxResults - Maximum number of events to fetch per calendar
   * @returns {Array|Object} Array of events or error object
   */
  async getUpcomingEvents(maxResults = 10) {
    if (window.HOME_HUB_CONFIG?.backend === 'd1') return this._getFeedEvents(maxResults);
    try {
      // Check cache first
      const now = Date.now();
      if (this._cache && (now - this._cacheTime) < this.CACHE_TTL) {
        console.log('[Calendar] Using cached events');
        return this._cache;
      }

      // Get selected calendar IDs with localStorage backup
      const settings = Hub.state?.settings || {};
      let calendarIds = settings.selected_calendars || null;

      // If not in settings, try localStorage
      if (!calendarIds || !Array.isArray(calendarIds) || calendarIds.length === 0) {
        const stored = localStorage.getItem('selected_calendars');
        if (stored) {
          try {
            calendarIds = JSON.parse(stored);
            console.log('[Calendar] Loaded from localStorage:', calendarIds);
          } catch (e) {
            console.warn('[Calendar] Failed to parse localStorage:', e);
          }
        }
      }

      // Final fallback to primary
      if (!calendarIds || !Array.isArray(calendarIds) || calendarIds.length === 0) {
        calendarIds = ['primary'];
      }

      console.log('[Calendar] Fetching events from', calendarIds.length, 'calendar(s)');

      // Fetch events from each selected calendar
      const timeMin = new Date().toISOString();
      const allEvents = [];

      for (const calendarId of calendarIds) {
        try {
          const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?` +
            `maxResults=${maxResults}&` +
            `orderBy=startTime&` +
            `singleEvents=true&` +
            `timeMin=${timeMin}`;

          const response = await this._googleFetch(url);
          if (response?.error) {
            const cached = this._getLocalEventsCache();
            if (cached) {
              console.log('[Calendar] Fetch error — falling back to offline cache');
              return cached;
            }
            return response;
          }

          if (!response.ok) {
            const cached = this._getLocalEventsCache();
            if (cached) {
              console.log(`[Calendar] Response not OK (${response.status}) — falling back to offline cache`);
              return cached;
            }
            if (response.status === 401) {
              return { error: 'Calendar token expired. Please reconnect Google.' };
            }
            if (response.status === 403) {
              return { error: 'Calendar API access denied (403). Please reconnect Google and grant calendar scopes.' };
            }
            console.warn(`[Calendar] Error fetching from ${calendarId}:`, response.status);
            continue; // Skip this calendar and try others
          }

          const data = await response.json();
          const events = (data.items || []).map(event => ({
            ...event,
            calendarId: calendarId // Tag each event with its calendar ID
          }));

          console.log(`[Calendar] Fetched ${events.length} events from calendar: ${calendarId}`);
          allEvents.push(...events);
        } catch (err) {
          console.error(`[Calendar] Error fetching events from ${calendarId}:`, err);
          // Continue with other calendars
        }
      }

      // Sort all events by start time
      allEvents.sort((a, b) => {
        const aTime = a.start.dateTime || a.start.date;
        const bTime = b.start.dateTime || b.start.date;
        return new Date(aTime) - new Date(bTime);
      });

      // Limit to maxResults total events
      const limitedEvents = allEvents.slice(0, maxResults);

      // Cache the results
      this._cache = limitedEvents;
      this._cacheTime = now;

      // 🛡️ Save to localStorage for permanent offline fallback
      try {
        localStorage.setItem('hub_cached_calendar_events', JSON.stringify({
          timestamp: now,
          events: limitedEvents
        }));
      } catch (_) {}

      console.log(`[Calendar] Fetched ${limitedEvents.length} events from ${calendarIds.length} calendar(s)`);

      return this._cache;

    } catch (error) {
      console.error('[Calendar] Error fetching events:', error);
      const cached = this._getLocalEventsCache();
      if (cached) {
        console.log('[Calendar] Catch error — falling back to offline cache');
        return cached;
      }
      return { error: error.message };
    }
  },

  /**
   * Create a new calendar event
   * @param {Object} event - Event object following Google Calendar API format
   * @returns {Object} Success or error object
   */
  async createEvent(event) {
    try {
      if (!Hub.sb) {
        return { error: 'App not initialized' };
      }

      console.log('[Calendar] Creating event:', event.summary);

      const response = await this._googleFetch(
        'https://www.googleapis.com/calendar/v3/calendars/primary/events',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(event)
        }
      );

      if (response?.error) return response;

      if (!response.ok) {
        if (response.status === 401) {
          return { error: 'Calendar token expired. Try again; if it keeps happening, sign out and sign in again.' };
        }
        const t = await response.text().catch(() => '');
        throw new Error(`Failed to create event: ${response.status}${t ? ' - ' + t : ''}`);
      }

      const data = await response.json();

      // Clear cache to force refresh
      this._cache = null;

      console.log('[Calendar] Event created:', data.id);
      return { success: true, event: data };

    } catch (error) {
      console.error('[Calendar] Error creating event:', error);
      return { error: error.message };
    }
  },

  /**
   * Create a quick event with prompts
   */
  async createQuickEvent() {
    const title = prompt('Event title:');
    if (!title) return;

    const dateStr = prompt('Date (YYYY-MM-DD):');
    if (!dateStr) return;

    const timeStr = prompt('Time (HH:MM in 24-hour format, or leave empty for all-day):');

    let event;
    if (timeStr) {
      // Timed event
      const startDateTime = new Date(`${dateStr}T${timeStr}:00`);
      const endDateTime = new Date(startDateTime.getTime() + 60 * 60 * 1000); // +1 hour

      event = {
        summary: title,
        start: { 
          dateTime: startDateTime.toISOString(), 
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone 
        },
        end: { 
          dateTime: endDateTime.toISOString(), 
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone 
        }
      };
    } else {
      // All-day event
      event = {
        summary: title,
        start: { date: dateStr },
        end: { date: dateStr }
      };
    }

    const result = await this.createEvent(event);
    
    if (result.error) {
      Hub.ui.toast('Error: ' + result.error, 'error');
    } else {
      Hub.ui.toast('Event created!', 'success');
      this.refreshCalendar();
    }
  },

  /**
   * Render calendar widget on dashboard
   */
  async renderDashboard() {
    const widget = Hub.utils.$('calendarWidget');
    if (!widget) {
      console.warn('[Calendar] Widget element not found');
      return;
    }

    // On the Cloudflare site there is no Google sign-in yet, so say so plainly
    // instead of offering a Reconnect button that can't work.
    const isFeed = window.HOME_HUB_CONFIG?.backend === 'd1';

    widget.innerHTML = '<div class="animate-pulse text-gray-400 text-sm">Loading calendar...</div>';

    let events = await this.getUpcomingEvents(15); // Get more events for better organization

    if (events && events.error) { const nx = document.getElementById('dashNext'); if (nx) nx.hidden = true; }
    if (isFeed && events.error) {
      const msg = events.notLinked
        ? 'Add your calendar\'s secret iCal address to show events here.'
        : events.error;
      widget.innerHTML = `<div class="rounded-lg p-4 text-center"><p class="text-sm font-medium mb-1">Calendar</p><p class="text-xs text-gray-400 mb-2">${Hub.utils.esc(msg)}</p>${events.notLinked ? '<button onclick="Hub.router.go(\'settings\')" class="text-xs text-blue-400 hover:text-blue-300">How to link it</button>' : '<button onclick="Hub.calendar.refreshCalendar()" class="text-xs text-blue-400 hover:text-blue-300">Try again</button>'}</div>`;
      return;
    }

    if (events.error) {
      // Check if it's a simple re-auth issue
      const needsReauth = events.error.includes('reconnect') || events.error.includes('sign out') || events.error.includes('sign in') || events.error.includes('expired');
      
      widget.innerHTML = `
        <div class="bg-blue-900 bg-opacity-30 rounded-lg p-4 text-center">
          
          <p class="text-sm font-medium mb-2">Calendar not connected</p>
          <p class="text-xs text-gray-400 mb-3">${Hub.utils.esc(events.error)}</p>
          ${needsReauth ? `
            <button onclick="Hub.auth.signInGoogle()" class="btn btn-primary text-xs">
              Reconnect Google
            </button>
            <p class="text-xs text-gray-500 mt-2">You'll need to grant calendar access when prompted</p>
          ` : `
            <button onclick="Hub.calendar.showSetupInstructions()" class="text-xs text-blue-400 hover:text-blue-300">
              How to connect
            </button>
          `}
        </div>
      `;
      return;
    }

    if (!events || events.length === 0) {
      this._renderNextUp([]);
      widget.innerHTML = `
        <div class="text-center py-4">
          <p class="text-gray-400 text-sm mb-2">No upcoming events</p>
          ${isFeed ? '' : `<button onclick="Hub.calendar.createQuickEvent()" class="text-xs text-blue-400 hover:text-blue-300">
            + Create Event
          </button>`}
        </div>
      `;
      return;
    }

    const byStart = (x) => new Date(x.start.dateTime || x.start.date).getTime();
    const cached = events.isOfflineCache;
    events = [...events].sort((x, y) => byStart(x) - byStart(y));
    events.isOfflineCache = cached;
    widget.innerHTML = this._agendaHtml(events, isFeed);
    this._renderNextUp(events);
  },

  /**
   * Compact agenda for the home screen: today and tomorrow only, about 5 slim
   * rows, finished events dropped. "Show N more" opens the rest in place.
   */
  _agendaHtml(events, isFeed) {
    const esc = Hub.utils.esc;
    const now = new Date();
    // A tablet on the counter has room for a full day; a phone keeps it short.
    const LIMIT = (window.innerWidth >= 1000 && window.innerHeight >= 700) ? (window.innerHeight >= 800 ? 9 : 7) : 5;
    const fmt = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const live = events.filter(ev => {
      const e = ev.end && (ev.end.dateTime || ev.end.date);
      return ev.start.date && !ev.start.dateTime ? true : !e || new Date(e) > now;
    });
    const near = live.filter(ev => { const d = new Date(ev.start.dateTime || ev.start.date); return this._isToday(d) || this._isTomorrow(d); });
    const later = live.filter(ev => !near.includes(ev));
    const expanded = !!this._agendaOpen;

    const row = (ev) => {
      const s = new Date(ev.start.dateTime || ev.start.date);
      const allDay = !ev.start.dateTime;
      const e = ev.end?.dateTime ? new Date(ev.end.dateTime) : null;
      const isNow = !allDay && s <= now && (!e || e > now);
      const span = allDay ? 'All day' : isNow ? 'Now' + (e ? ' – ' + fmt(e) : '') : fmt(s) + (e ? ' – ' + fmt(e) : '');
      return `<li class="cal-row${isNow ? ' is-now' : ''}${allDay ? ' is-allday' : ''}">
        <span class="cal-dot" aria-hidden="true"></span>
        <span class="cal-text">
          <span class="cal-title">${esc(ev.summary || 'Untitled')}</span>
          <span class="cal-time">${span}</span>
        </span>
      </li>`;
    };
    const group = (list) => {
      const out = []; let key = null;
      for (const ev of list) {
        const d = new Date(ev.start.dateTime || ev.start.date);
        const k = d.toDateString();
        if (k !== key) {
          key = k;
          const label = this._isToday(d) ? 'Today' : this._isTomorrow(d) ? 'Tomorrow'
            : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
          out.push(`<li class="cal-day">${esc(label)}</li>`);
        }
        out.push(row(ev));
      }
      return out.join('');
    };

    let shown, hiddenCount;
    if (expanded) { shown = live; hiddenCount = 0; }
    else if (near.length) { shown = near.slice(0, LIMIT); hiddenCount = live.length - shown.length; }
    else { shown = later.slice(0, 3); hiddenCount = live.length - shown.length; }

    const body = shown.length
      ? `<ul class="cal-list">${!near.length && !expanded ? '<li class="cal-day cal-quiet">Nothing today or tomorrow</li>' : ''}${group(shown)}</ul>`
      : '<p class="empty">Nothing on the calendar.</p>';
    const more = hiddenCount > 0
      ? `<button class="cal-more" onclick="Hub.calendar._toggleAgenda()">Show ${hiddenCount} more</button>`
      : expanded && live.length > LIMIT ? '<button class="cal-more" onclick="Hub.calendar._toggleAgenda()">Show less</button>' : '';
    const offline = events.isOfflineCache ? '<span class="agenda-flag">Saved copy</span>' : '';
    return `<div class="agenda">
      <div class="card-title"><h2>Calendar${offline}</h2>
        <div class="agenda-actions">
          ${isFeed ? '' : '<button onclick="Hub.calendar.createQuickEvent()" class="card-link">Add</button>'}
          <button onclick="Hub.calendar.refreshCalendar()" class="card-icon" aria-label="Refresh calendar" title="Refresh"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg></button>
        </div>
      </div>
      ${body}${more}
    </div>`;
  },

  _toggleAgenda() {
    this._agendaOpen = !this._agendaOpen;
    const w = Hub.utils.$('calendarWidget');
    if (w && this._nextEvents) w.innerHTML = this._agendaHtml(this._nextEvents, window.HOME_HUB_CONFIG?.backend === 'd1');
  },

  /** "Next up" on the home screen rail: the next event that hasn't started, with how long until it does. */
  _renderNextUp(events) {
    const el = document.getElementById('dashNext');
    if (!el) return;
    this._nextEvents = events;
    if (!this._nextTimer) this._nextTimer = setInterval(() => this._renderNextUp(this._nextEvents), 60000);
    const now = new Date();
    const list = Array.isArray(events) ? events : [];
    const live = list.find(ev => ev.start?.dateTime && new Date(ev.start.dateTime) <= now && ev.end?.dateTime && new Date(ev.end.dateTime) > now);
    const next = list.find(ev => ev.start?.dateTime && new Date(ev.start.dateTime) > now);
    const pick = live || next;
    if (!pick) {
      el.innerHTML = '<p class="next-label">Next up</p><p class="next-none">Nothing else on the calendar.</p>';
      el.hidden = false;
      return;
    }
    const s = new Date(pick.start.dateTime);
    const at = s.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const day = this._isToday(s) ? '' : this._isTomorrow(s) ? 'Tomorrow, ' : s.toLocaleDateString('en-US', { weekday: 'short' }) + ', ';
    let when;
    if (pick === live) {
      const e = new Date(pick.end.dateTime);
      when = 'Now, until ' + e.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    } else {
      const mins = Math.round((s - now) / 60000);
      const rel = mins < 1 ? 'starting now' : mins < 60 ? `in ${mins} min` : mins < 60 * 12 ? `in ${Math.round(mins / 60)} hr` : '';
      when = day + at + (rel ? ' · ' + rel : '');
    }
    el.hidden = false;
    el.classList.toggle('is-now', pick === live);
    el.innerHTML = `<p class="next-label">${pick === live ? 'Happening now' : 'Next up'}</p>
      <p class="next-title">${Hub.utils.esc(pick.summary || 'Untitled')}</p>
      <p class="next-when">${Hub.utils.esc(when)}</p>`;
  },

  /**
   * Force refresh calendar (clears cache)
   */
  async refreshCalendar() {
    this._cache = null;
    await this.renderDashboard();
  },

  /**
   * Show setup instructions
   */
  showSetupInstructions() {
    alert(
      'Google Calendar setup:\n\n' +
      'Calendar permissions are now requested automatically!\n\n' +
      'If you\'re seeing this message:\n\n' +
      '1. Sign out of Home Hub\n' +
      '2. Sign back in with Google\n' +
      '3. Click "Allow" when Google asks for calendar access\n\n' +
      'Note: Admin may need to enable Calendar API in Google Cloud Console first.\n\n' +
      'After signing in, your calendar will appear here automatically!'
    );
  },

  // Helper functions
  _isToday(date) {
    const today = new Date();
    return date.getDate() === today.getDate() &&
           date.getMonth() === today.getMonth() &&
           date.getFullYear() === today.getFullYear();
  },

  _isTomorrow(date) {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return date.getDate() === tomorrow.getDate() &&
           date.getMonth() === tomorrow.getMonth() &&
           date.getFullYear() === tomorrow.getFullYear();
  }
};
