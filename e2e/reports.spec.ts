/**
 * Phase 6 in a real browser: the Admin records an expense and takes cash to the bank, reads the dashboard and the
 * reports as tables and charts, and exports them; the clerk records a cash expense once the Admin allows it.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { MoneyAccountSummary, ProductDetail, StatusResponse } from '@sm/shared';
import { HEADERS, pick, signInAdmin, watchErrors } from './helpers';

const CLERK = { username: 'counter6', first: 'counter6-first', own: 'counter6-own-pass' };

test('money and reports', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page);
  await signInAdmin(page);
  const post = async (url: string, data: unknown) => {
    const response = await page.request.post(url, { headers: HEADERS, data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: number };
  };
  const status = (await (await page.request.get('/api/status')).json()) as StatusResponse;
  const home = status.homeCurrency!;
  const today = new Date().toLocaleDateString('sv');
  const accounts = (await (await page.request.get('/api/money-accounts')).json()) as MoneyAccountSummary[];
  const drawer = accounts.find((a) => a.kind === 'cash' && a.currencyCode === home.code)!;
  const bank = accounts.find((a) => a.kind === 'bank' && a.currencyCode === home.code)!;

  // A sale today, so the reports have something to show; and cash in the drawer.
  const top = await post('/api/products', { title: 'Report top P6', sellingPrice: 30_000, costPrice: 12_000 });
  const product = (await (await page.request.get(`/api/products/${top.id}`)).json()) as ProductDetail;
  const locations = (await (await page.request.get('/api/locations')).json()) as Array<{ id: number; kind: string }>;
  await post('/api/stock/adjustments', { date: today, locationId: locations.find((l) => l.kind === 'store')!.id, lines: [{ variantId: product.variants[0]!.id, quantity: 5, unitCost: 12_000 }] });
  const methods = (await (await page.request.get('/api/payment-methods')).json()) as Array<{ id: number; type: string }>;
  await post('/api/sales', { heightCm: 170, weightKg: 60, lines: [{ variantId: product.variants[0]!.id, quantity: 2 }], payments: [{ methodId: methods.find((m) => m.type === 'cash')!.id, currencyCode: home.code, amount: 60_000 }] });
  await post('/api/users', { username: CLERK.username, displayName: 'Counter Six', role: 'user', password: CLERK.first });

  // ---- 1. An expense, paid from the drawer ----
  await page.goto('/money/expenses');
  await page.getByRole('button', { name: 'Add an expense' }).click();
  const dialog = page.getByRole('dialog', { name: 'An expense' });
  await dialog.getByRole('combobox', { name: 'Category' }).click();
  await pick(page, 'Rent');
  await dialog.getByLabel('What for').fill('December rent P6');
  await dialog.getByLabel('Amount').fill('120');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('row', { name: /December rent P6/ })).toBeVisible();

  // ---- 2. Cash taken to the bank ----
  await page.goto('/money/movements');
  await page.getByRole('button', { name: 'Move money' }).click();
  const move = page.getByRole('dialog', { name: 'Move money' });
  await move.getByRole('combobox', { name: 'From' }).click();
  await pick(page, `${drawer.name} · ${home.code}`);
  await move.getByLabel('Amount').fill('50');
  await move.getByRole('combobox', { name: 'Into' }).click();
  await pick(page, `${bank.name} · ${home.code}`);
  await move.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('row', { name: /TR-\d{4}-\d{6}.*Transfer/ }).first()).toBeVisible();
  await page.goto('/money/accounts');
  await page.getByRole('row', { name: new RegExp(drawer.name) }).click();
  await expect(page.locator('.ant-drawer').getByRole('row', { name: /Transfer out/ }).first()).toBeVisible();
  await page.keyboard.press('Escape');

  // ---- 3. The dashboard ----
  await page.goto('/');
  await expect(page.getByText('Sales today')).toBeVisible();
  await expect(page.getByText('The last 30 days')).toBeVisible();
  await expect(page.locator('.chart svg').first()).toBeVisible();

  // ---- 4. The sales report as a table and a chart, and its exports ----
  await page.goto('/reports');
  await page.getByRole('link', { name: 'Sales', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sales' })).toBeVisible();
  await page.getByText('This year', { exact: true }).click();
  const byPeriod = page.locator('.ant-card').filter({ hasText: 'By period' });
  await expect(byPeriod.getByRole('row').filter({ hasText: 'Total' })).toBeVisible();
  await byPeriod.getByText('Chart', { exact: true }).click();
  await expect(byPeriod.locator('svg rect').first()).toBeVisible();
  const excel = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Excel' }).click();
  const workbook = await excel;
  expect(workbook.suggestedFilename()).toMatch(/^Sales .*\.xlsx$/);
  expect(readFileSync((await workbook.path())!).subarray(0, 2).toString()).toBe('PK');
  const csv = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSV' }).click();
  const text = readFileSync((await (await csv).path())!, 'utf8');
  expect(text).toContain('Period,Sales,Items,Gross sales');

  // ---- 5. The profit report: the statement, compared with the month before ----
  await page.goto('/reports/profit');
  await page.getByRole('combobox', { name: 'Compare' }).click({ force: true });
  await pick(page, 'With the period before');
  const statement = page.locator('.ant-card').filter({ hasText: 'Profit statement' });
  await expect(statement.getByRole('row', { name: /Net profit/ })).toBeVisible();
  await expect(statement.getByRole('columnheader', { name: 'Compared with' })).toBeVisible();

  // ---- 6. The clerk may record a cash expense once the Admin allows it ----
  const clerkContext = await browser.newContext();
  const clerk = await clerkContext.newPage();
  const clerkErrors = watchErrors(clerk);
  await clerk.request.post('/api/auth/sign-in', { headers: HEADERS, data: { username: CLERK.username, password: CLERK.first } });
  await clerk.request.post('/api/me/password', { headers: HEADERS, data: { currentPassword: CLERK.first, newPassword: CLERK.own } });
  await clerk.goto('/');
  await expect(clerk.getByRole('menuitem', { name: /Expenses/ })).toHaveCount(0);
  await page.goto('/settings/selling');
  await page.getByRole('switch', { name: 'Pay small expenses from the cash drawer' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await clerk.reload();
  await clerk.getByRole('menuitem', { name: /Expenses/ }).click();
  await clerk.getByRole('button', { name: 'Add an expense' }).click();
  const clerkDialog = clerk.getByRole('dialog', { name: 'An expense' });
  await expect(clerkDialog.getByText('Paid from the cash drawer.')).toBeVisible();
  await clerkDialog.getByRole('combobox', { name: 'Category' }).click();
  await pick(clerk, 'Rent');
  await clerkDialog.getByLabel('What for').fill('Tape P6');
  await clerkDialog.getByLabel('Amount').fill('3.50');
  await clerkDialog.getByRole('button', { name: 'Save' }).click();
  await expect(clerk.getByRole('row', { name: /Tape P6/ })).toBeVisible();
  await clerkContext.close();

  expect(errors).toEqual([]);
  expect(clerkErrors).toEqual([]);
});
