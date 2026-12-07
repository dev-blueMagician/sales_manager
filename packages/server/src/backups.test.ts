/**
 * Phase 7, backups (section 13): the daily backup and what is kept, a failed backup on the dashboard, the copy to the
 * Admin's drive, and a restore with every check of FR-B3.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AuditResponse, BackupFile, BackupInspection, BackupsResponse, Dashboard, Location, ProductDetail } from '@sm/shared';
import { migrations } from './db/migrations';
import { DRIVE_FOLDER, ledgerProblems } from './services/backups';
import { ZipReader, ZipWriter } from './services/zip';
import { ADMIN, createTestApp, fakeJpeg, setUpStore, type Browser, type TestApp } from './testing';

const DAY = 24 * 60 * 60 * 1000;

let t: TestApp;
let main: Browser;
let product: ProductDetail;

const get = async <T>(url: string) => (await main.get(url).expect(200)).body as T;

beforeEach(async () => {
  t = createTestApp({ dbFile: true });
  main = await setUpStore(t);
  const made = await main.post('/api/products', { title: 'Wool coat', sellingPrice: 30_000, costPrice: 12_000 }).expect(201);
  await main.post(`/api/products/${made.body.id}/photos`, { image: fakeJpeg(1), thumbnail: fakeJpeg(2) }).expect(201);
  product = await get<ProductDetail>(`/api/products/${made.body.id}`);
  const store = (await get<Location[]>('/api/locations')).find((l) => l.kind === 'store')!.id;
  await main.post('/api/stock/adjustments', { date: '2026-11-27', locationId: store, lines: [{ variantId: product.variants[0]!.id, quantity: 4, unitCost: 12_000 }] }).expect(201);
});
afterEach(() => t.close());

async function readBackup(dir: string, name: string) {
  const zip = await ZipReader.open(join(dir, name));
  try {
    const info = JSON.parse((await zip.read(zip.find('backup.json')!)).toString('utf8')) as Record<string, unknown>;
    return { info, names: zip.entries.map((e) => e.name), db: await zip.read(zip.find('sales.db')!) };
  } finally {
    await zip.close();
  }
}

/** Writes a backup file whose database is changed by `change`, to try the checks of FR-B3. */
async function tamperedBackup(source: string, target: string, change: (db: Database.Database) => void, info?: Record<string, unknown>) {
  const original = await readBackup(t.backups.folder, source);
  const dbFile = join(t.dataDir, 'tampered.db');
  writeFileSync(dbFile, original.db);
  const db = new Database(dbFile);
  change(db);
  db.close();
  const zip = await ZipWriter.create(join(t.backups.folder, target));
  await zip.add('backup.json', Buffer.from(JSON.stringify(info ?? original.info)), { compress: true });
  await zip.add('sales.db', readFileSync(dbFile), { compress: true });
  await zip.close();
  rmSync(dbFile);
}

/**
 * A table made again without some columns added by later migrations (SQLite can't drop a column with a foreign key).
 * The legacy rename keeps other tables' references pointing at the table's name.
 */
function withoutColumns(db: Database.Database, table: string, definitions: string[]) {
  const schema = (type: string) => db.prepare('SELECT sql FROM sqlite_schema WHERE tbl_name = ? AND type = ? AND sql IS NOT NULL').pluck().all(table, type) as string[];
  const others = [...schema('index'), ...schema('trigger')];
  // ADD COLUMN puts each column's definition, as the migration wrote it, at the end of the table's.
  let sql = schema('table')[0]!;
  for (const definition of definitions) {
    if (!sql.includes(`, ${definition}`)) throw new Error(`${table} has no column ${definition}`);
    sql = sql.replace(`, ${definition}`, '');
  }
  const drop = definitions.map((definition) => definition.split(' ')[0]);
  const columns = (db.pragma(`table_info(${table})`) as Array<{ name: string }>).map((c) => c.name).filter((name) => !drop.includes(name)).join(', ');
  db.pragma('foreign_keys = OFF');
  db.pragma('legacy_alter_table = ON');
  db.exec(`ALTER TABLE ${table} RENAME TO ${table}_now; ${sql}; INSERT INTO ${table} (${columns}) SELECT ${columns} FROM ${table}_now; DROP TABLE ${table}_now;`);
  for (const statement of others) db.exec(statement);
  db.pragma('legacy_alter_table = OFF');
}

describe('making backups (FR-B1)', () => {
  it('backs up the database and the photos into one file, while the app is in use', async () => {
    const made = (await main.post('/api/backups').expect(201)).body as BackupFile;
    expect(made).toMatchObject({ kind: 'manual', name: expect.stringMatching(/^SalesManager-\d{4}-\d{2}-\d{2}-\d{6}-manual\.smbak$/) });
    const backup = await readBackup(t.backups.folder, made.name);
    expect(backup.info).toMatchObject({ product: 'Sales Manager', kind: 'manual', schemaVersion: migrations.length, storeName: 'Test store', counts: { products: 1, photos: 2 } });
    expect(backup.names.filter((n) => n.startsWith('images/products/'))).toHaveLength(2);
    // The database inside is complete on its own.
    const copy = new Database(backup.db);
    expect(copy.prepare('SELECT title FROM products').all()).toEqual([{ title: 'Wool coat' }]);
    copy.close();
    // Nothing is left behind but the backup and the state.
    expect(readdirSync(t.backups.folder).sort()).toEqual([made.name, 'state.json'].sort());
    const audit = await get<AuditResponse>('/api/audit?action=backup.made');
    expect(audit.entries[0]).toMatchObject({ username: ADMIN.username });
  });

  it('makes the daily backup once a day and keeps the last 30', async () => {
    await t.backups.daily();
    await t.backups.daily();
    expect(t.backups.files().filter((f) => f.kind === 'daily')).toHaveLength(1);
    for (let day = 1; day <= 33; day += 1) {
      t.clock.advance(DAY);
      await t.backups.daily();
    }
    const daily = t.backups.files().filter((f) => f.kind === 'daily');
    expect(daily).toHaveLength(30);
    // The newest are kept.
    expect(Date.parse(daily[0]!.madeAt)).toBe(t.clock.now() - (t.clock.now() % 1000));
    await main.post('/api/auth/sign-in', ADMIN).expect(200);
    const dashboard = await get<Dashboard>('/api/dashboard');
    expect(dashboard.backups).toMatchObject({ overdue: false, failure: null, last: { kind: 'daily' } });
  }, 60_000);

  it('shows on the dashboard when there is no recent backup', async () => {
    let dashboard = await get<Dashboard>('/api/dashboard');
    expect(dashboard.backups).toMatchObject({ overdue: true, last: null, drive: null, copyOverdue: false });
    await main.post('/api/backups').expect(201);
    t.clock.advance(2 * DAY + 60_000);
    await main.post('/api/auth/sign-in', ADMIN).expect(200);
    dashboard = await get<Dashboard>('/api/dashboard');
    expect(dashboard.backups).toMatchObject({ overdue: true, last: { kind: 'manual' } });
  });

  it('shows a failed backup on the dashboard until one works', async () => {
    mkdirSync(t.backups.folder, { recursive: true });
    const imagesDir = join(t.dataDir, 'images', 'products');
    const photo = readdirSync(imagesDir)[0]!;
    // A file the backup can't read stops it; the error is kept and shown.
    rmSync(join(imagesDir, photo));
    mkdirSync(join(imagesDir, photo));
    await t.backups.daily();
    let dashboard = await get<Dashboard>('/api/dashboard');
    expect(dashboard.backups?.failure?.message).toBeTruthy();
    expect(t.backups.files()).toEqual([]);
    expect(readdirSync(t.backups.folder).filter((n) => n.startsWith('.'))).toEqual([]);
    rmSync(join(imagesDir, photo), { recursive: true });
    await t.backups.daily();
    dashboard = await get<Dashboard>('/api/dashboard');
    expect(dashboard.backups?.failure).toBeNull();
  });
});

describe("the copy on the Admin's drive (FR-B2)", () => {
  it('copies the newest backup whenever the chosen drive is plugged in, and reminds after 7 days', async () => {
    const usb = join(t.dataDir, '..', 'usb');
    mkdirSync(usb);
    t.drives.push(usb);
    expect(await get<unknown[]>('/api/backups/drives')).toEqual([expect.objectContaining({ root: usb, removable: true })]);
    await main.put('/api/backups/drive', { root: join(t.dataDir, 'nowhere') }).expect(400);
    // Chosen before any backup exists: nothing to copy yet, so a reminder shows.
    let status = (await main.put('/api/backups/drive', { root: usb }).expect(200)).body as BackupsResponse['status'];
    expect(status).toMatchObject({ drive: { label: `TEST (${usb})`, root: usb }, lastCopy: null, copyOverdue: true });
    const first = (await main.post('/api/backups').expect(201)).body as BackupFile;
    expect(existsSync(join(usb, DRIVE_FOLDER, first.name))).toBe(true);
    status = (await get<BackupsResponse>('/api/backups')).status;
    expect(status).toMatchObject({ lastCopy: { file: first.name }, copyOverdue: false });

    // Unplugged: the daily backups go on in the data folder, and the reminder comes after 7 days.
    t.drives.length = 0;
    for (let day = 1; day <= 8; day += 1) {
      t.clock.advance(DAY);
      await t.backups.daily();
    }
    await main.post('/api/auth/sign-in', ADMIN).expect(200);
    let dashboard = await get<Dashboard>('/api/dashboard');
    expect(dashboard.backups).toMatchObject({ drive: { root: null }, copyOverdue: true });

    // Plugged in again, under another letter: found by its marker file, and the newest backup is copied.
    const again = join(t.dataDir, '..', 'usb-again');
    rmSync(again, { recursive: true, force: true });
    mkdirSync(join(t.dataDir, '..', 'usb-again'));
    writeFileSync(join(again, 'other.txt'), 'x');
    t.drives.push(again, usb);
    expect(await t.backups.copyToDrive()).toBe(true);
    expect(await t.backups.copyToDrive()).toBe(false);
    dashboard = await get<Dashboard>('/api/dashboard');
    expect(dashboard.backups).toMatchObject({ drive: { root: usb }, copyOverdue: false, lastCopy: { file: t.backups.files()[0]!.name } });
    const onDrive = (await get<BackupsResponse>('/api/backups')).driveFiles;
    expect(onDrive.map((f) => f.name)).toEqual([t.backups.files()[0]!.name, first.name]);

    // Up to 10 are kept on the drive.
    for (let day = 1; day <= 12; day += 1) {
      t.clock.advance(DAY);
      await t.backups.daily();
    }
    expect(readdirSync(join(usb, DRIVE_FOLDER)).filter((n) => n.endsWith('.smbak'))).toHaveLength(10);

    await main.post('/api/auth/sign-in', ADMIN).expect(200);
    status = (await main.delete('/api/backups/drive').expect(200)).body as BackupsResponse['status'];
    expect(status).toMatchObject({ drive: null, copyOverdue: false });
  }, 60_000);
});

describe('restore (FR-B3)', () => {
  it('checks the backup, saves the current data, restores it and signs everyone out', async () => {
    const backup = (await main.post('/api/backups').expect(201)).body as BackupFile;
    // After the backup: another product and another photo, and the coat's price changes.
    const later = await main.post('/api/products', { title: 'Linen shirt', sellingPrice: 9_000 }).expect(201);
    await main.post(`/api/products/${later.body.id}/photos`, { image: fakeJpeg(5), thumbnail: fakeJpeg(6) }).expect(201);
    expect(readdirSync(join(t.dataDir, 'images', 'products'))).toHaveLength(4);

    const inspection = (await main.post('/api/backups/inspect', { name: backup.name }).expect(200)).body as BackupInspection;
    expect(inspection).toMatchObject({ file: backup.name, storeName: 'Test store', older: false, appVersion: 'development', counts: { products: 1, photos: 2, sales: 0 } });
    // A clerk can't restore, and the Admin must give the password again.
    const wrong = await main.post('/api/backups/restore', { token: inspection.token, password: 'not the password' }).expect(401);
    expect(wrong.body.error.details.fields.password).toBe('Wrong password');
    await main.post('/api/backups/restore', { token: inspection.token, password: ADMIN.password }).expect(200);

    // Everyone is signed out; signing in again shows the data of the backup.
    expect((await main.get('/api/products').expect(401)).body.error.code).toBe('NOT_SIGNED_IN');
    await main.post('/api/auth/sign-in', ADMIN).expect(200);
    const products = (await get<{ products: Array<{ title: string }> }>('/api/products')).products;
    expect(products.map((p) => p.title)).toEqual(['Wool coat']);
    expect(readdirSync(join(t.dataDir, 'images', 'products'))).toHaveLength(2);
    expect((await main.get(product.photos[0]!.url).expect(200)).body).toBeTruthy();
    expect(ledgerProblems(t.db)).toEqual([]);
    // The data as it was is a backup of its own, and the restore is in the audit log.
    const files = (await get<BackupsResponse>('/api/backups')).files;
    expect(files.map((f) => f.kind).sort()).toEqual(['before-restore', 'manual']);
    const saved = await readBackup(t.backups.folder, files.find((f) => f.kind === 'before-restore')!.name);
    expect(saved.info).toMatchObject({ counts: { products: 2, photos: 4 } });
    const audit = await get<AuditResponse>('/api/audit?action=backup.restored');
    expect(audit.entries[0]).toMatchObject({ username: ADMIN.username, details: { file: backup.name } });
    // The token is used up.
    await main.post('/api/backups/restore', { token: inspection.token, password: ADMIN.password }).expect(409);
  });

  it('restores a file sent from the browser', async () => {
    const backup = (await main.post('/api/backups').expect(201)).body as BackupFile;
    await main.post('/api/products', { title: 'Linen shirt', sellingPrice: 9_000 }).expect(201);
    const bytes = readFileSync(join(t.backups.folder, backup.name));
    rmSync(join(t.backups.folder, backup.name));
    const inspection = (await main.upload('/api/backups/upload?name=from-usb.smbak', bytes).expect(200)).body as BackupInspection;
    expect(inspection).toMatchObject({ file: 'from-usb.smbak', counts: { products: 1 } });
    expect(readdirSync(t.backups.folder).filter((n) => n.startsWith('.upload'))).toEqual([]);
    await main.post('/api/backups/restore', { token: inspection.token, password: ADMIN.password }).expect(200);
    await main.post('/api/auth/sign-in', ADMIN).expect(200);
    expect((await get<{ products: unknown[] }>('/api/products')).products).toHaveLength(1);
  });

  it('refuses files that fail a check, and changes nothing', async () => {
    const backup = (await main.post('/api/backups').expect(201)).body as BackupFile;
    const refuse = async (body: Buffer | { name: string }, message: RegExp) => {
      const response = Buffer.isBuffer(body) ? await main.upload('/api/backups/upload', body) : await main.post('/api/backups/inspect', body);
      expect(response.status).toBe(422);
      expect(response.body.error).toMatchObject({ code: 'BACKUP_REJECTED', message: expect.stringMatching(message) });
    };
    await refuse(Buffer.from('this is not a backup at all, just some words'), /not a Sales Manager backup/);
    const whole = readFileSync(join(t.backups.folder, backup.name));
    await refuse(whole.subarray(0, whole.length - 40), /not a Sales Manager backup/);
    const damaged = Buffer.from(whole);
    damaged[200] = damaged[200]! ^ 0xff;
    await refuse(damaged, /damaged/);

    await tamperedBackup(backup.name, 'SalesManager-2026-11-01-090000-manual.smbak', (db) => db.pragma(`user_version = ${migrations.length + 1}`));
    await refuse({ name: 'SalesManager-2026-11-01-090000-manual.smbak' }, /newer version/);
    await tamperedBackup(backup.name, 'SalesManager-2026-11-02-090000-manual.smbak', (db) => db.prepare('UPDATE stock_levels SET quantity = quantity + 1').run());
    await refuse({ name: 'SalesManager-2026-11-02-090000-manual.smbak' }, /stock doesn't equal its ledger/);
    await tamperedBackup(backup.name, 'SalesManager-2026-11-03-090000-manual.smbak', (db) => {
      db.pragma('foreign_keys = OFF');
      db.prepare('UPDATE variants SET product_id = 999').run();
    });
    await refuse({ name: 'SalesManager-2026-11-03-090000-manual.smbak' }, /foreign key check/);
    await tamperedBackup(backup.name, 'SalesManager-2026-11-04-090000-manual.smbak', (db) => db.exec('DROP TABLE audit_log'));
    await refuse({ name: 'SalesManager-2026-11-04-090000-manual.smbak' }, /not a Sales Manager database/);
    await tamperedBackup(backup.name, 'SalesManager-2026-11-05-090000-manual.smbak', () => undefined, { product: 'Restaurant Manager', format: 1 });
    await refuse({ name: 'SalesManager-2026-11-05-090000-manual.smbak' }, /not a Sales Manager backup/);
    await main.post('/api/backups/inspect', { name: '../sales.db' }).expect(404);

    // Nothing changed, and nothing was left behind.
    expect((await get<{ products: unknown[] }>('/api/products')).products).toHaveLength(1);
    expect(readdirSync(t.backups.folder).filter((n) => n.startsWith('.'))).toEqual([]);
    expect(t.backups.files().filter((f) => f.kind === 'before-restore')).toEqual([]);
  });

  it('brings a backup from an older version up to date', async () => {
    const backup = (await main.post('/api/backups').expect(201)).body as BackupFile;
    // A database from before Phase 6: the money and reports migration and those after it not yet run.
    await tamperedBackup(backup.name, 'SalesManager-2026-10-01-090000-manual.smbak', (db) => {
      db.exec(
        `DROP TABLE money_movements; DROP TABLE expenses; ALTER TABLE sale_payments DROP COLUMN merchant_fee;
         DROP INDEX customer_returns_date; DROP INDEX account_entries_date; DROP INDEX consignor_payouts_date; DROP INDEX deliveries_created;`,
      );
      // …and from before the client's changes of 2026-12-06 (migrations 7 to 11): no e-shop listings, payments to
      // e-shops, e-shop prices in the price history, supplier payments from accounts in another currency, or users'
      // preferences.
      db.exec('DROP TABLE eshop_listings; DROP TABLE eshop_commission_entries; DROP TABLE eshop_payments; ALTER TABLE users DROP COLUMN preferences;');
      withoutColumns(db, 'price_changes', ['eshop_id INTEGER REFERENCES eshops (id)']);
      withoutColumns(db, 'supplier_payments', ['account_currency TEXT REFERENCES currencies (code)', 'account_amount INTEGER CHECK (account_amount IS NULL OR account_amount > 0)']);
      db.pragma('user_version = 5');
    });
    const inspection = (await main.post('/api/backups/inspect', { name: 'SalesManager-2026-10-01-090000-manual.smbak' }).expect(200)).body as BackupInspection;
    expect(inspection.older).toBe(true);
  });

  it('answers 503 while a restore is under way', async () => {
    t.backups.restoring = true;
    expect((await main.get('/api/status').expect(503)).body.error.code).toBe('RESTORING');
    t.backups.restoring = false;
    await main.get('/api/status').expect(200);
  });
});
