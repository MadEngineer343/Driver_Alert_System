{
// window.Phone is the Android app's own camera, siren and voice (see MainActivity.java). A web browser has none.
const Phone = window.Phone || null;
const $ = id => document.getElementById(id);
const MODEL_BYTES = { 'vendor/vision_wasm_internal.wasm': 9574032, 'vendor/face_landmarker.b64.txt': 5011464 };
const SAMPLE = { lat: 28.6139, lng: 77.2090, name: 'sample point, New Delhi' };

/* ---------- settings ---------- */
const st = { speed: 60, micro: 1.2, per: 12, spray: 2, voice: true, sound: true, tilt: 20, camera: '' };
try { Object.assign(st, JSON.parse(localStorage.getItem('drowsySim2') || '{}')); } catch (e) {}
const keep = () => { try { localStorage.setItem('drowsySim2', JSON.stringify(st)); } catch (e) {} };

const det = new DrowsinessDetector();
function applySettings() {
  det.s.microsleepS = st.micro; det.s.perclosPct = st.per; det.s.tilt = st.tilt; $('oTilt').textContent = st.tilt + '°';
  $('oSpeed').textContent = st.speed + ' km/h'; $('oMicro').textContent = st.micro.toFixed(1) + ' s'; $('oPer').textContent = st.per + '% of a minute';
  $('spNote').textContent = 'Looking away: ' + (st.speed >= 50 ? 'alert after 3.5 s' : st.speed >= 20 ? 'alert after 6 s' : 'no alert below 20 km/h');
  $('marks').innerHTML = [[st.micro, 'Microsleep'], [3, 'Asleep'], [6, 'No response']].map(m => `<span style="left:${m[0] / 6 * 100}%">${m[1]}</span>`).join('');
  $('sound').textContent = st.sound ? 'Sound on' : 'Sound off'; $('sound').setAttribute('aria-pressed', st.sound);
}
for (const k of ['speed', 'micro', 'per', 'spray', 'tilt']) { $(k).value = st[k]; $(k).addEventListener('input', () => { st[k] = +$(k).value; keep(); applySettings(); }); }
$('voice').checked = st.voice; $('voice').addEventListener('change', () => { st.voice = $('voice').checked; keep(); });
$('sound').onclick = () => { st.sound = !st.sound; keep(); applySettings(); wakeAudio(); if (!st.sound) alarm(0); };

/* ---------- sound ---------- */
let ac = null, beepTimer = null, alarmNow = 0;
function wakeAudio() { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); } catch (e) {} }
function tone(freq, start, len, vol = .35, type = 'square') {
  if (!ac || !st.sound) return;
  const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + start;
  o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .01);
  g.gain.setValueAtTime(vol, t + len - .02); g.gain.linearRampToValueAtTime(0, t + len); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + len);
}
const chime = () => { tone(660, 0, .22, .3, 'sine'); tone(880, .24, .35, .3, 'sine'); };
function alarm(kind) { // 0 off, 2 fast beeps, 3 continuous two-tone
  if (kind === alarmNow) return; alarmNow = kind; if (Phone) { Phone.alarm(st.sound && mode === 'camera' ? kind : 0); return; } // the demo stays silent in the app
  clearInterval(beepTimer); beepTimer = null; if (!kind) { buzz(0); return; }
  const go = kind === 2 ? () => { tone(1000, 0, .12); tone(1000, .18, .12); buzz(200); } : () => { tone(950, 0, .25, .5); tone(700, .25, .25, .5); buzz(400); };
  go(); beepTimer = setInterval(go, kind === 2 ? 400 : 500);
}
function speak(text, always) {
  if (!st.sound || (!st.voice && !always)) return;
  if (Phone) { if (mode === 'camera') Phone.speak(text); return; }
  if (!window.speechSynthesis) return;
  try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'en-IN'; u.rate = 1; speechSynthesis.speak(u); } catch (e) {}
}

// A phone that dims its screen stops the camera, so ask it to stay awake while watching.
let lock = null;
async function stayAwake(on) {
  if (!on) { if (lock) lock.release().catch(() => {}); lock = null; return; }
  try { lock = await navigator.wakeLock.request('screen'); awakeMsg = ''; }
  catch (e) { lock = null; awakeMsg = matchMedia('(pointer: coarse)').matches ? 'Your screen may switch off. Touch it now and then, or set a longer screen timeout.' : ''; }
}
let awakeMsg = '';
const buzz = pattern => { try { if (st.sound && navigator.vibrate) navigator.vibrate(pattern); } catch (e) {} };

/* ---------- log ---------- */
const log = [];
const clock = d => [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
function note(event, detail) {
  log.unshift({ at: new Date(), source: mode === 'camera' ? 'camera' : 'demo', event, detail: detail || '' });
  $('empty').hidden = true;
  $('log').innerHTML = log.slice(0, 12).map(l => `<tr><td>${clock(l.at)}</td><td>${l.event}${l.source === 'demo' ? ' (demo)' : ''}</td><td>${l.detail}</td></tr>`).join('');
}
$('csv').onclick = async () => {
  const p = n => String(n).padStart(2, '0'), day = d => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const data = 'date,time,source,event,detail\r\n' + [...log].reverse().map(l => [day(l.at), clock(l.at), l.source, l.event, l.detail].map(v => `"${v}"`).join(',')).join('\r\n');
  const filename = `drowsiness-log-${day(new Date())}.csv`;
  try {
    if (Phone) { Phone.save(filename, data); return; }
    if (window.claude) { const d = await claude.use('downloads'); if (!d) throw 0; await d.save({ filename, data }); }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'text/csv' })); a.download = filename; a.click(); }
  } catch (e) { $('empty').hidden = false; $('empty').textContent = 'The log was not saved.'; }
};

/* ---------- words for each state ---------- */
const WORDS = {
  awake: ['Awake', 'Eyes open and facing ahead.'],
  noface: ['No face', 'The camera cannot see your face. Sit in front of it with light on your face.'],
  drowsy: ['Drowsy', ''],
  distracted: ['Look ahead', 'You have been looking away too long.'],
  headdown: ['Head down', 'Your head is down and your eyes are off the road.'],
  tilt: ['Head tilting', ''],
  headfallen: ['Head fallen', ''],
  microsleep: ['Microsleep', 'Your eyes have been shut too long.'],
  asleep: ['Asleep', 'Wake up. The alarm runs until your eyes open.'],
  unresponsive: ['No response', 'Emergency steps start unless your eyes open.']
};
const SAY = { drowsy: 'You seem drowsy. Please stop and take a break.', distracted: 'Eyes on the road.', headdown: 'Look up.', tilt: 'Lift your head.', headfallen: 'Wake up! Lift your head!', asleep: 'Wake up! Wake up!', noface: 'I cannot see your face.' };
const DIR = { forward: 'forward', back: 'back', left: 'to one side', right: 'to one side' };
const REASON = { nods: o => `head nodded with eyes shut ${o.nods} times`, perclos: o => `eyes shut ${o.perclos.toFixed(0)}% of the last minute`, yawns: o => `${o.yawns} yawns in 5 minutes`, microsleeps: o => `${o.microsleeps} long eye closures in 10 minutes` };

/* ---------- simulated vehicle actions ---------- */
const act = { spray: 0, sprays: 0, sms: null, sos: null, cloud: 0, sprayed: false };
const mapUrl = `https://www.google.com/maps?q=${SAMPLE.lat},${SAMPLE.lng}`;
function drawActs(now) {
  const spraying = now < act.spray;
  const A = [
    ['Water spray (relay)', spraying ? 'Spraying' : act.sprays ? `Fired ${act.sprays}×` : 'Ready', spraying, 'The relay would run the pump for 1 second.'],
    ['Phone message (GSM)', act.sms ? 'Would send' : 'Ready', !!act.sms, act.sms || 'Goes to the emergency contact when the driver is asleep.'],
    ['Location (GPS and Google Maps)', 'Sample point', false, `<a href="${mapUrl}" target="_blank" rel="noopener">${SAMPLE.lat}, ${SAMPLE.lng}</a> (${SAMPLE.name})`],
    ['SOS countdown', act.sos === null ? 'Ready' : act.sos > 0 ? `${act.sos} s` : 'Would call for help', act.sos !== null, 'Starts when there is no response. Opening the eyes cancels it.'],
    ['Cloud record', `${act.cloud} alert${act.cloud === 1 ? '' : 's'}`, false, 'Each alert would be uploaded for the owner or fleet to see.']];
  const h = A.map(a => `<li class="${a[2] ? 'on' : ''}"><b>${a[0]}</b><i>${a[1]}</i><p>${a[3]}</p></li>`).join('');
  if (h !== drawActs.h) $('acts').innerHTML = drawActs.h = h;
}
function runActs(o, now) {
  if (o.level >= st.spray && !act.sprayed) { act.sprayed = true; act.spray = now + 1000; act.sprays++; note('Water spray', 'simulated, 1 s'); }
  if (o.level < 2) { act.sprayed = false; act.sos = null; }
  if (o.level >= 3 && !act.smsOn) { act.smsOn = true; act.sms = `“Driver asleep at ${clock(new Date())}, ${st.speed} km/h. Location ${SAMPLE.lat}, ${SAMPLE.lng}.”`; note('Phone message', 'simulated'); }
  if (o.level < 3) act.smsOn = false;
  if (o.level === 4) {
    const left = Math.max(0, Math.ceil(5 - (o.closedFor - det.s.unresponsiveS)));
    if (left === 0 && act.sos !== 0) note('SOS', 'simulated');
    act.sos = left;
  }
}

/* ---------- showing a decision ---------- */
let mode = 'demo', shown = { level: 0, cause: 'awake', until: 0 }, lastCause = 'awake', chimeAt = 0, loudAt = -1e9, trace = [];
function show(o) {
  const now = o.t;
  // Keep an alarm on screen for a moment after the eyes open, so the person can read it.
  let view = o;
  if (o.level >= shown.level || now > shown.until || o.cause === shown.cause) shown = { level: o.level, cause: o.cause, until: now + (o.level >= 2 ? 1500 : 0) };
  else view = { ...o, level: shown.level, cause: shown.cause };
  $('stage').dataset.l = view.level;
  const w = WORDS[view.cause];
  if ($('word').textContent !== w[0]) $('word').textContent = w[0];
  const s = view.cause === 'drowsy' ? 'Take a break: ' + o.reasons.map(r => REASON[r](o)).join(', ') + '.' : view.cause === 'tilt' || view.cause === 'headfallen' ? `Your head is tilted ${DIR[o.tiltDir] || ''} ${Math.round(Math.max(Math.abs(o.forward), Math.abs(o.side)))}°.` : w[1];
  if ($('sub').textContent !== s) $('sub').textContent = s;
  $('fill').style.width = Math.min(100, o.closedFor / 6 * 100) + '%';
  $('nEye').textContent = o.openness === null ? '–' : Math.round(Math.min(1, o.openness) * 100) + '%';
  $('nPer').textContent = o.perclos === null ? `${Math.max(1, Math.ceil(det.s.perclosMinS - o.watched))} s left` : o.perclos.toFixed(0) + '%';
  $('nFwd').textContent = o.face ? Math.round(o.forward) + '°' : '–'; $('nSide').textContent = o.face ? Math.round(Math.abs(o.side)) + '°' : '–';
  eyesHidden(o, now);

  // Sound follows the live decision, not the held one.
  // Drowsiness gets three seconds of the loud alarm, then the spoken advice.
  if (o.cause === 'drowsy' && (lastCause !== 'drowsy' && now - loudAt > 60000 || now - loudAt > 60000)) loudAt = now;
  alarm(o.level >= 3 ? 3 : o.level === 2 || (o.cause === 'drowsy' && now - loudAt < 3000) ? 2 : 0);
  if (o.cause !== lastCause) {
    const worse = o.level > 0 && !(o.cause === 'drowsy' && lastCause !== 'awake' && now - chimeAt < 60000);
    if (worse) {
      if (o.level === 1) { chime(); chimeAt = now; }
      if (SAY[o.cause]) speak(SAY[o.cause]);
      if (o.cause !== 'noface') act.cloud++;
      note(WORDS[o.cause][0], o.cause === 'drowsy' ? o.reasons.map(r => REASON[r](o)).join(', ') : o.cause === 'distracted' ? `away for ${o.awayFor.toFixed(1)} s` : /tilt|headfallen/.test(o.cause) ? `${DIR[o.tiltDir] || ''} ${Math.round(Math.max(Math.abs(o.forward), Math.abs(o.side)))}° for ${o.tiltFor.toFixed(1)} s` : o.level >= 2 ? `eyes shut for ${o.closedFor.toFixed(1)} s` : '');
    }
    lastCause = o.cause;
  } else if (o.cause === 'drowsy' && now - chimeAt > 60000) { chime(); speak(SAY.drowsy); chimeAt = now; }
  if (o.events.includes('closureEnd')) note('Eyes opened', `shut for ${det.lastClosure.toFixed(1)} s in total`);
  if (o.events.includes('yawn')) note('Yawn', `${o.yawns} in the last 5 minutes`);
  if (o.events.includes('nod')) note('Nod', 'head dropped with eyes shut');
  if (!Phone) { runActs(o, now); drawActs(now); }
  trace.push([now, o.openness, o.level]); while (trace.length && now - trace[0][0] > 60000) trace.shift();
  if (now - (show.line || 0) > 200 || now < show.line) { show.line = now; drawLine(now); }
}
let hiddenAt = 0;
function eyesHidden(o, now) {
  if (o.eyesSeen || !o.face || mode !== 'camera') { hiddenAt = 0; if ($('note').dataset.eyes) { $('note').textContent = darkMsg; delete $('note').dataset.eyes; } return; }
  hiddenAt = hiddenAt || now;
  if (now - hiddenAt > 4000) { $('note').textContent = 'Your eyes cannot be seen from this angle. Only head tilt is being checked. Move the phone nearer to the front of you.'; $('note').dataset.eyes = 1; }
}
function drawLine(now) {
  const c = $('line'), r = Math.min(2, devicePixelRatio || 1), W = c.clientWidth, H = 120; if (!W) return;
  if (c.width !== Math.round(W * r)) { c.width = Math.round(W * r); c.height = H * r; }
  const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, W, H);
  const x = t => W - (now - t) / 60000 * W, y = v => H - 6 - Math.min(1.1, v) / 1.1 * (H - 12);
  for (let i = 1; i < trace.length; i++) if (trace[i][2]) { g.fillStyle = trace[i][2] === 1 ? '#ffc61a99' : '#e0303a'; g.fillRect(x(trace[i - 1][0]), 0, x(trace[i][0]) - x(trace[i - 1][0]) + .5, H); }
  g.strokeStyle = getComputedStyle(c).color; g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath(); let pen = false;
  for (const p of trace) { if (p[1] === null) { pen = false; continue; } pen ? g.lineTo(x(p[0]), y(p[1])) : g.moveTo(x(p[0]), y(p[1])); pen = true; }
  g.stroke();
}
function clearAll() {
  det.reset(); trace = []; lastCause = 'awake'; loudAt = -1e9; shown = { level: 0, cause: 'awake', until: 0 }; alarm(0);
  Object.assign(act, { spray: 0, sprays: 0, sms: null, sos: null, cloud: 0, sprayed: false, smsOn: false }); show.line = 0; drawActs(0);
}
$('rest').onclick = () => { det.reset(); lastCause = 'awake'; note('Drowsiness cleared', 'by hand'); };

/* ---------- demo: a drawn face that acts out a tired driver ---------- */
// [from second, to second, what changes]
const PLAY = [[4, 6.2, { eye: 0 }], [11, 14, { mouth: .9, eye: .55 }], [18, 23, { yaw: 42 }], [27, 37, { eye: 0, fwd: 26 }], [42, 47, { side: 30 }]], PLAY_S = 56;
let demoT = 0, demoOn = false, demoLast = 0, demoPrev = 0, face = { eye: 1, mouth: 0, yaw: 0, fwd: 0, side: 0 };
const turned = f => { const s = Math.PI / 180, F = f.fwd * s, L = f.side * s, Y = f.yaw * s; // head directions for the drawn face
  return [[Math.cos(L), -Math.sin(L), 0], [Math.sin(L) * Math.cos(F), Math.cos(L) * Math.cos(F), Math.sin(F)], [Math.sin(Y), -Math.sin(F), Math.cos(Y) * Math.cos(F)]]; };
function demoTick() {
  if (!demoOn || mode !== 'demo') return;
  const now = performance.now(), dt = Math.min(200, now - demoLast); demoLast = now; demoT += dt;
  const s = demoT / 1000 % PLAY_S, goal = { eye: 1, mouth: 0, yaw: 0, fwd: 0, side: 0 };
  if (s < demoPrev) { clearAll(); demoT = s * 1000; } demoPrev = s;
  for (const p of PLAY) if (s >= p[0] && s < p[1]) Object.assign(goal, p[2]);
  if (goal.eye === 1 && s % 3.7 < .14) goal.eye = 0;
  for (const k in goal) face[k] += (goal[k] - face[k]) * Math.min(1, dt / (k === 'eye' ? 45 : 140));
  drawFace(face);
  const e = .1 + .24 * face.eye;
  show(det.update({ t: demoT, face: true, earL: e, earR: e, mouth: face.mouth, R: turned(face), camYaw: 0 }, Math.max(50, st.speed)));
  setTimeout(demoTick, 50);
}
function drawFace(f) {
  const g = $('demo').getContext('2d'), dx = f.yaw * 1.7, dy = f.fwd * 1.5;
  g.fillStyle = '#0a2c2e'; g.fillRect(0, 0, 640, 480);
  g.fillStyle = '#123f41'; g.beginPath(); g.roundRect(170, 60, 300, 330, 60); g.fill(); g.beginPath(); g.roundRect(235, 6, 170, 80, 26); g.fill();
  g.fillStyle = '#e8ece9'; g.beginPath(); g.moveTo(90, 480); g.quadraticCurveTo(120, 385, 265, 370); g.lineTo(375, 370); g.quadraticCurveTo(520, 385, 550, 480); g.fill();
  g.fillStyle = '#8b5638'; g.fillRect(278, 320 + dy * .4, 84, 76);
  g.save(); g.translate(320, 350); g.rotate(f.side * Math.PI / 180); g.translate(dx * .35, -132 + dy);
  g.fillStyle = '#8b5638'; g.beginPath(); g.ellipse(-104 + dx * .3, 8, 17, 28, 0, 0, 7); g.ellipse(104 + dx * .3, 8, 17, 28, 0, 0, 7); g.fill();
  g.fillStyle = '#a86a45'; g.beginPath(); g.ellipse(0, 0, 102, 134, 0, 0, 7); g.fill();
  g.fillStyle = '#1c1512'; g.beginPath(); g.moveTo(-106, -22); g.bezierCurveTo(-122, -168, 122, -168, 106, -22); g.bezierCurveTo(92, -84, -30 + dx * .4, -98, -106, -22); g.fill();
  g.translate(dx * .75, dy * .35);
  for (const s of [-1, 1]) {
    const X = s * 42, h = 17 * Math.max(0, Math.min(1, f.eye));
    g.fillStyle = '#1c1512'; g.beginPath(); g.roundRect(X - 27, -47 - h * .3, 54, 9, 4); g.fill();
    g.fillStyle = '#8b5638'; g.beginPath(); g.ellipse(X, -6, 27, 19, 0, 0, 7); g.fill();
    if (h > 2) { g.save(); g.beginPath(); g.ellipse(X, -5, 25, h, 0, 0, 7); g.clip(); g.fillStyle = '#fff'; g.fillRect(X - 30, -30, 60, 60); g.fillStyle = '#22150f'; g.beginPath(); g.arc(X + dx * .08, -5, 12, 0, 7); g.fill(); g.restore(); }
    else { g.strokeStyle = '#1c1512'; g.lineWidth = 5; g.lineCap = 'round'; g.beginPath(); g.arc(X, -18, 26, .55, 2.6); g.stroke(); }
  }
  g.strokeStyle = '#7a4830'; g.lineWidth = 6; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); g.moveTo(2, 4); g.lineTo(-9 + dx * .1, 40); g.lineTo(9, 43); g.stroke();
  if (f.mouth > .08) { g.fillStyle = '#4a1518'; g.beginPath(); g.ellipse(0, 82, 27, 6 + 28 * f.mouth, 0, 0, 7); g.fill(); }
  else { g.strokeStyle = '#6b2f28'; g.lineWidth = 7; g.beginPath(); g.moveTo(-27, 78); g.quadraticCurveTo(0, 87, 27, 78); g.stroke(); }
  g.restore();
}
function demoStart(on) {
  demoOn = on; $('demoB').textContent = on ? 'Pause demo' : 'Play demo'; alarm(0);
  if (on) { demoLast = performance.now(); demoTick(); }
}
function toDemo(message) {
  mode = 'demo'; det.cal = { earL: { open: .34, closed: .1 }, earR: { open: .34, closed: .1 }, base: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], camYaw: 0 }; demoT = demoPrev = 0; clearAll();
  $('demo').hidden = false; $('cam').hidden = $('over').hidden = true; $('recal').hidden = true; $('demoB').hidden = false;
  $('mode').textContent = 'Demo face, not you'; $('start').textContent = 'Start my camera'; $('start').disabled = false; $('test').disabled = true;
  $('note').textContent = message || ''; $('step').textContent = 'Start your camera first, then run the test.';
}
$('demoB').onclick = () => { wakeAudio(); $('note').textContent = ''; demoStart(!demoOn); };

/* ---------- camera ---------- */
let landmarker = null, stream = null, run = 0, collect = null, testing = 0, rate = [], darkAt = 0, darkMsg = '';
const unpack = text => Uint8Array.from(atob(text.trim()), c => c.charCodeAt(0));
async function bytes(path, onBytes) {
  const packed = $('file:' + path); // the offline version carries its files inside the page
  if (packed) {
    const z = unpack(packed.textContent);
    const out = new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    onBytes(out.length); return out;
  }
  const far = window.REMOTE_FILES && REMOTE_FILES[path];
  const r = far ? await fetch(far.url, { integrity: far.integrity }) : await fetch(path); if (!r.ok) throw Error('Could not load ' + path);
  const rd = r.body.getReader(), parts = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; onBytes(n); }
  const out = new Uint8Array(n); n = 0; for (const p of parts) { out.set(p, n); n += p.length; }
  // The model travels as text, because web hosts may refuse to serve its own file type.
  return path.endsWith('.b64.txt') && !far ? unpack(new TextDecoder().decode(out)) : out;
}
async function loadModel(say) {
  if (landmarker) return;
  const got = {}, total = Object.keys(MODEL_BYTES).reduce((a, p) => a + (window.REMOTE_FILES ? REMOTE_FILES[p].size : MODEL_BYTES[p]), 0);
  const [wasm, model] = await Promise.all(Object.keys(MODEL_BYTES).map(p => bytes(p, n => { got[p] = n; say(`Loading face tracking, ${Math.min(99, Math.round(Object.values(got).reduce((a, b) => a + b) / total * 100))}%`); })));
  say('Starting face tracking');
  loadModel.factory = loadModel.factory || self.ModuleFactory; self.ModuleFactory = loadModel.factory;
  self.Module = { wasmBinary: wasm };
  landmarker = await MediaPipeVision.FaceLandmarker.createFromOptions({ wasmLoaderPath: '', wasmBinaryPath: 'vision_wasm_internal.wasm' }, {
    baseOptions: { modelAssetBuffer: model, delegate: 'CPU' }, runningMode: 'VIDEO', numFaces: 1,
    outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true
  });
}
const WHY = {
  NotAllowedError: Phone ? 'The camera was not allowed. Open your phone\u2019s Settings, Apps, Driver Alert, Permissions, and allow Camera.' : 'The camera was not allowed. Allow it for this page and press Start again. If you are inside the Claude app, copy this page\u2019s link and open it in Chrome instead.',
  NotSecure: 'This page was opened from a file, and phone browsers do not give a file the camera. Open its https:// web address in Chrome instead.',
  OverconstrainedError: 'This camera could not be used. Close other camera apps and press Start again.',
  NoGraphics: 'Graphics acceleration is switched off in this browser. Turn it on under Settings, System, then restart the browser.',
  NotFoundError: 'No camera was found on this device.',
  NotReadableError: 'The camera is busy. Close any other app that uses it, then press Start again.'
};
// Cameras. The Android app opens them itself, because a web page is never given the ultra-wide lens on
// many phones. In a browser the page uses whatever cameras the browser offers.
let cams = [], tracker = null, pic = null, front = true;
const picture = document.createElement('canvas');
async function listCameras() {
  if (Phone) cams = JSON.parse(Phone.cameras());
  else cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput').map((d, i) => ({ key: d.deviceId, label: d.label || 'Camera ' + (i + 1), front: !/back|rear|environment/i.test(d.label) }));
  const sel = $('camera'); sel.innerHTML = '';
  for (const c of cams) { const o = document.createElement('option'); o.value = c.key; o.textContent = c.label; sel.append(o); }
  if (cams.some(c => c.key === st.camera)) sel.value = st.camera; else if (cams.length) { const c = cams.find(c => c.front) || cams[0]; sel.value = c.key; }
  $('camRow').hidden = cams.length < 1;
}
async function openCamera() {
  await listCameras();
  if (Phone) {
    if (!await new Promise(done => { window.onPhonePermission = done; Phone.ask(); })) throw { name: 'NotAllowedError' };
    await listCameras();
    if (!cams.length) throw { name: 'NotFoundError' };
    const c = cams.find(c => c.key === $('camera').value) || cams[0]; front = c.front; Phone.open(c.key);
    const end = Date.now() + 6000; // the first picture proves that the camera works
    while (!await grab()) { const e = Phone.error(); if (e || Date.now() > end) throw { name: 'PhoneCamera', detail: e || 'no picture arrived' }; await wait(60); }
    return;
  }
  const size = { width: { ideal: 1280 }, height: { ideal: 960 } };
  const pick = st.camera && cams.some(c => c.key === st.camera) ? { deviceId: { exact: st.camera } } : { facingMode: 'user' };
  stream = await navigator.mediaDevices.getUserMedia({ video: { ...size, ...pick }, audio: false });
  $('cam').srcObject = stream; await $('cam').play(); await listCameras();
  const on = stream.getVideoTracks()[0], id = on.getSettings().deviceId; if (cams.some(c => c.key === id)) $('camera').value = id;
  front = on.getSettings().facingMode !== 'environment' && !/back|rear/i.test(on.label);
}
// Copies the newest camera picture, turned upright, into one canvas. False when there is no new one.
async function grab() {
  const g = picture.getContext('2d'), size = (w, h) => { if (picture.width !== w || picture.height !== h) { picture.width = w; picture.height = h; } };
  if (!Phone) {
    const v = $('cam'); if (v.readyState < 2) return false;
    size(v.videoWidth, v.videoHeight); g.drawImage(v, 0, 0); return true;
  }
  const r = await fetch('/frame?' + performance.now()); if (r.status !== 200) return false;
  const turn = +r.headers.get('X-Turn') || 0, b = await createImageBitmap(await r.blob()), flat = turn % 180 === 0;
  size(flat ? b.width : b.height, flat ? b.height : b.width);
  g.setTransform(1, 0, 0, 1, picture.width / 2, picture.height / 2); g.rotate(turn * Math.PI / 180); g.drawImage(b, -b.width / 2, -b.height / 2); g.setTransform(1, 0, 0, 1, 0, 0);
  b.close(); return true;
}
$('start').onclick = async () => {
  wakeAudio();
  if (mode === 'camera') { stopCamera(); return; }
  demoStart(false); $('start').disabled = true; $('note').textContent = 'Asking for the camera';
  try {
    if (!Phone && (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)) throw { name: window.isSecureContext ? 'NotAllowedError' : 'NotSecure' };
    if (!document.createElement('canvas').getContext('webgl2')) throw { name: 'NoGraphics' };
    await openCamera();
    await loadModel(t => { $('note').textContent = t; });
  } catch (e) {
    console.error(e); if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; if (Phone) Phone.close();
    toDemo(e.name === 'PhoneCamera' ? 'The camera did not start (' + e.detail + '). Choose another camera in Settings and press Start again.' : WHY[e.name] || 'Face tracking could not start here. Update your browser, or try Chrome. (' + (e.message || e.name || e) + ')'); return;
  }
  mode = 'camera'; clearAll(); det.cal = null; tracker = new FaceTracker(landmarker); loop.bad = 0; seenAt = performance.now();
  $('demo').hidden = true; $('cam').hidden = $('over').hidden = false; $('demoB').hidden = true; $('recal').hidden = false; $('view').classList.toggle('back', !front);
  $('start').textContent = 'Stop camera'; $('start').disabled = false; $('mode').textContent = 'Camera on, watching you';
  if (stream) stream.getVideoTracks()[0].addEventListener('ended', () => { if (mode === 'camera') { stopCamera('The camera stopped. Press Start to try again.'); speak('The camera has stopped.'); } });
  const id = ++run; stayAwake(true); loop(id); setup();
};
$('camera').addEventListener('change', async () => { st.camera = $('camera').value; keep(); if (mode === 'camera') { stopCamera('Changing camera'); $('start').click(); } });
function stopCamera(message) {
  run++; testing++; setup.n = (setup.n || 0) + 1; collect = null; if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; if (Phone) Phone.close(); $('cam').srcObject = null; stayAwake(false); $('view').classList.remove('tall');
  $('stopT').hidden = true; $('test').hidden = false; toDemo(message || 'Camera off.');
}
let seenAt = 0;
async function loop(id) {
  if (id !== run) return;
  const t0 = performance.now(); let got = false;
  try { got = await grab(); } catch (e) { console.error(e); }
  if (id !== run) return;
  if (got) {
    const W = picture.width, H = picture.height; seenAt = t0;
    let f; try { f = tracker.detect(picture, W, H, t0); loop.bad = 0; } catch (e) { console.error(e); loop.bad = (loop.bad || 0) + 1; f = { t: t0, face: false }; }
    if (loop.bad > 10) { stopCamera('Face tracking stopped working. Restart and try again.'); speak('Face tracking has stopped.'); return; }
    drawPicture(f, W, H); light(picture, t0);
    if (collect) collect.push(f);
    if (det.cal && !setup.busy) { const o = det.update(f, testing && testing === test.id ? 60 : st.speed); show(o); if (test.watch) test.watch(o); if (o.events.includes('gap')) note('Checking paused', 'no video for over 1 s'); }
    rate.push(t0); while (t0 - rate[0] > 2000) rate.shift();
    if (rate.length > 3) $('mode').textContent = `Camera on, ${Math.round((rate.length - 1) / (t0 - rate[0]) * 1000)} checks a second`;
  } else if (t0 - seenAt > 5000 && !document.hidden) { stopCamera('The camera stopped sending pictures. Press Start to try again.'); chime(); speak('The camera has stopped.'); return; }
  const used = performance.now() - t0; // about 20 checks a second, fewer on a slow phone so it stays usable
  setTimeout(() => loop(id), got ? Math.max(5, 50 - used, used * .25) : 15);
}
function drawPicture(f, W, H) {
  const c = $('over'), g = c.getContext('2d'), k = Math.min(1, 720 / Math.max(W, H)); // drawn small, checked in full
  const w = Math.round(W * k), h = Math.round(H * k); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; $('view').classList.toggle('tall', h > w); }
  if (Phone) g.drawImage(picture, 0, 0, w, h); else g.clearRect(0, 0, w, h);
  if (!f.face) return;
  const line = (ring, close) => { g.beginPath(); ring.forEach((i, n) => g[n ? 'lineTo' : 'moveTo'](f.points[i].x * k, f.points[i].y * k)); if (close) g.closePath(); g.stroke(); };
  g.lineWidth = 2; g.strokeStyle = det.tiltAt ? '#ff5a52' : '#ffc61a'; line([10, 9, 4, 152]); // the head's upright line
  g.strokeStyle = det.closedAt ? '#ff5a52' : '#ffc61a';
  for (const ring of [[33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7], [362, 398, 384, 385, 386, 387, 388, 466, 263, 249, 390, 373, 374, 380, 381, 382]]) line(ring, true);
}
const tiny = document.createElement('canvas'); tiny.width = 16; tiny.height = 12;
const tinyG = tiny.getContext('2d', { willReadFrequently: true });
function light(v, now) {
  if (now - darkAt < 1000) return; darkAt = now;
  tinyG.drawImage(v, 0, 0, 16, 12); const d = tinyG.getImageData(0, 0, 16, 12).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
  const m = s / (d.length / 4 * 3), msg = m < 12 ? 'The camera is covered or the room is dark.' : m < 40 ? 'Low light. Turn on a lamp in front of you.' : '';
  if (msg !== darkMsg) { if (msg && m < 12) { chime(); note('Camera covered or dark', ''); } darkMsg = msg; if (!setup.busy) $('note').textContent = msg; }
}
document.addEventListener('visibilitychange', () => { if (mode === 'camera' && !document.hidden) stayAwake(true); if (mode === 'camera' && document.hidden) { alarm(0); note('Tab hidden', 'checking paused'); } if (mode === 'demo' && document.hidden) alarm(0); });

/* ---------- set-up: learn this person's open and closed eyes ---------- */
const wait = ms => new Promise(r => setTimeout(r, ms));
async function setup() {
  const n = setup.n = (setup.n || 0) + 1, live = () => n === setup.n && mode === 'camera';
  testing++; test.watch = null; setup.busy = true; $('test').disabled = true; $('recal').disabled = true; alarm(0); $('stage').dataset.l = 0;
  const word = (a, b) => { $('word').textContent = a; $('sub').textContent = b; $('note').textContent = b; };
  let done = false;
  while (live() && !done) {
    word('Set-up', 'Sit upright as if driving, look straight ahead and blink normally.'); speak('Sit upright and look straight ahead.', true); await wait(2000); if (!live()) return;
    collect = []; await wait(3500); if (!live()) return; const open = collect; collect = null;
    word('Close your eyes', 'Keep them closed until you hear the chime.'); speak('Now close your eyes, until the chime.', true); await wait(2200); if (!live()) return;
    collect = []; await wait(2500); if (!live()) return; const closed = collect; collect = null; chime();
    const r = det.calibrate(open, closed);
    if (r.ok) { done = true; const steep = r.steep ? ' The phone is far to one side, so your eyes are hard to see. Move it nearer to the front.' : ''; note('Set-up done', r.measured ? 'open and closed eyes measured' : 'closed eyes not seen, using a typical value'); word('Ready', (r.measured ? 'Set-up done.' : 'Set-up done, but your closed eyes were not seen. Press “Set up again” for better results.') + steep); if (steep) speak('Move the phone nearer to the front of you.', true); }
    else { word('Try again', { face: 'I could not see your face. Move into view with light on your face.', moved: 'You moved. Keep your head still and upright.', eyes: 'Your eyes looked closed. Look straight at the screen.' }[r.why]); speak('Let us try again.', true); }
    await wait(2500);
  }
  if (!live()) return;
  clearAll(); setup.busy = false; $('note').textContent = darkMsg || awakeMsg; setTimeout(() => { if ($('note').textContent === awakeMsg) $('note').textContent = ''; }, 8000); $('recal').disabled = false; $('test').disabled = false; $('step').textContent = 'Ready when you are.';
}
$('recal').onclick = () => { wakeAudio(); setup(); };

/* ---------- guided test ---------- */
const STEPS = [
  ['Normal driving, 20 s', 'Look ahead and blink normally for 20 seconds.', 20, null, o => o.level >= 2 || o.cause === 'distracted' || o.cause === 'tilt'],
  ...[1, 2, 3].map(i => [`Eyes closed, ${i} of 3`, 'Close your eyes and keep them closed until the alarm.', 9, o => o.level >= 2 && `alarm after ${o.closedFor.toFixed(1)} s shut`]),
  ['Look to one side', 'Turn your head to the left and hold it until the chime.', 10, o => o.cause === 'distracted' && `alert after ${o.awayFor.toFixed(1)} s away`],
  ['Look to the other side', 'Turn your head to the right and hold it until the chime.', 10, o => o.cause === 'distracted' && `alert after ${o.awayFor.toFixed(1)} s away`],
  ['Head forward', 'Drop your chin towards your chest and hold it until the loud alarm.', 9, o => o.level >= 2 && `alarm at ${Math.round(o.forward)}°`],
  ['Head sideways', 'Tilt your head towards one shoulder and hold it until the loud alarm.', 9, o => o.level >= 2 && `alarm at ${Math.round(Math.abs(o.side))}°`],
  ['Yawn', 'Open your mouth wide, like a long yawn, for 3 seconds.', 9, o => o.events.includes('yawn') && 'yawn counted']];
async function test() {
  const id = test.id = ++testing, live = () => id === testing && mode === 'camera'; $('res').innerHTML = ''; $('test').hidden = true; $('stopT').hidden = false; $('recal').disabled = true;
  det.reset(); let pass = 0;
  for (const [name, say, limit, hit, wrong] of STEPS) {
    $('step').textContent = say; speak(say, true); if (!wrong) await wait(1200); else await wait(3000); if (!live()) break;
    const out = await new Promise(done => {
      const end = setTimeout(() => { test.watch = null; done(wrong ? [true, 'no false alarm'] : [false, 'no alert']); }, limit * 1000);
      const quit = setInterval(() => { if (!live()) { clearInterval(quit); clearTimeout(end); test.watch = null; done(null); } }, 200);
      test.watch = o => { const h = hit ? hit(o) : wrong(o) && 'false alarm: ' + WORDS[o.cause][0].toLowerCase(); if (h) { clearTimeout(end); clearInterval(quit); test.watch = null; done([!!hit, h]); } };
      const stop = done; done = v => { clearInterval(quit); stop(v); };
    });
    if (!out) break;
    if (out[0]) pass++;
    $('res').insertAdjacentHTML('beforeend', `<li><b>${name}</b><i class="${out[0] ? '' : 'bad'}">${out[0] ? 'Passed' : 'Failed'}, ${out[1]}</i></li>`); note('Test: ' + name, (out[0] ? 'passed, ' : 'failed, ') + out[1]);
    if (!wrong) { $('step').textContent = 'Good. Open your eyes, sit upright and look ahead.'; await wait(700); speak('Open your eyes, sit upright and look ahead.', true); await wait(3300); } if (!live()) break;
  }
  const finished = $('res').children.length === STEPS.length;
  if (id === testing) testing++;
  $('test').hidden = false; $('stopT').hidden = true; $('recal').disabled = false;
  if (mode === 'camera') { $('step').textContent = finished ? `${pass} of ${STEPS.length} passed.` : 'Test stopped.'; if (finished) { speak(`Test finished. ${pass} of ${STEPS.length} passed.`, true); det.reset(); } }
}
$('test').onclick = () => { wakeAudio(); test(); };
$('stopT').onclick = () => { testing++; };

if (Phone) { document.querySelectorAll('.web').forEach(e => { e.hidden = true; }); try { listCameras(); } catch (e) {} const c = Phone.lastCrash(); if (c) note('Last crash', c.replace(/[<&]/g, ' ').slice(0, 300)); }
window.onPhonePause = () => { if (mode === 'camera') { stopCamera('Checking stopped because you left the app.'); } };
applySettings(); toDemo(); $('sub').textContent = 'This is a drawn face acting out a tired driver. Start your camera to test yourself.';
drawFace(face); demoStart(!matchMedia('(prefers-reduced-motion: reduce)').matches);
}
