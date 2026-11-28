import type { StoreSettings } from '@sm/shared';
import type { Db } from '../db/database';

const DEFAULTS = {
  store_name: '',
  idle_lock_minutes: '10',
} as const;

type SettingKey = keyof typeof DEFAULTS;

export function getSetting(db: Db, key: SettingKey): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? DEFAULTS[key];
}

export function setSetting(db: Db, key: SettingKey, value: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value);
}

export function getStoreSettings(db: Db): StoreSettings {
  const minutes = Number(getSetting(db, 'idle_lock_minutes'));
  return {
    storeName: getSetting(db, 'store_name'),
    idleLockMinutes: Number.isInteger(minutes) && minutes >= 1 && minutes <= 60 ? minutes : 10,
  };
}

export function setStoreSettings(db: Db, settings: StoreSettings): void {
  setSetting(db, 'store_name', settings.storeName);
  setSetting(db, 'idle_lock_minutes', String(settings.idleLockMinutes));
}
