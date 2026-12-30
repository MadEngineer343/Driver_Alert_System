import type { Cause, Decision, Frame } from './detector';
import { DrowsinessDetector } from './detector';
import { Report } from './report';

// Turns pictures into what the driver sees and hears. Runs on the pictures' own clock and touches no
// phone features, so every path can be tested on a laptop.

export type Preferences = { speed: number; microsleepS: number; tilt: number; voice: boolean };
export type EventRecord = {
  type: Exclude<Cause, 'awake'> | 'closureEnd' | 'yawn' | 'nod' | 'gap' | 'camera'; level: number; detail: string;
  closedFor?: number; tiltFor?: number; forward?: number; side?: number; perclos?: number; speed?: number;
};
export type TestResult = { name: string; passed: boolean; detail: string };
export type View = {
  phase: 'setup' | 'watching'; level: number; title: string; text: string; note: string;
  openness: number | null; forward: number | null; side: number | null; perclos: number | null;
  test: { step: string; results: TestResult[]; running: boolean } | null;
};
export type Outputs = {
  alarm(kind: 0 | 2 | 3): void; speak(text: string): void; chime(): void; record(e: EventRecord): void; show(v: View): void;
};

const WORDS: Record<Cause, [string, string]> = {
  awake: ['Awake', 'Eyes open and facing ahead.'],
  noface: ['No face', 'The camera cannot see your face. Move the phone, or put light on your face.'],
  drowsy: ['Drowsy', 'Take a break.'],
  distracted: ['Look ahead', 'You have been looking away too long.'],
  headdown: ['Head down', 'Your head is down and your eyes are off the road.'],
  tilt: ['Head tilting', 'Lift your head.'],
  headfallen: ['Head fallen', 'Lift your head.'],
  microsleep: ['Microsleep', 'Your eyes have been shut too long.'],
  asleep: ['Asleep', 'Wake up. The alarm runs until your eyes open.'],
  unresponsive: ['No response', 'Wake up. The alarm runs until your eyes open.'],
};
const SAY: Partial<Record<Cause, string>> = {
  drowsy: 'You seem drowsy. Please stop and take a break.', distracted: 'Eyes on the road.', headdown: 'Look up.', tilt: 'Lift your head.',
  headfallen: 'Wake up! Lift your head!', asleep: 'Wake up! Wake up!', noface: 'I cannot see your face.',
};
const REASON = {
  nods: (o: Decision) => `head nodded with eyes shut ${o.nods} times`, perclos: (o: Decision) => `eyes shut ${Math.round(o.perclos ?? 0)}% of the last minute`,
  yawns: (o: Decision) => `${o.yawns} yawns in 5 minutes`, microsleeps: (o: Decision) => `${o.microsleeps} long eye closures in 10 minutes`,
};
const DIR = { '': '', forward: 'forward ', back: 'back ', left: 'to one side ', right: 'to one side ' };
const lean = (o: Decision) => Math.round(Math.max(Math.abs(o.forward), Math.abs(o.side)));
const detail = (o: Decision) =>
  o.cause === 'drowsy' ? o.reasons.map(r => REASON[r](o)).join(', ')
    : o.cause === 'distracted' ? `away for ${o.awayFor.toFixed(1)} s`
      : o.cause === 'tilt' || o.cause === 'headfallen' ? `${DIR[o.tiltDir]}${lean(o)}° for ${o.tiltFor.toFixed(1)} s`
        : o.cause === 'headdown' && !o.closedFor ? `head down or out of view for ${o.sunkFor.toFixed(1)} s`
          : o.level >= 2 ? `eyes shut for ${o.closedFor.toFixed(1)} s` : '';

type Step = { name: string; say: string; limit: number; quiet?: true; check(o: Decision): string | false };
const loud = (o: Decision) => o.level >= 2;
// Lids look lower when the chin drops, so the eye rule may answer before the tilt rule. Say which one it was.
const why = (o: Decision) => (o.cause === 'headfallen' ? '' : o.cause === 'headdown' && !o.closedFor ? ', because the head stayed down or out of view' : ', because the eyes looked shut');
const eyes = (n: number): Step => ({ name: `Eyes closed, ${n} of 3`, say: 'Close your eyes and keep them closed until the alarm.', limit: 9, check: o => loud(o) && `alarm after ${o.closedFor.toFixed(1)} s shut` });
const away = (side: string): Step => ({ name: `Look ${side}`, say: `Turn your head to the ${side} and hold it until the chime.`, limit: 10, check: o => o.cause === 'distracted' && `alert after ${o.awayFor.toFixed(1)} s away` });
export const TEST_STEPS: Step[] = [
  { name: 'Normal driving, 20 s', say: 'Look ahead and blink normally for 20 seconds.', limit: 20, quiet: true, check: o => (loud(o) || o.cause === 'distracted' || o.cause === 'tilt') && WORDS[o.cause][0].toLowerCase() },
  eyes(1), eyes(2), eyes(3), away('left'), away('right'),
  { name: 'Head forward', say: 'Drop your chin towards your chest and hold it until the loud alarm.', limit: 9, check: o => loud(o) && `alarm at ${Math.round(o.forward)}°${why(o)}` },
  { name: 'Head sideways', say: 'Tilt your head towards one shoulder and hold it until the loud alarm.', limit: 9, check: o => loud(o) && `alarm at ${Math.round(Math.abs(o.side))}°${why(o)}` },
  { name: 'Yawn', say: 'Open your mouth wide, like a long yawn, for 3 seconds.', limit: 9, check: o => o.events.includes('yawn') && 'yawn counted' },
];

const UPRIGHT = 'Sit upright as if driving, look straight ahead and blink normally.';
const RETRY = {
  face: 'I could not see your face. Move into view with light on your face.', moved: 'You moved. Keep your head still and upright.',
  eyes: 'Your eyes looked closed. Look straight at the phone.',
};

export class Monitor {
  private det = new DrowsinessDetector();
  private notes = new Report();
  private setup: { stage: 'settle' | 'open' | 'shutting' | 'closed' | 'result'; at: number; open: Frame[]; closed: Frame[]; ok: boolean } | null = null;
  private title = ''; private text = ''; private note = '';
  private test: { i: number; stage: 'lead' | 'watch' | 'rest'; at: number; told: boolean; results: TestResult[]; step: string; running: boolean } | null = null;
  private last: Cause = 'awake'; private loudAt = -Infinity; private chimeAt = -Infinity;
  private held = { level: 0, cause: 'awake' as Cause, until: 0 };
  private hiddenAt = 0; private shownAt = -Infinity; private shownKey = ''; private darkSaid = false;

  constructor(private out: Outputs, private prefs: Preferences) { this.settings(prefs); this.setUpAgain(); }

  settings(p: Preferences) { this.prefs = p; this.det.s.microsleepS = p.microsleepS; this.det.s.tilt = p.tilt; }
  setUpAgain() { this.det.cal = null; this.test = null; this.setup = { stage: 'settle', at: -1, open: [], closed: [], ok: false }; }
  report() { return this.notes.text(`Eye alarm ${this.prefs.microsleepS} s, tilt ${this.prefs.tilt}°.`); }
  startTest() { this.notes.startTest(); if (!this.setup) this.test = { i: 0, stage: 'lead', at: -1, told: false, results: [], step: '', running: true }; }
  stopTest() { if (this.test?.running) { this.test.running = false; this.test.step = 'Test stopped.'; } }

  frame(f: Frame, light: number) {
    this.checkLight(light);
    if (this.setup) { this.out.alarm(0); this.runSetup(f); this.show(f.t, null); return; }
    const o = this.det.update(f, this.test?.running ? 60 : this.prefs.speed);
    this.react(o);
    this.notes.frame(f, o, light, !!this.test?.running);
    if (this.test?.running) this.runTest(o);
    this.show(f.t, o);
  }

  private checkLight(light: number) {
    this.note = light < 12 ? 'The camera is covered or it is too dark.' : light < 40 ? 'Low light. Put some light on your face.' : '';
    if (light >= 12) this.darkSaid = false;
    else if (!this.darkSaid) { this.darkSaid = true; this.out.chime(); if (!this.setup) this.record({ type: 'camera', level: 1, detail: 'covered or dark' }); }
  }

  private runSetup(f: Frame) {
    const s = this.setup!, to = (stage: typeof s.stage) => { s.stage = stage; s.at = f.t; };
    if (s.at < 0) { to('settle'); s.open = []; s.closed = []; this.title = 'Set-up'; this.text = UPRIGHT; this.out.speak('Sit upright and look straight ahead.'); }
    const passed = (f.t - s.at) / 1000;
    if (s.stage === 'settle' && passed >= 2) to('open');
    else if (s.stage === 'open') {
      s.open.push(f);
      if (passed >= 3.5) { to('shutting'); this.title = 'Close your eyes'; this.text = 'Keep them closed until you hear the chime.'; this.out.speak('Now close your eyes, until the chime.'); }
    } else if (s.stage === 'shutting' && passed >= 2.2) to('closed');
    else if (s.stage === 'closed') {
      s.closed.push(f);
      if (passed >= 2.5) {
        to('result'); this.out.chime();
        const r = this.det.calibrate(s.open, s.closed); s.ok = r.ok;
        this.notes.setUp(s.open, s.closed, this.det.cal);
        if (r.ok) {
          this.title = 'Ready';
          this.text = r.measured ? 'Set-up done.' : 'Set-up done, but your closed eyes were not seen. Press “Set up again” for better results.';
          if (r.steep) { this.text += ' The phone is far to one side, so your eyes are hard to see. Move it nearer to the front.'; this.out.speak('Move the phone nearer to the front of you.'); }
        } else { this.title = 'Try again'; this.text = RETRY[r.why]; this.out.speak('Let us try again.'); }
      }
    } else if (s.stage === 'result' && passed >= 2.5) {
      if (!s.ok) { s.at = -1; return; }
      this.setup = null; this.det.reset(); this.last = 'awake'; this.held = { level: 0, cause: 'awake', until: 0 };
    }
  }

  // Sound follows the live decision. Drowsiness gets three seconds of loud alarm, then spoken advice, once a minute.
  private react(o: Decision) {
    const now = o.t, voice = (text?: string) => { if (text && this.prefs.voice) this.out.speak(text); };
    if (o.cause === 'drowsy' && now - this.loudAt > 60000) this.loudAt = now;
    this.out.alarm(o.level >= 3 ? 3 : o.level === 2 || (o.cause === 'drowsy' && now - this.loudAt < 3000) ? 2 : 0);
    if (o.cause !== this.last) {
      if (o.level > 0 && !(o.cause === 'drowsy' && this.last !== 'awake' && now - this.chimeAt < 60000)) {
        if (o.level === 1) { this.out.chime(); this.chimeAt = now; }
        voice(SAY[o.cause]);
        this.record({ type: o.cause as Exclude<Cause, 'awake'>, level: o.level, detail: detail(o) }, o);
      }
      this.last = o.cause;
    } else if (o.cause === 'drowsy' && now - this.chimeAt > 60000) { this.out.chime(); voice(SAY.drowsy); this.chimeAt = now; }
    if (o.events.includes('closureEnd')) this.record({ type: 'closureEnd', level: 0, detail: `shut for ${this.det.lastClosure.toFixed(1)} s in total` });
    if (o.events.includes('yawn')) this.record({ type: 'yawn', level: 0, detail: `${o.yawns} in the last 5 minutes` });
    if (o.events.includes('nod')) this.record({ type: 'nod', level: 0, detail: 'head dropped with eyes shut' });
    if (o.events.includes('gap')) this.record({ type: 'gap', level: 0, detail: 'no picture for over 1 s' });
  }

  // Acted signs from the guided test are not a trip's real events, so they are not recorded.
  private record(e: EventRecord, o?: Decision) {
    if (this.test?.running) return;
    this.out.record(o ? { ...e, closedFor: o.closedFor, tiltFor: o.tiltFor, forward: o.forward, side: o.side, perclos: o.perclos ?? undefined, speed: this.prefs.speed } : e);
  }

  private runTest(o: Decision) {
    const t = this.test!, step = TEST_STEPS[t.i], passed = (o.t - t.at) / 1000;
    if (t.at < 0) { if (t.i === 0) this.det.reset(); t.at = o.t; t.stage = 'lead'; t.told = false; t.step = step.say; this.out.speak(step.say); return; }
    if (t.stage === 'lead') { if (passed >= (step.quiet ? 3 : 1.2)) { t.stage = 'watch'; t.at = o.t; this.notes.startStep(); } return; }
    if (t.stage === 'watch') {
      const hit = step.check(o);
      if (!hit && passed < step.limit) return;
      t.results.push({ name: step.name, passed: step.quiet ? !hit : !!hit, detail: step.quiet ? (hit ? `false alarm: ${hit}` : 'no false alarm') : hit || 'no alert' });
      const r = t.results[t.results.length - 1]; this.notes.endStep(r.name, r.passed, r.detail, !!hit);
      t.stage = 'rest'; t.at = o.t; t.step = 'Good. Open your eyes, sit upright and look ahead.';
      if (!step.quiet) return;
    }
    if (!step.quiet && !t.told && passed >= 0.7) { t.told = true; this.out.speak(t.step); }
    if (!step.quiet && passed < 4) return;
    if (++t.i < TEST_STEPS.length) { t.at = -1; return; }
    const good = t.results.filter(r => r.passed).length;
    t.running = false; t.step = `${good} of ${TEST_STEPS.length} passed.`; this.out.speak(`Test finished. ${t.step}`); this.det.reset();
  }

  private show(now: number, o: Decision | null) {
    let level = 0, note = this.note;
    if (o) {
      // Keep an alarm on screen for a moment after the eyes open, so the person can read it.
      if (o.level >= this.held.level || now > this.held.until || o.cause === this.held.cause) this.held = { level: o.level, cause: o.cause, until: now + (o.level >= 2 ? 1500 : 0) };
      level = this.held.level;
      const w = WORDS[this.held.cause]; this.title = w[0];
      this.text = o.cause === 'drowsy' && this.held.cause === 'drowsy' ? `Take a break: ${detail(o)}.` : (this.held.cause === 'tilt' || this.held.cause === 'headfallen') && o.tiltDir ? `Your head is tilted ${DIR[o.tiltDir]}${lean(o)}°.` : w[1];
      if (o.eyesSeen || !o.face) this.hiddenAt = 0; else this.hiddenAt ||= now;
      if (this.hiddenAt && now - this.hiddenAt > 4000) note = 'Your eyes cannot be seen from this angle. Only head tilt is being checked. Move the phone nearer to the front of you.';
    }
    const key = [this.setup?.stage, level, this.title, note, this.test?.step, this.test?.results.length].join('|');
    if (key === this.shownKey && now - this.shownAt < 200) return; // the screen needs no more than 5 updates a second
    this.shownKey = key; this.shownAt = now;
    this.out.show({
      phase: this.setup ? 'setup' : 'watching', level, title: this.title, text: this.text, note,
      openness: o?.openness ?? null, forward: o?.face ? o.forward : null, side: o?.face ? Math.abs(o.side) : null, perclos: o?.perclos ?? null,
      test: this.test ? { step: this.test.step, results: [...this.test.results], running: this.test.running } : null,
    });
  }
}
