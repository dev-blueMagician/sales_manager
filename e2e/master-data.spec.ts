/**
 * Phase 2 in a real browser: the Admin sets up lists, a currency, an e-shop, a product with sizes, colours and a
 * photo, and a customer; then a clerk sees the product and its prices, but no cost. It sets the store up itself if
 * the foundation test hasn't, so it can also run on its own.
 */
import { expect, test } from '@playwright/test';
import type { StatusResponse } from '@sm/shared';
import { ADMIN, ensureStore, HEADERS, makePng, pick, watchErrors } from './helpers';

const CLERK = { username: 'clerk2', first: 'clerk2-first-1', own: 'clerk2-own-pass' };
/** A small striped PNG; the browser turns it into a JPEG before uploading. */
const PHOTO = makePng(64, 48);

test('the Admin sets up the catalogue, and the clerk sees prices but no costs', async ({ page, browser }) => {
  const errors = watchErrors(page);
  await ensureStore(page.request);
  expect((await page.request.post('/api/auth/sign-in', { headers: HEADERS, data: ADMIN })).ok()).toBe(true);
  const home = ((await (await page.request.get('/api/status')).json()) as StatusResponse).homeCurrency!;

  // ---- Lists: a two-level category and a brand ----
  await page.goto('/settings/lists');
  await page.getByLabel('New top-level category').fill('Women');
  await page.getByRole('button', { name: /^(plus )?Add$/ }).click();
  await page.getByRole('row', { name: /Women/ }).getByRole('button', { name: 'Add subcategory' }).click();
  const subDialog = page.getByRole('dialog');
  await subDialog.getByLabel('Name').fill('Dresses');
  await subDialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: 'Dresses', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Brands' }).click();
  await page.getByLabel('New item').fill('Mango');
  await page.getByRole('button', { name: /^(plus )?Add$/ }).click();
  await expect(page.getByRole('cell', { name: 'Mango' })).toBeVisible();

  // ---- A second currency, with today's rate ----
  const other = home.code === 'USD' ? { code: 'EUR', name: 'Euro' } : { code: 'USD', name: 'US Dollar' };
  await page.goto('/settings/currencies');
  await page.getByRole('button', { name: 'Add currency' }).click();
  const currencyDialog = page.getByRole('dialog');
  await currencyDialog.getByRole('combobox').first().click();
  await page.keyboard.type(other.code);
  await page.keyboard.press('Enter');
  await expect(currencyDialog.getByLabel('Code')).toHaveValue(other.code);
  await currencyDialog.getByRole('button', { name: 'Add' }).click();
  await page.getByRole('row', { name: new RegExp(other.code) }).getByRole('button', { name: 'Rates' }).click();
  await page.getByLabel(`Value of 1 ${other.code} in ${home.code}`).fill('1.0825');
  await page.getByRole('button', { name: 'Save rate' }).click();
  await expect(page.getByRole('row', { name: new RegExp(other.code) }).getByText(`1 ${other.code} = 1.0825 ${home.code}`)).toBeVisible();
  await page.keyboard.press('Escape');

  // ---- An e-shop with an 8% commission ----
  await page.goto('/eshops');
  await page.getByRole('button', { name: 'Add e-shop' }).click();
  const eshopDialog = page.getByRole('dialog');
  await eshopDialog.getByLabel('Name', { exact: true }).fill('Shop A');
  await eshopDialog.getByLabel('Commission', { exact: true }).fill('8');
  await eshopDialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('row', { name: /Shop A/ }).getByText('8%')).toBeVisible();

  // ---- A product in three sizes and two colours ----
  await page.goto('/products');
  await page.getByRole('button', { name: 'Add product' }).click();
  await page.getByLabel('Title').fill('Linen dress');
  await page.getByLabel('Category').click();
  await pick(page, 'Dresses');
  await page.getByLabel('Brand').click();
  await pick(page, 'Mango');
  await page.getByLabel('Cost price').fill('60');
  await page.getByLabel('Selling price').fill('100');
  await page.getByLabel('Compare-at price').fill('120');
  await expect(page.getByText('Margin 40%, markup 66.67%.')).toBeVisible();
  await page.getByLabel('Size scale').click({ force: true });
  await pick(page, 'Letters');
  // antd's checkboxes are controlled, so they can read as unticked for a moment after a click: click, then wait.
  for (const size of ['S', 'M', 'L']) {
    await page.getByLabel(size, { exact: true }).click();
    await expect(page.getByLabel(size, { exact: true })).toBeChecked();
  }
  await page.getByLabel('Colours').click();
  await pick(page, 'Black', { keepOpen: true });
  await pick(page, 'White', { keepOpen: true });
  await page.keyboard.press('Escape');
  await expect(page.getByText('6 variants will be made')).toBeVisible();
  await page.getByRole('button', { name: 'Create product' }).click();
  await expect(page.getByText('6 variants', { exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: /-M-BLK$/ })).toBeVisible();
  await expect(page.getByText(/^200\d{10}$/).first()).toBeVisible();

  // ---- A photo, shrunk in the browser, and the e-shop's commission for it ----
  await page.locator('input[type=file]').setInputFiles({ name: 'dress.png', mimeType: 'image/png', buffer: PHOTO });
  await expect(page.getByText('Main photo')).toBeVisible();
  await expect(page.getByRole('row', { name: /Shop A/ }).getByText('e-shop default')).toBeVisible();
  const productUrl = page.url();

  // ---- A customer, found again by part of the phone number ----
  await page.goto('/customers');
  await page.getByRole('button', { name: 'Add customer' }).click();
  const drawer = page.locator('.ant-drawer');
  await drawer.getByLabel('Name', { exact: true }).fill('Anna Bold');
  await drawer.getByLabel('Phone', { exact: true }).fill('+976 9911-2233');
  await drawer.getByLabel('Height').fill('165');
  await drawer.getByLabel('Weight').fill('54');
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(drawer.getByText('Measurement history')).toBeVisible();
  await drawer.getByRole('button', { name: 'Close' }).click();
  await page.getByLabel('Search by phone or name').fill('112233');
  await expect(page.getByRole('cell', { name: 'Anna Bold' })).toBeVisible();

  // ---- The clerk: prices, no costs, no editing ----
  await page.request.post('/api/users', { headers: HEADERS, data: { username: CLERK.username, displayName: 'Clerk Two', role: 'user', password: CLERK.first } });
  const clerkContext = await browser.newContext();
  const clerk = await clerkContext.newPage();
  const clerkErrors = watchErrors(clerk);
  await clerk.request.post('/api/auth/sign-in', { headers: HEADERS, data: { username: CLERK.username, password: CLERK.first } });
  await clerk.request.post('/api/me/password', { headers: HEADERS, data: { currentPassword: CLERK.first, newPassword: CLERK.own } });
  await clerk.goto('/products');
  await expect(clerk.getByRole('cell', { name: 'Linen dress' })).toBeVisible();
  await expect(clerk.getByRole('button', { name: 'Add product' })).toHaveCount(0);
  await expect(clerk.getByRole('columnheader', { name: 'Cost price' })).toHaveCount(0);
  await clerk.goto(new URL(productUrl).pathname);
  await expect(clerk.getByText('6 variants', { exact: true })).toBeVisible();
  await expect(clerk.getByText(/Cost price|Margin/)).toHaveCount(0);
  await expect(clerk.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await expect(clerk.getByRole('menuitem', { name: 'Suppliers' })).toHaveCount(0);

  await clerkContext.close();
  expect(errors).toEqual([]);
  expect(clerkErrors).toEqual([]);
});
