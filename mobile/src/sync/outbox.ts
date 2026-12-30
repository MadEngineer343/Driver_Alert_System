import type { EventRecord } from '../detection/monitor';

// Everything is saved on the phone first and sent when the server can be reached. Nothing here can
// delay an alarm: the alarm is sounded before a record is even made.

export type Store = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };
export type Trip = { id: string; startedAt: string; endedAt?: string; lens: string };
export type SavedEvent = EventRecord & { id: string; tripId: string; at: string };
export type Link = { address: string; token: string };
export type SyncState = { waiting: number; error: string };

const KEY = 'outbox1', LINK = 'link1', BATCH = 150, KEEP = 5000;
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;

/** Unencrypted http is accepted only for this phone, a USB-connected laptop or a home network. */
export function cleanAddress(text: string): string | null {
  const m = /^(?:(https?):\/\/)?([a-z0-9.-]+)(:\d{1,5})?\/?$/i.exec(text.trim());
  if (!m) return null;
  const host = m[2].toLowerCase(), near = host === 'localhost' || /^(127|10)(\.\d{1,3}){3}$|^192\.168(\.\d{1,3}){2}$|^172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}$/.test(host);
  const kind = (m[1] ?? (near ? 'http' : 'https')).toLowerCase();
  return kind === 'http' && !near ? null : `${kind}://${host}${m[3] ?? ''}`;
}

export class Outbox {
  link: Link | null = null;
  private trips: Trip[] = []; private events: SavedEvent[] = [];
  private error = ''; private busy = false; private saving: Promise<void> = Promise.resolve();

  constructor(private store: Store, private call: typeof fetch, private changed: (s: SyncState) => void = () => {}) {}

  async load() {
    const [box, link] = await Promise.all([this.store.getItem(KEY), this.store.getItem(LINK)]);
    try { const b = JSON.parse(box ?? '{}'); this.trips = b.trips ?? []; this.events = b.events ?? []; } catch { /* unreadable: start empty */ }
    try { this.link = JSON.parse(link ?? 'null'); } catch { /* pair again */ }
    this.tell();
  }

  startTrip(lens: string): Trip { const t = { id: newId(), startedAt: new Date().toISOString(), lens }; this.trips.push(t); this.save(); return t; }
  endTrip(trip: Trip) {
    const ended = { ...trip, endedAt: new Date().toISOString() }, i = this.trips.findIndex(t => t.id === trip.id);
    if (i < 0) this.trips.push(ended); else this.trips[i] = ended;
    this.save();
  }
  add(trip: Trip, e: EventRecord) {
    this.events.push({ ...e, id: newId(), tripId: trip.id, at: new Date().toISOString() });
    if (this.events.length > KEEP) this.events.splice(0, this.events.length - KEEP); // months offline: keep the newest
    this.save();
  }

  async pair(address: string, code: string, name: string): Promise<string> {
    const clean = cleanAddress(address);
    if (!clean) return 'That address will not work. Copy the “Phone address” shown by the server.';
    try {
      const r = await this.post(`${clean}/api/devices/pair`, { code: code.trim(), name, kind: 'phone' });
      const body = await r.json();
      if (!r.ok) return body.error ?? 'The server refused.';
      this.link = { address: clean, token: body.token };
      await this.store.setItem(LINK, JSON.stringify(this.link));
      this.error = ''; this.tell(); this.sync();
      return '';
    } catch { return 'Could not reach the server. Check the address and that the server is running, then try again. A free online server can take a minute to wake.'; }
  }
  async unpair() { this.link = null; this.error = ''; await this.store.setItem(LINK, 'null'); this.tell(); }

  async sync(): Promise<void> {
    if (this.busy || !this.link) return;
    this.busy = true;
    try {
      while (this.link && this.trips.length + this.events.length) {
        const trips = this.trips.slice(0, 50), events = this.events.slice(0, BATCH);
        const r = await this.post(`${this.link.address}/api/sync`, { trips, events }, this.link.token);
        if (!r.ok) { this.error = r.status === 401 ? 'The server no longer knows this phone. Pair it again.' : ((await r.json()).error ?? `Server error ${r.status}`); break; }
        // Compare by object, so a trip that ended while this was being sent is sent again.
        this.trips = this.trips.filter(t => !trips.includes(t)); this.events = this.events.filter(e => !events.includes(e));
        this.error = ''; this.save();
      }
    } catch { this.error = 'Server not reachable. Records are kept and will be sent later.'; }
    this.busy = false; this.tell();
  }

  private async post(url: string, body: unknown, token?: string) {
    // A free online server sleeps when unused and needs about a minute to wake. A laptop answers at once or not at all.
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), url.startsWith('https:') ? 100000 : 8000);
    try {
      return await this.call(url, { method: 'POST', signal: stop.signal, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    } finally { clearTimeout(timer); }
  }
  private save() {
    this.saving = this.saving.then(() => this.store.setItem(KEY, JSON.stringify({ trips: this.trips, events: this.events }))).catch(() => {});
    this.tell();
  }
  saved() { return this.saving; }
  private tell() { this.changed({ waiting: this.trips.length + this.events.length, error: this.error }); }
}
