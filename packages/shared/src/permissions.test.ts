import { describe, expect, it } from 'vitest';
import { can, needsApproval, PERMISSIONS, type Permission } from './permissions';

describe('permissions (FR-A3)', () => {
  it('lets the Admin do everything', () => {
    for (const permission of Object.keys(PERMISSIONS) as Permission[]) {
      expect(can('admin', permission)).toBe(true);
      expect(needsApproval('admin', permission)).toBe(false);
    }
  });

  it('lets the User do counter work but not see costs or change settings', () => {
    expect(can('user', 'sales.create')).toBe(true);
    expect(can('user', 'customers.edit')).toBe(true);
    expect(can('user', 'eshops.orders')).toBe(true);
    expect(can('user', 'costs.view')).toBe(false);
    expect(can('user', 'reports.view')).toBe(false);
    expect(can('user', 'users.manage')).toBe(false);
    expect(can('user', 'eshops.settlements')).toBe(false);
  });

  it('needs approval for big discounts, voids and late returns', () => {
    expect(can('user', 'sales.void')).toBe(false);
    expect(needsApproval('user', 'sales.void')).toBe(true);
    expect(needsApproval('user', 'sales.discountOverLimit')).toBe(true);
    expect(needsApproval('user', 'returns.outsidePeriod')).toBe(true);
    expect(needsApproval('user', 'costs.view')).toBe(false);
  });

  it('follows the Admin setting for petty cash expenses', () => {
    expect(can('user', 'expenses.create')).toBe(false);
    expect(can('user', 'expenses.create', { 'expenses.create': true })).toBe(true);
  });
});
