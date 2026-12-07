import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { issueResetCode, machineCodeFromIdentity } from '@sm/licence';
import { DEFAULT_PREFERENCES, normaliseCode, type AuditResponse, type DevicesResponse, type StatusResponse, type UserSummary } from '@sm/shared';
import { ADMIN, createTestApp, setUpStore, TEST_MACHINE_CODE, type Browser, type TestApp } from './testing';

let t: TestApp;
beforeEach(() => {
  t = createTestApp();
});
afterEach(() => t.close());

const status = async (browser: Browser) => (await browser.get('/api/status').expect(200)).body as StatusResponse;

describe('licence (FR-L2, FR-L3)', () => {
  it('shows only the activation calls without a licence', async () => {
    const main = t.mainPc();
    const before = await status(main);
    expect(before.licence).toMatchObject({ licensed: false, reason: 'none', machineCode: TEST_MACHINE_CODE });
    const refused = await main.get('/api/users').expect(403);
    expect(refused.body.error.code).toBe('LICENCE_REQUIRED');
  });

  it('refuses rubbish, and a key for another PC', async () => {
    const main = t.mainPc();
    const rubbish = await main.post('/api/licence/activate', { key: 'not a licence key at all' }).expect(400);
    expect(rubbish.body.error.details.reason).toBe('malformed');
    const otherPc = machineCodeFromIdentity('00000000-1111-2222-3333-444444444444', 7);
    const wrong = await main.post('/api/licence/activate', { key: t.issueKey({ machineCode: otherPc }) }).expect(400);
    expect(wrong.body.error.details.reason).toBe('machine');
    expect(existsSync(join(t.dataDir, 'licence.key'))).toBe(false);
  });

  it('saves a valid key, which is read again after a restart', async () => {
    const main = t.mainPc();
    const result = await main.post('/api/licence/activate', { key: t.issueKey({ seats: 3 }) }).expect(200);
    expect(result.body).toMatchObject({ licensed: true, seats: 3, customer: 'Test store' });
    expect(t.licence.refresh()).toMatchObject({ licensed: true, seats: 3 });
  });

  it('stops working after the expiry date', async () => {
    const main = t.mainPc();
    await main.post('/api/licence/activate', { key: t.issueKey({ expires: '2026-11-30' }) }).expect(200);
    t.clock.advance(5 * 24 * 60 * 60 * 1000);
    expect(t.licence.refresh()).toMatchObject({ licensed: false, reason: 'expired' });
  });
});

describe('first run (FR-A1)', () => {
  it('must be done on the main PC, and only once', async () => {
    await t.mainPc().post('/api/licence/activate', { key: t.issueKey() }).expect(200);
    const setup = {
      storeName: 'Test store',
      homeCurrency: { code: 'usd', name: 'US dollar', symbol: '$', decimals: 2 },
      admin: ADMIN,
    };
    const fromLan = await t.lanPc().post('/api/setup', setup).expect(403);
    expect(fromLan.body.error.code).toBe('MAIN_PC_ONLY');
    const main = t.mainPc();
    expect((await status(main)).firstRunNeeded).toBe(true);
    await main.post('/api/setup', setup).expect(201);
    expect(await status(main)).toMatchObject({ firstRunNeeded: false, storeName: 'Test store' });
    expect(t.db.prepare('SELECT code FROM currencies WHERE is_home = 1').get()).toEqual({ code: 'USD' });
    await main.post('/api/setup', setup).expect(403);
  });

  it('refuses a password that is the username', async () => {
    const main = t.mainPc();
    await main.post('/api/licence/activate', { key: t.issueKey() }).expect(200);
    const response = await main
      .post('/api/setup', {
        storeName: 'Test store',
        homeCurrency: { code: 'USD', name: 'US dollar', symbol: '$', decimals: 2 },
        admin: { username: 'manager1', displayName: 'M', password: 'Manager1' },
      })
      .expect(400);
    expect(response.body.error.details.fields['admin.password']).toBe("The password can't be the username");
  });
});

describe('sign in (FR-A5)', () => {
  it('waits 30 seconds after 5 wrong passwords, doubling after each further one', async () => {
    const main = await setUpStore(t);
    const other = t.mainPc();
    for (let i = 0; i < 5; i += 1) {
      await other.post('/api/auth/sign-in', { username: 'admin', password: 'wrong-password' }).expect(401);
    }
    const locked = await other.post('/api/auth/sign-in', ADMIN).expect(429);
    expect(locked.body.error.details.retryAfterSeconds).toBe(30);
    t.clock.advance(31_000);
    await other.post('/api/auth/sign-in', { username: 'admin', password: 'wrong-password' }).expect(401);
    const longer = await other.post('/api/auth/sign-in', ADMIN).expect(429);
    expect(longer.body.error.details.retryAfterSeconds).toBe(60);
    t.clock.advance(61_000);
    await other.post('/api/auth/sign-in', ADMIN).expect(200);
    expect(t.db.prepare('SELECT failed_count FROM users WHERE username = ?').get('admin')).toEqual({ failed_count: 0 });
    await main.get('/api/users').expect(200);
  });

  it('gives the same answer for an unknown username', async () => {
    await setUpStore(t);
    const response = await t.mainPc().post('/api/auth/sign-in', { username: 'nobody', password: 'whatever-1' }).expect(401);
    expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('refuses changes without the cross-site protection header', async () => {
    const main = await setUpStore(t);
    const response = await main.rawPost('/api/auth/lock').expect(403);
    expect(response.body.error.code).toBe('CSRF');
  });

  it('signs out', async () => {
    const main = await setUpStore(t);
    await main.post('/api/auth/sign-out').expect(200);
    expect((await status(main)).session).toBeNull();
    expect((await main.get('/api/users').expect(401)).body.error.code).toBe('NOT_SIGNED_IN');
  });
});

describe('devices and seats (FR-L4)', () => {
  it('registers the clerk PC through an Admin sign-in, and keeps a seat for the main PC', async () => {
    const main = await setUpStore(t, { seats: 2 });
    await main.post('/api/users', { username: 'clerk', displayName: 'Clerk', role: 'user', password: 'clerk-pass-1' }).expect(201);

    const counter = t.lanPc();
    const refused = await counter.post('/api/auth/sign-in', { username: 'clerk', password: 'clerk-pass-1' }).expect(403);
    expect(refused.body.error.code).toBe('DEVICE_NOT_REGISTERED');

    await counter.post('/api/auth/sign-in', ADMIN).expect(200);
    expect((await counter.get('/api/users').expect(403)).body.error.code).toBe('DEVICE_NOT_REGISTERED');
    await counter.post('/api/devices/register', { name: 'Counter PC' }).expect(201);
    await counter.get('/api/users').expect(200);
    expect((await status(counter)).device).toMatchObject({ registered: true, name: 'Counter PC' });

    // A third device doesn't fit in 2 seats.
    const laptop = t.lanPc();
    await laptop.post('/api/auth/sign-in', ADMIN).expect(200);
    expect((await laptop.post('/api/devices/register', { name: 'Laptop' }).expect(409)).body.error.code).toBe('SEATS_FULL');

    // Another browser on the main PC registers itself and shares the main PC's seat.
    const edge = t.mainPc();
    expect((await status(edge)).device.registered).toBe(true);
    const devices = (await main.get('/api/devices').expect(200)).body as DevicesResponse;
    expect(devices).toMatchObject({ seats: 2, used: 2 });
    expect(devices.devices.map((device) => device.name).sort()).toEqual(['Counter PC', 'Main PC', 'Main PC']);
  });

  it('ends the sessions of a removed device and frees its seat', async () => {
    const main = await setUpStore(t);
    const counter = t.lanPc();
    await counter.post('/api/auth/sign-in', ADMIN).expect(200);
    const { id } = (await counter.post('/api/devices/register', { name: 'Counter PC' }).expect(201)).body as { id: number };

    await main.delete(`/api/devices/${id}`).expect(200);
    expect((await counter.get('/api/users').expect(401)).body.error.code).toBe('NOT_SIGNED_IN');
    expect((await status(counter)).device.registered).toBe(false);

    const laptop = t.lanPc();
    await laptop.post('/api/auth/sign-in', ADMIN).expect(200);
    await laptop.post('/api/devices/register', { name: 'Laptop' }).expect(201);
  });

  it("doesn't let you remove the device you are using", async () => {
    const main = await setUpStore(t);
    const self = (await status(main)).device.id;
    await main.delete(`/api/devices/${self}`).expect(403);
  });
});

describe('accounts and roles (FR-A2, FR-A3)', () => {
  async function storeWithClerk() {
    const main = await setUpStore(t);
    const counter = t.lanPc();
    await counter.post('/api/auth/sign-in', ADMIN).expect(200);
    await counter.post('/api/devices/register', { name: 'Counter PC' }).expect(201);
    await counter.post('/api/auth/sign-out').expect(200);
    const created = await main.post('/api/users', { username: 'clerk', displayName: 'Clerk', role: 'user', password: 'first-pass-1' }).expect(201);
    return { main, counter, clerk: created.body as UserSummary };
  }

  it('makes a new account choose its own password, and keeps Admin pages from the User', async () => {
    const { counter, clerk } = await storeWithClerk();
    expect(clerk.mustChangePassword).toBe(true);
    await counter.post('/api/auth/sign-in', { username: 'clerk', password: 'first-pass-1' }).expect(200);
    expect((await status(counter)).session).toMatchObject({ mustChangePassword: true, user: { role: 'user' } });
    expect((await counter.get('/api/audit').expect(403)).body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');

    await counter.post('/api/me/password', { currentPassword: 'first-pass-1', newPassword: 'first-pass-1' }).expect(400);
    await counter.post('/api/me/password', { currentPassword: 'first-pass-1', newPassword: 'my-own-pass-2' }).expect(200);
    expect((await counter.get('/api/audit').expect(403)).body.error.code).toBe('FORBIDDEN');
    expect((await counter.get('/api/users').expect(403)).body.error.code).toBe('FORBIDDEN');
    await counter.post('/api/me/pin', { currentPassword: 'my-own-pass-2', pin: '1234' }).expect(403);
  });

  it('ends the sessions of a deactivated account', async () => {
    const { main, counter, clerk } = await storeWithClerk();
    await counter.post('/api/auth/sign-in', { username: 'clerk', password: 'first-pass-1' }).expect(200);
    await main.patch(`/api/users/${clerk.id}`, { active: false }).expect(200);
    expect((await status(counter)).session).toBeNull();
    await counter.post('/api/auth/sign-in', { username: 'clerk', password: 'first-pass-1' }).expect(401);
  });

  it('always keeps an active Admin', async () => {
    const main = await setUpStore(t);
    const me = (await status(main)).session!.user;
    await main.patch(`/api/users/${me.id}`, { active: false }).expect(403);
    await main.patch(`/api/users/${me.id}`, { role: 'user' }).expect(403);
    const second = (await main.post('/api/users', { username: 'boss2', displayName: 'Boss 2', role: 'admin', password: 'boss-pass-22' }).expect(201))
      .body as UserSummary;
    await main.patch(`/api/users/${second.id}`, { active: false }).expect(200);
  });

  it('refuses a username that is taken, whatever its case', async () => {
    const main = await setUpStore(t);
    const response = await main.post('/api/users', { username: 'ADMIN', displayName: 'X', role: 'user', password: 'some-pass-12' }).expect(409);
    expect(response.body.error.code).toBe('CONFLICT');
  });

  it('lets the Admin set a PIN with their password', async () => {
    const main = await setUpStore(t);
    await main.post('/api/me/pin', { currentPassword: 'wrong', pin: '1234' }).expect(401);
    await main.post('/api/me/pin', { currentPassword: ADMIN.password, pin: '12a4' }).expect(400);
    await main.post('/api/me/pin', { currentPassword: ADMIN.password, pin: '123456' }).expect(200);
    const users = (await main.get('/api/users').expect(200)).body as UserSummary[];
    expect(users.find((user) => user.username === 'admin')?.hasPin).toBe(true);
  });

  it("keeps each account's language and appearance once chosen, even before it has its own password", async () => {
    const { main, counter, clerk } = await storeWithClerk();
    expect((await status(main)).session!.user.preferences).toBeNull();
    await counter.post('/api/auth/sign-in', { username: 'clerk', password: 'first-pass-1' }).expect(200);
    const chosen = { language: 'ru', theme: 'dark', accent: 'teal', density: 'compact', textSize: 'large', corners: 'rounded' };
    await counter.put('/api/me/preferences', chosen).expect(200);
    expect((await status(counter)).session!.user.preferences).toEqual(chosen);
    // The Admin's own are untouched; anything unknown is refused.
    expect((await status(main)).session!.user.preferences).toBeNull();
    await counter.put('/api/me/preferences', { ...chosen, language: 'fr' }).expect(400);
    await t.mainPc().put('/api/me/preferences', chosen).expect(401);
    // A value that a later version no longer knows falls back to its default, keeping the rest.
    t.db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(JSON.stringify({ ...chosen, accent: 'gold', extra: 1 }), clerk.id);
    expect((await status(counter)).session!.user.preferences).toEqual({ ...chosen, accent: 'blue' });
    t.db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(JSON.stringify({ theme: 'dark' }), clerk.id);
    expect((await status(counter)).session!.user.preferences).toEqual({ ...DEFAULT_PREFERENCES, theme: 'dark' });
    t.db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run('not json', clerk.id);
    expect((await status(counter)).session!.user.preferences).toBeNull();
  });
});

describe('idle lock (FR-A6)', () => {
  it('locks after the idle time and unlocks with the password', async () => {
    const main = await setUpStore(t);
    t.clock.advance(11 * 60_000);
    expect((await main.get('/api/users').expect(423)).body.error.code).toBe('LOCKED');
    expect((await status(main)).session?.locked).toBe(true);
    await main.post('/api/auth/unlock', { password: 'wrong' }).expect(401);
    await main.post('/api/auth/unlock', { password: ADMIN.password }).expect(200);
    await main.get('/api/users').expect(200);
  });

  it('stays unlocked while there is activity', async () => {
    const main = await setUpStore(t);
    for (let i = 0; i < 3; i += 1) {
      t.clock.advance(6 * 60_000);
      await main.post('/api/auth/activity').expect(200);
    }
    await main.get('/api/users').expect(200);
  });

  it('locks at once with Lock', async () => {
    const main = await setUpStore(t);
    await main.post('/api/auth/lock').expect(200);
    await main.get('/api/users').expect(423);
  });
});

describe('forgotten Admin password (FR-A7)', () => {
  it('resets with the vendor code for the latest request, once', async () => {
    await setUpStore(t);
    const browser = t.mainPc();
    const first = normaliseCode((await browser.post('/api/auth/reset-request').expect(200)).body.request as string);
    const request = normaliseCode((await browser.post('/api/auth/reset-request').expect(200)).body.request as string);
    const oldCode = issueResetCode(t.privateKey, first);
    await browser.post('/api/auth/reset', { username: 'admin', code: oldCode, newPassword: 'brand-new-pass' }).expect(400);

    const code = issueResetCode(t.privateKey, request);
    await browser.post('/api/auth/reset', { username: 'admin', code, newPassword: 'brand-new-pass' }).expect(200);
    await browser.post('/api/auth/sign-in', { username: 'admin', password: 'brand-new-pass' }).expect(200);
    await browser.post('/api/auth/reset', { username: 'admin', code, newPassword: 'another-pass-1' }).expect(400);
  });
});

describe('audit log (FR-A8)', () => {
  it('records what happened, and can be filtered', async () => {
    const main = await setUpStore(t);
    await t.mainPc().post('/api/auth/sign-in', { username: 'admin', password: 'wrong-password' }).expect(401);
    const all = (await main.get('/api/audit').expect(200)).body as AuditResponse;
    expect(all.entries.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(['licence.activated', 'setup.completed', 'auth.signed_in', 'auth.sign_in_failed']),
    );
    const failures = (await main.get('/api/audit?action=auth.sign_in_failed').expect(200)).body as AuditResponse;
    expect(failures.total).toBe(1);
    expect(JSON.stringify(all)).not.toContain(ADMIN.password);
    expect(JSON.stringify(all)).not.toContain('wrong-password');
  });

  it("can't be changed or deleted", () => {
    t.db.prepare("INSERT INTO audit_log (at, action) VALUES ('2026-01-01T00:00:00Z', 'test')").run();
    expect(() => t.db.prepare("UPDATE audit_log SET action = 'changed'").run()).toThrow(/cannot be changed/);
    expect(() => t.db.prepare('DELETE FROM audit_log').run()).toThrow(/cannot be changed/);
  });
});

describe('store settings', () => {
  it('saves the store name and idle lock minutes', async () => {
    const main = await setUpStore(t);
    await main.put('/api/settings/store', { storeName: 'New name', idleLockMinutes: 0 }).expect(400);
    await main.put('/api/settings/store', { storeName: 'New name', idleLockMinutes: 5 }).expect(200);
    expect(await status(main)).toMatchObject({ storeName: 'New name', idleLockMinutes: 5 });
  });
});
