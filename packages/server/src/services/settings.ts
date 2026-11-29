import { PERMISSIONS, type SalesSettings, type StoreSettings, type UserPermissionSettings } from '@sm/shared';
import type { Db } from '../db/database';

const DEFAULTS = {
  store_name: '',
  idle_lock_minutes: '10',
  store_address: '',
  store_phone: '',
  receipt_footer: 'Thank you!',
  return_policy: 'Goods can be returned within 14 days with the receipt.',
  receipt_paper: '80mm',
  discount_limit_bp: '1000',
  return_period_days: '14',
  cash_difference_limit: '1000',
  consignment_age_days: '90',
  user_permissions: '{}',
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

const whole = (text: string, fallback: number, max: number) => {
  const value = Number(text);
  return Number.isInteger(value) && value >= 0 && value <= max ? value : fallback;
};

/** Limits for Users, and what the receipt says (section 12). */
export function getSalesSettings(db: Db): SalesSettings {
  const text = (key: SettingKey) => getSetting(db, key) || null;
  return {
    storeAddress: text('store_address'),
    storePhone: text('store_phone'),
    receiptFooter: text('receipt_footer'),
    returnPolicy: text('return_policy'),
    receiptPaper: getSetting(db, 'receipt_paper') === 'a4' ? 'a4' : '80mm',
    discountLimitBasisPoints: whole(getSetting(db, 'discount_limit_bp'), 1000, 10_000),
    returnPeriodDays: whole(getSetting(db, 'return_period_days'), 14, 365),
    cashDifferenceLimit: whole(getSetting(db, 'cash_difference_limit'), 1000, Number.MAX_SAFE_INTEGER),
    consignmentAgeDays: whole(getSetting(db, 'consignment_age_days'), 90, 3650) || 90,
  };
}

export function setSalesSettings(db: Db, settings: SalesSettings): void {
  setSetting(db, 'store_address', settings.storeAddress ?? '');
  setSetting(db, 'store_phone', settings.storePhone ?? '');
  setSetting(db, 'receipt_footer', settings.receiptFooter ?? '');
  setSetting(db, 'return_policy', settings.returnPolicy ?? '');
  setSetting(db, 'receipt_paper', settings.receiptPaper);
  setSetting(db, 'discount_limit_bp', String(settings.discountLimitBasisPoints));
  setSetting(db, 'return_period_days', String(settings.returnPeriodDays));
  setSetting(db, 'cash_difference_limit', String(settings.cashDifferenceLimit));
  setSetting(db, 'consignment_age_days', String(settings.consignmentAgeDays));
}

/** What the Admin has allowed Users to do (FR-A3): only the permissions whose rule is `setting` count. */
export function getUserPermissions(db: Db): UserPermissionSettings {
  let stored: Record<string, unknown> = {};
  try {
    stored = JSON.parse(getSetting(db, 'user_permissions')) as Record<string, unknown>;
  } catch {
    stored = {};
  }
  const allowed: UserPermissionSettings = {};
  for (const [permission, rule] of Object.entries(PERMISSIONS)) {
    if (rule === 'setting' && stored[permission] === true) allowed[permission as keyof typeof PERMISSIONS] = true;
  }
  return allowed;
}

export function setUserPermissions(db: Db, permissions: UserPermissionSettings): void {
  setSetting(db, 'user_permissions', JSON.stringify(permissions));
}
