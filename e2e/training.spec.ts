/**
 * Phase 7 in a real browser: the Admin makes the training copy (FR-B5), and the clerk signs in to it on its own port,
 * where every page says it is the training copy.
 */
import { expect, test } from '@playwright/test';
import type { TrainingStatus } from '@sm/shared';
import { E2E_PORT } from '../playwright.config';
import { signInAdmin, watchErrors } from './helpers';

test('the training copy', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const errors = watchErrors(page);
  await signInAdmin(page);
  await page.goto('/settings/training');
  await page.getByRole('button', { name: 'experiment Make the training copy' }).click();
  await expect(page.getByText('Making the example data', { exact: false })).toBeVisible();
  await expect(page.getByText('The training copy is ready.')).toBeVisible({ timeout: 180_000 });
  const status = (await (await page.request.get('/api/training')).json()) as TrainingStatus;
  expect(status).toMatchObject({ made: true, running: true, port: E2E_PORT + 1 });
  await expect(page.getByText(`http://localhost:${E2E_PORT + 1}`)).toBeVisible();

  // The clerk, on the training copy: the banner on every page, and months of example sales.
  const context = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT + 1}` });
  const clerk = await context.newPage();
  const clerkErrors = watchErrors(clerk);
  await clerk.goto('/');
  const banner = 'Training copy: example data. Nothing done here is real or touches the store\'s data.';
  await expect(clerk.getByText(banner)).toBeVisible();
  // A browser on the main PC (as this one is) is registered by itself; the clerk signs in.
  await clerk.getByLabel('Username').fill(status.accounts.clerk.username);
  await clerk.getByLabel('Password').fill(status.accounts.clerk.password);
  await clerk.getByRole('button', { name: 'Sign in' }).click();
  await expect(clerk.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
  await expect(clerk.getByText(banner)).toBeVisible();
  // A User sees only their own sales; the example catalogue is there to sell from.
  await clerk.goto('/products');
  await expect(clerk.getByRole('row', { name: /Linen dress/ })).toBeVisible();
  await context.close();

  // The real store has none of it.
  expect(((await (await page.request.get('/api/status')).json()) as { training: boolean }).training).toBe(false);
  await expect(page.getByText(banner)).toHaveCount(0);
  expect(errors).toEqual([]);
  expect(clerkErrors).toEqual([]);
});
