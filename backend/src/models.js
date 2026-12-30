import mongoose from 'mongoose';

const { Schema } = mongoose;

// What a device can report: the causes and events of detector.js, plus camera trouble and SOS.
export const EVENT_TYPES = [
  'drowsy', 'distracted', 'headdown', 'tilt', 'headfallen', 'microsleep', 'asleep', 'unresponsive', 'noface',
  'closureEnd', 'yawn', 'nod', 'gap', 'camera', 'sos',
];

// A paired phone now, or the ESP32 unit in stage 2. Only a hash of its token is stored.
const device = new Schema({
  name: { type: String, required: true, maxlength: 60 },
  kind: { type: String, enum: ['phone', 'esp32'], default: 'phone' },
  tokenHash: { type: String, required: true, unique: true },
  lastSeenAt: Date,
}, { timestamps: true });

// _id is made on the phone, so a trip or event that is sent twice is stored once.
const trip = new Schema({
  _id: String,
  device: { type: Schema.Types.ObjectId, ref: 'Device', required: true },
  startedAt: { type: Date, required: true },
  endedAt: Date,
  lens: { type: String, maxlength: 80 },
}, { timestamps: true });
trip.index({ device: 1, startedAt: -1 });

const event = new Schema({
  _id: String,
  device: { type: Schema.Types.ObjectId, ref: 'Device', required: true },
  trip: { type: String, ref: 'Trip', required: true },
  at: { type: Date, required: true },
  type: { type: String, enum: EVENT_TYPES, required: true },
  level: { type: Number, min: 0, max: 4, required: true },
  detail: { type: String, maxlength: 200, default: '' },
  // Measurements only. There is no field for pictures or video, on purpose.
  closedFor: Number, tiltFor: Number, forward: Number, side: Number, perclos: Number, speed: Number,
  location: { type: new Schema({ lat: { type: Number, min: -90, max: 90 }, lng: { type: Number, min: -180, max: 180 } }, { _id: false }) },
}, { timestamps: { createdAt: 'receivedAt', updatedAt: false } });
event.index({ trip: 1, at: 1 });
event.index({ at: -1 });

export const Device = mongoose.model('Device', device);
export const Trip = mongoose.model('Trip', trip);
export const DriverEvent = mongoose.model('Event', event);
