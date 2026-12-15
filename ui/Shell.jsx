// The app frame: Astryx AppShell with a SideNav on wide screens; below the
// breakpoint AppShell moves the same SideNav into its mobile drawer.
// HomeHub's pages are still the vanilla #app tree. The shell adopts that tree
// into its main landmark once, and never re-creates it, so audio and iframes
// on those pages keep playing.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppShell } from '@astryxdesign/core/AppShell';
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import { NavIcon } from '@astryxdesign/core/NavIcon';
import {
  HomeIcon, WeatherIcon, ChoresIcon, GroceryIcon, RadioIcon, MusicIcon,
  ToolsIcon, DogIcon, SettingsIcon, StandbyIcon,
} from './icons.jsx';

const MAIN = [
  { page: 'dashboard', label: 'Home', icon: HomeIcon },
  { page: 'weather', label: 'Weather', icon: WeatherIcon },
  { page: 'chores', label: 'Chores', icon: ChoresIcon },
  { page: 'grocery', label: 'Grocery', icon: GroceryIcon },
  { page: 'treats', label: 'Dog', icon: DogIcon },
];
const MEDIA = [
  { page: 'radio', label: 'Radio', icon: RadioIcon },
  { page: 'music', label: 'Music', icon: MusicIcon },
  { page: 'tools', label: 'Tools', icon: ToolsIcon },
];

function currentPage() {
  const h = window.location.hash.replace(/^#\/?/, '');
  return h || window.Hub?.router?.current || 'dashboard';
}

function useCurrentPage() {
  const [page, setPage] = useState(currentPage);
  useEffect(() => {
    const on = () => setPage(currentPage());
    window.addEventListener('hashchange', on);
    window.addEventListener('popstate', on);
    return () => { window.removeEventListener('hashchange', on); window.removeEventListener('popstate', on); };
  }, []);
  return page;
}

function Item({ page, label, icon, current, onGo }) {
  return (
    <SideNavItem
      label={label}
      icon={icon}
      href={`#/${page}`}
      isSelected={current === page}
      onClick={(e) => { e?.preventDefault?.(); onGo(); window.Hub?.router?.go(page); }}
    />
  );
}

// The wall display is touch only, so the side navigation stays a slim icon
// rail. A tap on the rail's empty space or its arrow opens a full menu with
// labels over the page (the page doesn't move). It folds back after a page
// is picked, a tap outside it, or a few seconds with no touch on it.
const IDLE_FOLD_MS = 6000;
function useRail() {
  const [isOpen, setOpen] = useState(false);
  const timer = useRef(0);
  const close = useCallback(() => setOpen(false), []);
  const arm = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), IDLE_FOLD_MS);
  }, []);
  const open = useCallback(() => { setOpen(true); arm(); }, [arm]);

  useEffect(() => {
    document.documentElement.classList.toggle('hub-rail-open', isOpen);
    if (!isOpen) { clearTimeout(timer.current); return undefined; }
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [isOpen]);

  // A tap on the rail itself (not on one of its icons) opens the menu.
  useEffect(() => {
    const onTap = (e) => {
      if (!e.target.closest?.('.astryx-app-shell-sidenav')) return;
      if (e.target.closest('a,button')) return;
      open();
    };
    document.addEventListener('click', onTap);
    return () => document.removeEventListener('click', onTap);
  }, [open]);

  useEffect(() => () => clearTimeout(timer.current), []);
  return { isOpen, open, close, arm };
}

export function Shell({ appEl }) {
  const current = useCurrentPage();
  const rail = useRail();

  // Adopt the vanilla page tree into the main landmark.
  const host = useCallback((el) => { if (el && appEl && appEl.parentNode !== el) el.appendChild(appEl); }, [appEl]);

  const heading = (
    <SideNavHeading
      icon={<NavIcon icon={<HomeIcon style={{ width: 16, height: 16 }} />} />}
      heading="HomeHub"
      headingHref="#/dashboard"
    />
  );
  const items = (onGo) => ({
    footer: (
      <SideNavSection title="Device" isHeaderHidden>
        <Item page="standby" label="Standby" icon={StandbyIcon} current={current} onGo={onGo} />
        <Item page="settings" label="Settings" icon={SettingsIcon} current={current} onGo={onGo} />
      </SideNavSection>
    ),
    body: (
      <>
        <SideNavSection title="Home" isHeaderHidden>
          {MAIN.map(i => <Item key={i.page} {...i} current={current} onGo={onGo} />)}
        </SideNavSection>
        <SideNavSection title="Media and tools">
          {MEDIA.map(i => <Item key={i.page} {...i} current={current} onGo={onGo} />)}
        </SideNavSection>
      </>
    ),
  });

  // Always the icon rail; its arrow opens the full menu instead.
  const railItems = items(rail.close);
  const nav = (
    <SideNav
      collapsible={{
        hasButton: true,
        buttonLabel: 'Open navigation',
        isCollapsed: true,
        onCollapsedChange: (collapsed) => { if (!collapsed) rail.open(); },
      }}
      header={heading}
      footer={railItems.footer}
    >
      {railItems.body}
    </SideNav>
  );

  const menuItems = items(rail.close);
  const menu = rail.isOpen ? (
    <>
      <div className="hub-rail-scrim" onPointerDown={(e) => { e.preventDefault(); rail.close(); }} aria-hidden="true" />
      <div className="hub-rail-menu" role="dialog" aria-label="Navigation" onPointerDown={rail.arm}>
        <SideNav
          collapsible={{ hasButton: true, buttonLabel: 'Close navigation', isCollapsed: false, onCollapsedChange: (c) => { if (c) rail.close(); } }}
          header={heading}
          footer={menuItems.footer}
        >
          {menuItems.body}
        </SideNav>
      </div>
    </>
  ) : null;

  return (
    <AppShell height="auto" variant="surface" contentPadding={0} sideNav={nav}>
      <div ref={host} className="hub-main" />
      {menu}
    </AppShell>
  );
}
