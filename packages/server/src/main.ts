/** Starts Sales Manager on the main PC. */
import { mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { builtInPublicKey, currentMachineCode } from '@sm/licence';
import { createApp } from './app';
import { systemClock } from './clock';
import { loadConfig } from './config';
import { DatabaseVersionError, migrate, openDatabase, schemaVersion } from './db/database';
import { migrations } from './db/migrations';
import { EventHub } from './events';
import { isPrivateAddress } from './http/security';
import { BackupService } from './services/backups';
import { ImageStore } from './services/images';
import { LicenceService } from './services/licence';
import { TrainingService } from './services/training';
import { APP_VERSION } from './version';

async function start(): Promise<void> {
  const config = loadConfig();
  mkdirSync(config.dataDir, { recursive: true });
  console.log(`Sales Manager ${APP_VERSION} is starting.`);

  const db = openDatabase(join(config.dataDir, 'sales.db'), { migrate: false });
  const publicKey = builtInPublicKey();
  if (!publicKey) console.warn('This build has no vendor public key, so no licence key will be accepted.');
  const licence = new LicenceService({ dataDir: config.dataDir, publicKey, machineCode: currentMachineCode, clock: systemClock });
  const events = new EventHub();
  const imagesDir = join(config.dataDir, 'images');
  const images = new ImageStore(imagesDir);
  const backups = new BackupService({ db, dataDir: config.dataDir, imagesDir, clock: systemClock, events });

  // A new version that changes the database saves the data as it was first.
  const version = schemaVersion(db);
  if (version > migrations.length) {
    throw new DatabaseVersionError('This database was made by a newer version of Sales Manager. Install that version.');
  }
  if (version > 0 && version < migrations.length) {
    console.log('This version brings the database up to date; saving a backup first.');
    await backups.backUp('before-update').catch((error: unknown) => console.error('The backup before the update failed:', error));
  }
  migrate(db);
  backups.start();

  // The training copy (FR-B5), if the Admin has made one, is served on the next port.
  const trainingCopy = new TrainingService({ dataDir: config.dataDir, mainDb: db, licence, clock: systemClock, port: config.port + 1, host: config.host, webDir: config.webDir });
  await trainingCopy.start();

  const app = createApp({ db, licence, clock: systemClock, events, images, backups, trainingCopy, webDir: config.webDir });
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

  const shutdown = () => {
    clearInterval(hourly);
    backups.stop();
    void trainingCopy.stop();
    events.close();
    server.close(() => {
      db.close();
      process.exit(0);
    });
    // Open event streams keep the server from closing; don't wait for ever.
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
