/**
 * Phase 1 in a real browser: activation, first run, accounts, PIN, lock, and the clerk's PC registering, signing in
 * and choosing a password. The clerk's PC is played by a second browser that connects through this PC's own network
 * address, so the server sees it as another PC.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { issueLicence, loadVendorPrivateKey } from '@sm/licence';
import type { DevicesResponse, StatusResponse } from '@sm/shared';

const ADMIN = { name: 'Manager', username: 'admin', password: 'e2e-admin-pass' };
const CLERK = { name: 'Clerk', username: 'clerk', first: 'clerk-first-1', own: 'clerk-own-pass-2' };

function mockKey(machineCode: string): string {
  const privateKey = loadVendorPrivateKey(readFileSync('SMKeygen/vendor_private.pem', 'utf8'), 'mock-vendor-passphrase-2026');
  return issueLicence(privateKey, { machineCode, seats: 2, issued: '2026-11-27', expires: null, customer: 'E2E store' });
}

/** Fails the test on any browser error other than the logged 4xx answers the app expects and handles. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource: the server responded with a status of 4\d\d/.test(message.text())) {
      errors.push(message.text());
    }
  });
  return errors;
}

async function signIn(page: Page, username: string, password: string) {
  await page.getByLabel('Username', { exact: true }).fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('the Admin sets up the store and the clerk PC joins', async ({ page, browser }) => {
  const errors = watchErrors(page);

  // ---- Activation (FR-L2) ----
  await page.goto('/');
  await expect(page.getByText('Activate Sales Manager')).toBeVisible();
  const status = (await (await page.request.get('/api/status')).json()) as StatusResponse;
  await page.getByLabel('Licence key').fill('this is not a licence key at all');
  await page.getByRole('button', { name: 'Activate' }).click();
  await expect(page.getByText("This isn't a Sales Manager licence key")).toBeVisible();
  await page.getByLabel('Licence key').fill(mockKey(status.licence.machineCode));
  await page.getByRole('button', { name: 'Activate' }).click();

  // ---- First run (FR-A1) ----
  await expect(page.getByText('Set up Sales Manager')).toBeVisible();
  await page.getByLabel('Store name').fill('E2E Boutique');
  await page.locator('.ant-card').getByRole('combobox').click(); // the language picker is under the card
  await page.keyboard.type('Euro');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Code')).toHaveValue('EUR');
  await page.getByLabel('Your name').fill(ADMIN.name);
  await page.getByLabel('Username').fill(ADMIN.username);
  await page.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await page.getByLabel('Password again').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Set up' }).click();
  await expect(page.getByText(`Welcome, ${ADMIN.name}`)).toBeVisible();
  await expect(page.getByText('Getting started')).toBeVisible();

  // ---- The clerk's account (FR-A2) ----
  await page.goto('/settings/users');
  await page.getByRole('button', { name: 'Add account' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill(CLERK.name);
  await dialog.getByLabel('Username').fill(CLERK.username);
  await dialog.getByLabel('First password').fill(CLERK.first);
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('row', { name: /clerk/ }).getByText('Must choose a password')).toBeVisible();

  // ---- The Admin PIN (FR-A4) ----
  await page.goto('/account');
  const pinCard = page.locator('.ant-card').filter({ hasText: 'Admin PIN' });
  await pinCard.getByLabel('New PIN').fill('2468');
  await pinCard.getByLabel('Your password').fill(ADMIN.password);
  await pinCard.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Your PIN has been set.')).toBeVisible();

  // ---- Lock and unlock (FR-A6) ----
  await page.getByRole('button', { name: 'Lock (Ctrl+L)' }).click();
  const lock = page.locator('.lock-overlay');
  await expect(lock.getByText('Locked')).toBeVisible();
  await lock.getByLabel('Password', { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.locator('.lock-overlay')).toHaveCount(0);

  // ---- The clerk's PC (FR-L4) ----
  const devices = (await (await page.request.get('/api/devices')).json()) as DevicesResponse;
  const lanAddress = devices.addresses.find((address) => /^http:\/\/(10|172|192)\.\d+\.\d+\.\d+:/.test(address));
  test.skip(!lanAddress, 'This PC has no store-network address to act as the clerk PC from.');

  const counterContext = await browser.newContext({ baseURL: lanAddress });
  const counter = await counterContext.newPage();
  const counterErrors = watchErrors(counter);
  await counter.goto('/');
  await signIn(counter, CLERK.username, CLERK.first);
  await expect(counter.getByText('This device is not registered')).toBeVisible();

  await signIn(counter, ADMIN.username, ADMIN.password);
  await expect(counter.getByText('Register this device')).toBeVisible();
  await counter.getByRole('button', { name: 'Register' }).click();
  await expect(counter.getByText('Device: Counter PC')).toBeVisible();
  await counter.getByRole('button', { name: 'Sign out' }).click();

  await signIn(counter, CLERK.username, CLERK.first);
  await expect(counter.getByText('Choose your own password')).toBeVisible();
  await counter.getByLabel('Current password').fill(CLERK.first);
  await counter.getByLabel('New password', { exact: true }).fill(CLERK.own);
  await counter.getByLabel('New password again').fill(CLERK.own);
  await counter.getByRole('button', { name: 'Change password' }).click();
  await expect(counter.getByText(`Welcome, ${CLERK.name}`)).toBeVisible();
  await expect(counter.getByText('User', { exact: true })).toBeVisible();
  await expect(counter.getByRole('menuitem', { name: 'Settings' })).toHaveCount(0);

  // ---- Back on the main PC: both seats in use, and the getting-started list is done ----
  await page.goto('/settings/devices');
  await expect(page.getByText('Seats in use: 2 of 2')).toBeVisible();
  await expect(page.getByRole('cell', { name: /Counter PC/ })).toBeVisible();
  await page.goto('/');
  await expect(page.getByText('Getting started')).toHaveCount(0);

  await counterContext.close();
  expect(errors).toEqual([]);
  expect(counterErrors).toEqual([]);
});
