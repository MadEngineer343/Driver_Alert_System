import type { Frame } from '../src/detection/detector';
import type { EventRecord, View } from '../src/detection/monitor';
import { Monitor, TEST_STEPS } from '../src/detection/monitor';

// A pretend driver, pictured 20 times a second.
const RAD = Math.PI / 180;
type Pose = { eye?: number; forward?: number; side?: number; yaw?: number; mouth?: number; face?: boolean };
const frame = (t: number, { eye = 1, forward = 0, side = 0, yaw = 0, mouth = 0, face = true }: Pose): Frame => {
  const F = forward * RAD, L = side * RAD, Y = yaw * RAD, ear = 0.1 + 0.24 * eye;
  return {
    t, face, earL: ear, earR: ear, mouth, camYaw: yaw, took: 40,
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

test('a blink just as the face is lost waits a second longer, and a real closure does not', () => {
  const blink = driver(); blink.setUp(); // the phone loses the face for 1.5 s in the middle of a blink
  blink.act(0.15, { eye: 0 }); blink.act(1.5, { face: false }); blink.act(3);
  expect(blink.log.alarms).toEqual([]); expect(blink.log.events).toEqual([]);
  const gone = driver(); gone.setUp(); // the face never comes back: still loud, one second later than usual
  expect(firstAlarm(gone.log, (gone.act(0.15, { eye: 0 }), gone.act(4, { face: false })), 2)).toBeLessThanOrEqual(2.2);
  const slump = driver(); slump.setUp(); // eyes seen shut for half a second, then the head drops out of view
  const start = slump.act(0.5, { eye: 0 }); slump.act(2, { face: false });
  expect(firstAlarm(slump.log, start, 2)).toBeCloseTo(1.25, 1);
});

test.each([['forward', 1, 0], ['sideways', 0, 1]])('a head falling %s out of the picture is loud at 3 s, even with open eyes', (_, forward, side) => {
  const d = driver(); d.setUp();
  let n = 0; d.act(0.4, () => { n += 2; return { forward: n * forward, side: n * side }; }); // 16 degrees in 0.4 s
  const start = d.act(4, { face: false });
  expect(firstAlarm(d.log, start, 3)).toBeCloseTo(3.05, 1);
  const back = driver(); back.setUp(); // straight up again within a second: quiet
  n = 0; back.act(0.4, () => { n += 2; return { forward: n * forward, side: n * side }; }); back.act(1, { face: false }); back.act(3);
  expect(back.log.alarms).toEqual([]); expect(back.log.events).toEqual([]);
});

test('a hidden face without a falling head is only announced', () => {
  for (const pose of [{}, { forward: 13 }] as Pose[]) { // upright, and sitting still with the head a little down
    const d = driver(); d.setUp(); d.act(3, pose); d.act(6, { face: false });
    expect(d.log.alarms).toEqual([]); expect(d.log.events.map(e => e.type)).toEqual(['noface']);
  }
});

test('a blink while turning out of the picture is looking away, not sleep', () => {
  const d = driver(); d.setUp();
  let n = 0; d.act(0.4, () => { n += 1; return { yaw: n * 2.5, eye: n > 4 ? 0 : 1 }; }); d.act(4, { face: false });
  expect(d.log.alarms).toEqual([]); expect(d.log.events.map(e => e.type)).toContain('distracted');
  const asleep = driver(); asleep.setUp(); // eyes seen shut for half a second first: still loud
  n = 0; asleep.act(0.5, { eye: 0 }); asleep.act(0.4, () => ({ yaw: ++n * 2.5, eye: 0 })); asleep.act(2, { face: false });
  expect(asleep.log.alarms.some(a => a[1] === 2)).toBe(true);
});

test('a head that sank and keeps flickering in and out of view is loud', () => {
  const d = driver(); d.setUp();
  let n = 0; d.act(0.5, () => ({ forward: ++n * 1.7 }));
  for (let i = 0; i < 5; i++) { d.act(1.1, { face: false }); d.act(0.4, { forward: 5 }); } // never steadily upright
  expect(d.log.alarms.some(a => a[1] === 2)).toBe(true);
  expect(d.log.events.find(e => e.type === 'headdown')!.detail).toMatch(/head down or out of view/);
  d.act(2); expect(d.log.alarms.at(-1)![1]).toBe(0);
});

test('mirror and shoulder checks stay quiet, also when the face is lost', () => {
  const d = driver(); d.setUp();
  for (const side of [1, -1]) for (const forward of [0, 14]) {
    let n = 0; d.act(0.4, () => { n += 1; return { yaw: side * n * 3, forward: forward * n / 8, eye: n > 5 ? 0 : 1 }; });
    d.act(1, { face: false }); d.act(3);
  }
  expect(d.log.alarms).toEqual([]); expect(d.log.events).toEqual([]);
});

test('the test report explains a check that gave no alert', () => {
  const d = driver(); d.setUp(); d.m.startTest(); d.act(45);
  const line = d.m.report().split('\n').find(l => l.startsWith('Failed: Eyes closed, 1 of 3'))!;
  expect(line).toMatch(/no alert.*The app decided: awake at 0\.0 s\. Eyes\/forward\/side\/turned: 100\/0\/0\/0 /);
});

test('the test report explains a false alarm', () => {
  const d = driver(); d.setUp(); d.m.startTest();
  let n = 0; d.act(8, () => ({ eye: ++n > 100 ? 0.2 : 1 })); // lids low from 5 s on
  expect(d.log.view!.test!.results[0].passed).toBe(false);
  const report = d.m.report();
  expect(report).toMatch(/Set-up: earL 0\.340 open, 0\.100 shut/);
  expect(report).toMatch(/Failed: Normal driving, 20 s, false alarm: microsleep\. 20\.0 pictures\/s, 40 ms each, face lost 0%, light 120, eyes 20 lowest/);
  expect(report).toMatch(/seen shut 1\.2 s.*Before it: 100\/x\/x .*20\/x\/x/);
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
