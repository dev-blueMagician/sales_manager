/**
 * Backups and restore (section 13).
 *
 * - A backup is one .smbak file, a zip holding backup.json, sales.db and the photos. The database is copied with
 *   SQLite's online backup, which is safe while the app is in use. The daily backup (FR-B1) is made at the first
 *   check of each day, and the last 30 are kept in the data folder's backups folder. What happened is kept in
 *   backups\state.json, outside the database, so a restore doesn't change it.
 * - The newest backup is also copied to the drive the Admin chose, whenever it is plugged in (FR-B2). The drive is
 *   recognised by a small file in its "SalesManager backups" folder, so its letter may change.
 * - A restore (FR-B3) checks a copy first: a Sales Manager backup, from this version or older, that passes SQLite's
 *   integrity and foreign key checks and has stock equal to its ledger. Only then is the current data saved as a
 *   backup, and the restored database copied into the open one with SQLite's backup API, so the server carries on
 *   with the same connection.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, parse as parsePath, resolve } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { BackupFile, BackupInspection, BackupKind, BackupStatus, DriveChoice } from '@sm/shared';
import { isoUtc, localDate, type Clock } from '../clock';
import { migrate, openSqlite, type Db } from '../db/database';
import { migrations } from '../db/migrations';
import { ApiError, conflict, invalid, notFound } from '../errors';
import type { EventHub } from '../events';
import { APP_VERSION } from '../version';
import { NO_ACTOR, writeAudit, type Actor } from './audit';
import { ZipFormatError, ZipReader, ZipWriter } from './zip';

const PRODUCT = 'Sales Manager';
const FORMAT = 1;
const FILE_NAME = /^SalesManager-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})-(daily|manual|before-restore|before-update)(?:-\d+)?\.smbak$/;
const IMAGE_ENTRY = /^images\/(products|customers|damage|expenses)\/[0-9a-f]{24}(_t)?\.jpg$/;
const IMAGE_KINDS = ['products', 'customers', 'damage', 'expenses'];
/** How many of each kind are kept in the data folder. */
const KEEP: Record<BackupKind, number> = { daily: 30, manual: 10, 'before-restore': 10, 'before-update': 5 };
export const DRIVE_FOLDER = 'SalesManager backups';
const DRIVE_MARKER = 'drive.json';
/** How many backups are kept on the drive. */
const DRIVE_KEEP = 10;
const PENDING_MS = 30 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_UPLOAD = 0xffffffff;

/** backup.json, at the start of every backup. */
interface BackupInfo {
  product: string;
  format: number;
  kind: BackupKind;
  madeAt: string;
  appVersion: string;
  schemaVersion: number;
  storeName: string | null;
  counts: BackupInspection['counts'];
  lastSaleDate: string | null;
}

interface BackupState {
  failure: { at: string; message: string } | null;
  drive: { id: string; label: string; chosenAt: string } | null;
  lastCopy: { at: string; file: string } | null;
}

const EMPTY_STATE: BackupState = { failure: null, drive: null, lastCopy: null };

const rejected = (message: string) => new ApiError(422, 'BACKUP_REJECTED', message);
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function parseBackupName(name: string): Omit<BackupFile, 'size'> | null {
  const match = FILE_NAME.exec(name);
  if (!match) return null;
  const [, y, mo, d, h, mi, s, kind] = match;
  const made = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  return { name, kind: kind as BackupKind, madeAt: made.toISOString() };
}

/** The backups in a folder, newest first. */
export function listBackups(dir: string): BackupFile[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const files: BackupFile[] = [];
  for (const name of names) {
    const parsed = parseBackupName(name);
    if (!parsed) continue;
    try {
      files.push({ ...parsed, size: statSync(join(dir, name)).size });
    } catch {
      // Removed while listing.
    }
  }
  return files.sort((a, b) => (a.madeAt === b.madeAt ? b.name.localeCompare(a.name) : b.madeAt.localeCompare(a.madeAt)));
}

/** Stock levels and values must equal the stock ledger (the triggers keep them so; a restore checks it). */
export function ledgerProblems(db: Db): string[] {
  const problems: string[] = [];
  const levels = db
    .prepare(
      `SELECT count(*) AS n FROM (
         SELECT variant_id, location_id FROM (
           SELECT variant_id, location_id, quantity FROM stock_movements
           UNION ALL SELECT variant_id, location_id, -quantity FROM stock_levels
         ) GROUP BY variant_id, location_id HAVING sum(quantity) <> 0
       )`,
    )
    .get() as { n: number };
  if (levels.n > 0) problems.push(`${levels.n} stock levels differ from the stock ledger`);
  const values = db
    .prepare(
      `SELECT count(*) AS n FROM (
         SELECT variant_id FROM (
           SELECT variant_id, quantity, value FROM stock_movements
           UNION ALL SELECT variant_id, -quantity, -value FROM stock_values
         ) GROUP BY variant_id HAVING sum(quantity) <> 0 OR sum(value) <> 0
       )`,
    )
    .get() as { n: number };
  if (values.n > 0) problems.push(`${values.n} stock values differ from the stock ledger`);
  return problems;
}

interface DatabaseSummary {
  schemaVersion: number;
  storeName: string | null;
  counts: Omit<BackupInspection['counts'], 'photos'>;
  lastSaleDate: string | null;
}

function summarise(db: Db): DatabaseSummary {
  const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
  const store = db.prepare("SELECT value FROM settings WHERE key = 'store_name'").get() as { value: string } | undefined;
  const last = db.prepare("SELECT max(sale_date) AS d FROM sales WHERE status <> 'voided'").get() as { d: string | null };
  return {
    schemaVersion: db.pragma('user_version', { simple: true }) as number,
    storeName: store?.value || null,
    counts: { sales: count('sales'), products: count('products'), customers: count('customers') },
    lastSaleDate: last.d,
  };
}

/**
 * The checks of FR-B3, on a copy of the backup's database, which is brought up to date if it is older. Returns
 * true if it was older; throws BACKUP_REJECTED with the reason if a check fails.
 */
function checkCopy(file: string): boolean {
  const copy = openSqlite(file, { fileMustExist: true });
  try {
    let version: number;
    try {
      const tables = copy
        .prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('settings', 'users', 'stock_movements', 'audit_log', 'sales')")
        .get() as { n: number };
      version = copy.pragma('user_version', { simple: true }) as number;
      if (tables.n !== 5 || version < 1) throw rejected('This is not a Sales Manager database.');
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw rejected('This is not a Sales Manager database.');
    }
    if (version > migrations.length) throw rejected('This backup was made by a newer version of Sales Manager. Install that version first.');
    const integrity = copy.pragma('integrity_check') as Array<{ integrity_check: string }>;
    if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok') throw rejected("The backup's database is damaged: it fails SQLite's integrity check.");
    if ((copy.pragma('foreign_key_check') as unknown[]).length > 0) throw rejected("The backup's records don't fit together: it fails SQLite's foreign key check.");
    const older = version < migrations.length;
    if (older) {
      copy.pragma('foreign_keys = ON');
      try {
        migrate(copy);
      } catch (error) {
        throw rejected(`The backup could not be brought up to date: ${messageOf(error)}`);
      }
    }
    const problems = ledgerProblems(copy);
    if (problems.length > 0) throw rejected(`The backup's stock doesn't equal its ledger: ${problems.join('; ')}.`);
    copy.pragma('journal_mode = DELETE');
    return older;
  } finally {
    copy.close();
  }
}

/** The photo files under the images folder, as "products/…jpg". */
function listImages(root: string): string[] {
  const files: string[] = [];
  for (const kind of IMAGE_KINDS) {
    let names: string[] = [];
    try {
      names = readdirSync(join(root, kind));
    } catch {
      continue;
    }
    for (const name of names) if (IMAGE_ENTRY.test(`images/${kind}/${name}`)) files.push(`${kind}/${name}`);
  }
  return files;
}

/** On Windows, the roots of D: to Z: that exist, except the drive the data is on. */
function windowsDriveRoots(dataDir: string): string[] {
  if (process.platform !== 'win32') return [];
  const dataRoot = parsePath(resolve(dataDir)).root.toUpperCase();
  const roots: string[] = [];
  for (let code = 'D'.charCodeAt(0); code <= 'Z'.charCodeAt(0); code += 1) {
    const root = `${String.fromCharCode(code)}:\\`;
    if (root !== dataRoot && existsSync(root)) roots.push(root);
  }
  return roots;
}

/** On Windows, the drives the Admin may choose: removable drives and other disks, not the one the data is on. */
async function windowsDrives(dataDir: string): Promise<DriveChoice[]> {
  const dataRoot = parsePath(resolve(dataDir)).root.toUpperCase();
  const script = 'Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID, DriveType, VolumeName, Size, FreeSpace | ConvertTo-Json -Compress';
  try {
    const text = await new Promise<string>((done, fail) =>
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 20_000, windowsHide: true }, (error, stdout) =>
        error ? fail(error) : done(stdout),
      ),
    );
    const parsed = JSON.parse(text) as unknown;
    const disks = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{ DeviceID: string; DriveType: number; VolumeName: string | null; Size: number | null; FreeSpace: number | null }>;
    return disks
      .filter((disk) => (disk.DriveType === 2 || disk.DriveType === 3) && disk.Size !== null && `${disk.DeviceID}\\`.toUpperCase() !== dataRoot)
      .map((disk) => ({ root: `${disk.DeviceID}\\`, label: disk.VolumeName || null, removable: disk.DriveType === 2, freeBytes: disk.FreeSpace, totalBytes: disk.Size }));
  } catch {
    return windowsDriveRoots(dataDir).map((root) => ({ root, label: null, removable: false, freeBytes: null, totalBytes: null }));
  }
}

/** Fails a stream that goes over the limit. */
function sizeLimit(limit: number): Transform {
  let total = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      total += chunk.length;
      callback(total > limit ? rejected('The file is larger than 4 GB, so it is not a Sales Manager backup.') : null, chunk);
    },
  });
}

/** Renames a folder, trying again for a moment if Windows still has a file in it open. */
async function renameFolder(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (attempt >= 10 || !['EPERM', 'EBUSY', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await new Promise((done) => setTimeout(done, 200));
    }
  }
}

export interface BackupServiceOptions {
  db: Db;
  dataDir: string;
  imagesDir: string;
  clock: Clock;
  events: EventHub;
  /** The drives the Admin may choose for the copies; on Windows, from the system. */
  listDrives?: () => Promise<DriveChoice[]>;
  /** Where to look for the chosen drive; on Windows, D: to Z:. */
  driveRoots?: () => string[];
  log?: (message: string) => void;
}

interface Pending {
  dir: string;
  inspection: BackupInspection;
  expires: number;
}

export class BackupService {
  readonly folder: string;
  /** True while a restore replaces the data; the API then answers 503. */
  restoring = false;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly pending = new Map<string, Pending>();
  private timers: NodeJS.Timeout[] = [];

  constructor(private readonly options: BackupServiceOptions) {
    this.folder = join(options.dataDir, 'backups');
  }

  // ---- Status ----

  files(): BackupFile[] {
    return listBackups(this.folder);
  }

  /** The backups on the chosen drive, when it is plugged in. */
  driveFiles(): BackupFile[] {
    const root = this.driveRoot();
    return root ? listBackups(join(root, DRIVE_FOLDER)) : [];
  }

  status(): BackupStatus {
    const state = this.readState();
    const last = this.files()[0] ?? null;
    const now = this.options.clock.now();
    return {
      last,
      failure: state.failure,
      overdue: !last || now - Date.parse(last.madeAt) > 2 * DAY_MS,
      drive: state.drive ? { label: state.drive.label, chosenAt: state.drive.chosenAt, root: this.driveRoot() } : null,
      lastCopy: state.lastCopy,
      copyOverdue: state.drive !== null && (!state.lastCopy || now - Date.parse(state.lastCopy.at) > 7 * DAY_MS),
      restoring: this.restoring,
    };
  }

  // ---- Making backups ----

  /** Makes a backup now; one backup, copy or restore runs at a time. */
  backUp(kind: BackupKind, actor: Actor = NO_ACTOR): Promise<BackupFile> {
    return this.serial(() => this.make(kind, actor));
  }

  /** The daily backup, if today's isn't made yet, then the copy to the drive. */
  async daily(): Promise<void> {
    const today = localDate(this.options.clock.now());
    const made = this.files().some((file) => file.kind === 'daily' && localDate(Date.parse(file.madeAt)) === today);
    if (!made) await this.backUp('daily').catch(() => undefined);
    await this.copyToDrive().catch(() => undefined);
  }

  /** Starts the timers: the daily backup a minute after start and every 15 minutes after; the drive every 2 minutes. */
  start(): void {
    this.cleanUp();
    const daily = () => void this.daily();
    const copy = () => void this.copyToDrive().catch(() => undefined);
    this.timers.push(setTimeout(daily, 60_000), setInterval(daily, 15 * 60_000), setInterval(copy, 2 * 60_000));
    for (const timer of this.timers) timer.unref();
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
  }

  private async make(kind: BackupKind, actor: Actor): Promise<BackupFile> {
    const { db, clock, imagesDir } = this.options;
    await mkdir(this.folder, { recursive: true });
    const id = randomBytes(6).toString('hex');
    const dbCopy = join(this.folder, `.making-${id}.db`);
    const zipPart = join(this.folder, `.making-${id}.smbak`);
    let writer: ZipWriter | null = null;
    try {
      await db.backup(dbCopy);
      const copy = openSqlite(dbCopy, { fileMustExist: true });
      let summary: DatabaseSummary;
      try {
        copy.pragma('journal_mode = DELETE');
        summary = summarise(copy);
      } finally {
        copy.close();
      }
      const when = new Date(clock.now());
      const photos = listImages(imagesDir);
      const info: BackupInfo = {
        product: PRODUCT,
        format: FORMAT,
        kind,
        madeAt: when.toISOString(),
        appVersion: APP_VERSION,
        schemaVersion: summary.schemaVersion,
        storeName: summary.storeName,
        counts: { ...summary.counts, photos: photos.length },
        lastSaleDate: summary.lastSaleDate,
      };
      writer = await ZipWriter.create(zipPart);
      await writer.add('backup.json', Buffer.from(JSON.stringify(info, null, 2)), { compress: true, when });
      await writer.add('sales.db', await readFile(dbCopy), { compress: true, when });
      for (const photo of photos) {
        let bytes: Buffer;
        try {
          bytes = await readFile(join(imagesDir, photo));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue; // Removed since the list was made.
          throw error;
        }
        await writer.add(`images/${photo}`, bytes, { compress: false, when });
      }
      await writer.close();
      writer = null;
      const name = this.freeName(when, kind);
      await rename(zipPart, join(this.folder, name));
      this.prune(this.folder, (file) => file.kind === kind, KEEP[kind]);
      this.writeState({ failure: null });
      if (kind !== 'before-restore') {
        writeAudit(db, clock, actor, 'backup.made', { details: { file: name, kind } });
      }
      this.log(`Backup made: ${name}`);
      const made = parseBackupName(name)!;
      return { ...made, size: statSync(join(this.folder, name)).size };
    } catch (error) {
      if (writer) await writer.abort();
      await rm(zipPart, { force: true }).catch(() => undefined);
      try {
        this.writeState({ failure: { at: isoUtc(clock.now()), message: messageOf(error) } });
      } catch {
        // The folder itself can't be written; the error is still logged and thrown.
      }
      this.log(`The backup failed: ${messageOf(error)}`);
      throw error;
    } finally {
      for (const file of [dbCopy, `${dbCopy}-wal`, `${dbCopy}-shm`, `${dbCopy}-journal`]) await rm(file, { force: true });
    }
  }

  private freeName(when: Date, kind: BackupKind): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    const stamp = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}-${pad(when.getHours())}${pad(when.getMinutes())}${pad(when.getSeconds())}`;
    for (let n = 1; ; n += 1) {
      const name = `SalesManager-${stamp}-${kind}${n > 1 ? `-${n}` : ''}.smbak`;
      if (!existsSync(join(this.folder, name))) return name;
    }
  }

  private prune(dir: string, which: (file: BackupFile) => boolean, keep: number): void {
    for (const file of listBackups(dir).filter(which).slice(keep)) rmSync(join(dir, file.name), { force: true });
  }

  /** Removes what an interrupted backup, upload or restore left behind. */
  private cleanUp(): void {
    for (const name of existsSync(this.folder) ? readdirSync(this.folder) : []) {
      if (/^\.(making|upload|restore)-/.test(name)) rmSync(join(this.folder, name), { recursive: true, force: true });
    }
    const imagesParent = dirname(this.options.imagesDir);
    const imagesName = parsePath(this.options.imagesDir).base;
    for (const name of existsSync(imagesParent) ? readdirSync(imagesParent) : []) {
      if (name.startsWith(`${imagesName}.before-restore-`)) rmSync(join(imagesParent, name), { recursive: true, force: true });
    }
  }

  // ---- The drive (FR-B2) ----

  listDrives(): Promise<DriveChoice[]> {
    return this.options.listDrives?.() ?? windowsDrives(this.options.dataDir);
  }

  /** The Admin chooses a drive: a marker file on it lets it be found under any letter. */
  async chooseDrive(root: string, actor: Actor): Promise<BackupStatus> {
    const drive = (await this.listDrives()).find((choice) => choice.root === root);
    if (!drive) throw invalid('That drive is not plugged in.', { fields: { root: 'Not plugged in' } });
    const id = randomBytes(12).toString('hex');
    const chosenAt = isoUtc(this.options.clock.now());
    try {
      await mkdir(join(root, DRIVE_FOLDER), { recursive: true });
      await writeFile(join(root, DRIVE_FOLDER, DRIVE_MARKER), JSON.stringify({ product: PRODUCT, id, chosenAt }, null, 2));
    } catch (error) {
      throw conflict(`Sales Manager can't write to ${root}: ${messageOf(error)}`);
    }
    const label = drive.label ? `${drive.label} (${root.replace(/[\\/]+$/, '')})` : root;
    this.writeState({ drive: { id, label, chosenAt }, lastCopy: null });
    writeAudit(this.options.db, this.options.clock, actor, 'backup.drive_chosen', { details: { drive: label } });
    await this.copyToDrive().catch(() => undefined);
    return this.status();
  }

  forgetDrive(actor: Actor): BackupStatus {
    const state = this.readState();
    if (state.drive) writeAudit(this.options.db, this.options.clock, actor, 'backup.drive_forgotten', { details: { drive: state.drive.label } });
    this.writeState({ drive: null, lastCopy: null });
    return this.status();
  }

  /** Copies the newest backup to the chosen drive, if it is plugged in and doesn't have it yet. */
  copyToDrive(): Promise<boolean> {
    return this.serial(async () => {
      const root = this.driveRoot();
      const newest = this.files()[0];
      if (!root || !newest || this.restoring) return false;
      const dir = join(root, DRIVE_FOLDER);
      const target = join(dir, newest.name);
      if (existsSync(target) && statSync(target).size === newest.size) return false;
      const part = join(dir, `.copying-${newest.name}`);
      try {
        await copyFile(join(this.folder, newest.name), part);
        await rename(part, target);
      } catch (error) {
        await rm(part, { force: true }).catch(() => undefined);
        this.log(`The copy to the backup drive failed: ${messageOf(error)}`);
        throw error;
      }
      this.writeState({ lastCopy: { at: isoUtc(this.options.clock.now()), file: newest.name } });
      this.prune(dir, () => true, DRIVE_KEEP);
      this.log(`Backup copied to ${root}: ${newest.name}`);
      return true;
    });
  }

  private driveRoot(): string | null {
    const drive = this.readState().drive;
    if (!drive) return null;
    for (const root of this.options.driveRoots?.() ?? windowsDriveRoots(this.options.dataDir)) {
      try {
        const marker = JSON.parse(readFileSync(join(root, DRIVE_FOLDER, DRIVE_MARKER), 'utf8')) as { id?: unknown };
        if (marker.id === drive.id) return root;
      } catch {
        // Not this drive.
      }
    }
    return null;
  }

  // ---- Restore (FR-B3) ----

  /** Checks a backup in the data folder or on the drive, ready to restore. */
  async inspectFile(name: string, onDrive: boolean): Promise<BackupInspection> {
    if (!parseBackupName(name)) throw notFound('That backup');
    let dir = this.folder;
    if (onDrive) {
      const root = this.driveRoot();
      if (!root) throw conflict('The backup drive is not plugged in.');
      dir = join(root, DRIVE_FOLDER);
    }
    const path = join(dir, name);
    if (!existsSync(path)) throw notFound('That backup');
    return this.prepare(path, name);
  }

  /** Saves an uploaded file, checks it, and removes the upload; what is needed to restore stays in its own folder. */
  async inspectUpload(body: Readable, fileName: string): Promise<BackupInspection> {
    await mkdir(this.folder, { recursive: true });
    const path = join(this.folder, `.upload-${randomBytes(6).toString('hex')}.smbak`);
    try {
      await pipeline(body, sizeLimit(MAX_UPLOAD), createWriteStream(path, { flags: 'wx' }));
      return await this.prepare(path, fileName);
    } finally {
      await rm(path, { force: true });
    }
  }

  private async prepare(path: string, display: string): Promise<BackupInspection> {
    const now = this.options.clock.now();
    for (const [token, pending] of this.pending) {
      if (pending.expires < now) this.drop(token);
    }
    const token = randomBytes(18).toString('hex');
    const dir = join(this.folder, `.restore-${token}`);
    await mkdir(join(dir, 'images'), { recursive: true });
    try {
      let zip: ZipReader;
      try {
        zip = await ZipReader.open(path);
      } catch (error) {
        if (error instanceof ZipFormatError) throw rejected('This is not a Sales Manager backup.');
        throw error;
      }
      try {
        const infoEntry = zip.find('backup.json');
        const dbEntry = zip.find('sales.db');
        const photos = zip.entries.filter((entry) => IMAGE_ENTRY.test(entry.name));
        if (!infoEntry || !dbEntry || photos.length + 2 !== zip.entries.length) throw rejected('This is not a Sales Manager backup.');
        let info: Partial<BackupInfo>;
        try {
          info = JSON.parse((await zip.read(infoEntry)).toString('utf8')) as Partial<BackupInfo>;
        } catch (error) {
          if (error instanceof ZipFormatError) throw error;
          throw rejected('This is not a Sales Manager backup.');
        }
        if (info.product !== PRODUCT || info.format !== FORMAT) throw rejected('This is not a Sales Manager backup.');
        const dbFile = join(dir, 'sales.db');
        await writeFile(dbFile, await zip.read(dbEntry));
        for (const entry of photos) {
          const target = join(dir, ...entry.name.split('/'));
          await mkdir(dirname(target), { recursive: true });
          await writeFile(target, await zip.read(entry));
        }
        const older = checkCopy(dbFile);
        const copy = openSqlite(dbFile, { readonly: true, fileMustExist: true });
        let summary: DatabaseSummary;
        try {
          summary = summarise(copy);
        } finally {
          copy.close();
        }
        const inspection: BackupInspection = {
          token,
          file: display,
          madeAt: typeof info.madeAt === 'string' ? info.madeAt : null,
          appVersion: typeof info.appVersion === 'string' ? info.appVersion : null,
          storeName: summary.storeName,
          older,
          counts: { ...summary.counts, photos: photos.length },
          lastSaleDate: summary.lastSaleDate,
        };
        this.pending.set(token, { dir, inspection, expires: now + PENDING_MS });
        return inspection;
      } catch (error) {
        if (error instanceof ZipFormatError) throw rejected(`The backup is damaged: ${error.message}`);
        throw error;
      } finally {
        await zip.close();
      }
    } catch (error) {
      await rm(dir, { recursive: true, force: true });
      throw error;
    }
  }

  private drop(token: string): void {
    const pending = this.pending.get(token);
    this.pending.delete(token);
    if (pending) rmSync(pending.dir, { recursive: true, force: true });
  }

  /**
   * Restores a checked backup: saves the current data first, swaps the photos folder, and copies the database into
   * the open one. Everyone is signed out, since sessions and devices are those of the backup.
   */
  restore(token: string, actor: Actor): Promise<BackupInspection> {
    const pending = this.pending.get(token);
    if (!pending || pending.expires < this.options.clock.now()) {
      if (pending) this.drop(token);
      throw conflict('Choose the backup again: it was checked more than 30 minutes ago.');
    }
    this.pending.delete(token);
    return this.serial(async () => {
      const { db, imagesDir, clock } = this.options;
      try {
        if (db.memory) throw new Error('An in-memory database cannot be restored.');
        try {
          await this.make('before-restore', actor);
        } catch (error) {
          throw conflict(`The current data couldn't be saved first, so nothing was restored: ${messageOf(error)}`);
        }
        this.restoring = true;
        const previous = `${imagesDir}.before-restore-${token.slice(0, 12)}`;
        const hadImages = existsSync(imagesDir);
        if (hadImages) await renameFolder(imagesDir, previous);
        await renameFolder(join(pending.dir, 'images'), imagesDir);
        try {
          const source = openSqlite(join(pending.dir, 'sales.db'), { readonly: true, fileMustExist: true });
          try {
            await source.backup(db.name, { progress: () => 0x7fffffff });
          } finally {
            source.close();
          }
        } catch (error) {
          await rm(imagesDir, { recursive: true, force: true });
          if (hadImages) await renameFolder(previous, imagesDir);
          throw error;
        }
        migrate(db);
        db.transaction(() => {
          db.prepare('UPDATE sessions SET ended_at = ? WHERE ended_at IS NULL').run(clock.now());
          const userKept = actor.userId !== null && db.prepare('SELECT 1 FROM users WHERE id = ?').get(actor.userId) !== undefined;
          const deviceKept = actor.deviceId !== null && db.prepare('SELECT 1 FROM devices WHERE id = ?').get(actor.deviceId) !== undefined;
          writeAudit(db, clock, { userId: userKept ? actor.userId : null, deviceId: deviceKept ? actor.deviceId : null }, 'backup.restored', {
            details: { file: pending.inspection.file, madeAt: pending.inspection.madeAt },
          });
        })();
        if (hadImages) await rm(previous, { recursive: true, force: true }).catch(() => undefined);
        this.log(`Restored ${pending.inspection.file}`);
        return pending.inspection;
      } finally {
        this.restoring = false;
        await rm(pending.dir, { recursive: true, force: true }).catch(() => undefined);
      }
    });
  }

  // ---- Helpers ----

  private serial<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private readState(): BackupState {
    try {
      return { ...EMPTY_STATE, ...(JSON.parse(readFileSync(join(this.folder, 'state.json'), 'utf8')) as Partial<BackupState>) };
    } catch {
      return { ...EMPTY_STATE };
    }
  }

  private writeState(change: Partial<BackupState>): void {
    mkdirSync(this.folder, { recursive: true });
    const file = join(this.folder, 'state.json');
    writeFileSync(`${file}.tmp`, JSON.stringify({ ...this.readState(), ...change }, null, 2));
    renameSync(`${file}.tmp`, file);
  }

  private log(message: string): void {
    (this.options.log ?? console.log)(message);
  }
}
