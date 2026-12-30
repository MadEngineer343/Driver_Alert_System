import { networkInterfaces } from 'node:os';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { readConfig } from './config.js';

let config;
try { config = readConfig(process.env); } catch (e) { console.error(`The server did not start.\n${e.message}`); process.exit(1); }
const { online, uri, port, host, pairingCode, dashboardPassword } = config;

// Atlas connection strings name no database, so online the name is given here.
const connect = () => mongoose.connect(uri, { serverSelectionTimeoutMS: 8000, ...(online ? { dbName: 'driver_alert' } : {}) });

if (!online) {
  try { await connect(); } catch (e) {
    console.error(`Could not reach MongoDB at ${uri.replace(/\/\/[^@/]*@/, '//')}. Is it running?\n${e.message}`);
    process.exit(1);
  }
}

let stopping = false;
const server = createApp({ pairingCode, dashboardPassword }).listen(port, host, error => {
  if (error) { console.error(error.message); process.exit(1); }
  if (online) { console.log(`Driver Alert server is listening on port ${port}.`); return; } // never write the secrets to an online log
  console.log(`\nDriver Alert server is running.\n  Dashboard:     http://localhost:${port}\n  Pairing code:  ${pairingCode}`);
  if (host === '0.0.0.0') {
    for (const list of Object.values(networkInterfaces())) {
      for (const n of list) if (n.family === 'IPv4' && !n.internal) console.log(`  Phone address: http://${n.address}:${port}`);
    }
  } else console.log(`  Phone address: http://localhost:${port} (with the USB cable connected)`);
  console.log('\nPress Ctrl+C to stop.');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { stopping = true; server.close(async () => { await mongoose.disconnect(); process.exit(0); }); });
}

// Online the server keeps trying, so it recovers by itself once Atlas allows it in. Until then /api/health says 503.
while (online && !stopping) {
  try { await connect(); console.log('Connected to the database.'); break; } catch (e) {
    console.error(`Could not reach the database (${e.name}). In Atlas, check Network Access and the database user's password. Trying again.`);
    await mongoose.disconnect().catch(() => {});
    await new Promise(done => setTimeout(done, 5000));
  }
}
