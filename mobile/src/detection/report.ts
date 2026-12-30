import type { Decision, DrowsinessDetector, Frame } from './detector';

// Explains the guided test in numbers, so that the rules can be tuned from what really happened.
// Holds measurements only. It changes no decision, and nothing leaves the phone unless the person shares it.

type Seen = { t: number; o: Decision; f: Frame; light: number };
const pct = (v: number | null | undefined) => (v == null ? 'x' : String(Math.round(v * 100)));
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const middle = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
const TRACE_MS = 4000, EVERY_MS = 200;

export class Report {
  private recent: Seen[] = []; private step: Seen[] = [];
  private setup = ''; private lines: string[] = []; private after = ''; private wasLoud = false;

  setUp(open: Frame[], closed: Frame[], cal: DrowsinessDetector['cal']) {
    const o = open.filter(f => f.face), c = closed.filter(f => f.face).slice(Math.floor(closed.length / 3));
    const both = (k: 'blink' | 'lookDown') => `${pct(middle(o.map(f => f[k] ?? 0)))} open, ${pct(middle(c.map(f => f[k] ?? 0)))} shut`;
    this.setup = cal ? ['earL', 'earR'].map(k => { const e = cal[k as 'earL' | 'earR']; return `${k} ${e.open.toFixed(3)} open, ${e.closed.toFixed(3)} shut${e.gap ? '' : ' (guessed)'}`; }).join('; ')
      + `; blink ${both('blink')}; lookDown ${both('lookDown')}; camera angle ${Math.round(cal.camYaw)}°` : 'none';
  }
  startTest() { this.lines = []; this.step = []; }
  startStep() { this.step = []; }

  frame(f: Frame, o: Decision, light: number, testing: boolean) {
    const s = { t: f.t, f, o, light };
    this.recent.push(s); while (f.t - this.recent[0].t > TRACE_MS) this.recent.shift();
    if (testing) this.step.push(s);
    // An alarm while simply watching is the most useful thing to explain, so the latest one is kept too.
    else if (o.level >= 2 && !this.wasLoud) this.after = `Latest alarm outside the test: ${o.cause}. ${this.moment()}`;
    this.wasLoud = o.level >= 2;
  }

  endStep(name: string, passed: boolean, detail: string, alarmed: boolean) {
    const a = this.step, seconds = a.length > 1 ? (a[a.length - 1].t - a[0].t) / 1000 : 0;
    const open = a.map(s => s.o.openness).filter((v): v is number => v !== null);
    this.lines.push(`${passed ? 'Passed' : 'Failed'}: ${name}, ${detail}. ${seconds ? ((a.length - 1) / seconds).toFixed(1) : '?'} pictures/s, ${Math.round(mean(a.map(s => s.f.took ?? NaN)))} ms each, face lost ${pct(1 - mean(a.map(s => +s.f.face)))}%, `
      + `light ${Math.round(mean(a.map(s => s.light)))}, eyes ${open.length ? `${pct(Math.min(...open))} lowest, ${pct(middle(open))} usual` : 'not seen'}.${alarmed ? ` ${this.moment()}` : passed ? '' : ` ${this.whole()}`}`);
  }

  // For a check that gave no alert: the whole step, about three times a second, and everything the rules said during it.
  private whole() {
    const a = this.step, at = (s: Seen) => ((s.t - a[0].t) / 1000).toFixed(1), said: string[] = [], picked: Seen[] = [];
    let cause = '';
    for (const s of a) {
      if (s.o.cause !== cause) { cause = s.o.cause; said.push(`${cause} at ${at(s)} s`); }
      if (!picked.length || s.t - picked[picked.length - 1].t >= 350) picked.push(s);
    }
    return `The app decided: ${said.join(', ')}. Eyes/forward/side/turned: `
      + picked.map(s => (s.f.face ? `${pct(s.o.openness)}/${Math.round(s.o.forward)}/${Math.round(s.o.side)}/${Math.round(s.o.yaw)}` : 'x')).join(' ');
  }

  // The last seconds before now, five times a second: eyes open / blink score / looking-down score. x = face or eyes not seen.
  private moment() {
    const { o } = this.recent[this.recent.length - 1], picked: Seen[] = [];
    for (const s of this.recent) if (!picked.length || s.t - picked[picked.length - 1].t >= EVERY_MS) picked.push(s);
    return `Eyes counted shut ${o.closedFor.toFixed(1)} s, seen shut ${o.seenShut.toFixed(1)} s, forward ${Math.round(o.forward)}°, side ${Math.round(o.side)}°, turned ${Math.round(o.yaw)}°. `
      + `Before it: ${picked.map(s => (s.f.face ? `${pct(s.o.openness)}/${pct(s.f.blink)}/${pct(s.f.lookDown)}` : 'x')).join(' ')}`;
  }

  text(settings: string) {
    return [`Driver Alert test report. ${settings}`, `Set-up: ${this.setup}`, ...this.lines, ...(this.after ? [this.after] : []), 'Eyes, blink and looking-down numbers are percentages. There are no pictures in this report.'].join('\n');
  }
}
