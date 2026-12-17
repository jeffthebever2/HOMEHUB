// Tools page on Astryx components. State and storage stay in
// public/assets/tools.js (Hub.tools); this file only draws it and calls its
// actions, so the dashboard strip and the alarm keep working unchanged.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack, VStack, StackItem } from '@astryxdesign/core/Stack';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Icon } from '@astryxdesign/core/Icon';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { DateInput } from '@astryxdesign/core/DateInput';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Divider } from '@astryxdesign/core/Divider';
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList';

const T = () => window.Hub.tools;
const subscribe = (fn) => T().subscribe(fn);
const snapshot = () => T().getState();
const useTools = () => useSyncExternalStore(subscribe, snapshot, snapshot);

function useTick(ms, on = true) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    const id = setInterval(() => set(n => n + 1), ms);
    return () => clearInterval(id);
  }, [ms, on]);
}

function CardHead({ title, meta, end }) {
  return (
    <HStack gap={2} vAlign="center">
      <StackItem size="fill">
        <VStack gap={0.5}>
          <Heading level={2} type="inherit" weight="semibold" className="hub-card-title">{title}</Heading>
          {meta ? <Text type="supporting" color="secondary">{meta}</Text> : null}
        </VStack>
      </StackItem>
      {end}
    </HStack>
  );
}

const Big = ({ children, tone }) => (
  <span className={'hub-bignum' + (tone ? ' is-' + tone : '')}>{children}</span>
);

// ── Timers ──────────────────────────────────────────────────
function Timers({ timers }) {
  const tools = T();
  const [name, setName] = useState('');
  const [min, setMin] = useState(null);
  const [sec, setSec] = useState(null);
  useTick(250, timers.some(t => !t.done && t.paused == null));
  const left = (t) => (t.paused != null ? t.paused : t.ends - Date.now());
  const start = () => {
    if (tools.startTimer(min || 0, sec || 0, name)) { setName(''); setMin(null); setSec(null); }
  };
  return (
    <Card padding={4}>
      <VStack gap={3}>
        <CardHead title="Timers" meta={timers.length ? `${timers.length} running` : 'Several can run at once'} />
        <HStack gap={1} wrap="wrap">
          {tools.PRESETS.map(m => (
            <Button key={m} variant="secondary" size="sm" label={m < 60 ? `${m} min` : '1 hr'} onClick={() => tools.addTimer(m)} />
          ))}
        </HStack>
        <form onSubmit={(e) => { e.preventDefault(); start(); }}>
          <VStack gap={1}>
            <TextInput label="Name" isLabelHidden placeholder="Pasta, laundry…" value={name} onChange={setName} width="100%" />
            <HStack gap={1} vAlign="center">
              <StackItem size="fill">
                <NumberInput label="Minutes" isLabelHidden placeholder="min" value={min} onChange={setMin} min={0} max={1440} isIntegerOnly width="100%" />
              </StackItem>
              <StackItem size="fill">
                <NumberInput label="Seconds" isLabelHidden placeholder="sec" value={sec} onChange={setSec} min={0} max={59} isIntegerOnly width="100%" />
              </StackItem>
              <div className="hub-noshrink"><Button type="submit" variant="primary" label="Start" /></div>
            </HStack>
          </VStack>
        </form>
        {timers.length === 0 ? (
          <Text color="secondary">Tap a time to start a timer.</Text>
        ) : timers.map(t => {
          const ms = left(t);
          const pct = t.done ? 100 : Math.min(100, Math.max(0, 100 - (ms / t.total) * 100));
          return (
            <VStack key={t.id} gap={1.5}>
              <Divider />
              <HStack gap={2} vAlign="center">
                <StackItem size="fill">
                  <VStack gap={0}>
                    <Text weight="semibold" maxLines={1}>{t.name}</Text>
                    <Text type="supporting" color="secondary">
                      {t.done ? 'Finished' : t.paused != null ? 'Paused' : 'Ends ' + tools.fmtTime(new Date(t.ends))}
                    </Text>
                  </VStack>
                </StackItem>
                <Big tone={t.done ? 'error' : null}>{t.done ? 'Done' : tools.fmtLeft(ms)}</Big>
              </HStack>
              <ProgressBar label={`${t.name} progress`} isLabelHidden value={pct} max={100} variant={t.done ? 'error' : t.paused != null ? 'neutral' : 'accent'} />
              <HStack gap={1}>
                <Button variant="secondary" size="sm" label="+1 min" onClick={() => tools.addMinute(t.id)} />
                {!t.done && <Button variant="secondary" size="sm" label={t.paused != null ? 'Resume' : 'Pause'} onClick={() => tools.pauseTimer(t.id)} />}
                <StackItem size="fill" />
                <Button variant="ghost" size="sm" label={t.done ? 'Clear' : 'Cancel'} onClick={() => tools.cancelTimer(t.id)} />
              </HStack>
            </VStack>
          );
        })}
      </VStack>
    </Card>
  );
}

// ── Notes ───────────────────────────────────────────────────
const NOTE_LABEL = { blue: 'Blue', green: 'Green', yellow: 'Yellow', red: 'Red', purple: 'Purple' };

function Notes({ notes, mode }) {
  const tools = T();
  const [body, setBody] = useState('');
  const [color, setColor] = useState('blue');
  const [busy, setBusy] = useState(false);
  const post = async () => {
    if (!body.trim()) return;
    setBusy(true);
    try { if (await tools.addNote(body, color)) setBody(''); } finally { setBusy(false); }
  };
  return (
    <Card padding={4}>
      <VStack gap={3}>
        <CardHead title="Family notes" meta={mode === 'cloud' ? 'Shared with the household' : 'Saved on this device'} />
        <TextArea label="Note" isLabelHidden rows={2} maxLength={500} placeholder="Back at 6. Dinner's in the fridge." value={body} onChange={setBody} />
        <HStack gap={2} vAlign="center" wrap="wrap">
          <SegmentedControl label="Note colour" size="sm" value={color} onChange={setColor}>
            {tools.NOTE_NAMES.map(c => (
              <SegmentedControlItem key={c} value={c} label={NOTE_LABEL[c]} icon={<span className={`hub-swatch is-${c}`} />} isLabelHidden />
            ))}
          </SegmentedControl>
          <StackItem size="fill" />
          <Button variant="primary" label="Post" isLoading={busy} isDisabled={!body.trim()} onClick={post} />
        </HStack>
        {notes.length === 0 ? (
          <Text color="secondary">Nothing on the board.</Text>
        ) : (
          <VStack gap={1.5}>
            {notes.map(n => (
              <div key={n.id} className={`hub-note is-${tools.NOTE_NAMES.includes(n.color) ? n.color : 'blue'}`}>
                <HStack gap={1} vAlign="start">
                  <StackItem size="fill">
                    <VStack gap={0.5}>
                      <Text>{n.body}</Text>
                      <Text type="supporting" color="secondary">{n.author ? `${n.author} · ` : ''}{tools.relTime(n.created_at)}</Text>
                    </VStack>
                  </StackItem>
                  <IconButton variant="ghost" size="sm" label="Remove note" icon={<Icon icon="close" />} onClick={() => tools.removeNote(n.id)} />
                </HStack>
              </div>
            ))}
          </VStack>
        )}
        {mode === 'local' && (
          <Text type="supporting" color="secondary">To share notes across devices, run migration-household-notes.sql in Supabase.</Text>
        )}
      </VStack>
    </Card>
  );
}

// ── Countdowns ──────────────────────────────────────────────
function Countdowns({ countdowns }) {
  const tools = T();
  const [name, setName] = useState('');
  const [date, setDate] = useState(undefined);
  const [yearly, setYearly] = useState(false);
  const add = () => {
    if (tools.addCountdown(name, date, yearly)) { setName(''); setDate(undefined); setYearly(false); }
  };
  const when = (c) => {
    const [y, m, d] = c.date.split('-').map(Number);
    const day = new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    const rel = c.days === 0 ? 'Today' : c.days === 1 ? 'Tomorrow' : c.days < 0 ? 'Passed' : 'days';
    return `${rel} · ${day}${c.yearly ? ' · every year' : ''}`;
  };
  return (
    <Card padding={4}>
      <VStack gap={3}>
        <CardHead title="Countdowns" />
        {countdowns.length === 0 ? (
          <Text color="secondary">Add a birthday, trip or game day.</Text>
        ) : (
          <VStack gap={1}>
            {countdowns.map(c => (
              <HStack key={c.id} gap={2} vAlign="center">
                <span className="hub-cd-days">{c.days < 0 ? '–' : c.days}</span>
                <StackItem size="fill">
                  <VStack gap={0}>
                    <Text weight="semibold" maxLines={1}>{c.name}</Text>
                    <Text type="supporting" color="secondary">{when(c)}</Text>
                  </VStack>
                </StackItem>
                <IconButton variant="ghost" size="sm" label={`Remove ${c.name}`} icon={<Icon icon="close" />} onClick={() => tools.removeCountdown(c.id)} />
              </HStack>
            ))}
          </VStack>
        )}
        <Divider />
        <form onSubmit={(e) => { e.preventDefault(); add(); }}>
          <VStack gap={1.5}>
            <TextInput label="Event" isLabelHidden placeholder="Lyla's birthday" value={name} onChange={setName} width="100%" />
            <HStack gap={1} vAlign="center">
              <StackItem size="fill">
                <DateInput label="Date" isLabelHidden value={date} onChange={setDate} width="100%" />
              </StackItem>
              <div className="hub-noshrink"><Button type="submit" variant="secondary" label="Add" isDisabled={!name.trim() || !date} /></div>
            </HStack>
            <CheckboxInput label="Repeats every year" value={yearly} onChange={setYearly} size="sm" />
          </VStack>
        </form>
      </VStack>
    </Card>
  );
}

// ── Sun and moon ────────────────────────────────────────────
function Moon({ frac }) {
  const r = 28, cx = 32, cy = 32;
  const k = Math.cos(2 * Math.PI * frac);
  const rx = Math.abs(k) * r;
  const waxing = frac < 0.5;
  const outer = `M${cx},${cy - r} A${r},${r} 0 0 ${waxing ? 1 : 0} ${cx},${cy + r}`;
  const inner = `A${rx},${r} 0 0 ${(waxing ? k > 0 : k < 0) ? 0 : 1} ${cx},${cy - r}`;
  return (
    <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden="true" className="hub-moon">
      <circle cx={cx} cy={cy} r={r} className="hub-moon-dark" />
      <path d={`${outer} ${inner}Z`} className="hub-moon-lit" />
    </svg>
  );
}

function Sky() {
  const tools = T();
  useTick(60000);
  const { loc, today, tomorrow, moon } = tools.skyNow();
  const now = new Date();
  const len = (t) => (t.rise && t.set ? (t.set - t.rise) / 60000 : null);
  const dl = len(today), dlT = len(tomorrow);
  const diff = dl != null && dlT != null ? Math.round((dlT - dl) * 60) : null;
  const fmtLen = (m) => (m == null ? '–' : `${Math.floor(m / 60)} h ${Math.round(m % 60)} m`);
  const fmtDur = (ms) => { const m = Math.round(ms / 60000), h = Math.floor(m / 60); return h ? `${h} h ${m % 60} min` : `${m} min`; };
  let next = '';
  if (today.rise && now < today.rise) next = `Sunrise in ${fmtDur(today.rise - now)}`;
  else if (today.set && now < today.set) next = `Sunset in ${fmtDur(today.set - now)}`;
  return (
    <Card padding={4}>
      <VStack gap={3}>
        <CardHead title="Sun and moon" meta={loc.name} />
        <HStack gap={4} vAlign="center" wrap="wrap">
          <StackItem size="fill">
            <MetadataList label={{ position: 'start', width: 96 }}>
              <MetadataListItem label="Sunrise">{tools.fmtTime(today.rise)}</MetadataListItem>
              <MetadataListItem label="Sunset">{tools.fmtTime(today.set)}</MetadataListItem>
              <MetadataListItem label="Daylight">
                {fmtLen(dl)}{diff != null ? <Text color="secondary">{` (${diff >= 0 ? '+' : '−'}${Math.abs(diff)} s tomorrow)`}</Text> : null}
              </MetadataListItem>
              {next ? <MetadataListItem label="Next">{next}</MetadataListItem> : null}
            </MetadataList>
          </StackItem>
          <HStack gap={2} vAlign="center">
            <Moon frac={moon.frac} />
            <VStack gap={0}>
              <Text weight="semibold">{moon.name}</Text>
              <Text type="supporting" color="secondary">{moon.illum}% lit{moon.name === 'Full moon' ? '' : ` · full in ${moon.daysToFull} days`}</Text>
            </VStack>
          </HStack>
        </HStack>
      </VStack>
    </Card>
  );
}

// ── Decide ──────────────────────────────────────────────────
function Decide({ result, people }) {
  const tools = T();
  return (
    <Card padding={4}>
      <VStack gap={3}>
        <CardHead title="Decide" meta="Settle it fairly" />
        <div className="hub-pick" aria-live="polite" key={result}>
          {result ? <Big>{result}</Big> : <Text color="secondary">Pick an option</Text>}
        </div>
        <HStack gap={1} wrap="wrap" hAlign="center">
          <Button variant="secondary" size="sm" label="Whose turn" isDisabled={!people.length} tooltip={people.length ? undefined : 'Add family members in config.js'} onClick={() => tools.pick('person')} />
          <Button variant="secondary" size="sm" label="Flip a coin" onClick={() => tools.pick('coin')} />
          <Button variant="secondary" size="sm" label="Roll a die" onClick={() => tools.pick('dice')} />
          <Button variant="secondary" size="sm" label="Roll two" onClick={() => tools.pick('dice2')} />
        </HStack>
      </VStack>
    </Card>
  );
}

// ── Stopwatch ───────────────────────────────────────────────
function Stopwatch({ sw }) {
  const tools = T();
  useTick(50, !!sw.start);
  const elapsed = sw.acc + (sw.start ? Date.now() - sw.start : 0);
  return (
    <Card padding={4}>
      <VStack gap={3}>
        <CardHead title="Stopwatch" />
        <div className="hub-center"><Big>{tools.fmtSw(elapsed)}</Big></div>
        <HStack gap={1} hAlign="center">
          <Button variant={sw.start ? 'secondary' : 'primary'} label={sw.start ? 'Stop' : elapsed ? 'Resume' : 'Start'} onClick={() => tools.swToggle()} />
          <Button variant="secondary" label="Lap" isDisabled={!sw.start} onClick={() => tools.swLap()} />
          <Button variant="ghost" label="Reset" isDisabled={!elapsed} onClick={() => tools.swReset()} />
        </HStack>
        {sw.laps.length > 0 && (
          <VStack gap={0} className="hub-laps">
            {sw.laps.map((l, i) => (
              <HStack key={i} gap={2} hAlign="between" className="hub-lap">
                <Text color="secondary">Lap {sw.laps.length - i}</Text>
                <Text hasTabularNumbers>{tools.fmtSw(l)}</Text>
              </HStack>
            ))}
          </VStack>
        )}
      </VStack>
    </Card>
  );
}

export function ToolsPage() {
  const s = useTools();
  useEffect(() => { T().loadNotes(false); }, []);
  return (
    <div className="page-frame">
      <VStack gap={4}>
        <VStack gap={0.5}>
          <Heading level={1}>Tools</Heading>
          <Text color="secondary">Timers, notes, countdowns and a few helpers for the kitchen counter</Text>
        </VStack>
        <Grid columns={{ minWidth: 340 }} gap={4} align="start">
          <Timers timers={s.timers} />
          <Notes notes={s.notes} mode={s.notesMode} />
          <Countdowns countdowns={s.countdowns} />
          <Sky />
          <Decide result={s.pickResult} people={s.people} />
          <Stopwatch sw={s.stopwatch} />
        </Grid>
      </VStack>
    </div>
  );
}

