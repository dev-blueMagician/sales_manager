/**
 * The screenshots in docs/guides/images, taken from the training copy (FR-B5), so they show realistic example
 * data. Skipped in the normal run; to take them again:
 *
 *   npm run build; SM_GUIDE_SCREENS=1 npx playwright test e2e/foundation.spec.ts e2e/guide-screens.spec.ts
 *
 * The pictures are 1366 × 768, the smallest screen the app is made for (NFR-1).
 */
import { mkdirSync } from 'node:fs';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { ProductListResponse, TrainingStatus } from '@sm/shared';
import { E2E_PORT } from '../playwright.config';
import { HEADERS, signInAdmin } from './helpers';

const IMAGES = join(process.cwd(), 'docs', 'guides', 'images');
const VIEWPORT = { width: 1366, height: 768 };

/** What the pictures show in place of this PC's own name, addresses and data folder: what a store would see. */
const SHOWN_AS: Array<[string, string]> = [
  [join(process.cwd(), '.data-e2e'), 'C:\\ProgramData\\SalesManager'],
  [hostname(), 'ADMIN-PC'],
  ...Object.values(networkInterfaces())
    .flat()
    .filter((net) => net !== undefined && net.family === 'IPv4' && !net.internal)
    .map((net): [string, string] => [net!.address, '192.168.1.10']),
];

test.skip(process.env.SM_GUIDE_SCREENS !== '1', 'Takes the guides\' screenshots only when asked to.');

async function shot(page: Page, name: string) {
  await page.addStyleTag({ content: '.training-banner { display: none !important; } .ant-message { display: none !important; }' });
  await page.evaluate((pairs) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      let text = node.nodeValue ?? '';
      for (const [from, to] of pairs) text = text.split(from).join(to);
      if (text !== node.nodeValue) node.nodeValue = text;
    }
  }, SHOWN_AS);
  // The live updates keep a connection open, so the network is never idle: wait for the loading spinners instead.
  await expect(page.locator('.ant-spin-spinning, .ant-skeleton, .ant-card-loading-content')).toHaveCount(0, { timeout: 20_000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(IMAGES, `${name}.png`) });
}

async function signIn(page: Page, account: { username: string; password: string }) {
  await page.goto('/');
  await page.getByLabel('Username').fill(account.username);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
}

async function scan(page: Page, code: string) {
  const box = page.getByLabel('Scan a barcode, or type a code, title or SKU (F2)');
  await box.fill(code);
  await box.press('Enter');
  // The box empties once the item is on the sale; a scan typed before then would be lost.
  await expect(box).toHaveValue('');
}

test('screenshots for the guides', async ({ page, browser }) => {
  test.setTimeout(400_000);
  mkdirSync(IMAGES, { recursive: true });
  await page.setViewportSize(VIEWPORT);
  await signInAdmin(page);

  // ---- The real store's own pages: backups and the training copy ----
  await page.request.post('/api/backups', { headers: HEADERS });
  const made = await page.request.post('/api/training', { headers: HEADERS, timeout: 300_000 });
  expect(made.ok(), await made.text()).toBe(true);
  const training = (await made.json()) as TrainingStatus;
  await page.goto('/settings/backups');
  await shot(page, 'admin-backups');
  await page.goto('/settings/training');
  await shot(page, 'admin-training');

  // ---- The training copy, named like a real store for the pictures ----
  const trainingUrl = `http://127.0.0.1:${E2E_PORT + 1}`;
  const admin = await (await browser.newContext({ baseURL: trainingUrl, viewport: VIEWPORT })).newPage();
  await signIn(admin, training.accounts.admin);
  await admin.request.put('/api/settings/store', { headers: HEADERS, data: { storeName: 'Boutique', idleLockMinutes: 60 } });
  await admin.goto('/');
  await shot(admin, 'admin-dashboard');
  await admin.goto('/products');
  await shot(admin, 'admin-products');
  const products = ((await (await admin.request.get('/api/products?search=Linen%20dress')).json()) as ProductListResponse).products;
  await admin.goto(`/products/${products[0]!.id}`);
  await shot(admin, 'admin-product');
  await admin.goto('/purchases');
  await shot(admin, 'admin-purchases');
  await admin.goto('/stock');
  await shot(admin, 'admin-stock');
  await admin.goto('/consignment/consignors');
  await admin.getByRole('row', { name: /Saran B\./ }).click();
  await shot(admin, 'admin-consignor');
  await admin.goto('/eshop-accounts');
  await admin.getByRole('row', { name: /ShopOnline/ }).click();
  await shot(admin, 'admin-eshop');
  await admin.goto('/eshop-goods');
  await expect(admin.getByRole('heading', { name: /ShopOnline/ })).toBeVisible();
  await shot(admin, 'admin-eshop-goods');
  await admin.goto('/reports');
  await shot(admin, 'admin-reports');
  await admin.goto('/reports/sales');
  await shot(admin, 'admin-report-sales');
  await admin.goto('/settings/devices');
  await shot(admin, 'admin-devices');
  await admin.goto('/settings/users');
  await shot(admin, 'admin-users');
  await admin.goto('/day-close');
  await shot(admin, 'admin-day-close');

  // ---- The clerk ----
  const clerk = await (await browser.newContext({ baseURL: trainingUrl, viewport: VIEWPORT })).newPage();
  await clerk.goto('/');
  await shot(clerk, 'clerk-sign-in');
  await signIn(clerk, training.accounts.clerk);
  await shot(clerk, 'clerk-home');
  const dress = (await (await clerk.request.get(`/api/products/${products[0]!.id}`)).json()) as { variants: Array<{ barcode: string; sizeName: string; onHand: number }> };
  const tees = ((await (await clerk.request.get('/api/products?search=Basic%20T-shirt')).json()) as ProductListResponse).products;
  const tee = (await (await clerk.request.get(`/api/products/${tees[0]!.id}`)).json()) as { variants: Array<{ barcode: string; sizeName: string; onHand: number }> };
  const inStock = (variants: Array<{ barcode: string; sizeName: string; onHand: number }>) => variants.find((v) => v.sizeName === 'M' && v.onHand > 0) ?? variants.find((v) => v.onHand > 0)!;

  // A sale: two items, the customer's height and weight, paid in cash.
  await clerk.goto('/sale');
  await scan(clerk, inStock(dress.variants).barcode);
  await scan(clerk, inStock(tee.variants).barcode);
  await clerk.getByLabel('Height', { exact: true }).fill('165');
  await clerk.getByLabel('Weight', { exact: true }).fill('58');
  await expect(clerk.getByText('2 items', { exact: true })).toBeVisible();
  await shot(clerk, 'clerk-sale');
  await clerk.getByRole('button', { name: 'Rest in cash' }).click();
  await shot(clerk, 'clerk-sale-payment');
  await clerk.getByRole('button', { name: 'Complete sale (F9)' }).click();
  await expect(clerk.getByText(/Sale S-\d{4}-\d{6} saved/)).toBeVisible();
  await shot(clerk, 'clerk-sale-done');
  const saleNumber = (await clerk.getByText(/Sale S-\d{4}-\d{6} saved/).textContent())!.match(/S-\d{4}-\d{6}/)![0];
  await clerk.getByRole('button', { name: 'Next sale' }).click();

  // A delivery, paid on delivery.
  await scan(clerk, inStock(tee.variants).barcode);
  await clerk.getByLabel('Height', { exact: true }).fill('160');
  await clerk.getByLabel('Weight', { exact: true }).fill('52');
  await clerk.getByText('Delivery', { exact: true }).click();
  await clerk.getByLabel('Delivery address').fill('Peace Avenue 12, flat 4');
  await clerk.getByLabel('Phone for the courier').fill('9911 2233');
  await shot(clerk, 'clerk-delivery');
  await clerk.goto('/deliveries');
  await shot(clerk, 'clerk-deliveries');

  // A return.
  await clerk.goto('/returns');
  await clerk.getByLabel('Sale number, phone or barcode').fill(saleNumber);
  await clerk.getByLabel('Sale number, phone or barcode').press('Enter');
  await clerk.getByLabel(/^Coming back of/).first().fill('1');
  await shot(clerk, 'clerk-return');

  await clerk.goto('/day-close');
  await shot(clerk, 'clerk-day-close');
});
