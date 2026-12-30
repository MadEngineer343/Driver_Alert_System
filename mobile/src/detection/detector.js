// Copied from the simulator (reference/simulator/detector.js). Differences, all from tests on a real phone:
// the export, sureShutS, dropDeg, sunkS, a blink while turning away, a smaller openGap, and the face model's blink score as a second reading of the eyes.
// Drowsiness decision rules. No camera, screen or browser code in here, only numbers in and a
// decision out, so the same rules can be carried over to the hardware stage.
//
// Input, once per camera frame:
//   { t, face, earL, earR, mouth, R, camYaw, blink }   t in milliseconds, blink optional
//   R holds three directions as the camera sees them: the head's right, up and forward.
// Every angle is measured against the driver's own upright position from the set-up step, so the
// camera may sit to one side, above, below or turned.
// Output: level 0 awake, 1 caution, 2 microsleep, 3 asleep or head fallen, 4 not responding.
const DEFAULTS = {
  microsleepS: 1.2,     // eyes closed this long: loud alarm (Euro NCAP range is 1 to 2 s)
  sleepS: 3.0,          // continuous alarm (Euro NCAP: 3 s)
  unresponsiveS: 6.0,   // emergency actions
  perclosPct: 12,       // eyes closed for more than this share of the last minute: drowsy
  perclosWindowS: 60, perclosMinS: 30,
  closedBelow: 0.35, openGap: 0.10, // 0 = this person's closed eye, 1 = their open eye
  closedTilted: 0.55,   // used once the head is tilted 30 degrees, where shut lids look a little open
  reopenS: 0.15,        // eyes must stay open this long to end a closure (ignores flicker)
  slowBlinkS: 0.5,
  headDownExtraS: 1.0,  // head already down when the eyes closed: may be a glance down, so wait longer
  sureShutS: 0.4,       // if the face vanished before the eyes were seen shut this long, it may have been
  unsureExtraS: 1.0,    // only a blink while the phone lost the face, so wait longer
  tilt: 20,             // neck tilted this far forward or sideways, in degrees
  tiltBack: 28,
  tiltWarnS: 1.5,       // first a short warning, so that a brief lean or glance stays quiet
  tiltAlarmS: 3.0,      // then the loud alarm
  tiltReturnS: 0.3,
  dropDeg: 12, dropMoveDeg: 6, // face lost at least this far down, after moving this much in 2 seconds: a falling head
  steadyS: 0.5, sunkS: 5.0, sunkMaxS: 35, // a head that sank and was not seen steadily upright since: loud, even if the face flickers in and out
  nodDeg: 14, nodEyesS: 0.3, nodMaxS: 3.0, nodsForDrowsy: 2, nodWindowS: 120, // head drops with shut eyes, then jerks up
  yawnMouth: 0.5, yawnS: 1.5, yawnsForDrowsy: 3, yawnWindowS: 300,
  microsleepsForDrowsy: 2, microsleepWindowS: 600,
  yawAway: 30, awayReturnS: 0.3,
  awayFastS: 3.5, awaySlowS: 6.0,     // over 50 km/h, and 20 to 50 km/h
  faceLostS: 3.0,
  eyeLostYaw: 50,       // face turned further than this from the camera: eyes cannot be measured
  maxGapS: 1.0          // a longer gap between frames means the video paused: restart timers
};
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], DEG = 180 / Math.PI;
const unit = v => { const n = Math.hypot(...v) || 1; return v.map(x => x / n); };

// Head angles now, compared with the upright position base.
// forward and side come from where the neck points, so turning the head to a mirror is not a tilt.
function headAngles(R, base) {
  const up = base.map(b => dot(b, R[1])), front = base.map(b => dot(b, R[2]));
  return {
    forward: Math.atan2(up[2], Math.hypot(up[0], up[1])) * DEG,   // + = chin to chest, - = head back
    side: Math.atan2(up[0], up[1]) * DEG,                         // + = towards the picture's right
    yaw: Math.atan2(front[0], front[2]) * DEG
  };
}

class DrowsinessDetector {
  constructor(settings) { this.s = { ...DEFAULTS, ...settings }; this.cal = null; this.reset(); }

  reset() {
    this.hist = []; this.yawns = []; this.micro = []; this.slow = []; this.nods = [];
    this.clearTimers();
  }
  clearTimers() {
    this.closedAt = null; this.openAt = null; this.down = false; this.seenShut = 0; this.hidden = false; this.mouthAt = null; this.yawned = false;
    this.awayAt = null; this.backAt = null; this.lostAt = null; this.openness = 1; this.last = null;
    this.path = []; this.goodAt = null; this.offAt = null; this.sank = false; this.tiltAt = null; this.upAt = null; this.tiltDir = ''; this.nodAt = null; this.nodShut = 0; this.head = { forward: 0, side: 0, yaw: 0 };
  }

  // open and closed are lists of frames recorded while the person had their eyes open, then shut.
  calibrate(open, closed) {
    open = open.filter(f => f.face); closed = (closed || []).filter(f => f.face);
    if (open.length < 8) return { ok: false, why: 'face' };
    const base = [0, 1, 2].map(j => unit([0, 1, 2].map(i => median(open.map(f => f.R[j][i])))));
    const off = open.map(f => { const h = headAngles(f.R, base); return Math.max(Math.abs(h.forward), Math.abs(h.side), Math.abs(h.yaw)); }).sort((a, b) => a - b);
    if (off[Math.floor(off.length * .8)] > 10) return { ok: false, why: 'moved' };
    const eyes = {}; let measured = false;
    const camYaw = median(open.map(f => f.camYaw)), late = closed.slice(Math.floor(closed.length / 3));
    for (const k of ['earL', 'earR']) {
      const o = median(open.map(f => f[k])), c = median(late.map(f => f[k])), seen = c < o * 0.75;
      eyes[k] = { open: o, closed: seen ? c : o * 0.35, gap: seen ? (o - c) / o : 0 };
      if (seen) measured = true;
    }
    const near = camYaw > 15 ? eyes.earR : camYaw < -15 ? eyes.earL : null;
    const o = near ? near.open : (eyes.earL.open + eyes.earR.open) / 2;
    if (o < 0.12) return { ok: false, why: 'eyes' };
    const steep = Math.abs(camYaw) > this.s.eyeLostYaw - 12;
    // The face model's blink score, used only if set-up showed that it tells this person's eyes apart.
    const b = { open: median(open.map(f => f.blink ?? 0)), closed: median(late.map(f => f.blink ?? 0)) };
    this.cal = { ...eyes, base, camYaw, measured, steep, blink: measured && b.closed - b.open > 0.3 ? b : null };
    this.reset();
    return { ok: true, measured, steep, camYaw };
  }

  // How open the eyes are, from the eye that faces the camera. Null when neither can be measured.
  eyeOpenness(f) {
    const y = f.camYaw, one = k => (f[k] - this.cal[k].closed) / (this.cal[k].open - this.cal[k].closed);
    if (Math.abs(y) > this.s.eyeLostYaw) return null;
    const v = y > 15 ? one('earR') : y < -15 ? one('earL') : (one('earL') + one('earR')) / 2;
    const fit = x => Math.max(0, Math.min(1.2, x)), b = this.cal.blink;
    // Seen from the front, average it with the blink score. By eye height alone, lightly shut lids can
    // measure just above closedBelow, and never count as shut.
    return b && Math.abs(y) <= 15 && f.blink !== undefined ? (fit(v) + fit((b.closed - f.blink) / (b.closed - b.open))) / 2 : fit(v);
  }

  // Below this openness the eyes count as shut.
  shutBelow() {
    const s = this.s, lean = Math.max(this.head.forward, Math.abs(this.head.side));
    return s.closedBelow + (s.closedTilted - s.closedBelow) * Math.max(0, Math.min(1, lean / 30));
  }

  // Extra seconds to wait when the face vanished before the closure had lasted longer than a blink.
  unsure() { return this.hidden && this.seenShut < this.s.sureShutS ? this.s.unsureExtraS : 0; }

  update(f, speed) {
    const s = this.s, t = f.t, events = [];
    if (this.last !== null && t - this.last > s.maxGapS * 1000) { this.clearTimers(); this.hist = []; events.push('gap'); }
    const dt = this.last === null ? 0 : (t - this.last) / 1000;
    this.last = t;
    const since = at => at === null ? 0 : (t - at) / 1000;
    const prune = (list, win) => { while (list.length && t - list[0] > win * 1000) list.shift(); };

    let eyesSeen = false, profile = false;
    if (f.face) {
      this.lostAt = null;
      this.head = headAngles(f.R, this.cal.base);
      const v = Math.abs(this.head.yaw) > s.yawAway && Math.abs(f.camYaw) > 35 ? null : this.eyeOpenness(f);
      eyesSeen = v !== null; if (eyesSeen) this.openness = v;
    }
    const { forward, side, yaw } = this.head;
    const lean = Math.max(forward, Math.abs(side));
    // How long since the driver was last seen steadily upright and facing ahead, whatever the reason.
    if (f.face && Math.abs(yaw) <= s.yawAway && lean < s.tilt) {
      if (this.goodAt === null) this.goodAt = t;
      if (since(this.goodAt) >= s.steadyS) { this.offAt = null; this.sank = false; }
    } else { this.goodAt = null; if (this.offAt === null) this.offAt = t; // Far turned, the lean cannot be trusted.
      if (f.face && lean >= s.tilt && Math.abs(yaw) <= s.yawAway) this.sank = true; }
    if (f.face) { this.path.push([t, lean, Math.abs(yaw)]); while (t - this.path[0][0] > 2000) this.path.shift(); }
    else if (this.lostAt === null) {
      this.lostAt = t;
      const before = this.path.filter(p => t - p[0] <= 2000), moved = (now, k) => (before.length ? now - Math.min(...before.map(p => p[k])) : 0);
      const sank = moved(lean, 1), turned = moved(Math.abs(yaw), 2);
      // A head can fall out of the picture before it passes the tilt limit. Count that as a tilt from here on.
      if (this.tiltAt === null && Math.abs(yaw) < s.yawAway - 8 && lean >= s.dropDeg && sank >= s.dropMoveDeg) {
        this.tiltAt = t; this.upAt = null; this.tiltDir = forward >= Math.abs(side) ? 'forward' : side > 0 ? 'right' : 'left';
      }
      if (lean >= s.dropDeg && sank >= s.dropMoveDeg) this.sank = true;
      // People blink as they turn their head. A turn out of the picture that began with a blink is looking away, not sleep.
      if (this.closedAt !== null && this.seenShut < s.sureShutS && Math.abs(yaw) > 15 && turned >= 10 && turned > sank) { this.closedAt = null; this.openAt = null; }
    }
    // Turned right away, as when looking out of the side window: lids and tilt cannot be read, only the turn.
    profile = Math.abs(yaw) > s.yawAway - 8 && !eyesSeen;
    if (profile) { this.closedAt = null; this.openAt = null; this.tiltAt = null; this.nodAt = null; }

    // Eyes. If the face or eyes drop out of view while shut (a slumping head), the closure keeps counting.
    const shut = eyesSeen ? this.openness < this.shutBelow() + (this.closedAt === null ? 0 : s.openGap) : this.closedAt !== null;
    if (shut) {
      this.openAt = null;
      if (this.closedAt === null) { this.closedAt = t; this.down = false; this.seenShut = 0; this.hidden = false; }
      else if (!eyesSeen) this.hidden = true;
      else this.seenShut += dt;
      // Lids also lower when looking down. If the head dropped at the same moment, treat it as
      // head down first, and as sleep only if it lasts.
      if (eyesSeen && since(this.closedAt) < 0.5 && forward > s.tilt * .8) this.down = true;
    } else if (this.closedAt !== null) {
      if (this.openAt === null) this.openAt = t;
      if (since(this.openAt) >= s.reopenS) {
        const d = (this.openAt - this.closedAt) / 1000;
        if (d >= (this.down ? s.sleepS : s.microsleepS + this.unsure())) { this.micro.push(t); events.push('closureEnd'); }
        else if (d >= s.slowBlinkS && !this.down) this.slow.push(t);
        this.lastClosure = d; this.closedAt = null; this.openAt = null;
      }
    }
    const closedFor = this.closedAt === null ? 0 : ((this.openAt === null ? t : this.openAt) - this.closedAt) / 1000;

    // Share of the last minute with the eyes shut (PERCLOS), weighted by time so that a slow
    // phone and a fast one give the same answer.
    if (dt && (eyesSeen || shut) && !(shut && this.down)) this.hist.push([t, dt, shut ? 1 : 0]);
    while (this.hist.length && t - this.hist[0][0] > s.perclosWindowS * 1000) this.hist.shift();
    let seen = 0, closed = 0;
    for (const h of this.hist) { seen += h[1]; closed += h[1] * h[2]; }
    const perclos = seen >= s.perclosMinS ? 100 * closed / seen : null;

    // Neck tilt. If the face is lost while tilted, the head has probably fallen further, so keep counting.
    const over = { forward: forward - s.tilt, side: Math.abs(side) - s.tilt, back: -forward - s.tiltBack };
    const worst = Object.keys(over).reduce((a, b) => over[b] > over[a] ? b : a);
    const ease = this.tiltAt === null ? 0 : 4; // a little slack, so an angle near the limit does not flicker
    if (!profile && (f.face ? over[worst] > -ease : this.tiltAt !== null)) {
      this.upAt = null; if (this.tiltAt === null) this.tiltAt = t;
      if (f.face) this.tiltDir = worst === 'side' ? (side > 0 ? 'right' : 'left') : worst;
    } else if (this.tiltAt !== null) {
      if (this.upAt === null) this.upAt = t;
      if (since(this.upAt) >= s.tiltReturnS) { this.tiltAt = null; this.upAt = null; this.tiltDir = ''; }
    }
    const tiltFor = this.tiltAt === null ? 0 : ((this.upAt === null ? t : this.upAt) - this.tiltAt) / 1000;

    // Nodding off: the head sinks with the eyes shut, then comes back up.
    if (profile) this.nodAt = null;
    else if (f.face && lean > s.nodDeg) { if (this.nodAt === null) { this.nodAt = t; this.nodShut = 0; } if (shut) this.nodShut += dt; }
    else if (f.face && this.nodAt !== null && lean < s.nodDeg * .6) {
      if (this.nodShut >= s.nodEyesS && since(this.nodAt) <= s.nodMaxS) { this.nods.push(t); events.push('nod'); }
      this.nodAt = null;
    }

    // Yawns: mouth wide open for longer than speech keeps it open.
    if (f.face && f.mouth > s.yawnMouth) {
      if (this.mouthAt === null) this.mouthAt = t;
      if (!this.yawned && since(this.mouthAt) >= s.yawnS) { this.yawned = true; this.yawns.push(t); events.push('yawn'); }
    } else { this.mouthAt = null; this.yawned = false; }

    // Looking away.
    if (f.face && Math.abs(yaw) > s.yawAway) { this.backAt = null; if (this.awayAt === null) this.awayAt = t; }
    else if (this.awayAt !== null && f.face) {
      if (this.backAt === null) this.backAt = t;
      if (since(this.backAt) >= s.awayReturnS) { this.awayAt = null; this.backAt = null; }
    }
    // Lost while already turning: they have turned too far for the camera to see.
    if (!f.face && this.awayAt === null && this.closedAt === null && this.tiltAt === null && Math.abs(yaw) > 15) this.awayAt = this.lostAt;
    const awayFor = since(this.awayAt);
    const awayLimit = speed >= 50 ? s.awayFastS : speed >= 20 ? s.awaySlowS : Infinity;

    prune(this.yawns, s.yawnWindowS); prune(this.micro, s.microsleepWindowS); prune(this.slow, 60); prune(this.nods, s.nodWindowS);

    const reasons = [];
    if (perclos !== null && perclos > s.perclosPct) reasons.push('perclos');
    if (this.nods.length >= s.nodsForDrowsy) reasons.push('nods');
    if (this.yawns.length >= s.yawnsForDrowsy) reasons.push('yawns');
    if (this.micro.length >= s.microsleepsForDrowsy) reasons.push('microsleeps');
    const lost = since(this.lostAt) >= s.faceLostS && this.closedAt === null && this.tiltAt === null;

    let level = 0, cause = 'awake';
    if (lost) { level = 1; cause = 'noface'; }
    if (reasons.length) { level = 1; cause = 'drowsy'; }
    if (awayFor >= awayLimit) { level = 1; cause = 'distracted'; }
    if (tiltFor >= s.tiltWarnS) { level = 1; cause = 'tilt'; }
    const sunkFor = this.sank ? since(this.offAt) : 0;
    if (sunkFor >= s.sunkS && sunkFor < s.sunkMaxS) { level = 2; cause = 'headdown'; }
    if (closedFor >= s.microsleepS + (this.down ? s.headDownExtraS : this.unsure())) { level = 2; cause = this.down ? 'headdown' : 'microsleep'; }
    if (tiltFor >= s.tiltAlarmS) { level = 3; cause = 'headfallen'; }
    if (closedFor >= s.sleepS) { level = 3; cause = 'asleep'; }
    if (closedFor >= s.unresponsiveS || (tiltFor >= s.unresponsiveS && closedFor >= s.sleepS)) { level = 4; cause = 'unresponsive'; }

    return {
      t, level, cause, reasons, events, face: f.face, eyesSeen, openness: eyesSeen ? this.openness : null, shut, closedFor, seenShut: this.seenShut,
      sunkFor, perclos, watched: seen, yawns: this.yawns.length, nods: this.nods.length, microsleeps: this.micro.length, slowBlinks: this.slow.length,
      forward, side, yaw, tiltFor, tiltDir: this.tiltDir, awayFor, awayLimit, mouth: f.mouth || 0
    };
  }
}

module.exports = { DrowsinessDetector, DETECTOR_DEFAULTS: DEFAULTS, headAngles };
