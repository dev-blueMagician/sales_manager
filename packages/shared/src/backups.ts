/** Backups and restore (section 13): what the browser and the server exchange. */
import { z } from 'zod';

/**
 * Why a backup was made: the daily one (FR-B1), one the Admin asked for, the current data saved before a restore
 * (FR-B3), and the data saved before a new version brings the database up to date.
 */
export const BACKUP_KINDS = ['daily', 'manual', 'before-restore', 'before-update'] as const;
export type BackupKind = (typeof BACKUP_KINDS)[number];

export interface BackupFile {
  /** The file's name, such as "SalesManager-2026-11-28-093015-daily.smbak". */
  name: string;
  kind: BackupKind;
  /** When it was made (ISO, UTC). */
  madeAt: string;
  size: number;
}

export interface BackupStatus {
  /** The newest backup in the data folder. */
  last: BackupFile | null;
  /** Set when the last attempt failed (FR-B1: shown on the dashboard). */
  failure: { at: string; message: string } | null;
  /** True when no backup has been made for more than two days. */
  overdue: boolean;
  /** The drive the Admin chose for copies off the main PC (FR-B2), and where it is now if it's plugged in. */
  drive: { label: string; chosenAt: string; root: string | null } | null;
  lastCopy: { at: string; file: string } | null;
  /** True when a drive is chosen and nothing has been copied to it for more than 7 days. */
  copyOverdue: boolean;
  restoring: boolean;
}

export interface BackupsResponse {
  status: BackupStatus;
  /** The backups in the data folder, newest first. */
  files: BackupFile[];
  /** The backups on the chosen drive, when it is plugged in. */
  driveFiles: BackupFile[];
  folder: string;
}

/** A drive the Admin can choose for the copies. */
export interface DriveChoice {
  root: string;
  label: string | null;
  removable: boolean;
  freeBytes: number | null;
  totalBytes: number | null;
}

/** What a backup holds, shown before it is restored. */
export interface BackupInspection {
  token: string;
  file: string;
  madeAt: string | null;
  appVersion: string | null;
  storeName: string | null;
  /** True when the backup comes from an older version, and is brought up to date as it is restored. */
  older: boolean;
  counts: { sales: number; products: number; customers: number; photos: number };
  lastSaleDate: string | null;
}

export const backupInspectSchema = z.object({
  name: z.string().min(1).max(200),
  /** True for a backup on the chosen drive, false for one in the data folder. */
  onDrive: z.boolean().default(false),
});

export const backupRestoreSchema = z.object({
  token: z.string().min(16).max(100),
  password: z.string().min(1).max(200),
});

export const backupDriveSchema = z.object({ root: z.string().min(1).max(260) });

/** The training copy (FR-B5): a separate store with example data, on the next port. */
export interface TrainingStatus {
  made: boolean;
  madeAt: string | null;
  making: boolean;
  running: boolean;
  /** Why it isn't running, such as its port being in use. */
  problem: string | null;
  port: number;
  /** Where to open it: on this PC, and from the clerk's PC. */
  addresses: string[];
  accounts: { admin: { username: string; password: string }; clerk: { username: string; password: string } };
}
