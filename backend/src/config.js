import { randomInt } from 'node:crypto';

const LONG = 32; // Render's "Generate" button and render.yaml both make 44 characters

/** Reads the settings. Throws a message for the owner if the server would be unsafe on the internet. */
export function readConfig(env) {
  // Render sets RENDER itself. Set ONLINE=1 on any other host.
  if (!env.RENDER && env.ONLINE !== '1') {
    return {
      online: false, uri: env.MONGODB_URI || 'mongodb://127.0.0.1:27017/driver_alert', port: Number(env.PORT || 4000),
      host: env.HOST || '127.0.0.1', pairingCode: env.PAIRING_CODE || String(randomInt(100_000, 1_000_000)),
    };
  }
  const wrong = [], uri = (env.MONGODB_URI ?? '').trim(), pairingCode = (env.PAIRING_CODE ?? '').trim(), dashboardPassword = (env.DASHBOARD_PASSWORD ?? '').trim();
  if (!/^mongodb(\+srv)?:\/\/[^:@/]+:[^@/]+@/.test(uri)) wrong.push('MONGODB_URI must be the connection string from Atlas, with its user name and password.');
  else if (/<[^>]*>/.test(uri)) wrong.push('MONGODB_URI still has a <placeholder> in it. Put the database password there, without the < and > signs.');
  if (pairingCode.length < LONG) wrong.push(`PAIRING_CODE must be random and at least ${LONG} characters.`);
  if (dashboardPassword.length < LONG) wrong.push(`DASHBOARD_PASSWORD must be random and at least ${LONG} characters.`);
  if (pairingCode && pairingCode === dashboardPassword) wrong.push('PAIRING_CODE and DASHBOARD_PASSWORD must be different.');
  if (wrong.length) throw new Error(wrong.join('\n'));
  return { online: true, uri, port: Number(env.PORT || 10000), host: env.HOST || '0.0.0.0', pairingCode, dashboardPassword };
}
