import type { Frame } from '../src/detection/detector';
import type { EventRecord, View } from '../src/detection/monitor';
import { Monitor, TEST_STEPS } from '../src/detection/monitor';

// A pretend driver, pictured 20 times a second.
const RAD = Math.PI / 180;
type Pose = { eye?: number; forward?: number; side?: number; yaw?: number; mouth?: number; face?: boolean };
const frame = (t: number, { eye = 1, forward = 0, side = 0, yaw = 0, mouth = 0, face = true }: Pose): Frame => {
  const F = forward * RAD, L = side * RAD, Y = yaw * RAD, ear = 0.1 + 0.24 * eye;
  return {
    t, face, earL: ear, earR: ear, mouth, camYaw: yaw,
    R: [[Math.cos(L), -Math.sin(L), 0], [Math.sin(L) * Math.cos(F), Math.cos(L) * Math.cos(F), Math.sin(F)], [Math.sin(Y), -Math.sin(F), Math.cos(Y) * Math.cos(F)]],
  };
};

function driver() {
  const log = { alarms: [] as [number, number][], said: [] as string[], events: [] as EventRecord[], view: null as View | null };
  let t = 1000, kind = 0;
  const m = new Monitor({
    alarm: k => { if (k !== kind) { kind = k; log.alarms.push([t, k]); } },
    speak: s => log.said.push(s), chime: () => log.said.push('*chime*'), record: e => log.events.push(e), show: v => { log.view = v; },
  }, { speed: 60, microsleepS: 1.2, tilt: 20, voice: true });
  const act = (seconds: number, pose: Pose | (() => Pose) = {}, light = 120) => {
    const start = t;
    for (let i = 0; i < Math.round(seconds * 20); i++) { t += 50; m.frame(frame(t, typeof pose === 'function' ? pose() : pose), light); }
    return start;
  };
  const setUp = () => { act(5.7); act(5.2, { eye: 0 }); act(3); log.alarms.length = 0; log.said.length = 0; log.events.length = 0; };
  return { m, log, act, setUp };
}
const firstAlarm = (log: { alarms: [number, number][] }, start: number, kind: number) => (log.alarms.find(a => a[1] === kind)![0] - start) / 1000;

test('set-up learns the eyes, stays silent, and ends in watching', () => {
  const d = driver(); d.act(5.7); d.act(5.2, { eye: 0 });
  expect(d.log.view!.title).toBe('Ready');
  d.act(3);
  expect(d.log.view!.phase).toBe('watching');
  expect(d.log.alarms).toEqual([]);
});

test('set-up repeats when no face is seen', () => {
  const d = driver(); d.act(14, { face: false });
  expect(d.log.view!.phase).toBe('setup');
  expect(d.log.said).toContain('Let us try again.');
});

test('shut eyes: loud at 1.2 s, siren at 3 s, off after they open', () => {
  const d = driver(); d.setUp();
  d.act(20, () => ({})); expect(d.log.alarms).toEqual([]);
  const start = d.act(4, { eye: 0 });
  expect(firstAlarm(d.log, start, 2)).toBeCloseTo(1.25, 1);
  expect(firstAlarm(d.log, start, 3)).toBeCloseTo(3.05, 1);
  d.act(2);
  expect(d.log.alarms.at(-1)![1]).toBe(0);
  expect(d.log.events.map(e => e.type)).toEqual(['microsleep', 'asleep', 'closureEnd']);
  expect(d.log.events[1].closedFor).toBeGreaterThanOrEqual(3);
});

test.each([['forward', { forward: 26 }], ['sideways', { side: -26 }]])('head tilted %s: chime at 1.5 s, siren at 3 s', (_, pose) => {
  const d = driver(); d.setUp();
  const start = d.act(4, pose);
  expect(d.log.said[0]).toBe('*chime*');
  expect(firstAlarm(d.log, start, 3)).toBeCloseTo(3.05, 1);
  expect(d.log.events.map(e => e.type)).toEqual(['tilt', 'headfallen']);
});

test('a blink, a short lean and a mirror glance stay quiet', () => {
  const d = driver(); d.setUp();
  for (const [s, pose] of [[0.2, { eye: 0 }], [1, { forward: 25 }], [1.5, { yaw: 40 }]] as [number, Pose][]) { d.act(s, pose); d.act(2); }
  expect(d.log.alarms).toEqual([]); expect(d.log.events).toEqual([]);
});

test('a covered camera is announced once', () => {
  const d = driver(); d.setUp(); d.act(2, { face: false }, 3);
  expect(d.log.events.filter(e => e.type === 'camera')).toHaveLength(1);
  expect(d.log.view!.note).toMatch(/covered/);
});

test('guided test passes a driver who follows it, fails one who does nothing, and records neither', () => {
  const poses: Pose[] = [{}, { eye: 0 }, { eye: 0 }, { eye: 0 }, { yaw: 42 }, { yaw: -42 }, { forward: 28 }, { side: 28 }, { mouth: 0.9 }];
  for (const [follows, passes] of [[true, TEST_STEPS.length], [false, 1]] as const) {
    const d = driver(); d.setUp(); d.m.startTest();
    d.act(150, () => { const v = d.log.view?.test; if (!v?.running || !follows) return {}; const i = TEST_STEPS.findIndex(s => s.say === v.step); const n = v.results.length; return i < 0 ? {} : poses[n]; });
    expect(d.log.view!.test!.results).toHaveLength(TEST_STEPS.length);
    expect(d.log.view!.test!.results.filter(r => r.passed)).toHaveLength(passes);
    expect(d.log.events).toEqual([]);
  }
});
