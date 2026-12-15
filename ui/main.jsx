// HomeHub's Astryx layer. Loads Meta's Astryx design system (theme tokens,
// fonts and components), wraps the app in an Astryx AppShell, and draws the
// pages that have moved to Astryx components so far (Tools, Settings).
import '@astryxdesign/theme-neutral/fonts.css';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './hub.css';

import { Component, StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal } from 'react-dom';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import { Shell } from './Shell.jsx';
// The Tools page loads in its own chunk so the shell paints first.
const ToolsPage = lazy(() => import('./Tools.jsx').then(m => ({ default: m.ToolsPage })));
const SettingsPage = lazy(() => import('./Settings.jsx').then(m => ({ default: m.SettingsPage })));

// HomeHub keeps its own light/dark choice (Settings > Theme, stored by
// tools.js on <html data-theme>). Feed that to Astryx so the two never fight.
const htmlMode = () => (document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
function HubTheme({ children }) {
  const [mode, setMode] = useState(htmlMode);
  useEffect(() => {
    const mo = new MutationObserver(() => {
      const v = document.documentElement.getAttribute('data-theme');
      if (v === 'light' || v === 'dark') setMode(v);
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => mo.disconnect();
  }, []);
  return <Theme theme={neutralTheme} mode={mode}>{children}</Theme>;
}

// If any Astryx part fails to draw, React would remove the whole shell and,
// with it, the page tree inside it, leaving a blank screen. This keeps the
// app usable instead: a part that fails just isn't shown, and if the shell
// itself fails the vanilla pages go back on screen without it.
const isChunkError = (e) => /dynamically imported module|Importing a module script failed|error loading dynamically|Failed to fetch dynamically/i.test(String(e?.message || e));
function reloadOnceForNewVersion() {
  try {
    if (sessionStorage.getItem('hub.chunkReload')) return false;
    sessionStorage.setItem('hub.chunkReload', '1');
  } catch (_) { return false; }
  window.location.reload();
  return true;
}
class Guard extends Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error) {
    console.error('[HubUI] ' + (this.props.name || 'part') + ' failed:', error);
    window.HubReportError?.('ui:' + (this.props.name || 'part'), error);
    if (isChunkError(error) && reloadOnceForNewVersion()) return;
    this.props.onFail?.();
  }
  render() { return this.state.failed ? null : this.props.children; }
}

function mount() {
  const appEl = document.getElementById('app');
  const rootEl = document.getElementById('hub-shell');
  if (!appEl || !rootEl || !window.Hub?.tools) return;

  // The Tools page is drawn here now: clear the vanilla frame so tools.js
  // finds no #toolTimers etc. and only keeps state, alarms and the dashboard.
  const toolsPage = document.getElementById('toolsPage');
  let toolsHost = null;
  if (toolsPage) {
    toolsPage.replaceChildren();
    toolsHost = document.createElement('div');
    toolsPage.appendChild(toolsHost);
  }

  // Same for Settings: app.js sees has-astryx-settings and hands loading and
  // saving to the Astryx page through Hub.app.settingsValues / saveSettingsValues.
  const settingsPage = document.getElementById('settingsPage');
  let settingsHost = null;
  if (settingsPage && window.Hub?.app?.saveSettingsValues) {
    settingsPage.replaceChildren();
    settingsHost = document.createElement('div');
    settingsPage.appendChild(settingsHost);
    document.documentElement.classList.add('has-astryx-settings');
  }

  document.documentElement.classList.add('has-astryx-shell');
  const restoreVanilla = () => {
    // Put the page tree back where it started and bring back the old nav.
    if (!appEl.isConnected) rootEl.parentNode.insertBefore(appEl, rootEl.nextSibling);
    document.documentElement.classList.remove('has-astryx-shell');
  };
  // Once the page has run for a while without a chunk error, allow the
  // one-time reload again for the next new version.
  setTimeout(() => { try { sessionStorage.removeItem('hub.chunkReload'); } catch (_) { /* ignore */ } }, 20000);
  createRoot(rootEl).render(
    <StrictMode>
      <HubTheme>
        <Guard name="shell" onFail={restoreVanilla}><Shell appEl={appEl} /></Guard>
        {toolsHost ? createPortal(<Guard name="tools"><Suspense fallback={null}><ToolsPage /></Suspense></Guard>, toolsHost) : null}
        {settingsHost ? createPortal(<Guard name="settings"><Suspense fallback={null}><SettingsPage /></Suspense></Guard>, settingsHost) : null}
      </HubTheme>
    </StrictMode>
  );
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
else mount();
