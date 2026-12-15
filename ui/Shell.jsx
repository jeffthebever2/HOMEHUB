// The app frame: Astryx AppShell with a SideNav on wide screens; below the
// breakpoint AppShell moves the same SideNav into its mobile drawer.
// HomeHub's pages are still the vanilla #app tree. The shell adopts that tree
// into its main landmark once, and never re-creates it, so audio and iframes
// on those pages keep playing.
import { useCallback, useEffect, useState } from 'react';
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

function go(page) {
  return (e) => { e?.preventDefault?.(); window.Hub?.router?.go(page); };
}

function Item({ page, label, icon, current }) {
  return (
    <SideNavItem
      label={label}
      icon={icon}
      href={`#/${page}`}
      isSelected={current === page}
      onClick={go(page)}
    />
  );
}

export function Shell({ appEl }) {
  const current = useCurrentPage();

  // Adopt the vanilla page tree into the main landmark.
  const host = useCallback((el) => { if (el && appEl && appEl.parentNode !== el) el.appendChild(appEl); }, [appEl]);

  const nav = (
    <SideNav
      collapsible={{ hasButton: true, buttonLabel: 'Collapse navigation' }}
      header={
        <SideNavHeading
          icon={<NavIcon icon={<HomeIcon style={{ width: 16, height: 16 }} />} />}
          heading="HomeHub"
          headingHref="#/dashboard"
        />
      }
      footer={
        <SideNavSection title="Device" isHeaderHidden>
          <Item page="standby" label="Standby" icon={StandbyIcon} current={current} />
          <Item page="settings" label="Settings" icon={SettingsIcon} current={current} />
        </SideNavSection>
      }
    >
      <SideNavSection title="Home" isHeaderHidden>
        {MAIN.map(i => <Item key={i.page} {...i} current={current} />)}
      </SideNavSection>
      <SideNavSection title="Media and tools">
        {MEDIA.map(i => <Item key={i.page} {...i} current={current} />)}
      </SideNavSection>
    </SideNav>
  );

  return (
    <AppShell height="auto" variant="surface" contentPadding={0} sideNav={nav}>
      <div ref={host} className="hub-main" />
    </AppShell>
  );
}
