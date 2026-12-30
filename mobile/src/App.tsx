import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, PermissionsAndroid, Platform, Pressable, ScrollView, Share, StatusBar, StyleSheet, Switch, Text, TextInput, View as Box } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import type { Preferences, View } from './detection/monitor';
import { Monitor } from './detection/monitor';
import FacePreview from './specs/FacePreviewNativeComponent';
import type { LensInfo } from './specs/NativeWatcher';
import Watcher from './specs/NativeWatcher';
import type { SyncState, Trip } from './sync/outbox';
import { Outbox } from './sync/outbox';

type Saved = Preferences & { lens: string };
const DEFAULTS: Saved = { speed: 60, microsleepS: 1.2, tilt: 20, voice: true, lens: '' };
const PREFS = 'prefs1';

export default function App() {
  const [screen, setScreen] = useState<'home' | 'trip' | 'settings'>('home');
  const [prefs, setPrefs] = useState(DEFAULTS);
  const [lenses, setLenses] = useState<readonly LensInfo[]>([]);
  const [message, setMessage] = useState('');
  const [starting, setStarting] = useState(false);
  const [view, setView] = useState<View | null>(null);
  const [sync, setSync] = useState<SyncState>({ waiting: 0, error: '' });
  const [paired, setPaired] = useState(false);
  const outbox = useRef<Outbox>(null!);
  outbox.current ??= new Outbox(AsyncStorage, fetch, setSync);
  const monitor = useRef<Monitor | null>(null);
  const trip = useRef<Trip | null>(null);
  const attempt = useRef(0);

  useEffect(() => {
    AsyncStorage.getItem(PREFS).then(t => { if (t) setPrefs({ ...DEFAULTS, ...JSON.parse(t) }); }).catch(() => {});
    outbox.current.load().then(() => { setPaired(!!outbox.current.link); outbox.current.sync(); });
    Watcher.lenses().then(setLenses).catch(() => {});
    const timer = setInterval(() => outbox.current.sync(), 30000);
    return () => clearInterval(timer);
  }, []);

  const change = (p: Partial<Saved>) => setPrefs(old => { const next = { ...old, ...p }; AsyncStorage.setItem(PREFS, JSON.stringify(next)).catch(() => {}); return next; });

  const stop = useCallback((why = '') => {
    attempt.current++; Watcher.stop(); monitor.current = null;
    if (trip.current) { outbox.current.endTrip(trip.current); trip.current = null; outbox.current.sync(); }
    setStarting(false); setView(null); setMessage(why); setScreen(s => (s === 'trip' ? 'home' : s));
  }, []);

  useEffect(() => {
    const face = Watcher.onFace(e => {
      if (!monitor.current) { Watcher.alarm(0); return; }
      // If this keeps failing, alarm() is never called, and native code tells the driver within 5 seconds.
      try { monitor.current.frame({ ...e, R: e.face ? [e.r.slice(0, 3), e.r.slice(3, 6), e.r.slice(6, 9)] : [] }, e.light); } catch (error) { console.warn(error); }
    });
    const stopped = Watcher.onStopped(e => {
      if (trip.current) outbox.current.add(trip.current, { type: 'camera', level: 1, detail: e.reason });
      stop(`Watching stopped: ${e.reason}. Press Start to try again.`);
    });
    const app = AppState.addEventListener('change', s => { if (s === 'background' && trip.current) stop('Watching stopped because you left the app.'); });
    return () => { face.remove(); stopped.remove(); app.remove(); };
  }, [stop]);

  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen === 'home') return false;
      if (screen === 'trip') stop(); else setScreen('home');
      return true;
    });
    return () => back.remove();
  }, [screen, stop]);

  // Android's own share menu: the person chooses where the report goes, or cancels.
  const share = () => {
    const m = Platform.constants as { Model?: string }, lens = lenses.find(l => l.key === prefs.lens) ?? lenses[0];
    if (monitor.current) Share.share({ message: `${monitor.current.report()}\nPhone: ${m.Model ?? '?'}, Android API ${Platform.Version}. Camera: ${lens?.label ?? '?'}. All cameras: ${lenses.map(l => l.label).join('; ')}. App 0.5` }).catch(() => {});
  };

  const start = async () => {
    const mine = ++attempt.current;
    setMessage(''); setStarting(true);
    const allowed = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA);
    if (mine !== attempt.current) return;
    if (allowed !== PermissionsAndroid.RESULTS.GRANTED) { setStarting(false); setMessage('The camera was not allowed. Open your phone’s Settings, Apps, Driver Alert, Permissions, and allow Camera.'); return; }
    try {
      const label = await Watcher.start(prefs.lens);
      if (mine !== attempt.current) return;
      trip.current = outbox.current.startTrip(label);
      monitor.current = new Monitor({
        alarm: Watcher.alarm, speak: Watcher.speak, chime: Watcher.chime, show: setView,
        record: e => { if (trip.current) outbox.current.add(trip.current, e); },
      }, prefs);
      setStarting(false); setScreen('trip');
    } catch (e) {
      if (mine !== attempt.current) return;
      setStarting(false); setMessage(`The camera did not start (${(e as Error).message}). Try another camera in Settings.`);
    }
  };

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={s.page}>
        {screen === 'trip' ? (
          <TripScreen view={view} onStop={() => stop()} onSetup={() => monitor.current?.setUpAgain()} onShare={share}
            onTest={() => (view?.test?.running ? monitor.current?.stopTest() : monitor.current?.startTest())} />
        ) : screen === 'settings' ? (
          <SettingsScreen prefs={prefs} change={change} lenses={lenses} sync={sync} paired={paired} onBack={() => setScreen('home')}
            onPair={async (address, code) => { const m = Platform.constants as { Model?: string }; const wrong = await outbox.current.pair(address, code, m.Model ?? 'Phone'); setPaired(!!outbox.current.link); return wrong; }}
            onUnpair={async () => { await outbox.current.unpair(); setPaired(false); }} />
        ) : (
          <ScrollView contentContainerStyle={s.home}>
            <Text style={s.h1}>Driver Alert</Text>
            <Text style={s.body}>Sounds a loud alarm when your eyes stay shut or your head drops.</Text>
            <Text style={s.caution}>Pilot version. Test it only while seated or parked, never while driving. It cannot replace rest.</Text>
            {!!message && <Text style={s.message} accessibilityLiveRegion="polite">{message}</Text>}
            <Button label={starting ? 'Starting the camera' : 'Start'} big disabled={starting} onPress={start} />
            <Button label="Settings" quiet onPress={() => setScreen('settings')} />
            <Text style={s.small}>{!paired ? 'Trip history is kept on this phone until you connect it to your server in Settings.' : sync.error || (sync.waiting ? `${sync.waiting} records waiting to be sent` : 'Trip history is up to date on your server.')}</Text>
          </ScrollView>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function TripScreen({ view, onStop, onSetup, onTest, onShare }: { view: View | null; onStop(): void; onSetup(): void; onTest(): void; onShare(): void }) {
  const level = view?.level ?? 0, setup = view?.phase !== 'watching';
  const number = (v: number | null | undefined, unit: string) => (v == null ? '–' : `${Math.round(v)}${unit}`);
  return (
    <Box style={s.fill}>
      <FacePreview style={s.preview} alert={level >= 2} />
      <Box style={[s.band, level === 1 && s.warn, level >= 2 && s.alarm]} accessibilityLiveRegion="assertive">
        <Text style={[s.word, level === 1 && s.dark]}>{view?.title ?? 'Starting'}</Text>
        <Text style={[s.body, level === 1 && s.dark]}>{view?.text}</Text>
      </Box>
      <ScrollView contentContainerStyle={s.under}>
        {!!view?.note && <Text style={s.message}>{view.note}</Text>}
        <Box style={s.row}>
          <Fact name="Eyes open" value={number(view?.openness == null ? null : Math.min(1, view.openness) * 100, '%')} />
          <Fact name="Forward" value={number(view?.forward, '°')} />
          <Fact name="Sideways" value={number(view?.side, '°')} />
          <Fact name="Shut, last min" value={number(view?.perclos, '%')} />
        </Box>
        {view?.test && <Box>
          <Text style={s.body}>{view.test.step}</Text>
          {view.test.results.map(r => <Text key={r.name} style={s.small}>{r.passed ? 'Passed' : 'Failed'}: {r.name}, {r.detail}</Text>)}
          {!view.test.running && view.test.results.length > 0 && <Button label="Share test report" onPress={onShare} />}
        </Box>}
        <Box style={s.row}>
          <Button label={view?.test?.running ? 'Stop test' : 'Run guided test'} quiet disabled={setup} onPress={onTest} />
          <Button label="Set up again" quiet disabled={setup} onPress={onSetup} />
        </Box>
        <Button label="Stop" big onPress={onStop} />
      </ScrollView>
    </Box>
  );
}

function SettingsScreen(p: {
  prefs: Saved; change(c: Partial<Saved>): void; lenses: readonly LensInfo[]; sync: SyncState; paired: boolean;
  onBack(): void; onPair(address: string, code: string): Promise<string>; onUnpair(): Promise<void>;
}) {
  const [address, setAddress] = useState('http://localhost:4000'), [code, setCode] = useState(''), [wrong, setWrong] = useState(''), [busy, setBusy] = useState(false);
  const chosen = p.lenses.some(l => l.key === p.prefs.lens) ? p.prefs.lens : p.lenses[0]?.key;
  return (
    <ScrollView contentContainerStyle={s.under} keyboardShouldPersistTaps="handled">
      <Button label="Back" quiet onPress={p.onBack} />
      <Text style={s.h2}>Camera</Text>
      <Text style={s.small}>For the widest view, pick the back ultra-wide camera and point the back of the phone at yourself. Some phones do not let apps use that camera.</Text>
      {p.lenses.map(l => (
        <Pressable key={l.key} style={[s.choice, l.key === chosen && s.chosen]} accessibilityRole="radio" accessibilityState={{ checked: l.key === chosen }} onPress={() => p.change({ lens: l.key })}>
          <Text style={s.body}>{l.label}</Text>
        </Pressable>
      ))}
      <Text style={s.h2}>Alerts</Text>
      <Stepper name="Alarm when eyes are shut for" value={p.prefs.microsleepS} unit=" s" min={1} max={2} step={0.1} set={microsleepS => p.change({ microsleepS })} />
      <Stepper name="Alarm when the head tilts past" value={p.prefs.tilt} unit="°" min={15} max={35} step={5} set={tilt => p.change({ tilt })} />
      <Stepper name="Speed used for looking away" value={p.prefs.speed} unit=" km/h" min={0} max={120} step={10} set={speed => p.change({ speed })} />
      <Box style={s.line}><Text style={[s.body, s.grow]}>Spoken advice</Text><Switch accessibilityLabel="Spoken advice" value={p.prefs.voice} onValueChange={voice => p.change({ voice })} /></Box>
      <Text style={s.h2}>Trip history on your server</Text>
      {p.paired ? <>
        <Text style={s.body}>{p.sync.error || (p.sync.waiting ? `${p.sync.waiting} records waiting to be sent` : 'Connected. Everything has been sent.')}</Text>
        <Button label="Disconnect" quiet onPress={() => { p.onUnpair(); }} />
      </> : <>
        <Text style={s.small}>Sends the time, type and measurements of each alert to your own server, on your laptop or online. Pictures and video are never saved or sent.</Text>
        <TextInput style={s.input} value={address} onChangeText={setAddress} accessibilityLabel="Server address" autoCapitalize="none" autoCorrect={false} keyboardType="url" />
        <TextInput style={s.input} value={code} onChangeText={setCode} accessibilityLabel="Pairing code" placeholder="Pairing code" placeholderTextColor="#a3b5b3" autoCapitalize="none" autoCorrect={false} autoComplete="off" />
        {!!wrong && <Text style={s.message}>{wrong}</Text>}
        <Button label={busy ? 'Connecting, up to a minute' : 'Connect'} disabled={busy || !code} onPress={async () => { setBusy(true); setWrong(await p.onPair(address, code)); setBusy(false); setCode(''); }} />
      </>}
    </ScrollView>
  );
}

function Stepper({ name, value, unit, min, max, step, set }: { name: string; value: number; unit: string; min: number; max: number; step: number; set(v: number): void }) {
  const go = (d: number) => set(Math.round(Math.min(max, Math.max(min, value + d)) * 10) / 10);
  return (
    <Box style={s.line}>
      <Text style={[s.body, s.grow]}>{name}</Text>
      <Button label="−" name={`Less: ${name}`} quiet disabled={value <= min} onPress={() => go(-step)} />
      <Text style={s.value}>{step < 1 ? value.toFixed(1) : value}{unit}</Text>
      <Button label="+" name={`More: ${name}`} quiet disabled={value >= max} onPress={() => go(step)} />
    </Box>
  );
}
const Fact = ({ name, value }: { name: string; value: string }) => <Box style={s.grow}><Text style={s.value}>{value}</Text><Text style={s.small}>{name}</Text></Box>;
const Button = ({ label, name, onPress, big, quiet, disabled }: { label: string; name?: string; onPress(): void; big?: boolean; quiet?: boolean; disabled?: boolean }) => (
  <Pressable accessibilityRole="button" accessibilityLabel={name ?? label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [s.button, big && s.big, quiet && s.quiet, (pressed || disabled) && s.faded]}>
    <Text style={[s.label, quiet && s.quietLabel]}>{label}</Text>
  </Pressable>
);

const INK = '#e8efed', SOFT = '#a3b5b3', SIGN = '#ffc61a', DEEP = '#0a2c2e';
const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: DEEP }, fill: { flex: 1 }, grow: { flex: 1 },
  home: { flexGrow: 1, justifyContent: 'center', padding: 24, gap: 16 }, under: { padding: 16, gap: 12 },
  h1: { color: INK, fontSize: 34, fontWeight: '700' }, h2: { color: INK, fontSize: 20, fontWeight: '600', marginTop: 16 },
  body: { color: INK, fontSize: 17, lineHeight: 24 }, small: { color: SOFT, fontSize: 14, lineHeight: 20 }, dark: { color: '#1c1512' },
  caution: { color: SIGN, fontSize: 16, lineHeight: 23 }, message: { color: SIGN, fontSize: 15, lineHeight: 21 },
  preview: { flexGrow: 1, flexShrink: 0, flexBasis: '30%', backgroundColor: '#000' },
  band: { padding: 16, minHeight: 116, backgroundColor: '#0c4f52' }, warn: { backgroundColor: SIGN }, alarm: { backgroundColor: '#b3202a' },
  word: { color: INK, fontSize: 32, fontWeight: '700' },
  row: { flexDirection: 'row', gap: 12, flexWrap: 'wrap' }, line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  value: { color: INK, fontSize: 18, fontWeight: '600', fontVariant: ['tabular-nums'] },
  button: { minHeight: 48, minWidth: 48, paddingHorizontal: 18, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: SIGN },
  big: { minHeight: 60 }, quiet: { backgroundColor: 'transparent', borderWidth: 1, borderColor: SOFT }, faded: { opacity: 0.5 },
  label: { color: '#1c1512', fontSize: 18, fontWeight: '600' }, quietLabel: { color: INK, fontSize: 16 },
  choice: { padding: 14, borderRadius: 10, borderWidth: 1, borderColor: '#2b5557' }, chosen: { borderColor: SIGN, backgroundColor: '#0c4f52' },
  input: { color: INK, fontSize: 17, minHeight: 48, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: SOFT },
});
