/**
 * Phase 7, the training copy (FR-B5): example trading made through the API, served on its own port beside the real
 * store, with every ledger in agreement and nothing touching the real data.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Dashboard, ReportResult, StatusResponse, TrainingStatus } from '@sm/shared';
import { openDatabase } from './db/database';
import { REQUEST_HEADER } from './http/security';
import { ledgerProblems } from './services/backups';
import { TrainingService } from './services/training';
import { createTestApp, setUpStore, type Browser, type TestApp } from './testing';

let t: TestApp;
let main: Browser;
let training: TrainingService;
const port = 5300 + Math.floor(Math.random() * 500);

beforeEach(async () => {
  t = createTestApp();
  main = await setUpStore(t);
  training = new TrainingService({ dataDir: t.dataDir, mainDb: t.db, licence: t.licence, clock: t.clock, port, host: '127.0.0.1', webDir: null, days: 35, log: () => undefined });
});
afterEach(async () => {
  await training.stop();
  t.close();
});

describe('the training copy (FR-B5)', () => {
  it('fills a separate store with weeks of example trading, and serves it on the next port', async () => {
    const before = (await main.get('/api/products').expect(200)).body as { total: number };
    const made: TrainingStatus = await training.make();
    expect(made).toMatchObject({ made: true, running: true, making: false, problem: null, port, accounts: { admin: { username: 'admin' }, clerk: { username: 'clerk' } } });

    // The training copy answers on its own port, says it is the training copy, and lets its accounts in.
    const agent = request.agent(`http://127.0.0.1:${port}`);
    const status = (await agent.get('/api/status').expect(200)).body as StatusResponse;
    expect(status).toMatchObject({ training: true, storeName: 'Test store (training)', firstRunNeeded: false, homeCurrency: { code: 'USD' } });
    await agent.post('/api/auth/sign-in').set(REQUEST_HEADER, '1').send(made.accounts.admin).expect(200);
    const dashboard = (await agent.get('/api/dashboard').expect(200)).body as Dashboard;
    expect(dashboard.lastDays.filter((d) => d.net > 0).length).toBeGreaterThan(20);
    const sales = (await agent.get('/api/reports/sales?from=2026-10-01&to=2026-11-27&group=month').expect(200)).body as ReportResult;
    expect(sales.figures.find((f) => f.key === 'count')!.value).toBeGreaterThan(100);
    const clerk = request.agent(`http://127.0.0.1:${port}`);
    await clerk.post('/api/auth/sign-in').set(REQUEST_HEADER, '1').send(made.accounts.clerk).expect(200);
    expect(((await clerk.get('/api/status').expect(200)).body as StatusResponse).session).toMatchObject({ mustChangePassword: false, user: { role: 'user' } });

    // Everything in it agrees: stock with its ledger, every sale's money with its total, and every kind of document.
    const db = openDatabase(join(training.folder, 'sales.db'));
    try {
      expect(ledgerProblems(db)).toEqual([]);
      const unpaid = db
        .prepare(
          `SELECT s.number FROM sales s WHERE s.status = 'completed' AND s.channel = 'store'
             AND s.total <> (SELECT ifnull(sum(p.home_amount), 0) FROM sale_payments p WHERE p.sale_id = s.id AND p.kind IN ('payment', 'change', 'exchange'))`,
        )
        .all();
      expect(unpaid).toEqual([]);
      const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
      expect(count("SELECT count(*) AS n FROM sales WHERE channel = 'delivery'")).toBeGreaterThan(0);
      expect(count("SELECT count(*) AS n FROM sales WHERE channel = 'eshop'")).toBeGreaterThan(0);
      expect(count('SELECT count(*) AS n FROM customer_returns')).toBeGreaterThan(0);
      expect(count('SELECT count(*) AS n FROM consignor_payouts')).toBeGreaterThan(0);
      expect(count('SELECT count(*) AS n FROM day_closes')).toBeGreaterThan(30);
      expect(count('SELECT count(*) AS n FROM expenses')).toBeGreaterThan(5);
      expect(count('SELECT count(*) AS n FROM sales WHERE height_cm IS NOT NULL')).toBe(count('SELECT count(*) AS n FROM sales'));
    } finally {
      db.close();
    }
    // The real store is untouched.
    expect(((await main.get('/api/products').expect(200)).body as { total: number }).total).toBe(before.total);
    expect(((await main.get('/api/status').expect(200)).body as StatusResponse).training).toBe(false);
  }, 120_000);

  it('is made again from the start, and removed', async () => {
    await training.make();
    const again = await training.make();
    expect(again).toMatchObject({ made: true, running: true });
    const removed = await training.remove();
    expect(removed).toMatchObject({ made: false, running: false });
    expect(existsSync(training.folder)).toBe(false);
    await request(`http://127.0.0.1:${port}`)
      .get('/api/status')
      .timeout(2000)
      .then(
        () => expect.unreachable('The training copy still answers'),
        () => undefined,
      );
  }, 180_000);

  it('is only for the real store, and only for the Admin', async () => {
    await main.get('/api/training').expect(404);
  });
});
