import type { Frame } from '../src/detection/detector';
import { DrowsinessDetector } from '../src/detection/detector';

// Made-up readings for a person whose shut eyes still measure 26 to 40% open: eye height %, blink score %.
type Reading = [number, number];
const SHUT: Reading[][] = [
  [[15, 70], [27, 63], [30, 60], [36, 58], [26, 65]],
  [[36, 58], [40, 58], [38, 60], [37, 62], [39, 59]], // never below the 35% limit by eye height alone
];
const LOOKING_DOWN: Reading[] = [[70, 40], [60, 45], [65, 42], [75, 35], [58, 46], [66, 48]];
const BLINK: Reading[] = [[30, 60], [35, 55]];

const UPRIGHT = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const frame = (t: number, [eye, blink]: Reading, scores: boolean): Frame => {
  const ear = 0.05 + 0.25 * eye / 100;
  return { t, face: true, earL: ear, earR: ear, mouth: 0, camYaw: 0, R: UPRIGHT, ...(scores ? { blink: blink / 100 } : {}) };
};

function watch(readings: Reading[], seconds: number, scores = true) {
  const d = new DrowsinessDetector(), many = (r: Reading) => Array.from({ length: 20 }, (_, i) => frame(i * 150, r, scores));
  expect(d.calibrate(many([100, 10]), many([0, 70])).ok).toBe(true);
  let t = 10000; for (let i = 0; i < 10; i++) d.update(frame(t += 150, [100, 10], scores), 60);
  const start = t;
  while (t - start < seconds * 1000) if (d.update(frame(t += 150, readings[((t - start) / 150 - 1) % readings.length], scores), 60).level >= 2) return (t - start) / 1000;
  return null;
}

test.each(SHUT.map((r, i) => [i + 1, r] as const))('lightly shut eyes, %i: loud within 1.5 s', (_, readings) => {
  const after = watch(readings, 5);
  expect(after).not.toBeNull(); expect(after).toBeLessThanOrEqual(1.5);
});

test('looking down with blinks in between stays quiet', () => {
  expect(watch([...LOOKING_DOWN, ...BLINK], 28)).toBeNull();
});

test('a face model without blink scores still works by eye height', () => {
  expect(watch(SHUT[0], 5, false)).toBeLessThanOrEqual(1.5);
  expect(watch([...LOOKING_DOWN, ...BLINK], 28, false)).toBeNull();
});
