export type Frame = { t: number; face: boolean; earL: number; earR: number; mouth: number; camYaw: number; R: number[][]; blink?: number; lookDown?: number; took?: number };
type Eye = { open: number; closed: number; gap: number };
export type Cause = 'awake' | 'noface' | 'drowsy' | 'distracted' | 'headdown' | 'tilt' | 'headfallen' | 'microsleep' | 'asleep' | 'unresponsive';
export type Decision = {
  t: number; level: 0 | 1 | 2 | 3 | 4; cause: Cause; reasons: ('perclos' | 'nods' | 'yawns' | 'microsleeps')[];
  events: ('gap' | 'closureEnd' | 'nod' | 'yawn')[]; face: boolean; eyesSeen: boolean; openness: number | null; shut: boolean;
  closedFor: number; seenShut: number; sunkFor: number; perclos: number | null; watched: number; yawns: number; nods: number; microsleeps: number;
  forward: number; side: number; yaw: number; tiltFor: number; tiltDir: '' | 'forward' | 'back' | 'left' | 'right'; awayFor: number;
};
export type Settings = { microsleepS: number; perclosPct: number; tilt: number; perclosMinS: number };
export type Calibration = { ok: true; measured: boolean; steep: boolean } | { ok: false; why: 'face' | 'moved' | 'eyes' };
export class DrowsinessDetector {
  constructor(settings?: Partial<Settings>);
  s: Settings;
  cal: { earL: Eye; earR: Eye; camYaw: number; blink: { open: number; closed: number } | null } | null;
  lastClosure: number;
  reset(): void;
  calibrate(open: Frame[], closed: Frame[]): Calibration;
  update(f: Frame, speed: number): Decision;
}
export const DETECTOR_DEFAULTS: Settings;
