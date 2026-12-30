import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { Device, DriverEvent, Trip } from '../src/models.js';

// Uses its own database, never the real one.
const uri = process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017/driver_alert_test';
let server, base, clock;

before(async () => {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  assert.match(mongoose.connection.name, /_test$/);
  await new Promise(done => { server = createApp({ pairingCode: '123456', now: () => clock }).listen(0, '127.0.0.1', done); });
  base = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(async () => { clock = (clock ?? 0) + 3_600_000; await Promise.all([Device, Trip, DriverEvent].map(m => m.deleteMany({}))); });
after(async () => { server.closeAllConnections(); server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

const send = async (path, body, token) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const get = async path => (await fetch(base + path)).json();
const pair = async () => (await send('/api/devices/pair', { code: '123456', name: 'Test phone' })).body.token;
const trip = { id: 'trip-0001', startedAt: '2026-12-30T10:00:00Z', lens: 'Front' };
const event = { id: 'event-0001', tripId: 'trip-0001', at: '2026-12-30T10:01:00Z', type: 'microsleep', level: 2, closedFor: 1.4 };

test('pairing needs the right code and stores no usable token', async () => {
  assert.equal((await send('/api/devices/pair', { code: '000000' })).status, 401);
  const token = await pair();
  assert.notEqual((await Device.findOne()).tokenHash, token);
});

test('pairing stops after 10 wrong codes', async () => {
  for (let i = 0; i < 10; i++) await send('/api/devices/pair', { code: 'no' });
  assert.equal((await send('/api/devices/pair', { code: '123456' })).status, 429);
});

test('sync needs a paired device', async () => {
  assert.equal((await send('/api/sync', { trips: [trip] })).status, 401);
  assert.equal((await send('/api/sync', { trips: [trip] }, 'a'.repeat(64))).status, 401);
});

test('sending the same records twice stores them once, and a later end time is kept', async () => {
  const token = await pair();
  for (let i = 0; i < 2; i++) assert.equal((await send('/api/sync', { trips: [trip], events: [event] }, token)).status, 200);
  assert.equal(await DriverEvent.countDocuments(), 1);
  await send('/api/sync', { trips: [{ ...trip, endedAt: '2026-12-30T10:30:00Z' }] }, token);
  const [t] = await get('/api/trips');
  assert.equal(t.alarms, 1);
  assert.equal(t.warnings, 0);
  assert.equal(t.endedAt, '2026-12-30T10:30:00.000Z');
  assert.equal((await get('/api/trips/trip-0001/events'))[0].closedFor, 1.4);
});

test('bad records are refused whole', async () => {
  const token = await pair();
  for (const bad of [{ ...event, type: 'photo' }, { ...event, level: 9 }, { ...event, at: 'soon' }, { ...event, id: { $gt: '' } }]) {
    assert.equal((await send('/api/sync', { trips: [trip], events: [bad] }, token)).status, 400);
  }
  assert.equal((await send('/api/sync', { events: [event] }, token)).status, 409);
  assert.equal(await Trip.countDocuments(), 0);
});

test('one device cannot write to another device\'s trip', async () => {
  const first = await pair(), second = await pair();
  await send('/api/sync', { trips: [trip] }, first);
  assert.equal((await send('/api/sync', { trips: [trip], events: [event] }, second)).status, 403);
});

const code = 'c'.repeat(44), password = 'p+/='.repeat(11);
test('online, the dashboard needs its password and strangers cannot lock out pairing', async () => {
  const site = await new Promise(done => { const s = createApp({ pairingCode: code, dashboardPassword: password }).listen(0, '127.0.0.1', () => done(s)); });
  const url = `http://127.0.0.1:${site.address().port}`;
  const open = (path, secret) => fetch(url + path, secret === undefined ? {} : { headers: { authorization: `Basic ${Buffer.from(`owner:${secret}`).toString('base64')}` } });
  const pairWith = c => fetch(`${url}/api/devices/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: c }) });
  try {
    for (const path of ['/', '/dashboard.js', '/api/trips', '/api/trips/trip-0001/events']) {
      assert.equal((await open(path)).status, 401, path);
      assert.equal((await open(path, '')).status, 401, path);
      assert.equal((await open(path, code)).status, 401, path);
      const ok = await open(path, password);
      assert.equal(ok.status, 200, path);
      assert.ok(ok.headers.get('strict-transport-security'));
    }
    assert.match((await open('/')).headers.get('www-authenticate'), /^Basic /);
    assert.equal((await open('/api/health')).status, 200);
    for (let i = 0; i < 12; i++) assert.equal((await pairWith('no')).status, 401);
    assert.equal((await pairWith(code)).status, 201);
  } finally { site.closeAllConnections(); site.close(); }
});

test('online, unsafe settings stop the server', () => {
  const good = { RENDER: 'true', PORT: '10000', MONGODB_URI: 'mongodb+srv://u:p@x.mongodb.net/?appName=a', PAIRING_CODE: code, DASHBOARD_PASSWORD: password };
  assert.deepEqual([readConfig(good).online, readConfig(good).host, readConfig(good).port], [true, '0.0.0.0', 10000]);
  for (const bad of [{ PAIRING_CODE: '123456' }, { PAIRING_CODE: undefined }, { DASHBOARD_PASSWORD: '' }, { DASHBOARD_PASSWORD: code }, { MONGODB_URI: undefined }, { MONGODB_URI: 'mongodb://127.0.0.1:27017/x' }, { MONGODB_URI: 'mongodb+srv://u:<db_password>@x.mongodb.net/' }]) {
    assert.throws(() => readConfig({ ...good, ...bad }), Error, JSON.stringify(bad));
  }
  assert.equal(readConfig({}).host, '127.0.0.1');
  assert.match(readConfig({}).pairingCode, /^\d{6}$/);
});

test('the dashboard refuses a foreign host name', async () => {
  const { request } = await import('node:http');
  const status = await new Promise(done => request(base + '/api/trips', { headers: { host: 'evil.example' } }, r => { r.resume(); done(r.statusCode); }).end());
  assert.equal(status, 403);
});
