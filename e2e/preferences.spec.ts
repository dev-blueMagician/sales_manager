import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { ADMIN, HEADERS, pick, signInAdmin, watchErrors } from './helpers';

/** Each user's language and appearance (NFR-9, NFR-11). */
const ru = JSON.parse(readFileSync('packages/web/src/locales/ru.json', 'utf8'));
const zh = JSON.parse(readFileSync('packages/web/src/locales/zh.json', 'utf8'));
/** A button's name: antd puts a space inside two-character Chinese labels (登 录). */
const button = (text: string) => new RegExp(`^${[...text].join('\\s?')}$`);

// The e2e database is shared by the specs: the Admin is put back to English and the standard look afterwards.
test.afterEach(async ({ request }) => {
  await signInAdminApi(request);
  await request.put('/api/me/preferences', { headers: HEADERS, data: { language: 'en', theme: 'light', accent: 'blue', density: 'comfortable', textSize: 'normal', corners: 'standard' } });
});

async function signInAdminApi(request: import('@playwright/test').APIRequestContext) {
  expect((await request.post('/api/auth/sign-in', { headers: HEADERS, data: ADMIN })).ok()).toBe(true);
}

test('the Admin picks Russian and the dark theme, which follow the account; the sign-in page has its own picker', async ({ page }) => {
  const errors = watchErrors(page);
  await signInAdmin(page);
  await page.goto('/account');
  await expect(page.getByText('Language and appearance')).toBeVisible();

  // Dark theme: the page is drawn dark at once.
  await page.getByText('Dark', { exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.documentElement.style.colorScheme)).toBe('dark');
  const background = await page.evaluate(() => getComputedStyle(document.querySelector('.ant-layout')!).backgroundColor);
  expect(background).not.toBe('rgb(245, 245, 245)');

  // Russian: the menu and the page change language without reloading.
  await page.getByRole('combobox', { name: 'Language' }).click({ force: true });
  await pick(page, 'Русский');
  await expect(page.getByRole('heading', { name: ru.account.title })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: ru.shell.myAccount })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe('ru');

  // Kept with the account: still Russian and dark after a reload.
  await page.reload();
  await expect(page.getByRole('heading', { name: ru.account.title })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.style.colorScheme)).toBe('dark');

  // The server answers in Russian too.
  const answer = await page.evaluate(async () => {
    const response = await fetch('/api/purchases/999999', { headers: { 'X-SM-Language': 'ru' } });
    return ((await response.json()) as { error: { message: string } }).error.message;
  });
  expect(answer).toMatch(/^Не найдено/);

  // Signed out, the sign-in page keeps the last language, and has its own picker.
  await page.getByRole('button', { name: new RegExp(ru.common.signOut) }).click();
  await expect(page.getByRole('button', { name: ru.signIn.submit })).toBeVisible();
  await page.getByRole('combobox', { name: ru.appearance.language }).click({ force: true });
  await pick(page, '中文（简体）');
  await expect(page.getByRole('button', { name: button(zh.signIn.submit) })).toBeVisible();
  await page.getByLabel(zh.signIn.username).fill(ADMIN.username);
  await page.getByLabel(zh.signIn.password).fill(ADMIN.password);
  await page.getByRole('button', { name: button(zh.signIn.submit) }).click();
  // Once signed in, the account's own choice applies again.
  await expect(page.getByRole('menuitem', { name: ru.shell.myAccount })).toBeVisible();
  expect(errors).toEqual([]);
});
