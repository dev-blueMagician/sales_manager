/** Helpers for API tests: an app on an in-memory database, with its own key pair, machine code and clock. */
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { issueLicence, machineCodeFromIdentity } from '@sm/licence';
import { createApp } from './app';
import { openDatabase, type Db } from './db/database';
import { EventHub } from './events';
import { REQUEST_HEADER } from './http/security';
import { BackupService } from './services/backups';
import { ImageStore } from './services/images';
import { LicenceService } from './services/licence';
import { setPasswordCostForTests } from './services/passwords';

setPasswordCostForTests(10);

export const TEST_MACHINE_CODE = machineCodeFromIdentity('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 0x01020304);

export class FakeClock {
  constructor(public time = Date.parse('2026-11-27T09:00:00Z')) {}
  now(): number {
    return this.time;
  }
  advance(ms: number): void {
    this.time += ms;
  }
}

export interface TestApp {
  app: ReturnType<typeof createApp>;
  db: Db;
  clock: FakeClock;
  licence: LicenceService;
  privateKey: KeyObject;
  events: EventHub;
  dataDir: string;
  backups: BackupService;
  /** Folders that stand for the drives plugged into the main PC (FR-B2). */
  drives: string[];
  /** A browser on the main PC. */
  mainPc(): Browser;
  /** A browser on another PC on the store network. */
  lanPc(): Browser;
  issueKey(options?: { seats?: number; machineCode?: string; expires?: string | null }): string;
  close(): void;
}

export type Browser = ReturnType<typeof browser>;

function browser(app: TestApp['app'], lan: boolean) {
  const agent = request.agent(app);
  const headers = (req: request.Test) => (lan ? req.set('x-test-lan', '1') : req);
  return {
    get: (url: string) => headers(agent.get(url)),
    post: (url: string, body: object = {}) => headers(agent.post(url).set(REQUEST_HEADER, '1').send(body)),
    put: (url: string, body: object = {}) => headers(agent.put(url).set(REQUEST_HEADER, '1').send(body)),
    patch: (url: string, body: object = {}) => headers(agent.patch(url).set(REQUEST_HEADER, '1').send(body)),
    delete: (url: string) => headers(agent.delete(url).set(REQUEST_HEADER, '1')),
    /** A POST of a file's bytes, as the browser sends a backup to restore. */
    upload: (url: string, bytes: Buffer) => headers(agent.post(url).set(REQUEST_HEADER, '1').set('Content-Type', 'application/octet-stream').send(bytes)),
    /** A POST without the cross-site protection header. */
    rawPost: (url: string, body: object = {}) => headers(agent.post(url).send(body)),
  };
}

export function createTestApp(options: { dbFile?: boolean } = {}): TestApp {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  // Inside a dot folder, like the development data in .data, so code that skips dot folders shows up in tests.
  const tempDir = mkdtempSync(join(tmpdir(), 'sales-test-'));
  const dataDir = join(tempDir, '.data');
  mkdirSync(dataDir);
  // A restore needs the database in a file; other tests keep it in memory.
  const db = openDatabase(options.dbFile ? join(dataDir, 'sales.db') : ':memory:');
  const clock = new FakeClock();
  const licence = new LicenceService({ dataDir, publicKey, machineCode: () => TEST_MACHINE_CODE, clock });
  const events = new EventHub();
  const images = new ImageStore(join(dataDir, 'images'));
  const drives: string[] = [];
  const backups = new BackupService({
    db,
    dataDir,
    imagesDir: join(dataDir, 'images'),
    clock,
    events,
    listDrives: async () => drives.map((root) => ({ root, label: 'TEST', removable: true, freeBytes: 1e9, totalBytes: 2e9 })),
    driveRoots: () => drives,
    log: () => undefined,
  });
  const app = createApp({ db, licence, clock, events, images, backups, webDir: null, isLoopback: (req) => req.get('x-test-lan') !== '1' });
  const issueKey: TestApp['issueKey'] = (options = {}) =>
    issueLicence(privateKey, {
      machineCode: options.machineCode ?? TEST_MACHINE_CODE,
      seats: options.seats ?? 2,
      issued: '2026-11-27',
      expires: options.expires ?? null,
      customer: 'Test store',
    });
  return {
    app,
    db,
    clock,
    licence,
    privateKey,
    events,
    dataDir,
    backups,
    drives,
    mainPc: () => browser(app, false),
    lanPc: () => browser(app, true),
    issueKey,
    close: () => {
      events.close();
      db.close();
      rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

export const ADMIN = { username: 'admin', displayName: 'Store Manager', password: 'admin-pass-123' };

/** Activates and completes the first run, then signs the Admin in on a main-PC browser. */
export async function setUpStore(t: TestApp, options: { seats?: number } = {}): Promise<Browser> {
  const main = t.mainPc();
  await main.post('/api/licence/activate', { key: t.issueKey({ seats: options.seats }) }).expect(200);
  await main
    .post('/api/setup', {
      storeName: 'Test store',
      homeCurrency: { code: 'USD', name: 'US dollar', symbol: '$', decimals: 2 },
      admin: ADMIN,
    })
    .expect(201);
  await main.post('/api/auth/sign-in', { username: ADMIN.username, password: ADMIN.password }).expect(200);
  return main;
}

export const CLERK = { username: 'clerk', displayName: 'Clerk', password: 'clerk-own-pass-1' };

/** Registers a second PC, makes a User account and signs it in there, ready to work. */
export async function setUpClerk(t: TestApp, main: Browser): Promise<Browser> {
  const counter = t.lanPc();
  await counter.post('/api/auth/sign-in', ADMIN).expect(200);
  await counter.post('/api/devices/register', { name: 'Counter PC' }).expect(201);
  await counter.post('/api/auth/sign-out').expect(200);
  await main.post('/api/users', { username: CLERK.username, displayName: CLERK.displayName, role: 'user', password: 'first-pass-1' }).expect(201);
  await counter.post('/api/auth/sign-in', { username: CLERK.username, password: 'first-pass-1' }).expect(200);
  await counter.post('/api/me/password', { currentPassword: 'first-pass-1', newPassword: CLERK.password }).expect(200);
  return counter;
}

/** Bytes that pass as a JPEG photo, as base64. */
export function fakeJpeg(fill = 1, size = 400): string {
  const bytes = Buffer.alloc(size, fill);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  return bytes.toString('base64');
}
