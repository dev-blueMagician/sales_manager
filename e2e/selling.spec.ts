/**
 * Phase 4 in a real browser: a day at the counter. The clerk sells, takes a split payment in two currencies, gets a
 * discount approved with the Admin's PIN, sends a delivery paid on delivery, exchanges a size, has a void approved
 * from the Admin's PC, and closes the day. The Admin sends the delivery out and takes the courier's cash.
 */
import { expect, test, type Page } from '@playwright/test';
import { parseRate, type DayCloseDraft, type ProductDetail, type SizeScale, type StatusResponse } from '@sm/shared';
import { HEADERS, pick, signInAdmin, watchErrors } from './helpers';

const CLERK = { username: 'counter3', first: 'counter3-first', own: 'counter3-own-pass' };
const PIN = '8642';

async function scan(page: Page, code: string) {
  const box = page.getByLabel('Scan a barcode, or type a code, title or SKU (F2)');
  await box.fill(code);
  await box.press('Enter');
}

test('a day at the counter', async ({ page, browser }) => {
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
  const other = home.code === 'USD' ? 'GBP' : 'USD';
  const today = new Date().toLocaleDateString('sv');

  // ---- The store: a second currency, a product in two sizes with stock, a courier, a customer, the clerk ----
  await page.request.post('/api/currencies', { headers: HEADERS, data: { code: other, name: other, symbol: other, decimals: 2 } });
  await page.request.put(`/api/currencies/${other}/rates`, { headers: HEADERS, data: { date: today, rate: parseRate('2') } });
  await page.request.post('/api/me/pin', { headers: HEADERS, data: { currentPassword: 'e2e-admin-pass', pin: PIN } });
  const scales = (await (await page.request.get('/api/size-scales')).json()) as SizeScale[];
  const letters = scales.find((s) => s.name === 'Letters')!;
  const created = await post('/api/products', { title: 'Knit sweater', sellingPrice: 10_000, costPrice: 4_000, sizeScaleId: letters.id, sizeIds: letters.sizes.filter((s) => ['S', 'M'].includes(s.name)).map((s) => s.id) });
  const sweater = (await (await page.request.get(`/api/products/${created.id}`)).json()) as ProductDetail;
  const [small, medium] = sweater.variants;
  const locations = (await (await page.request.get('/api/locations')).json()) as Array<{ id: number; kind: string }>;
  await post('/api/stock/adjustments', { date: today, locationId: locations.find((l) => l.kind === 'store')!.id, lines: [{ variantId: small!.id, quantity: 10, unitCost: 4_000 }, { variantId: medium!.id, quantity: 10, unitCost: 4_000 }] });
  await post('/api/couriers', { name: 'Courier Tuya', kind: 'staff', defaultFee: 500 });
  await post('/api/customers', { name: 'Oyun Bold', phone: '8811 2233', heightCm: 158, weightKg: 49 });
  await post('/api/users', { username: CLERK.username, displayName: 'Counter Clerk', role: 'user', password: CLERK.first });

  // The clerk works in another browser on this PC.
  const clerkContext = await browser.newContext();
  const clerk = await clerkContext.newPage();
  const clerkErrors = watchErrors(clerk);
  await clerk.request.post('/api/auth/sign-in', { headers: HEADERS, data: { username: CLERK.username, password: CLERK.first } });
  await clerk.request.post('/api/me/password', { headers: HEADERS, data: { currentPassword: CLERK.first, newPassword: CLERK.own } });

  // ---- 1. A sale to a known customer, paid in cash ----
  await clerk.goto('/sale');
  await scan(clerk, small!.barcode!);
  await clerk.getByLabel('Phone or name (F4)').fill('2233');
  await clerk.locator('.ant-select-dropdown:visible').getByText('Oyun Bold').click();
  await expect(clerk.getByLabel('Height', { exact: true })).toHaveValue('158');
  await clerk.getByRole('button', { name: 'Rest in cash' }).click();
  await clerk.getByRole('button', { name: 'Complete sale (F9)' }).click();
  await expect(clerk.getByText(/Sale S-\d{4}-\d{6} saved/)).toBeVisible();
  const firstSale = (await clerk.getByText(/Sale S-\d{4}-\d{6} saved/).textContent())!.match(/S-\d{4}-\d{6}/)![0];
  await clerk.getByRole('button', { name: 'Next sale' }).click();

  // ---- 2. A split payment in two currencies: half in the other currency's cash, the rest by Visa ----
  await scan(clerk, small!.barcode!);
  await scan(clerk, medium!.barcode!);
  await clerk.getByLabel('Height', { exact: true }).fill('170');
  await clerk.getByLabel('Weight', { exact: true }).fill('65');
  await clerk.getByRole('button', { name: `Rest in ${other}` }).click();
  await clerk.getByLabel('Amount').fill('50');
  await clerk.getByRole('button', { name: 'Visa', exact: true }).click();
  await expect(clerk.locator('.sale-totals').getByText('Still to pay')).toHaveCount(0);
  await clerk.keyboard.press('F9');
  const receipt = clerk.locator('.receipt-preview');
  await expect(receipt.getByText('Visa')).toBeVisible();
  await expect(receipt.getByText(/50\.00/)).toBeVisible();
  const splitSale = (await clerk.getByText(/Sale S-\d{4}-\d{6} saved/).textContent())!.match(/S-\d{4}-\d{6}/)![0];
  await clerk.getByRole('button', { name: 'Next sale' }).click();

  // ---- 3. A discount over the clerk's limit, approved with the Admin's PIN ----
  await scan(clerk, small!.barcode!);
  await clerk.getByLabel('Height', { exact: true }).fill('165');
  await clerk.getByLabel('Weight', { exact: true }).fill('55');
  await clerk.getByLabel('Discount', { exact: true }).fill('15%');
  await expect(clerk.getByText(/Over your 10% limit/)).toBeVisible();
  await clerk.getByRole('button', { name: 'Rest in cash' }).click();
  await clerk.getByRole('button', { name: 'Complete sale (F9)' }).click();
  const approval = clerk.getByRole('dialog', { name: "The Admin's approval" });
  await approval.getByLabel('Admin PIN').fill(PIN);
  await approval.getByRole('button', { name: 'Approve' }).click();
  await expect(clerk.getByText(/Sale S-\d{4}-\d{6} saved/)).toBeVisible();
  await clerk.getByRole('button', { name: 'Next sale' }).click();

  // ---- 4. A delivery, paid on delivery ----
  await scan(clerk, medium!.barcode!);
  await clerk.getByLabel('Height', { exact: true }).fill('160');
  await clerk.getByLabel('Weight', { exact: true }).fill('50');
  await clerk.getByText('Delivery', { exact: true }).click();
  await clerk.getByLabel('Delivery address').fill('3rd street 45, flat 12');
  await clerk.getByLabel('Phone for the courier').fill('9900 1234');
  await clerk.getByRole('combobox', { name: 'Courier' }).click();
  await pick(clerk, 'Courier Tuya');
  await expect(clerk.locator('.sale-totals').getByText('Collect on delivery')).toBeVisible();
  await clerk.getByRole('button', { name: 'Complete sale (F9)' }).click();
  await expect(clerk.getByText(/Sale S-\d{4}-\d{6} saved/)).toBeVisible();
  await clerk.getByRole('button', { name: 'Next sale' }).click();

  // The Admin sends it out, marks it delivered, and takes the courier's cash.
  await page.goto('/deliveries');
  const row = page.getByRole('row', { name: /3rd street 45/ });
  await row.getByRole('button', { name: 'Out with courier' }).click();
  await row.getByRole('button', { name: 'Delivered' }).click();
  await page.getByRole('button', { name: 'Record handover' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Record handover' }).click();
  await expect(page.getByText('Cash with couriers')).toHaveCount(0);

  // ---- 5. An exchange: the first sale's size S comes back, size M goes out ----
  await clerk.goto('/returns');
  await clerk.getByLabel('Sale number, phone or barcode').fill(firstSale);
  await clerk.getByLabel('Sale number, phone or barcode').press('Enter');
  await clerk.getByLabel(/^Coming back of/).fill('1');
  await clerk.getByRole('combobox', { name: 'Why it comes back' }).click();
  await pick(clerk, 'Wrong size');
  await clerk.getByRole('button', { name: 'Exchange instead' }).click();
  await expect(clerk.getByText(/^Exchange: 1 ×/)).toBeVisible();
  await scan(clerk, medium!.barcode!);
  await expect(clerk.getByLabel('Height', { exact: true })).toHaveValue('158');
  await clerk.getByRole('button', { name: 'Complete exchange (F9)' }).click();
  await expect(clerk.locator('.receipt-preview').getByText('Exchange credit')).toBeVisible();
  await clerk.getByRole('button', { name: 'Next sale' }).click();

  // ---- 6. A void of the split payment, asked of the Admin and approved from their PC ----
  // The first sale can't be voided: part of it has come back.
  await clerk.goto('/sales');
  await clerk.getByRole('cell', { name: firstSale }).click();
  await expect(clerk.locator('.ant-drawer').getByRole('button', { name: 'Void' })).toBeDisabled();
  await clerk.keyboard.press('Escape');
  await expect(clerk.locator('.ant-drawer-open')).toHaveCount(0);
  await clerk.getByRole('cell', { name: splitSale }).click();
  await clerk.locator('.ant-drawer').getByRole('button', { name: 'Void' }).click();
  const voidDialog = clerk.getByRole('dialog', { name: `Void ${splitSale}` });
  await voidDialog.getByLabel('Reason').fill('Customer changed their mind');
  await voidDialog.getByRole('button', { name: 'Void' }).click();
  const ask = clerk.getByRole('dialog', { name: "The Admin's approval" });
  await ask.getByRole('tab', { name: 'Ask the Admin' }).click();
  await ask.getByRole('button', { name: 'Send the request' }).click();
  await expect(ask.getByText('Waiting for the Admin')).toBeVisible();
  await page.goto('/');
  await page.getByRole('button', { name: 'Requests for approval' }).click();
  await page.locator('.ant-drawer').getByRole('button', { name: 'Approve' }).click();
  await expect(clerk.getByText('Voided: Customer changed their mind')).toBeVisible({ timeout: 15_000 });
  await clerk.keyboard.press('Escape');

  // ---- 7. The day close: the cash counted is what should be there ----
  await clerk.goto('/day-close');
  const draft = (await (await clerk.request.get('/api/day-close')).json()) as DayCloseDraft;
  for (const drawer of draft.cash) {
    await clerk.getByLabel(`Counted in ${drawer.accountName}`).fill((drawer.expected / 100).toFixed(2));
  }
  await clerk.getByRole('button', { name: 'Close the day' }).click();
  await expect(clerk.getByText('Day closed.')).toBeVisible();

  await clerkContext.close();
  expect(errors).toEqual([]);
  expect(clerkErrors).toEqual([]);
});
