import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { Device, DriverEvent, Trip } from './models.js';

const sha = text => createHash('sha256').update(text).digest('hex');
const same = (a, b) => timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
const ID = /^[A-Za-z0-9-]{8,64}$/;
const MAX_BATCH = 200;

class Problem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const need = (ok, status, message) => { if (!ok) throw new Problem(status, message); };
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const date = (v, name) => {
  const d = new Date(typeof v === 'string' || typeof v === 'number' ? v : NaN);
  need(!Number.isNaN(d.getTime()), 400, `${name} must be a date`);
  return d;
};
const number = v => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** With a dashboardPassword the server is on the internet: it asks for that password instead of requiring this laptop. */
export function createApp({ pairingCode, dashboardPassword, now = Date.now }) {
  const online = !!dashboardPassword;
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } }, strictTransportSecurity: online }));
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (req, res) => {
    const database = mongoose.connection.readyState === 1;
    res.status(database ? 200 : 503).json({ ok: database, database });
  });

  // On the laptop the code has 6 digits, so wrong codes are limited to 10 in 10 minutes for the whole server.
  // Online that limit would let any stranger lock the owner out. There the code is long and random (see
  // config.js), which cannot be guessed at any speed.
  let misses = [];
  app.post('/api/devices/pair', async (req, res) => {
    misses = misses.filter(t => now() - t < 600_000);
    need(online || misses.length < 10, 429, 'Too many wrong codes. Wait 10 minutes.');
    if (!same(String(req.body?.code ?? ''), pairingCode)) {
      if (!online) misses.push(now());
      throw new Problem(401, 'That pairing code is not right.');
    }
    const token = randomBytes(32).toString('hex');
    const device = await Device.create({
      name: text(req.body.name, 60) || 'Phone',
      kind: req.body.kind === 'esp32' ? 'esp32' : 'phone',
      tokenHash: sha(token), lastSeenAt: new Date(),
    });
    res.status(201).json({ deviceId: device.id, token });
  });

  const paired = async (req, res, next) => {
    const token = /^Bearer ([0-9a-f]{64})$/.exec(req.get('authorization') ?? '')?.[1];
    need(token, 401, 'This device is not paired.');
    req.device = await Device.findOneAndUpdate({ tokenHash: sha(token) }, { lastSeenAt: new Date() });
    need(req.device, 401, 'This device is not paired.');
    next();
  };

  // One call carries everything the phone has saved while offline. Sending it again changes nothing.
  app.post('/api/sync', paired, async (req, res) => {
    const { trips = [], events = [] } = req.body ?? {};
    need(Array.isArray(trips) && Array.isArray(events), 400, 'trips and events must be lists');
    need(trips.length + events.length <= MAX_BATCH, 413, `Send at most ${MAX_BATCH} records at a time`);
    const device = req.device._id;

    const tripDocs = trips.map(t => {
      need(ID.test(t?.id), 400, 'Each trip needs an id');
      return {
        _id: t.id, startedAt: date(t.startedAt, 'startedAt'), lens: text(t.lens, 80),
        ...(t.endedAt ? { endedAt: date(t.endedAt, 'endedAt') } : {}),
      };
    });
    const eventDocs = await Promise.all(events.map(async e => {
      need(ID.test(e?.id) && ID.test(e?.tripId), 400, 'Each event needs an id and a tripId');
      const doc = new DriverEvent({
        _id: e.id, device, trip: e.tripId, at: date(e.at, 'at'), type: e.type, level: e.level, detail: text(e.detail, 200),
        closedFor: number(e.closedFor), tiltFor: number(e.tiltFor), forward: number(e.forward), side: number(e.side),
        perclos: number(e.perclos), speed: number(e.speed),
        ...(e.location ? { location: { lat: number(e.location.lat), lng: number(e.location.lng) } } : {}),
      });
      await doc.validate().catch(e => { throw new Problem(400, Object.values(e.errors ?? {})[0]?.message ?? 'That event is not valid'); });
      return doc.toObject();
    }));

    // A trip or event may be written only by the device that made it.
    const foreign = await Trip.exists({ _id: { $in: [...tripDocs.map(t => t._id), ...eventDocs.map(e => e.trip)] }, device: { $ne: device } });
    need(!foreign, 403, 'That trip belongs to another device.');
    if (tripDocs.length) {
      await Trip.bulkWrite(tripDocs.map(({ _id, ...set }) => ({ updateOne: { filter: { _id, device }, update: { $set: set }, upsert: true } })));
    }
    const known = new Set((await Trip.find({ _id: { $in: eventDocs.map(e => e.trip) } }, '_id').lean()).map(t => t._id));
    need(eventDocs.every(e => known.has(e.trip)), 409, 'Send the trip before its events.');
    if (eventDocs.length) {
      await DriverEvent.bulkWrite(eventDocs.map(({ _id, ...rest }) => ({ updateOne: { filter: { _id }, update: { $setOnInsert: rest }, upsert: true } })));
    }
    res.json({ trips: tripDocs.map(t => t._id), events: eventDocs.map(e => e._id) });
  });

  // Reading is for the dashboard on this laptop. The Host check stops a web page elsewhere from
  // reaching it through the browser (DNS rebinding).
  const laptopOnly = (req, res, next) => {
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    const host = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.get('host') ?? '');
    need(local && host, 403, 'The dashboard opens only on the laptop that runs the server.');
    next();
  };

  // The browser asks for the password itself and sends it with each request. Any user name is accepted.
  const signedIn = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const sent = Buffer.from(/^Basic ([A-Za-z0-9+/=]+)$/i.exec(req.get('authorization') ?? '')?.[1] ?? '', 'base64').toString();
    if (!same(sent.slice(sent.indexOf(':') + 1), dashboardPassword)) {
      res.set('WWW-Authenticate', 'Basic realm="Driver Alert dashboard", charset="UTF-8"');
      throw new Problem(401, 'The dashboard needs its password.');
    }
    next();
  };
  const owner = online ? signedIn : laptopOnly;

  app.get('/api/trips', owner, async (req, res) => {
    const trips = await Trip.find().sort({ startedAt: -1 }).limit(50).populate('device', 'name kind').lean();
    const counts = await DriverEvent.aggregate([
      { $match: { trip: { $in: trips.map(t => t._id) } } },
      { $group: { _id: '$trip', warnings: { $sum: { $cond: [{ $eq: ['$level', 1] }, 1, 0] } }, alarms: { $sum: { $cond: [{ $gte: ['$level', 2] }, 1, 0] } } } },
    ]);
    const of = new Map(counts.map(c => [c._id, c]));
    res.json(trips.map(t => ({
      id: t._id, device: t.device?.name ?? 'Removed device', lens: t.lens, startedAt: t.startedAt, endedAt: t.endedAt ?? null,
      warnings: of.get(t._id)?.warnings ?? 0, alarms: of.get(t._id)?.alarms ?? 0,
    })));
  });

  app.get('/api/trips/:id/events', owner, async (req, res) => {
    const events = await DriverEvent.find({ trip: String(req.params.id) }).sort({ at: 1 }).limit(2000).lean();
    res.json(events.map(({ _id, device, trip, __v, ...e }) => ({ id: _id, ...e })));
  });

  app.use('/', owner, express.static(fileURLToPath(new URL('../public', import.meta.url))));
  app.use((req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((err, req, res, next) => {
    const status = err.status ?? err.statusCode ?? 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong on the server.' : err.message });
  });
  return app;
}
