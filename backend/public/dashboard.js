const $ = id => document.getElementById(id);
const NAMES = {
  drowsy: 'Drowsy', distracted: 'Looking away', headdown: 'Head down', tilt: 'Head tilting', headfallen: 'Head fallen', microsleep: 'Microsleep',
  asleep: 'Asleep', unresponsive: 'No response', noface: 'Face not seen', closureEnd: 'Eyes opened', yawn: 'Yawn', nod: 'Nod', gap: 'Checking paused', camera: 'Camera problem', sos: 'SOS',
};
const time = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const day = t => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const length = t => { if (!t.endedAt) return 'Not ended'; const s = Math.round((new Date(t.endedAt) - new Date(t.startedAt)) / 1000); return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`; };
const row = (...cells) => { const tr = document.createElement('tr'); for (const c of cells) { const td = document.createElement('td'); td.append(c); tr.append(td); } return tr; };
const read = async path => { const r = await fetch(path); if (!r.ok) throw Error((await r.json()).error); return r.json(); };

let chosen = null, drawn = '';
async function refresh() {
  try {
    const trips = await read('/api/trips');
    $('none').hidden = trips.length > 0; $('trips').hidden = !trips.length;
    // Redraw only when something changed, so a button keeps its focus.
    if (JSON.stringify(trips) !== drawn) $('trips').tBodies[0].replaceChildren(...trips.map(t => {
      const b = document.createElement('button'); b.textContent = 'View'; b.setAttribute('aria-label', `View trip from ${day(t.startedAt)}`);
      b.onclick = () => { chosen = t; refresh(); };
      return row(day(t.startedAt), length(t), t.device, String(t.warnings), String(t.alarms), b);
    }));
    drawn = JSON.stringify(trips);
    if (chosen) {
      const events = await read(`/api/trips/${encodeURIComponent(chosen.id)}/events`);
      $('detail').hidden = false; $('title').textContent = `Trip from ${day(chosen.startedAt)}`;
      $('events').replaceChildren(...events.map(e => { const tr = row(time(e.at), NAMES[e.type] ?? e.type, e.detail || ''); tr.cells[1].className = `l${e.level}`; return tr; }));
    }
    $('status').textContent = `Updated ${time(Date.now())}`;
  } catch (e) { $('status').textContent = `Not updating: ${e.message}`; }
}
async function loop() { await refresh(); setTimeout(loop, 5000); }
loop();
