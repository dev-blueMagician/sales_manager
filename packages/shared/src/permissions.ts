/**
 * Roles and what each may do (FR-A3). The server checks these on every request; the browser uses the same table only
 * to decide what to show.
 */

export const ROLES = ['admin', 'user'] as const;
export type Role = (typeof ROLES)[number];

/**
 * - `both`: Admin and User
 * - `admin`: Admin only
 * - `approval`: Admin, or a User with the Admin's approval (FR-A4)
 * - `setting`: Admin, or a User if the Admin has switched it on in Settings
 */
type Rule = 'both' | 'admin' | 'approval' | 'setting';

export const PERMISSIONS = {
  'sales.create': 'both',
  'sales.discountOverLimit': 'approval',
  'sales.void': 'approval',
  'sales.oversell': 'approval',
  'sales.viewAll': 'admin',
  'approvals.decide': 'admin',
  'returns.create': 'both',
  'returns.outsidePeriod': 'approval',
  'customers.edit': 'both',
  'customers.erase': 'admin',
  'damaged.report': 'both',
  'damaged.decide': 'admin',
  'stock.adjust': 'admin',
  'deliveries.manage': 'both',
  'dayClose.do': 'both',
  'products.view': 'both',
  'eshops.orders': 'both',
  'costs.view': 'admin',
  'reports.view': 'admin',
  'products.edit': 'admin',
  'suppliers.manage': 'admin',
  'purchases.manage': 'admin',
  'eshops.manage': 'admin',
  'eshops.settlements': 'admin',
  'couriers.manage': 'admin',
  'consignment.manage': 'admin',
  'expenses.create': 'setting',
  'money.manage': 'admin',
  'settings.manage': 'admin',
  'users.manage': 'admin',
  'devices.manage': 'admin',
  'backup.manage': 'admin',
  'audit.view': 'admin',
} as const satisfies Record<string, Rule>;

export type Permission = keyof typeof PERMISSIONS;

/** The `setting` permissions the Admin has switched on for Users. */
export type UserPermissionSettings = Partial<Record<Permission, boolean>>;

/** True if `role` may do `permission` without anyone's approval. */
export function can(role: Role, permission: Permission, settings: UserPermissionSettings = {}): boolean {
  if (role === 'admin') return true;
  const rule: Rule = PERMISSIONS[permission];
  if (rule === 'both') return true;
  if (rule === 'setting') return settings[permission] === true;
  return false;
}

/** True if a User may do `permission` once the Admin approves it. */
export function needsApproval(role: Role, permission: Permission): boolean {
  return role === 'user' && PERMISSIONS[permission] === 'approval';
}
