import type { Store } from '../src/sync/outbox';
import { cleanAddress, Outbox } from '../src/sync/outbox';

const memory = (): Store & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: async k => data.get(k) ?? null, setItem: async (k, v) => { data.set(k, v); } };
};
const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response;

test('records survive a restart and an unreachable server, then are sent once', async () => {
  const store = memory(); let online = false; const sent: any[] = [];
  const call = (async (url: string, init: RequestInit) => {
    if (!online) throw new Error('offline');
    if (url.endsWith('/pair')) return reply(201, { token: 'abc' });
    sent.push(JSON.parse(String(init.body))); return reply(200, {});
  }) as unknown as typeof fetch;
  const first = new Outbox(store, call); await first.load();
  const trip = first.startTrip('Front'); first.add(trip, { type: 'microsleep', level: 2, detail: '' }); await first.saved();

  let state = { waiting: -1, error: '' };
  const second = new Outbox(store, call, s => { state = s; }); await second.load();
  expect(state.waiting).toBe(2);
  expect(await second.pair('localhost:4000', '1', 'x')).toMatch(/Could not reach/);
  online = true;
  expect(await second.pair('localhost:4000', '1', 'x')).toBe('');
  await new Promise<void>(r => setTimeout(r, 20));
  expect(sent).toHaveLength(1); expect(sent[0].events[0].tripId).toBe(trip.id);
  expect(state).toEqual({ waiting: 0, error: '' });
});

test('a trip that ends while its start is being sent is sent again', async () => {
  const store = memory(); store.data.set('link1', JSON.stringify({ address: 'http://localhost:4000', token: 'a' }));
  let release = () => {}; const sent: any[] = [];
  const call = (async (_: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    if (sent.length === 1) await new Promise<void>(r => { release = () => r(); });
    return reply(200, {});
  }) as unknown as typeof fetch;
  const box = new Outbox(store, call); await box.load();
  const trip = box.startTrip('Front'); const done = box.sync();
  box.endTrip(trip); release(); await done;
  expect(sent.map(s => !!s.trips[0].endedAt)).toEqual([false, true]);
});

test('an online server gets time to wake up, a laptop does not', async () => {
  jest.useFakeTimers();
  try {
    const call = ((_: string, init: RequestInit) => new Promise((_ok, fail) => init.signal!.addEventListener('abort', () => fail(new Error('stopped'))))) as unknown as typeof fetch;
    for (const [address, wait] of [['localhost:4000', 8000], ['example.com', 100000]] as const) {
      let answer = ''; new Outbox(memory(), call).pair(address, '1', 'x').then(a => { answer = a; });
      await jest.advanceTimersByTimeAsync(wait - 1); expect(answer).toBe('');
      await jest.advanceTimersByTimeAsync(1); expect(answer).toMatch(/Could not reach/);
    }
  } finally { jest.useRealTimers(); }
});

test('unencrypted addresses are accepted only close to home', () => {
  expect(cleanAddress('192.168.1.5:4000')).toBe('http://192.168.1.5:4000');
  expect(cleanAddress('http://localhost:4000/')).toBe('http://localhost:4000');
  expect(cleanAddress('example.com')).toBe('https://example.com');
  expect(cleanAddress('http://example.com')).toBeNull();
  expect(cleanAddress('http://192.168.1.5.evil.com')).toBeNull();
  expect(cleanAddress('not an address')).toBeNull();
});
