/**
 * The training copy (FR-B5): a separate store filled with example data (services/demo.ts), which the same server
 * serves on the next port, such as 5181. It has its own database and photos in the data folder's training folder,
 * so nothing done there touches the real data. The Admin makes it, makes it again to start over, or removes it.
 */
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import type { Server } from 'node:http';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import type { TrainingStatus } from '@sm/shared';
import { createApp } from '../app';
import { isoUtc, localDate, type Clock } from '../clock';
import { openDatabase, type Db } from '../db/database';
import { conflict } from '../errors';
import { EventHub } from '../events';
import { isPrivateAddress } from '../http/security';
import { makeDemoData, TRAINING_ACCOUNTS } from './demo';
import { ImageStore } from './images';
import type { LicenceService } from './licence';
import { getCurrency, homeCurrency } from './money';
import { getStoreSettings } from './settings';

/** A typical dress price, in major units, where the real store has too few products to tell. */
const TYPICAL_PRICE: Record<string, number> = { MNT: 150_000, KZT: 30_000, RUB: 6_000, CNY: 450, JPY: 9_000, KRW: 80_000, USD: 60, EUR: 55, GBP: 50 };

export interface TrainingOptions {
  dataDir: string;
  /** The real store's database: its name, currency and prices shape the example. */
  mainDb: Db;
  licence: LicenceService;
  clock: Clock;
  port: number;
  host: string;
  webDir: string | null;
  /** How many days of trading the example has; 120 unless a test asks for fewer. */
  days?: number;
  log?: (message: string) => void;
}

export class TrainingService {
  readonly folder: string;
  private making = false;
  private server: Server | null = null;
  private db: Db | null = null;
  private events: EventHub | null = null;
  private problem: string | null = null;

  constructor(private readonly options: TrainingOptions) {
    this.folder = join(options.dataDir, 'training');
  }

  status(): TrainingStatus {
    let madeAt: string | null = null;
    try {
      madeAt = (JSON.parse(readFileSync(join(this.folder, 'training.json'), 'utf8')) as { madeAt?: string }).madeAt ?? null;
    } catch {
      // Not made yet.
    }
    const lan = Object.values(networkInterfaces())
      .flat()
      .filter((net) => net !== undefined && net.family === 'IPv4' && !net.internal && isPrivateAddress(net.address))
      .map((net) => `http://${net!.address}:${this.options.port}`);
    return {
      made: madeAt !== null,
      madeAt,
      making: this.making,
      running: this.server !== null,
      problem: this.problem,
      port: this.options.port,
      addresses: [`http://localhost:${this.options.port}`, `http://${hostname()}:${this.options.port}`, ...lan],
      accounts: TRAINING_ACCOUNTS,
    };
  }

  /** Serves the training copy, if one has been made. */
  async start(): Promise<void> {
    if (existsSync(join(this.folder, 'training.json'))) await this.serve();
  }

  /** Makes the training copy, or makes it again from the start. */
  async make(): Promise<TrainingStatus> {
    if (this.making) throw conflict('The training copy is being made already.');
    this.making = true;
    const fresh = `${this.folder}.new`;
    let db: Db | null = null;
    try {
      rmSync(fresh, { recursive: true, force: true });
      await mkdir(fresh, { recursive: true });
      const { mainDb, clock } = this.options;
      const home = homeCurrency(mainDb);
      const currency = home ? getCurrency(mainDb, home.code) : null;
      if (!home || !currency) throw conflict('Set up the store first: the training copy uses its currency.');
      db = openDatabase(join(fresh, 'sales.db'));
      const result = await makeDemoData({
        db,
        folder: fresh,
        licence: this.options.licence,
        storeName: getStoreSettings(mainDb).storeName || 'Sales Manager',
        home: { code: currency.code, name: currency.name, symbol: currency.symbol, decimals: currency.decimals },
        priceUnit: this.priceUnit(home.code, home.decimals),
        today: localDate(clock.now()),
        days: this.options.days,
      });
      db.close();
      db = null;
      writeFileSync(join(fresh, 'training.json'), JSON.stringify({ madeAt: isoUtc(clock.now()), ...result }, null, 2));
      await this.stop();
      rmSync(this.folder, { recursive: true, force: true });
      renameSync(fresh, this.folder);
      this.log(`Training copy made: ${result.sales} example sales over ${result.days} days.`);
      await this.serve();
    } finally {
      db?.close();
      rmSync(fresh, { recursive: true, force: true });
      this.making = false;
    }
    return this.status();
  }

  async remove(): Promise<TrainingStatus> {
    if (this.making) throw conflict('The training copy is being made; wait for it to finish.');
    await this.stop();
    rmSync(this.folder, { recursive: true, force: true });
    return this.status();
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.events?.close();
    this.events = null;
    if (server) await new Promise<void>((done) => server.close(() => done()));
    this.db?.close();
    this.db = null;
  }

  private async serve(): Promise<void> {
    await this.stop();
    this.problem = null;
    const db = openDatabase(join(this.folder, 'sales.db'));
    const events = new EventHub();
    const app = createApp({
      db,
      licence: this.options.licence,
      clock: this.options.clock,
      events,
      images: new ImageStore(join(this.folder, 'images')),
      webDir: this.options.webDir,
      training: true,
    });
    try {
      this.server = await new Promise<Server>((done, fail) => {
        const server = app.listen(this.options.port, this.options.host, () => done(server));
        server.once('error', fail);
      });
      this.db = db;
      this.events = events;
      this.log(`Training copy: http://localhost:${this.options.port}`);
    } catch (error) {
      db.close();
      events.close();
      this.problem = (error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Port ${this.options.port} is already in use.` : String(error);
      this.log(`The training copy can't be served: ${this.problem}`);
    }
  }

  /** The price of a typical dress: the middle price of the real store's products, or a guess for its currency. */
  private priceUnit(code: string, decimals: number): number {
    const prices = (this.options.mainDb.prepare('SELECT selling_price AS p FROM products WHERE active = 1 AND selling_price > 0 ORDER BY selling_price').all() as Array<{ p: number }>).map((row) => row.p);
    if (prices.length >= 5) return prices[Math.floor(prices.length / 2)]!;
    return (TYPICAL_PRICE[code] ?? 60) * 10 ** decimals;
  }

  private log(message: string): void {
    (this.options.log ?? console.log)(message);
  }
}
