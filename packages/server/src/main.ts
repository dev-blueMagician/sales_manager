/** Starts Sales Manager on the main PC. */
import { mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { builtInPublicKey, currentMachineCode } from '@sm/licence';
import { createApp } from './app';
import { systemClock } from './clock';
import { loadConfig } from './config';
import { openDatabase } from './db/database';
import { EventHub } from './events';
import { isPrivateAddress } from './http/security';
import { ImageStore } from './services/images';
import { LicenceService } from './services/licence';

const config = loadConfig();
mkdirSync(config.dataDir, { recursive: true });

const db = openDatabase(join(config.dataDir, 'sales.db'));
const publicKey = builtInPublicKey();
if (!publicKey) console.warn('This build has no vendor public key, so no licence key will be accepted.');
const licence = new LicenceService({ dataDir: config.dataDir, publicKey, machineCode: currentMachineCode, clock: systemClock });
const events = new EventHub();
const images = new ImageStore(join(config.dataDir, 'images'));
const app = createApp({ db, licence, clock: systemClock, events, images, webDir: config.webDir });

const server = app.listen(config.port, config.host, () => {
  const lan = Object.values(networkInterfaces())
    .flat()
    .filter((net) => net && net.family === 'IPv4' && !net.internal && isPrivateAddress(net.address))
    .map((net) => `http://${net!.address}:${config.port}`);
  console.log(`Sales Manager is running: http://localhost:${config.port}${lan.length ? ` (store network: ${lan.join(', ')})` : ''}`);
  console.log(`Data folder: ${config.dataDir}`);
  if (!config.webDir) console.log('No built web app found; in development, open the Vite dev server instead.');
  console.log(licence.licensed ? `Licensed to ${licence.info.customer}.` : `Not activated. Machine code: ${licence.info.machineCode}`);
});

server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${config.port} is already in use. Sales Manager may already be running.`);
    process.exit(1);
  }
  throw error;
});

const hourly = setInterval(() => licence.refresh(), 60 * 60 * 1000);
hourly.unref();

function shutdown() {
  clearInterval(hourly);
  events.close();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
