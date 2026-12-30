import { randomInt } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import mongoose from 'mongoose';
import { createApp } from './app.js';

const { MONGODB_URI = 'mongodb://127.0.0.1:27017/driver_alert', PORT = '4000', HOST = '127.0.0.1', PAIRING_CODE } = process.env;
const pairingCode = PAIRING_CODE || String(randomInt(100_000, 1_000_000));

try {
  await mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
} catch (e) {
  console.error(`Could not reach MongoDB at ${MONGODB_URI.replace(/\/\/[^@/]*@/, '//')}. Is it running?\n${e.message}`);
  process.exit(1);
}

const server = createApp({ pairingCode }).listen(Number(PORT), HOST, error => {
  if (error) { console.error(error.message); process.exit(1); }
  console.log(`\nDriver Alert server is running.\n  Dashboard:     http://localhost:${PORT}\n  Pairing code:  ${pairingCode}`);
  if (HOST === '0.0.0.0') {
    for (const list of Object.values(networkInterfaces())) {
      for (const n of list) if (n.family === 'IPv4' && !n.internal) console.log(`  Phone address: http://${n.address}:${PORT}`);
    }
  } else console.log(`  Phone address: http://localhost:${PORT} (with the USB cable connected)`);
  console.log('\nPress Ctrl+C to stop.');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(async () => { await mongoose.disconnect(); process.exit(0); }));
}
