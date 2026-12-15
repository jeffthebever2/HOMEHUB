// HomeHub's Astryx layer. Loads Meta's Astryx design system (theme tokens,
// fonts and components), wraps the app in an Astryx AppShell, and draws the
// pages that have moved to Astryx components so far (Tools).
import '@astryxdesign/theme-neutral/fonts.css';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './hub.css';

import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal } from 'react-dom';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import { Shell } from './Shell.jsx';
// The Tools page loads in its own chunk so the shell paints first.
const ToolsPage = lazy(() => import('./Tools.jsx').then(m => ({ default: m.ToolsPage })));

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

  document.documentElement.classList.add('has-astryx-shell');
  createRoot(rootEl).render(
    <StrictMode>
      <HubTheme>
        <Shell appEl={appEl} />
        {toolsHost ? createPortal(<Suspense fallback={null}><ToolsPage /></Suspense>, toolsHost) : null}
      </HubTheme>
    </StrictMode>
  );
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
else mount();
