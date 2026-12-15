// Settings page on Astryx components. Saving and loading still go through
// Hub.app (settingsValues / saveSettingsValues), so the database shape and the
// rest of the app are unchanged.
import { useCallback, useEffect, useState } from 'react';
import { Card } from '@astryxdesign/core/Card';
import { HStack, VStack, StackItem } from '@astryxdesign/core/Stack';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { TimeInput } from '@astryxdesign/core/TimeInput';
import { Slider } from '@astryxdesign/core/Slider';
import { Switch } from '@astryxdesign/core/Switch';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { Divider } from '@astryxdesign/core/Divider';
import { Link } from '@astryxdesign/core/Link';

const Hub = () => window.Hub || {};

const SECTIONS = [
  ['location', 'Location'],
  ['calendars', 'Calendars'],
  ['standby', 'Standby'],
  ['display', 'Display'],
  ['photos', 'Photos'],
  ['alerts', 'Alerts'],
  ['system', 'System'],
];
const SAVES = new Set(['location', 'calendars', 'standby']);

function Section({ title, description, children }) {
  return (
    <VStack gap={4}>
      <Heading level={2} className="hub-sr-only">{title}</Heading>
      {description && <Text color="secondary">{description}</Text>}
      {children}
    </VStack>
  );
}

function LocationSection({ v, set }) {
  const [locating, setLocating] = useState(false);
  const useGps = () => {
    if (!navigator.geolocation) { Hub().ui?.toast?.('Location is not available here', 'error'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        set({ location_lat: pos.coords.latitude.toFixed(6), location_lon: pos.coords.longitude.toFixed(6) });
        setLocating(false);
        Hub().ui?.toast?.('Location updated');
      },
      () => { setLocating(false); Hub().ui?.toast?.('Location access denied', 'error'); },
    );
  };
  return (
    <Section title="Location" description="Used for weather, forecasts, alerts and sunrise times.">
      <Card>
        <VStack gap={4}>
          <TextInput label="Place name" placeholder="Home" value={v.location_name}
            onChange={(x) => set({ location_name: x })} width="100%" />
          <HStack gap={3}>
            <StackItem size="fill">
              <NumberInput label="Latitude" value={v.location_lat === '' ? undefined : Number(v.location_lat)}
                onChange={(x) => set({ location_lat: x ?? '' })} step={0.000001} width="100%" />
            </StackItem>
            <StackItem size="fill">
              <NumberInput label="Longitude" value={v.location_lon === '' ? undefined : Number(v.location_lon)}
                onChange={(x) => set({ location_lon: x ?? '' })} step={0.000001} width="100%" />
            </StackItem>
          </HStack>
          <div>
            <Button label={locating ? 'Finding you…' : 'Use this device’s location'} variant="secondary"
              isDisabled={locating} onClick={useGps} />
          </div>
        </VStack>
      </Card>
    </Section>
  );
}

function FeedCalendarSection() {
  const [info, setInfo] = useState(null);
  const check = useCallback(async () => {
    setInfo({ state: 'loading' });
    try {
      const res = await fetch('/api/calendar?max=50', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      const d = await res.json();
      setInfo({ state: 'done', linked: !!d.linked, feeds: d.feeds || [], count: (d.events || []).length });
      if (Hub().calendar) { Hub().calendar._cache = null; }
    } catch { setInfo({ state: 'error' }); }
  }, []);
  useEffect(() => { check(); }, [check]);
  const feeds = info?.feeds || [];
  return (
    <Section title="Calendars" description="The home screen reads your calendar from its secret iCal address.">
      <Card>
        <VStack gap={3}>
          {info?.state === 'loading' && <Text color="secondary">Checking your calendar link…</Text>}
          {info?.state === 'error' && <Text color="error">Couldn’t check the calendar link just now.</Text>}
          {info?.state === 'done' && !info.linked && (
            <VStack gap={2}>
              <Text>No calendar is linked yet.</Text>
              <Text color="secondary">In Google Calendar on a computer, open Settings, pick your calendar, and copy “Secret address in iCal format”. Save it as the secret ICAL_URL on the HomeHub Pages project. To show more than one calendar, put the addresses in the same secret, separated by commas.</Text>
            </VStack>
          )}
          {info?.state === 'done' && info.linked && feeds.map((f, i) => (
            <HStack key={i} gap={2} alignItems="center">
              <span className="hub-cal-dot" style={{ background: f.ok ? 'var(--color-accent)' : 'var(--color-error, #c33)' }} />
              <Text>{f.name || 'Calendar'}</Text>
              <Text type="supporting" color="secondary">{f.hint}{f.ok ? ` · ${f.count} upcoming` : ' · couldn’t be read'}</Text>
            </HStack>
          ))}
          {info?.state === 'done' && info.linked && (
            <Text type="supporting" color="secondary">The address stays on the server. Only its last few characters show here.</Text>
          )}
          <div><Button label="Check again" variant="secondary" onClick={check} isDisabled={info?.state === 'loading'} /></div>
        </VStack>
      </Card>
    </Section>
  );
}

function CalendarsSection({ v, set }) {
  const [list, setList] = useState(null);
  const [state, setState] = useState('idle');
  const load = async () => {
    setState('loading');
    const cals = await Hub().calendar?.getCalendarList?.();
    if (!cals || cals.error) { setState('error'); setList(null); return; }
    setList(cals); setState('done');
  };
  const chosen = new Set(v.selected_calendars || ['primary']);
  const toggle = (id, on) => {
    const next = new Set(chosen);
    if (on) next.add(id); else next.delete(id);
    set({ selected_calendars: [...next] });
  };
  if (window.HOME_HUB_CONFIG?.backend === 'd1') return <FeedCalendarSection />;
  return (
    <Section title="Calendars" description="Pick which Google Calendars show on the home screen.">
      <Card>
        <VStack gap={3}>
          {state === 'error' && (
            <VStack gap={2}>
              <Text color="error">Couldn’t load your calendars. Google may need you to sign in again.</Text>
              <div><Button label="Reconnect Google" variant="secondary" onClick={() => Hub().auth?.signInGoogle?.()} /></div>
            </VStack>
          )}
          {list && list.length === 0 && <Text color="secondary">No calendars found on this Google account.</Text>}
          {list && list.map((c) => (
            <HStack key={c.id} gap={2} alignItems="center">
              <span className="hub-cal-dot" style={{ background: c.backgroundColor || 'var(--color-accent)' }} />
              <CheckboxInput label={c.summary || 'Untitled'} value={chosen.has(c.id)} onChange={(on) => toggle(c.id, on)} />
            </HStack>
          ))}
          {state !== 'done' && state !== 'error' && (
            <Text color="secondary">{state === 'loading' ? 'Fetching your calendars…' : 'Load your calendars to choose which ones appear.'}</Text>
          )}
          <div>
            <Button label={state === 'done' ? 'Reload calendars' : 'Load my calendars'} variant="secondary"
              isDisabled={state === 'loading'} onClick={load} />
          </div>
        </VStack>
      </Card>
    </Section>
  );
}

function StandbySection({ v, set }) {
  return (
    <Section title="Standby" description="The full-screen clock and photo slideshow, and when alerts stay quiet.">
      <Card>
        <VStack gap={5}>
          <Slider label="Start standby after" min={1} max={60} step={1} value={Number(v.standby_timeout_min) || 10}
            onChange={(x) => set({ standby_timeout_min: x })} valueDisplay="text"
            formatValue={(x) => `${x} min`} width="100%" />
          <Divider />
          <VStack gap={2}>
            <Text weight="semibold">Quiet hours</Text>
            <Text type="supporting" color="secondary">Only severe weather alerts come through between these times.</Text>
          </VStack>
          <HStack gap={3}>
            <StackItem size="fill">
              <TimeInput label="Start" value={v.quiet_hours_start} onChange={(x) => set({ quiet_hours_start: x || '' })} width="100%" />
            </StackItem>
            <StackItem size="fill">
              <TimeInput label="End" value={v.quiet_hours_end} onChange={(x) => set({ quiet_hours_end: x || '' })} width="100%" />
            </StackItem>
          </HStack>
        </VStack>
      </Card>
    </Section>
  );
}

const TOUCH = [
  ['larger', 'Larger text and controls'],
  ['noHover', 'Turn off hover effects'],
  ['largeHits', 'Bigger tap targets'],
  ['reduceMot', 'Reduce motion'],
];

function DisplaySection() {
  const [theme, setThemeState] = useState(() => Hub().tools?.getThemePref?.() || 'dark');
  const [touch, setTouch] = useState(() => Hub().ui?.getTouchscreenMode?.() || {});
  const [fs, setFs] = useState(() => !!document.fullscreenElement);
  useEffect(() => {
    const on = () => setFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const pickTheme = (t) => { setThemeState(t); Hub().tools?.setTheme?.(t); };
  const setT = (k, on) => {
    const next = { ...touch, [k]: on };
    setTouch(next);
    Hub().ui?.applyTouchscreenMode?.(next);
  };
  return (
    <Section title="Display" description="How HomeHub looks on this screen. These stay on this device.">
      <Card>
        <VStack gap={3}>
          <SegmentedControl label="Theme" value={theme} onChange={pickTheme}>
            <SegmentedControlItem value="dark" label="Dark" />
            <SegmentedControlItem value="light" label="Light" />
            <SegmentedControlItem value="auto" label="Automatic" />
          </SegmentedControl>
          <Text type="supporting" color="secondary">Automatic follows this device, or uses light from 7 AM to 7 PM.</Text>
        </VStack>
      </Card>
      <Card>
        <HStack gap={3} alignItems="center">
          <StackItem size="fill">
            <VStack gap={1}>
              <Text weight="semibold">Full screen</Text>
              <Text type="supporting" color="secondary">{fs ? 'HomeHub is filling the screen.' : 'Hide the browser bars, good for a wall display.'}</Text>
            </VStack>
          </StackItem>
          <Button label={fs ? 'Exit full screen' : 'Go full screen'} variant={fs ? 'secondary' : 'primary'}
            onClick={() => (fs ? Hub().ui?.exitFullscreen?.() : Hub().ui?.enterFullscreen?.())} />
        </HStack>
      </Card>
      <Card>
        <VStack gap={4}>
          <Text weight="semibold">Touchscreen</Text>
          {TOUCH.map(([k, label]) => (
            <Switch key={k} label={label} value={!!touch[k]} onChange={(on) => setT(k, on)} width="100%" labelPosition="start" />
          ))}
        </VStack>
      </Card>
    </Section>
  );
}

function PhotosSection() {
  return (
    <Section title="Photos" description="Where the standby slideshow gets its pictures.">
      <Card>
        <VStack gap={3}>
          <Text>Photos come from two places and are mixed together:</Text>
          <ul className="hub-plain-list">
            <li><Text><strong>Cloudinary:</strong> family photos tagged <code>homehub</code>.</Text></li>
            <li><Text><strong>Imgur:</strong> the public album set in <code>config.js</code>.</Text></li>
          </ul>
          <Text type="supporting" color="secondary">If neither has photos, standby shows placeholder pictures so the screen is never blank.</Text>
          <div><Button label="Preview slideshow" variant="secondary" onClick={() => Hub().app?._testSlideshow?.()} /></div>
        </VStack>
      </Card>
      <Card>
        <VStack gap={3}>
          <Text weight="semibold">Check the Cloudinary connection</Text>
          <pre id="cfDiagStatus" className="hub-diag hidden" />
          <HStack gap={2}>
            <Button label="Quick test" variant="secondary" onClick={() => Hub().photos?.testWorkerUrl?.()} />
            <Button label="Full check" variant="secondary" onClick={() => Hub().photos?.runDiagnostics?.()} />
          </HStack>
        </VStack>
      </Card>
    </Section>
  );
}

const PUSH_TEXT = {
  loading: 'Checking…',
  on: 'On. This device gets severe and extreme weather alerts, even in standby.',
  off: 'Off. Turn on to get severe weather alerts on this device.',
  unsupported: 'This browser can’t receive alerts.',
  blocked: 'Blocked in this browser’s settings. Allow notifications for this site to turn alerts on.',
};

function AlertsSection() {
  const [state, setState] = useState('loading');
  const [busy, setBusy] = useState(false);
  useEffect(() => { Hub().notifications?.settingsState?.().then(setState).catch(() => setState('unsupported')); }, []);
  const toggle = async () => {
    setBusy(true);
    try { setState(await Hub().notifications.toggle()); } finally { setBusy(false); }
  };
  const can = state === 'on' || state === 'off';
  return (
    <Section title="Weather alerts" description="Notifications from the National Weather Service for your location.">
      <Card>
        <HStack gap={3} alignItems="center">
          <StackItem size="fill">
            <Switch label="Severe weather alerts" description={PUSH_TEXT[state]} value={state === 'on'}
              isDisabled={!can || busy} onChange={toggle} width="100%" />
          </StackItem>
        </HStack>
      </Card>
    </Section>
  );
}

function SystemSection({ isAdmin }) {
  return (
    <Section title="System" description="Account, admin tools and legal.">
      {isAdmin && (
        <Card>
          <HStack gap={3} alignItems="center">
            <StackItem size="fill">
              <VStack gap={1}>
                <Text weight="semibold">Admin</Text>
                <Text type="supporting" color="secondary">Household members, chore controls and debug tools.</Text>
              </VStack>
            </StackItem>
            <Button label="Open admin" variant="secondary" onClick={() => Hub().router?.go?.('admin')} />
          </HStack>
        </Card>
      )}
      <Card>
        <VStack gap={3}>
          <Text weight="semibold">Privacy and legal</Text>
          <HStack gap={4} wrap="wrap">
            <Link href="/privacy.html" target="_blank" label="Privacy policy" />
            <Link href="/tos.html" target="_blank" label="Terms of service" />
            <Link href="https://myaccount.google.com/permissions" target="_blank" label="Google permissions" />
          </HStack>
          <Text type="supporting" color="secondary">
            HomeHub reads Google Calendar under Google’s API Services User Data Policy.
          </Text>
        </VStack>
      </Card>
      <div><Button label="Sign out" variant="secondary" onClick={() => Hub().auth?.signOut?.()} /></div>
    </Section>
  );
}

export function SettingsPage() {
  const [section, setSection] = useState('location');
  const [v, setV] = useState(() => Hub().app?.settingsValues?.() || {});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  // Reload from the app each time the page opens, unless there are unsaved edits.
  useEffect(() => {
    const open = () => setDirty((d) => { if (!d) setV(Hub().app?.settingsValues?.() || {}); return d; });
    window.addEventListener('hub:settings-open', open);
    return () => window.removeEventListener('hub:settings-open', open);
  }, []);

  const set = useCallback((patch) => { setV((cur) => ({ ...cur, ...patch })); setDirty(true); }, []);
  const save = async () => {
    setSaving(true);
    const ok = await Hub().app?.saveSettingsValues?.(v);
    setSaving(false);
    if (ok) setDirty(false);
  };

  let body;
  switch (section) {
    case 'location': body = <LocationSection v={v} set={set} />; break;
    case 'calendars': body = <CalendarsSection v={v} set={set} />; break;
    case 'standby': body = <StandbySection v={v} set={set} />; break;
    case 'display': body = <DisplaySection />; break;
    case 'photos': body = <PhotosSection />; break;
    case 'alerts': body = <AlertsSection />; break;
    default: body = <SystemSection isAdmin={!!v.isAdmin} />;
  }

  return (
    <div className="page-frame hub-settings">
      <VStack gap={5}>
        <VStack gap={1}>
          <Heading level={1}>Settings</Heading>
          <Text color="secondary">Set up HomeHub for your household.</Text>
        </VStack>
        <TabList value={section} onChange={setSection} aria-label="Settings sections" overflow="scroll" hasDivider>
          {SECTIONS.map(([id, label]) => <Tab key={id} value={id} label={label} />)}
        </TabList>
        {body}
        {SAVES.has(section) && !(section === 'calendars' && window.HOME_HUB_CONFIG?.backend === 'd1') && (
          <HStack gap={3} alignItems="center">
            <div className="hub-noshrink">
              <Button label={saving ? 'Saving…' : 'Save settings'} variant="primary" isDisabled={saving || !dirty} onClick={save} />
            </div>
            <Text type="supporting" color="secondary">
              {dirty ? 'You have unsaved changes.' : 'Location, calendars and standby sync to every device in your household.'}
            </Text>
          </HStack>
        )}
      </VStack>
    </div>
  );
}
