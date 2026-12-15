// ============================================================
// public/assets/tools.js — kiosk tools
//
//   Timers       several at once, survive a reload, full-screen alarm
//   Notes        family board; Supabase table household_notes when it
//                exists, otherwise kept on this device
//   Countdowns   days until the things the family is waiting for
//   Sky          sunrise, sunset, daylight and moon phase for home
//   Picker       whose turn, coin flip, dice
//   Stopwatch    with laps
//   Theme        dark / light / automatic
//
// Everything here works offline and needs no new server code.
// ============================================================
window.Hub = window.Hub || {};

Hub.tools = (() => {
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
  };
  const esc = (s) => (Hub.utils?.esc ? Hub.utils.esc(String(s ?? '')) : String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const $ = (id) => document.getElementById(id);
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const pad = (n) => String(n).padStart(2, '0');

  // Change feed for the React (Astryx) Tools page: every render below calls emit().
  const subs = new Set();
  let version = 0, snap = null;
  function emit() { version++; subs.forEach(fn => { try { fn(); } catch (e) { console.error('[Tools] subscriber', e); } }); }
  function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }

  // ── Formatting ────────────────────────────────────────────
  function fmtLeft(ms) {
    const t = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }
  function fmtClock(d) {
    let h = d.getHours(); const m = pad(d.getMinutes());
    const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
    return { hm: `${h}:${m}`, ap };
  }
  function fmtTime(d) {
    if (!d || isNaN(d)) return '—';
    const { hm, ap } = fmtClock(d); return `${hm} ${ap}`;
  }
  function relTime(iso) {
    const diff = (Date.now() - new Date(iso).getTime()) / 1000;
    if (diff < 60) return 'just now';
    if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)} hr ago`;
    const d = Math.floor(diff / 86400); return d === 1 ? 'yesterday' : `${d} days ago`;
  }

  // ══════════════════════════════════════════════════════════
  // THEME
  // ══════════════════════════════════════════════════════════
  function resolveTheme(pref) {
    if (pref !== 'auto') return pref === 'light' ? 'light' : 'dark';
    const mq = window.matchMedia?.('(prefers-color-scheme: light)');
    if (mq && mq.media !== 'not all' && window.matchMedia('(prefers-color-scheme: dark)').matches !== mq.matches) {
      return mq.matches ? 'light' : 'dark';
    }
    const h = new Date().getHours();
    return h >= 7 && h < 19 ? 'light' : 'dark';
  }
  function applyTheme() {
    let pref = 'dark';
    try { pref = localStorage.getItem('hub.theme') || 'dark'; } catch { /* storage blocked */ }
    const t = resolveTheme(pref);
    document.documentElement.setAttribute('data-theme', t);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'light' ? '#ffffff' : '#1b1b1b');
    document.querySelectorAll('[data-theme-choice]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.themeChoice === pref)));
  }
  function getThemePref() {
    try { return localStorage.getItem('hub.theme') || 'dark'; } catch { return 'dark'; }
  }
  function setTheme(pref) {
    try { localStorage.setItem('hub.theme', pref); } catch { /* ignore */ }
    applyTheme();
  }

  // ══════════════════════════════════════════════════════════
  // CLOCK (dashboard rail)
  // ══════════════════════════════════════════════════════════
  function tickClock() {
    const el = $('dashClock'); if (!el) return;
    const { hm, ap } = fmtClock(new Date());
    const html = `${hm}<small>${ap}</small>`;
    if (el.innerHTML !== html) el.innerHTML = html;
  }

  // ══════════════════════════════════════════════════════════
  // TIMERS
  // ══════════════════════════════════════════════════════════
  const PRESETS = [1, 3, 5, 10, 15, 20, 30, 45, 60];
  let timers = LS.get('hub.timers', []);
  const saveTimers = () => LS.set('hub.timers', timers);

  function addTimer(minutes, name) {
    const ms = Math.round(minutes * 60000);
    if (!(ms > 0) || ms > 24 * 3600000) { Hub.ui?.toast?.('Pick a time between 1 second and 24 hours', 'error'); return; }
    timers.push({ id: uid(), name: (name || '').trim() || `${minutes >= 1 ? minutes + ' min' : Math.round(minutes * 60) + ' sec'} timer`, ends: Date.now() + ms, total: ms, paused: null, done: false });
    saveTimers(); renderTimers(); unlockAudio();
  }
  function cancelTimer(id) { timers = timers.filter(t => t.id !== id); saveTimers(); renderTimers(); if (!timers.some(t => t.done)) stopAlarm(); }
  function pauseTimer(id) {
    const t = timers.find(x => x.id === id); if (!t || t.done) return;
    if (t.paused == null) { t.paused = t.ends - Date.now(); } else { t.ends = Date.now() + t.paused; t.paused = null; }
    saveTimers(); renderTimers();
  }
  function addMinute(id) {
    const t = timers.find(x => x.id === id); if (!t) return;
    if (t.done) { t.done = false; t.ends = Date.now() + 60000; t.total = 60000; }
    else if (t.paused != null) t.paused += 60000; else t.ends += 60000;
    t.total += 60000; saveTimers(); renderTimers(); if (!timers.some(x => x.done)) stopAlarm();
  }
  const leftOf = (t) => t.paused != null ? t.paused : t.ends - Date.now();

  function checkTimers() {
    let fired = null;
    for (const t of timers) {
      if (!t.done && t.paused == null && t.ends <= Date.now()) { t.done = true; fired = t; }
    }
    if (fired) { saveTimers(); startAlarm(fired); emit(); }
    updateTimerText();
  }
  function updateTimerText() {
    document.querySelectorAll('[data-timer-left]').forEach(el => {
      const t = timers.find(x => x.id === el.dataset.timerLeft);
      if (t) el.textContent = t.done ? 'Done' : fmtLeft(leftOf(t));
    });
    document.querySelectorAll('[data-timer-bar]').forEach(el => {
      const t = timers.find(x => x.id === el.dataset.timerBar);
      if (t) el.style.width = (t.done ? 100 : Math.min(100, 100 - (leftOf(t) / t.total) * 100)).toFixed(1) + '%';
    });
  }

  function renderTimers() {
    // Dashboard strip: only running/finished timers
    const strip = $('dashTimers');
    if (strip) {
      strip.innerHTML = timers.map(t => `
        <div class="timer-row${t.done ? ' done' : ''}">
          <span class="t-name">${esc(t.name)}${t.paused != null ? ' · paused' : ''}</span>
          <span class="t-left" data-timer-left="${t.id}">${t.done ? 'Done' : fmtLeft(leftOf(t))}</span>
          <button class="icon-btn" style="width:32px;height:32px;${t.done ? 'background:rgba(255,255,255,.2);color:#fff;' : ''}" aria-label="Clear ${esc(t.name)}" onclick="Hub.tools.cancelTimer('${t.id}')">✕</button>
        </div>`).join('');
    }
    emit();
    const box = $('toolTimers'); if (!box) return;
    box.innerHTML = `
      <div class="card-title"><h2>Timers</h2><span class="meta">${timers.length ? timers.length + ' running' : 'Several can run at once'}</span></div>
      <div class="preset-row" style="margin-bottom:12px;">
        ${PRESETS.map(m => `<button class="chip" onclick="Hub.tools.addTimer(${m})">${m < 60 ? m + ' min' : '1 hr'}</button>`).join('')}
      </div>
      <form onsubmit="event.preventDefault();Hub.tools._customTimer(this)" style="display:grid;grid-template-columns:1fr 84px 84px auto;gap:8px;margin-bottom:12px;">
        <input class="input" name="name" placeholder="Name (Pasta, Laundry…)" maxlength="40" aria-label="Timer name">
        <input class="input" name="min" type="number" min="0" max="1440" placeholder="min" aria-label="Minutes">
        <input class="input" name="sec" type="number" min="0" max="59" placeholder="sec" aria-label="Seconds">
        <button class="btn btn-primary" type="submit">Start</button>
      </form>
      ${timers.length ? timers.map(t => `
        <div style="padding:12px 0;border-top:1px solid var(--divider);">
          <div style="display:flex;align-items:center;gap:12px;">
            <div style="flex:1;min-width:0;">
              <strong style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.name)}</strong>
              <span class="meta" style="color:var(--text-2);font-size:13px;">${t.done ? 'Finished' : t.paused != null ? 'Paused' : 'Ends ' + fmtTime(new Date(t.ends))}</span>
            </div>
            <span class="big-num" style="font-size:32px;${t.done ? 'color:var(--negative-text)' : ''}" data-timer-left="${t.id}">${t.done ? 'Done' : fmtLeft(leftOf(t))}</span>
          </div>
          <div class="progress-bar" style="height:4px;margin:10px 0;"><div class="progress-fill" data-timer-bar="${t.id}" style="width:0%;transition:none;"></div></div>
          <div style="display:flex;gap:8px;">
            <button class="btn btn-secondary" onclick="Hub.tools.addMinute('${t.id}')">+1 min</button>
            ${t.done ? '' : `<button class="btn btn-secondary" onclick="Hub.tools.pauseTimer('${t.id}')">${t.paused != null ? 'Resume' : 'Pause'}</button>`}
            <button class="btn btn-ghost" style="margin-left:auto;" onclick="Hub.tools.cancelTimer('${t.id}')">${t.done ? 'Clear' : 'Cancel'}</button>
          </div>
        </div>`).join('') : '<p class="empty">Tap a time to start a timer.</p>'}`;
    updateTimerText();
  }
  function startTimer(min, sec, name) {
    const total = (Number(min) || 0) + (Number(sec) || 0) / 60;
    if (!(total > 0)) return false;
    addTimer(total, name); return true;
  }
  function _customTimer(form) {
    if (!startTimer(parseFloat(form.min.value || '0'), parseFloat(form.sec.value || '0'), form.name.value)) { form.min.focus(); return; }
    form.reset();
  }

  // Alarm: full-screen, loud enough to hear from the next room, stops itself after 2 minutes.
  let audioCtx = null, beepTimer = null, alarmStop = null;
  function unlockAudio() {
    try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === 'suspended') audioCtx.resume(); } catch { /* no audio */ }
  }
  function beep() {
    if (!audioCtx) return;
    const t0 = audioCtx.currentTime;
    [0, 0.18, 0.36].forEach(off => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, t0 + off); g.gain.exponentialRampToValueAtTime(0.35, t0 + off + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.15);
      o.connect(g).connect(audioCtx.destination); o.start(t0 + off); o.stop(t0 + off + 0.16);
    });
  }
  function startAlarm(t) {
    renderTimers();
    if (Hub.router?.current === 'standby') Hub.router.go('dashboard');
    let el = $('timerAlarm');
    if (!el) { el = document.createElement('div'); el.id = 'timerAlarm'; el.className = 'alarm'; el.setAttribute('role', 'alertdialog'); document.body.appendChild(el); }
    const done = timers.filter(x => x.done).map(x => x.name);
    el.innerHTML = `<div><h2>${esc(done.join(', '))}</h2><p>${done.length > 1 ? 'Timers are' : 'Timer is'} done</p>
      <div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;">
        <button class="btn" onclick="Hub.tools.dismissAlarm()">Stop</button>
        <button class="btn" style="background:rgba(255,255,255,.22);color:#fff;" onclick="Hub.tools.snooze()">+1 minute</button>
      </div></div>`;
    el.querySelector('button')?.focus();
    unlockAudio(); beep();
    clearInterval(beepTimer); beepTimer = setInterval(beep, 1200);
    clearTimeout(alarmStop); alarmStop = setTimeout(stopAlarm, 120000);
    try { navigator.vibrate?.([300, 150, 300]); } catch { /* ignore */ }
  }
  function stopAlarm() { clearInterval(beepTimer); beepTimer = null; clearTimeout(alarmStop); $('timerAlarm')?.remove(); }
  function dismissAlarm() { timers = timers.filter(t => !t.done); saveTimers(); stopAlarm(); renderTimers(); }
  function snooze() { timers.filter(t => t.done).forEach(t => { t.done = false; t.ends = Date.now() + 60000; t.total = 60000; }); saveTimers(); stopAlarm(); renderTimers(); }
  function openTimerSheet() {
    Hub.router.go('tools');
    setTimeout(() => { $('toolTimers')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); $('toolTimers')?.querySelector('input[name="name"]')?.focus(); }, 60);
  }

  // ══════════════════════════════════════════════════════════
  // NOTES — Supabase household_notes, falling back to this device
  // ══════════════════════════════════════════════════════════
  const NOTE_COLORS = { blue: 'var(--accent-text)', green: 'var(--positive)', yellow: 'var(--warning)', red: 'var(--negative)', purple: 'var(--special)' };
  const NOTE_NAMES = Object.keys(NOTE_COLORS);
  let notes = [];
  let notesMode = 'local';      // 'cloud' once the table answers
  let notesLoadedAt = 0;

  function cloudReady() { return !!(Hub.sb && Hub.state?.household_id); }
  async function loadNotes(force) {
    if (!force && Date.now() - notesLoadedAt < 30000) return renderNotes();
    notesLoadedAt = Date.now();
    if (cloudReady()) {
      try {
        const { data, error } = await Hub.sb.from('household_notes')
          .select('id, body, color, author, created_at')
          .eq('household_id', Hub.state.household_id)
          .order('created_at', { ascending: false }).limit(30);
        if (error) throw error;
        notesMode = 'cloud'; notes = data || [];
        return renderNotes();
      } catch (e) {
        // Table not created yet (migration-household-notes.sql) or offline — use this device.
        console.info('[Tools] Notes on this device only:', e?.message || e);
      }
    }
    notesMode = 'local'; notes = LS.get('hub.notes', []);
    renderNotes();
  }
  async function addNote(body, color) {
    body = String(body || '').trim().slice(0, 500);
    if (!body) return false;
    if (!NOTE_COLORS[color]) color = 'blue';
    const author = String(Hub.utils?.getUserFirstName?.() || '').slice(0, 80);
    if (notesMode === 'cloud' && cloudReady()) {
      const { data, error } = await Hub.sb.from('household_notes')
        .insert({ household_id: Hub.state.household_id, body, color, author })
        .select('id, body, color, author, created_at').single();
      if (error) { Hub.ui?.toast?.('Could not save the note: ' + error.message, 'error'); return false; }
      notes.unshift(data);
    } else {
      notes.unshift({ id: uid(), body, color, author, created_at: new Date().toISOString() });
      LS.set('hub.notes', notes);
    }
    renderNotes(); return true;
  }
  async function removeNote(id) {
    if (notesMode === 'cloud' && cloudReady()) {
      const { error } = await Hub.sb.from('household_notes').delete().eq('id', id);
      if (error) { Hub.ui?.toast?.('Could not remove the note', 'error'); return; }
    }
    notes = notes.filter(n => n.id !== id);
    if (notesMode === 'local') LS.set('hub.notes', notes);
    renderNotes();
  }
  function noteHtml(n) {
    return `<div class="note" style="--note-c:${NOTE_COLORS[n.color] || NOTE_COLORS.blue}">
      <p>${esc(n.body)}</p>
      <div class="note-meta">${n.author ? esc(n.author) + ' · ' : ''}${relTime(n.created_at)}</div>
      <button class="note-x" aria-label="Remove note" onclick="Hub.tools.removeNote('${esc(n.id)}')">✕</button>
    </div>`;
  }
  function renderNotes() {
    const dash = $('dashNotes');
    if (dash) dash.innerHTML = notes.length ? notes.slice(0, 4).map(noteHtml).join('') + (notes.length > 4 ? `<button class="card-link" style="margin:4px 0 0;" onclick="Hub.router.go('tools')">${notes.length - 4} more</button>` : '') : '<p class="empty">No notes yet. Leave one for the family.</p>';
    emit();
    const box = $('toolNotes'); if (!box) return;
    box.innerHTML = `
      <div class="card-title"><h2>Family notes</h2><span class="meta">${notesMode === 'cloud' ? 'Shared with the household' : 'Saved on this device'}</span></div>
      <form onsubmit="event.preventDefault();Hub.tools._submitNote(this)" style="margin-bottom:12px;">
        <textarea class="input" name="body" rows="2" maxlength="500" placeholder="Back at 6. Dinner's in the fridge." aria-label="Note"></textarea>
        <div style="display:flex;align-items:center;gap:8px;margin-top:8px;">
          ${NOTE_NAMES.map((c, i) => `<label style="display:inline-grid;place-items:center;width:32px;height:32px;cursor:pointer;"><input type="radio" name="color" value="${c}" ${i === 0 ? 'checked' : ''} style="position:absolute;opacity:0;" aria-label="${c}"><span style="width:20px;height:20px;border-radius:50%;background:${NOTE_COLORS[c]};box-shadow:0 0 0 2px var(--surface),0 0 0 4px transparent;" class="swatch"></span></label>`).join('')}
          <button class="btn btn-primary" type="submit" style="margin-left:auto;">Post</button>
        </div>
      </form>
      <div class="note-list">${notes.length ? notes.map(noteHtml).join('') : '<p class="empty">Nothing on the board.</p>'}</div>
      ${notesMode === 'local' ? '<p class="text-xs text-gray-500" style="margin:12px 0 0;">To share notes across devices, run migration-household-notes.sql in Supabase.</p>' : ''}`;
    box.querySelectorAll('input[name="color"]').forEach(r => {
      const sync = () => box.querySelectorAll('.swatch').forEach((s, i) => { s.style.boxShadow = `0 0 0 2px var(--surface),0 0 0 4px ${box.querySelectorAll('input[name="color"]')[i].checked ? 'var(--text)' : 'transparent'}`; });
      r.addEventListener('change', sync); sync();
    });
  }
  async function _submitNote(form) {
    const ok = await addNote(form.body.value, form.color.value);
    if (ok) form.reset();
  }
  function openNoteComposer() {
    let m = $('noteComposer');
    if (!m) {
      m = document.createElement('div'); m.id = 'noteComposer'; m.className = 'modal-overlay';
      m.innerHTML = `<div class="card max-w-lg w-full" role="dialog" aria-labelledby="noteComposerTitle">
        <div class="card-title"><h2 id="noteComposerTitle">New note</h2></div>
        <textarea id="noteComposerBody" class="input" rows="4" maxlength="500" placeholder="Back at 6. Dinner's in the fridge."></textarea>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
          <button class="btn btn-secondary" onclick="document.getElementById('noteComposer').classList.add('hidden')">Cancel</button>
          <button class="btn btn-primary" id="noteComposerSave">Post</button>
        </div></div>`;
      m.addEventListener('click', e => { if (e.target === m) m.classList.add('hidden'); });
      document.body.appendChild(m);
      $('noteComposerSave').onclick = async () => {
        if (await addNote($('noteComposerBody').value, 'blue')) { $('noteComposerBody').value = ''; m.classList.add('hidden'); }
      };
    }
    m.classList.remove('hidden');
    setTimeout(() => $('noteComposerBody')?.focus(), 30);
  }

  // ══════════════════════════════════════════════════════════
  // COUNTDOWNS
  // ══════════════════════════════════════════════════════════
  function nextOccurrence(month, day) {
    const now = new Date(); const y = now.getFullYear();
    let d = new Date(y, month - 1, day);
    if (d < new Date(y, now.getMonth(), now.getDate())) d = new Date(y + 1, month - 1, day);
    return d;
  }
  function defaultCountdowns() {
    const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return [
      { id: 'xmas', name: 'Christmas', date: iso(nextOccurrence(12, 25)), yearly: true },
      { id: 'ny', name: "New Year's Day", date: iso(nextOccurrence(1, 1)), yearly: true },
    ];
  }
  let countdowns = LS.get('hub.countdowns', null) || defaultCountdowns();
  function daysUntil(isoDate) {
    const [y, m, d] = isoDate.split('-').map(Number);
    const target = new Date(y, m - 1, d); const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((target - today) / 86400000);
  }
  function rollYearly() {
    let changed = false;
    countdowns.forEach(c => {
      if (c.yearly && daysUntil(c.date) < 0) {
        const [, m, d] = c.date.split('-').map(Number); const n = nextOccurrence(m, d);
        c.date = `${n.getFullYear()}-${pad(m)}-${pad(d)}`; changed = true;
      }
    });
    if (changed) LS.set('hub.countdowns', countdowns);
  }
  function renderCountdowns() {
    rollYearly(); emit();
    const box = $('toolCountdowns'); if (!box) return;
    const list = [...countdowns].sort((a, b) => daysUntil(a.date) - daysUntil(b.date));
    box.innerHTML = `
      <div class="card-title"><h2>Countdowns</h2></div>
      ${list.map(c => { const n = daysUntil(c.date); const [y, m, d] = c.date.split('-').map(Number);
        return `<div class="countdown-row">
          <span class="cd-days">${n < 0 ? '—' : n}</span>
          <span class="cd-name"><strong>${esc(c.name)}</strong><span>${n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n < 0 ? 'Passed' : 'days'} · ${new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}${c.yearly ? ' · every year' : ''}</span></span>
          <button class="icon-btn" style="width:32px;height:32px;background:none;color:var(--text-3);" aria-label="Remove ${esc(c.name)}" onclick="Hub.tools.removeCountdown('${esc(c.id)}')">✕</button>
        </div>`; }).join('') || '<p class="empty">Add a birthday, trip or game day.</p>'}
      <form onsubmit="event.preventDefault();Hub.tools._submitCountdown(this)" style="display:grid;grid-template-columns:1fr 150px auto;gap:8px;margin-top:12px;">
        <input class="input" name="name" placeholder="Lyla's birthday" maxlength="40" required aria-label="Event">
        <input class="input" name="date" type="date" required aria-label="Date">
        <button class="btn btn-secondary" type="submit">Add</button>
        <label style="grid-column:1/-1;display:flex;align-items:center;gap:8px;font-size:14px;color:var(--text-2);"><input type="checkbox" name="yearly"> Repeats every year</label>
      </form>`;
  }
  function addCountdown(name, date, yearly) {
    name = String(name || '').trim().slice(0, 40);
    if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return false;
    countdowns.push({ id: uid(), name, date, yearly: !!yearly });
    LS.set('hub.countdowns', countdowns); renderCountdowns(); return true;
  }
  function _submitCountdown(form) {
    if (addCountdown(form.name.value, form.date.value, form.yearly.checked)) form.reset();
  }
  function removeCountdown(id) { countdowns = countdowns.filter(c => c.id !== id); LS.set('hub.countdowns', countdowns); renderCountdowns(); }

  // ══════════════════════════════════════════════════════════
  // SKY — NOAA sunrise equation + synodic moon phase
  // ══════════════════════════════════════════════════════════
  const rad = Math.PI / 180;
  function sunTimes(date, lat, lon) {
    // Returns { rise, set } as Date (local), or null fields for polar day/night.
    const day = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 12));
    const J = day.getTime() / 86400000 + 2440587.5;
    const n = Math.round(J - 2451545.0 - 0.0009 + lon / 360);
    const Jstar = 2451545.0 + 0.0009 - lon / 360 + n;
    const M = (357.5291 + 0.98560028 * (Jstar - 2451545.0)) % 360;
    const C = 1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad);
    const L = (M + 102.9372 + C + 180) % 360;
    const Jtransit = Jstar + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * L * rad);
    const dec = Math.asin(Math.sin(L * rad) * Math.sin(23.4397 * rad));
    const cosH = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(dec)) / (Math.cos(lat * rad) * Math.cos(dec));
    if (cosH > 1 || cosH < -1) return { rise: null, set: null, polar: cosH > 1 ? 'night' : 'day' };
    const H = Math.acos(cosH) / rad;
    const toDate = (j) => new Date((j - 2440587.5) * 86400000);
    return { rise: toDate(Jtransit - H / 360), set: toDate(Jtransit + H / 360), noon: toDate(Jtransit) };
  }
  function moonPhase(date) {
    const synodic = 29.530588853;
    const ref = Date.UTC(2000, 0, 6, 18, 14); // a known new moon
    const age = (((date.getTime() - ref) / 86400000) % synodic + synodic) % synodic;
    const frac = age / synodic;
    const illum = Math.round((1 - Math.cos(2 * Math.PI * frac)) / 2 * 100);
    const names = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
    // Name the four exact phases only within about a day of them.
    const near = (t) => Math.abs(((age - t * synodic) % synodic + synodic * 1.5) % synodic - synodic / 2) < 0.6;
    let name;
    if (near(0)) name = names[0];
    else if (near(0.25)) name = names[2];
    else if (near(0.5)) name = names[4];
    else if (near(0.75)) name = names[6];
    else name = names[frac < 0.25 ? 1 : frac < 0.5 ? 3 : frac < 0.75 ? 5 : 7];
    const toFull = ((0.5 - frac + 1) % 1) * synodic;
    return { age, frac, illum, name, daysToFull: Math.round(toFull) };
  }
  function moonSvg(frac) {
    // Lit portion drawn with two arcs; frac 0 = new, .5 = full.
    const r = 28, cx = 32, cy = 32;
    const k = Math.cos(2 * Math.PI * frac); // 1 new → -1 full
    const rx = Math.abs(k) * r;
    const waxing = frac < 0.5;
    const outer = `M${cx},${cy - r} A${r},${r} 0 0 ${waxing ? 1 : 0} ${cx},${cy + r}`;
    const inner = `A${rx},${r} 0 0 ${(waxing ? k > 0 : k < 0) ? 0 : 1} ${cx},${cy - r}`;
    return `<svg width="64" height="64" viewBox="0 0 64 64" aria-hidden="true"><circle cx="${cx}" cy="${cy}" r="${r}" fill="#3a3b3c"/><path d="${outer} ${inner}Z" fill="#f3f0e6"/></svg>`;
  }
  function renderSky() {
    const box = $('toolSky'); if (!box) return;
    const loc = Hub.utils?.getLocation?.() || { name: 'Home', lat: 40.03, lon: -82.86 };
    const now = new Date();
    const today = sunTimes(now, +loc.lat, +loc.lon);
    const tmr = sunTimes(new Date(now.getTime() + 86400000), +loc.lat, +loc.lon);
    const len = (t) => t.rise && t.set ? (t.set - t.rise) / 60000 : null;
    const dl = len(today), dlT = len(tmr);
    const diff = dl != null && dlT != null ? Math.round((dlT - dl) * 60) : null;
    const mp = moonPhase(now);
    const fmtLen = (m) => m == null ? '—' : `${Math.floor(m / 60)} h ${Math.round(m % 60)} m`;
    let next = '';
    const fmtDur = (ms) => { const m = Math.round(ms / 60000), h = Math.floor(m / 60); return h ? `${h} h ${m % 60} min` : `${m} min`; };
    if (today.rise && now < today.rise) next = `Sunrise in ${fmtDur(today.rise - now)}`;
    else if (today.set && now < today.set) next = `Sunset in ${fmtDur(today.set - now)}`;
    box.innerHTML = `
      <div class="card-title"><h2>Sun and moon</h2><span class="meta">${esc(loc.name)}</span></div>
      <div style="display:flex;gap:20px;align-items:center;flex-wrap:wrap;">
        <dl class="kv" style="flex:1;min-width:200px;margin:0;">
          <dt>Sunrise</dt><dd>${fmtTime(today.rise)}</dd>
          <dt>Sunset</dt><dd>${fmtTime(today.set)}</dd>
          <dt>Daylight</dt><dd>${fmtLen(dl)}${diff != null ? ` <span style="color:var(--text-2);font-weight:400;">(${diff >= 0 ? '+' : '−'}${Math.abs(diff)} s tomorrow)</span>` : ''}</dd>
          ${next ? `<dt>Next</dt><dd>${next}</dd>` : ''}
        </dl>
        <div style="display:flex;align-items:center;gap:12px;">
          ${moonSvg(mp.frac)}
          <div><strong style="display:block;">${mp.name}</strong><span style="color:var(--text-2);font-size:14px;">${mp.illum}% lit${mp.name === 'Full moon' ? '' : ` · full in ${mp.daysToFull} days`}</span></div>
        </div>
      </div>`;
  }

  // ══════════════════════════════════════════════════════════
  // PICKER — whose turn, coin, dice
  // ══════════════════════════════════════════════════════════
  let pickResult = '';
  function pick(kind) {
    const rnd = (n) => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
    const people = (window.HOME_HUB_CONFIG?.familyMembers || []).filter(Boolean);
    if (kind === 'person') pickResult = people.length ? people[rnd(people.length)] : 'Add family members in config.js';
    if (kind === 'coin') pickResult = rnd(2) ? 'Heads' : 'Tails';
    if (kind === 'dice') pickResult = `${rnd(6) + 1}`;
    if (kind === 'dice2') { const a = rnd(6) + 1, b = rnd(6) + 1; pickResult = `${a} + ${b} = ${a + b}`; }
    renderPicker(true);
  }
  function renderPicker(animate) {
    emit();
    const box = $('toolPicker'); if (!box) return;
    box.innerHTML = `
      <div class="card-title"><h2>Decide</h2><span class="meta">Settle it fairly</span></div>
      <div class="picker-result" id="pickResult" aria-live="polite">${pickResult ? esc(pickResult) : '<span class="empty">Pick an option</span>'}</div>
      <div class="preset-row" style="justify-content:center;margin-top:12px;">
        <button class="chip" onclick="Hub.tools.pick('person')">Whose turn</button>
        <button class="chip" onclick="Hub.tools.pick('coin')">Flip a coin</button>
        <button class="chip" onclick="Hub.tools.pick('dice')">Roll a die</button>
        <button class="chip" onclick="Hub.tools.pick('dice2')">Roll two</button>
      </div>`;
    if (animate && !document.body.classList.contains('reduce-motion')) {
      $('pickResult')?.animate?.([{ transform: 'scale(.85)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }

  // ══════════════════════════════════════════════════════════
  // STOPWATCH
  // ══════════════════════════════════════════════════════════
  const sw = LS.get('hub.stopwatch', { start: null, acc: 0, laps: [] });
  const swElapsed = () => sw.acc + (sw.start ? Date.now() - sw.start : 0);
  function fmtSw(ms) { const cs = Math.floor(ms / 10) % 100, s = Math.floor(ms / 1000) % 60, m = Math.floor(ms / 60000); return `${pad(m)}:${pad(s)}.${pad(cs)}`; }
  function swToggle() { if (sw.start) { sw.acc += Date.now() - sw.start; sw.start = null; } else sw.start = Date.now(); LS.set('hub.stopwatch', sw); renderStopwatch(); }
  function swLap() { if (!sw.start) return; sw.laps.unshift(swElapsed()); sw.laps = sw.laps.slice(0, 20); LS.set('hub.stopwatch', sw); renderStopwatch(); }
  function swReset() { sw.start = null; sw.acc = 0; sw.laps = []; LS.set('hub.stopwatch', sw); renderStopwatch(); }
  function renderStopwatch() {
    emit();
    const box = $('toolStopwatch'); if (!box) return;
    box.innerHTML = `
      <div class="card-title"><h2>Stopwatch</h2></div>
      <div class="big-num" id="swDisplay" style="text-align:center;margin:8px 0 16px;">${fmtSw(swElapsed())}</div>
      <div style="display:flex;gap:8px;justify-content:center;">
        <button class="btn ${sw.start ? 'btn-secondary' : 'btn-primary'}" style="min-width:96px;" onclick="Hub.tools.swToggle()">${sw.start ? 'Stop' : swElapsed() ? 'Resume' : 'Start'}</button>
        <button class="btn btn-secondary" onclick="Hub.tools.swLap()" ${sw.start ? '' : 'disabled'}>Lap</button>
        <button class="btn btn-ghost" onclick="Hub.tools.swReset()" ${swElapsed() ? '' : 'disabled'}>Reset</button>
      </div>
      ${sw.laps.length ? `<ol style="margin:12px 0 0;padding:0;list-style:none;max-height:140px;overflow:auto;">${sw.laps.map((l, i) => `<li style="display:flex;justify-content:space-between;padding:6px 0;border-top:1px solid var(--divider);font-variant-numeric:tabular-nums;"><span style="color:var(--text-2);">Lap ${sw.laps.length - i}</span><span>${fmtSw(l)}</span></li>`).join('')}</ol>` : ''}`;
  }

  // ══════════════════════════════════════════════════════════
  // LIFECYCLE
  // ══════════════════════════════════════════════════════════
  let loop = null, slow = null;
  function start() {
    if (loop) return;
    applyTheme(); tickClock(); renderTimers();
    loop = setInterval(() => {
      tickClock(); checkTimers();
      if (sw.start) { const el = $('swDisplay'); if (el) el.textContent = fmtSw(swElapsed()); }
    }, 250);
    slow = setInterval(() => { applyTheme(); if (Hub.router?.current === 'tools') renderSky(); }, 60000);
    document.addEventListener('pointerdown', unlockAudio, { once: true, passive: true });
    // Keep timers in step when another tab or a reload changes them
    window.addEventListener('storage', (e) => { if (e.key === 'hub.timers') { timers = LS.get('hub.timers', []); renderTimers(); } if (e.key === 'hub.theme') applyTheme(); });
    if (timers.some(t => t.done)) startAlarm(timers.find(t => t.done));
  }
  function getState() {
    if (!snap || snap.v !== version) {
      rollYearly();
      snap = {
        v: version,
        timers: timers.map(t => ({ ...t })),
        notes: notes.slice(), notesMode,
        countdowns: [...countdowns].map(c => ({ ...c, days: daysUntil(c.date) })).sort((a, b) => a.days - b.days),
        pickResult,
        stopwatch: { start: sw.start, acc: sw.acc, laps: sw.laps.slice() },
        people: (window.HOME_HUB_CONFIG?.familyMembers || []).filter(Boolean),
      };
    }
    return snap;
  }
  function skyNow() {
    const loc = Hub.utils?.getLocation?.() || { name: 'Home', lat: 40.03, lon: -82.86 };
    const now = new Date();
    return { loc, today: sunTimes(now, +loc.lat, +loc.lon), tomorrow: sunTimes(new Date(now.getTime() + 86400000), +loc.lat, +loc.lon), moon: moonPhase(now) };
  }
  function renderDashboard() { start(); renderTimers(); loadNotes(false); tickClock(); }
  function render() {
    start(); renderTimers(); loadNotes(false); renderCountdowns(); renderSky(); renderPicker(false); renderStopwatch();
  }

  applyTheme();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  return {
    // public
    render, renderDashboard, setTheme, getThemePref, applyTheme,
    addTimer, cancelTimer, pauseTimer, addMinute, dismissAlarm, snooze, openTimerSheet,
    addNote, removeNote, loadNotes, openNoteComposer,
    removeCountdown, addCountdown, startTimer, pick, swToggle, swLap, swReset,
    subscribe, getState, skyNow, fmtLeft, fmtTime, fmtSw, relTime, unlockAudio, PRESETS, NOTE_NAMES,
    // form handlers
    _customTimer, _submitNote, _submitCountdown,
    // exposed for tests
    _sunTimes: sunTimes, _moonPhase: moonPhase, _daysUntil: daysUntil, _fmtLeft: fmtLeft,
  };
})();
