/**
 * Phase 3 in a real browser: opening stock, a purchase partly paid from two accounts, paying the rest, damaged goods written off, a
 * stock count with a scanned item, and goods returned to the supplier.
 */
import { expect, test } from '@playwright/test';
import type { ProductDetail, SizeScale } from '@sm/shared';
import { HEADERS, pick, signInAdmin, watchErrors } from './helpers';

test('the Admin buys on credit, pays, counts stock and returns goods', async ({ page }) => {
  const errors = watchErrors(page);
  await signInAdmin(page);

  // A supplier and a product in two sizes, made through the API: this test is about stock and buying.
  const post = async (url: string, data: unknown) => {
    const response = await page.request.post(url, { headers: HEADERS, data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: number };
  };
  const scales = (await (await page.request.get('/api/size-scales')).json()) as SizeScale[];
  const letters = scales.find((scale) => scale.name === 'Letters')!;
  const homeCode = (await (await page.request.get('/api/status')).json()).homeCurrency.code as string;
  const supplier = await post('/api/suppliers', { name: 'Wool Mill', currencyCode: homeCode, sellsToUs: true, consignsToUs: false, paymentTermsDays: 30 });
  const created = await post('/api/products', {
    title: 'Wool coat',
    sellingPrice: 12_000,
    costPrice: 4_000,
    sizeScaleId: letters.id,
    sizeIds: letters.sizes.filter((size) => ['S', 'M'].includes(size.name)).map((size) => size.id),
  });
  const coat = (await (await page.request.get(`/api/products/${created.id}`)).json()) as ProductDetail;
  const [small, medium] = coat.variants;

  // ---- Opening stock: 5 small coats at their cost price ----
  await page.goto('/stock/opening');
  await page.getByRole('button', { name: 'Enter opening stock' }).click();
  const drawer = page.locator('.ant-drawer');
  await drawer.getByLabel('Scan a barcode, or type a code, title or SKU').fill(small!.sku);
  await drawer.getByLabel('Scan a barcode, or type a code, title or SKU').press('Enter');
  await expect(drawer.getByLabel('Cost of one')).toHaveValue('40.00');
  // One scan, one item: Enter must not add it twice.
  await expect(drawer.getByLabel('Quantity')).toHaveValue('1');
  await drawer.getByLabel('Quantity').fill('5');
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: /^ADJ-/ }).first()).toBeVisible();

  // ---- A purchase of 10 medium coats, 200.00 paid now: 150.00 by bank and 50.00 from the drawer ----
  await page.goto('/purchases/new');
  await page.getByRole('combobox', { name: 'Supplier' }).click();
  await pick(page, 'Wool Mill');
  await page.getByLabel('Scan a barcode, or type a code, title or SKU').fill(medium!.barcode!);
  await page.getByLabel('Scan a barcode, or type a code, title or SKU').press('Enter');
  await expect(page.getByLabel('Quantity')).toHaveValue('1');
  await page.getByLabel('Quantity').fill('10');
  await page.getByLabel('Cost of one').fill('45');
  await page.getByRole('button', { name: 'plus Add a payment' }).click();
  // The first is from the bank, for all that is owed.
  await expect(page.getByLabel('Amount paid 1')).toHaveValue('450.00');
  await page.getByLabel('Amount paid 1').fill('150');
  await page.getByRole('button', { name: 'plus Add a payment' }).click();
  await page.getByRole('combobox', { name: 'Paid from 2' }).click({ force: true });
  await pick(page, `Cash ${homeCode} · ${homeCode}`);
  await page.getByLabel('Amount paid 2').fill('50');
  const paymentCard = page.locator('.ant-card').filter({ has: page.locator('.ant-card-head-title', { hasText: /^Payment$/ }) });
  await expect(paymentCard.locator('.ant-statistic').filter({ hasText: 'Paid now' })).toContainText('200.00');
  await expect(paymentCard.locator('.ant-statistic').filter({ hasText: 'Still owed' })).toContainText('250.00');
  await page.getByRole('button', { name: 'Post purchase' }).click();
  await expect(page.getByText('Partly paid')).toBeVisible();
  await expect(page.locator('.ant-statistic').filter({ hasText: 'Still owed' })).toContainText('250.00');
  const purchaseUrl = page.url();

  // ---- Paying the rest: the dialog suggests the account and what is still owed ----
  await page.getByRole('button', { name: 'Pay a supplier' }).click();
  const payDialog = page.getByRole('dialog');
  await expect(payDialog.getByLabel('Amount', { exact: true })).toHaveValue('250.00');
  await payDialog.getByRole('button', { name: 'Pay a supplier' }).click();
  await expect(page.getByText('Paid', { exact: true })).toBeVisible();

  // ---- Stock on hand, then a small coat reported damaged and written off ----
  await page.goto('/stock');
  const smallRow = page.getByRole('row', { name: new RegExp(small!.sku) });
  await expect(smallRow.getByRole('cell', { name: '5', exact: true })).toBeVisible();
  await smallRow.getByRole('button', { name: 'Report damage' }).click();
  const damageDialog = page.getByRole('dialog');
  await damageDialog.getByLabel('What is wrong').click();
  await pick(page, 'Torn');
  await damageDialog.getByRole('button', { name: 'Report damage' }).click();
  await expect(smallRow.getByRole('cell', { name: '4', exact: true })).toBeVisible();
  await page.goto('/stock/damaged');
  await page.getByRole('row', { name: /Waiting/ }).first().click();
  await page.getByRole('button', { name: 'Save decision' }).click();
  await expect(page.getByRole('row', { name: /Waiting/ })).toHaveCount(0);

  // ---- A stock count: one small coat scanned, nine medium typed ----
  await page.goto('/stock/counts');
  await page.getByRole('button', { name: 'Start a count' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start a count' }).click();
  await expect(page.getByText('In progress')).toBeVisible();
  await page.getByLabel('Scan an item').fill(small!.barcode!);
  await page.getByLabel('Scan an item').press('Enter');
  await expect(page.getByLabel(`Count of ${small!.sku}`)).toHaveValue('1');
  await page.getByLabel(`Count of ${medium!.sku}`).fill('9');
  await page.getByRole('button', { name: 'Post count' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Post count' }).click();
  await expect(page.getByText('Posted: 0 found, 4 missing')).toBeVisible();
  await page.locator('.ant-modal-footer').getByRole('button', { name: 'Close' }).click();

  // ---- One medium coat back to the supplier, as a credit note ----
  await page.goto(purchaseUrl);
  await page.getByRole('button', { name: 'Return goods' }).click();
  await page.getByLabel('To return').fill('1');
  await page.getByRole('button', { name: 'Save return' }).click();
  await expect(page.getByRole('cell', { name: /^RS-/ }).first()).toBeVisible();

  // ---- The supplier's account: what is owed, and the statement ----
  await page.goto(`/suppliers/${supplier.id}`);
  await expect(page.getByText('Credit to use')).toBeVisible();
  await expect(page.getByRole('cell', { name: /^Purchase P-/ })).toBeVisible();
  await expect(page.getByRole('cell', { name: /^Return RS-/ })).toBeVisible();

  const stock = (await (await page.request.get(`/api/products/${created.id}`)).json()) as ProductDetail;
  expect(stock.variants.map((variant) => variant.onHand)).toEqual([1, 8]);
  expect(errors).toEqual([]);
});

test('the Admin imports products and opening stock from a spreadsheet', async ({ page }) => {
  const errors = watchErrors(page);
  await signInAdmin(page);
  const csv = [
    'Code;Title;Category;Size scale;Size;Colour;Cost price;Selling price;Quantity',
    'IMP-1;Denim jacket;Men > Jackets;Letters;M;Blue;30,00;75,00;4',
    'IMP-1;Denim jacket;Men > Jackets;Letters;L;Blue;30,00;75,00;2',
  ].join('\r\n');
  await page.goto('/products/import');
  await page.locator('input[type=file]').setInputFiles({ name: 'catalogue.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
  await expect(page.getByText('catalogue.csv: 2 rows')).toBeVisible();
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.getByText(/Ready to import 1 products with 2 sizes and colours, and 6 items/)).toBeVisible();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page).toHaveURL(/\/products$/);
  await page.getByLabel('Code, title, SKU or barcode').fill('IMP-1');
  await expect(page.getByRole('row', { name: /Denim jacket/ }).getByRole('cell', { name: '6', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
