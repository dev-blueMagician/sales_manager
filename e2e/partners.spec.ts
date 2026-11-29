/**
 * Phase 5 in a real browser: a consignor's goods are received, sold with a discount and paid out; a damaged one is
 * given back. The clerk enters an e-shop order, and the Admin records the e-shop's payment, less bank charges.
 */
import { expect, test, type Page } from '@playwright/test';
import type { ProductDetail, SaleDetail, StatusResponse } from '@sm/shared';
import { HEADERS, pick, signInAdmin, watchErrors } from './helpers';

const CLERK = { username: 'counter5', first: 'counter5-first', own: 'counter5-own-pass' };

async function scan(page: Page, code: string, label = 'Scan a barcode, or type a code, title or SKU (F2)') {
  const box = page.getByLabel(label);
  await box.fill(code);
  await box.press('Enter');
}

test('consignment and e-shop orders', async ({ page, browser }) => {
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
  const money = (amount: string) => `${home.symbol} ${amount}`;
  const today = new Date().toLocaleDateString('sv');

  // ---- The consignor, two of her products, our own top, an e-shop, the clerk ----
  const saran = await post('/api/suppliers', { name: 'Saran P5', currencyCode: home.code, sellsToUs: false, consignsToUs: true, payoutRule: { kind: 'consignor_percent', value: 6_000 } });
  const silk = await post('/api/products', { title: 'Silk dress P5', sellingPrice: 100_000, ownerSupplierId: saran.id });
  const scarf = await post('/api/products', { title: 'Silk scarf P5', sellingPrice: 20_000, ownerSupplierId: saran.id });
  const silkDress = (await (await page.request.get(`/api/products/${silk.id}`)).json()) as ProductDetail;
  const silkScarf = (await (await page.request.get(`/api/products/${scarf.id}`)).json()) as ProductDetail;
  const top = await post('/api/products', { title: 'Linen top P5', sellingPrice: 10_000, costPrice: 4_000 });
  const linenTop = (await (await page.request.get(`/api/products/${top.id}`)).json()) as ProductDetail;
  const locations = (await (await page.request.get('/api/locations')).json()) as Array<{ id: number; kind: string }>;
  await post('/api/stock/adjustments', { date: today, locationId: locations.find((l) => l.kind === 'store')!.id, lines: [{ variantId: linenTop.variants[0]!.id, quantity: 5, unitCost: 4_000 }] });
  await post('/api/eshops', { name: 'ShopP5', currencyCode: home.code, commission: { kind: 'percent', value: 800 } });
  await post('/api/users', { username: CLERK.username, displayName: 'Counter Five', role: 'user', password: CLERK.first });

  // ---- 1. Saran's goods come in: her dress at 70%, with a minimum price, and a scarf at her usual 60% ----
  await page.goto('/consignment/receipts/new');
  await page.getByRole('combobox', { name: 'Consignor' }).click();
  await pick(page, 'Saran P5');
  await expect(page.getByText('Their usual rule: Consignor gets 60% of the price.', { exact: false })).toBeVisible();
  await scan(page, silkDress.variants[0]!.barcode!, 'Scan a barcode, or type a code, title or SKU');
  await scan(page, silkScarf.variants[0]!.barcode!, 'Scan a barcode, or type a code, title or SKU');
  await scan(page, silkDress.variants[0]!.barcode!, 'Scan a barcode, or type a code, title or SKU');
  const dressRow = page.getByRole('row', { name: /Silk dress P5/ });
  await expect(dressRow.getByLabel('Quantity')).toHaveValue('2');
  await dressRow.getByLabel('Payout', { exact: true }).fill('70');
  await dressRow.getByLabel('Minimum price').fill('800');
  await page.getByRole('button', { name: 'Receive the goods' }).click();
  await expect(page.getByText('Goods received.')).toBeVisible();
  await expect(page.getByRole('heading', { name: /CI-\d{4}-\d{6} · Saran P5/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Silk dress P5 2 .*Consignor gets 70% of the price/ })).toBeVisible();

  // ---- 2. The Admin sells the dress with 10% off: Saran gets 70% of 900.00 ----
  await page.goto('/sale');
  await scan(page, silkDress.variants[0]!.barcode!);
  await expect(page.locator('.ant-tag').filter({ hasText: 'Saran P5' })).toBeVisible();
  await page.getByLabel('Height', { exact: true }).fill('168');
  await page.getByLabel('Weight', { exact: true }).fill('58');
  await page.getByLabel('Discount', { exact: true }).fill('10%');
  await expect(page.getByText(`Consignor gets ${money('630.00')}`)).toBeVisible();
  await page.getByRole('button', { name: 'Rest in cash' }).click();
  await page.getByRole('button', { name: 'Complete sale (F9)' }).click();
  await expect(page.getByText(/Sale S-\d{4}-\d{6} saved/)).toBeVisible();
  await page.getByRole('button', { name: 'Next sale' }).click();

  // ---- 3. Saran is paid what she is owed ----
  await page.goto('/consignment/consignors');
  await page.getByRole('row', { name: /Saran P5/ }).click();
  await expect(page.getByRole('row', { name: /Sold S-\d{4}-\d{6} 1 × Silk dress P5/ })).toBeVisible();
  await page.getByRole('button', { name: `Pay ${money('630.00')}` }).click();
  const payDialog = page.getByRole('dialog', { name: 'Pay Saran P5' });
  await payDialog.getByLabel('Reference').fill('Cash, signed for');
  await payDialog.getByRole('button', { name: `Pay ${money('630.00')}` }).click();
  await expect(page.getByText('Paid.', { exact: true })).toBeVisible();
  await expect(page.getByRole('row', { name: /CP-\d{4}-\d{6}.*Cash, signed for/ })).toBeVisible();
  await expect(page.getByText('Nothing is owed.')).toBeVisible();

  // ---- 4. The scarf is torn: the Admin gives it back to Saran ----
  const report = await post('/api/damage-reports', { variantId: silkScarf.variants[0]!.id, quantity: 1, reasonId: 1 });
  await page.goto('/stock/damaged');
  await page.getByRole('row', { name: /Silk scarf P5/ }).click();
  const drawer = page.locator('.ant-drawer');
  await expect(drawer.getByText('Saran P5')).toBeVisible();
  await expect(drawer.getByText('Write off: it leaves stock as a loss')).toHaveCount(0);
  await expect(drawer.getByRole('radio', { name: 'Give it back to the consignor' })).toBeChecked();
  await drawer.getByRole('button', { name: 'Save decision' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  const given = (await (await page.request.get(`/api/damage-reports/${report.id}`)).json()) as { status: string };
  expect(given.status).toBe('returned');

  // ---- 5. The clerk enters an e-shop order: no payment is taken ----
  const clerkContext = await browser.newContext();
  const clerk = await clerkContext.newPage();
  const clerkErrors = watchErrors(clerk);
  await clerk.request.post('/api/auth/sign-in', { headers: HEADERS, data: { username: CLERK.username, password: CLERK.first } });
  await clerk.request.post('/api/me/password', { headers: HEADERS, data: { currentPassword: CLERK.first, newPassword: CLERK.own } });
  await clerk.goto('/sale');
  await scan(clerk, linenTop.variants[0]!.barcode!);
  await clerk.getByLabel('Height', { exact: true }).fill('160');
  await clerk.getByLabel('Weight', { exact: true }).fill('52');
  await clerk.getByText('E-shop', { exact: true }).click();
  await clerk.getByRole('combobox', { name: 'E-shop' }).click();
  await pick(clerk, 'ShopP5');
  await clerk.getByLabel('Order number').fill('P5-1001');
  await clerk.getByLabel('Delivery address').fill('Peace Avenue 5');
  await clerk.getByLabel('Phone for the courier').fill('9911 5555');
  await expect(clerk.getByText("ShopP5 took the customer's money: nothing is paid here.")).toBeVisible();
  await expect(clerk.getByRole('button', { name: 'Rest in cash' })).toHaveCount(0);
  await clerk.getByRole('button', { name: 'Complete sale (F9)' }).click();
  await expect(clerk.locator('.receipt-preview').getByText('Paid to ShopP5 P5-1001')).toBeVisible();
  const saleNumber = (await clerk.getByText(/Sale S-\d{4}-\d{6} saved/).textContent())!.match(/S-\d{4}-\d{6}/)![0];
  await clerk.getByRole('button', { name: 'Next sale' }).click();
  await clerkContext.close();

  // ---- 6. ShopP5 pays 91.00 for its 92.00: 1.00 went in bank charges ----
  await page.goto('/eshop-accounts');
  await page.getByRole('row', { name: /ShopP5/ }).click();
  const openOrders = page.locator('.ant-card').filter({ hasText: 'Orders not yet paid' });
  await expect(openOrders.getByRole('row', { name: new RegExp(`${saleNumber} · P5-1001`) })).toBeVisible();
  const sold = (await (await page.request.get(`/api/sales/find?q=${saleNumber}`)).json()) as SaleDetail[];
  const order = (await (await page.request.get(`/api/sales/${sold[0]!.id}`)).json()) as SaleDetail;
  expect(order).toMatchObject({ eshopCommission: 800, eshopDue: 9_200 });
  await page.getByRole('button', { name: 'Record a payment' }).click();
  const settle = page.getByRole('dialog', { name: 'Payment from ShopP5' });
  await settle.getByLabel('Amount received').fill('91');
  await settle.getByLabel('Written off').fill('1');
  await settle.getByLabel('Why').fill('Bank charges');
  await expect(settle.getByText('This settles everything it owes.')).toBeVisible();
  await settle.getByRole('button', { name: 'Record a payment' }).click();
  await expect(page.getByText('Payment recorded.')).toBeVisible();
  await expect(page.getByText('Every order is paid.')).toBeVisible();
  await expect(page.locator('.printable').getByRole('row', { name: /Written off .*Bank charges/ })).toBeVisible();
  // The statement downloads as an Excel workbook.
  const download = page.waitForEvent('download');
  await page.locator('.printable').getByRole('button', { name: 'Excel' }).click();
  expect((await download).suggestedFilename()).toMatch(/^ShopP5 .*\.xlsx$/);

  expect(errors).toEqual([]);
  expect(clerkErrors).toEqual([]);
});
