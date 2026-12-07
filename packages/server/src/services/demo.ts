/**
 * Demo data for training (FR-B5): a separate store with a few months of example trading — purchases, sales with
 * customers' heights and weights, discounts, deliveries paid on delivery, e-shop orders, consigned goods and payouts,
 * returns, expenses and the day closes.
 *
 * It is made through the app's own API, on a copy of the app running in this process against the training
 * database, so every rule, transaction and ledger is exactly as in real use. A clock moves through the days. The
 * real store's name, home currency and price level shape it, so the training copy looks like the real thing.
 */
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import {
  priceSale,
  type CurrencyInput,
  type DayCloseDraft,
  type Location,
  type MoneyAccountSummary,
  type PaymentMethodSummary,
  type ProductDetail,
  type SaleDetail,
} from '@sm/shared';
import { createApp } from '../app';
import { localDate } from '../clock';
import type { Db } from '../db/database';
import { EventHub } from '../events';
import { ImageStore } from './images';
import type { LicenceService } from './licence';

export const TRAINING_ACCOUNTS = {
  admin: { username: 'admin', password: 'training-admin' },
  clerk: { username: 'clerk', password: 'training-clerk' },
} as const;

export interface DemoOptions {
  db: Db;
  folder: string;
  licence: LicenceService;
  /** The real store's name and home currency. */
  storeName: string;
  home: CurrencyInput;
  /** The price of a typical dress in the home currency's minor units: every price is scaled from it. */
  priceUnit: number;
  /** The last day of trading; the example starts `days` before it. */
  today: string;
  days?: number;
  seed?: number;
}

/** A small seeded random number generator (mulberry32), so the example is the same each time. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (low: number, high: number) => low + Math.floor(next() * (high - low + 1)),
    chance: (p: number) => next() < p,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
  };
}

/** A client of the app in this process, keeping its cookies like a browser. */
class Client {
  private cookies = new Map<string, string>();

  constructor(
    private readonly port: number,
    /** Told of every change made, which is what counts as activity for the idle lock. */
    private readonly onChange: () => void,
  ) {}

  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const { status, text } = await new Promise<{ status: number; text: string }>((done, fail) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: this.port,
          method,
          path: `/api${path}`,
          headers: {
            'X-SM-Request': '1',
            Cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '),
            ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}),
          },
        },
        (res) => {
          for (const cookie of res.headers['set-cookie'] ?? []) {
            const [pair] = cookie.split(';');
            const at = pair!.indexOf('=');
            this.cookies.set(pair!.slice(0, at), pair!.slice(at + 1));
          }
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => done({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
        },
      );
      req.on('error', fail);
      req.end(payload);
    });
    if (status < 200 || status >= 300) throw new Error(`${method} ${path}: ${status} ${text}`);
    if (method !== 'GET') this.onChange();
    return (text ? JSON.parse(text) : null) as T;
  }

  get = <T>(path: string) => this.call<T>('GET', path);
  post = <T = { id: number }>(path: string, body: unknown = {}) => this.call<T>('POST', path, body);
  put = <T = unknown>(path: string, body: unknown) => this.call<T>('PUT', path, body);
  patch = <T = unknown>(path: string, body: unknown) => this.call<T>('PATCH', path, body);
}

const FIRST_NAMES = ['Anu', 'Bolor', 'Saraa', 'Nomin', 'Oyuka', 'Tsetseg', 'Undraa', 'Khulan', 'Maral', 'Zaya', 'Enkhjin', 'Solongo', 'Temuulen', 'Bat', 'Ganaa', 'Tuvshin', 'Erdene', 'Munkh', 'Anna', 'Maria', 'Elena', 'Sofia', 'Lena', 'Kate'];
const LAST_INITIALS = ['B.', 'D.', 'G.', 'M.', 'N.', 'O.', 'S.', 'T.', 'Ts.', 'E.'];
const STREETS = ['Peace Avenue', 'Seoul Street', 'Olympic Street', 'Chinggis Avenue', 'Baga Toiruu', 'Ikh Toiruu'];

/** Which letter size fits a body, for the example sales (so the size advisor has something sensible to say). */
function letterSize(heightCm: number, weightKg: number): string {
  const score = ((heightCm - 150) / 10 + (weightKg - 45) / 10) / 2;
  return score < 1 ? 'S' : score < 2 ? 'M' : score < 3 ? 'L' : 'XL';
}
const NUMBER_FOR_LETTER: Record<string, string> = { S: '36', M: '38', L: '40', XL: '42' };

interface DemoProduct {
  title: string;
  category: string;
  brand: string;
  price: number;
  cost: number;
  scale: 'Letters' | 'Numbers' | null;
  sizes: string[];
  colours: string[];
  consignor?: 'saran' | 'anna';
  /** How often it sells, relative to the others. */
  weight: number;
}

export async function makeDemoData(options: DemoOptions): Promise<{ sales: number; days: number }> {
  const days = options.days ?? 120;
  const rnd = random(options.seed ?? 20261128);
  const decimals = options.home.decimals;
  /** Rounds a price to two significant figures of the home currency's major unit, as shops price things. */
  const nice = (minor: number) => {
    const major = minor / 10 ** decimals;
    const magnitude = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(major, 1))) - 1);
    return Math.max(1, Math.round(major / magnitude)) * magnitude * 10 ** decimals;
  };
  const unit = options.priceUnit;

  // The clock starts at nine in the morning, `days` days before today, and is moved along as the day goes on.
  const start = new Date(`${options.today}T09:00:00`);
  start.setDate(start.getDate() - days);
  const clock = { time: start.getTime(), now() { return this.time; } };

  const app = createApp({
    db: options.db,
    licence: options.licence,
    clock,
    events: new EventHub(),
    images: new ImageStore(join(options.folder, 'images')),
    webDir: null,
    isLoopback: () => true,
  });
  const server: Server = createServer(app);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  let lastChange = clock.time;
  const api = new Client((server.address() as AddressInfo).port, () => {
    lastChange = clock.time;
  });
  let salesMade = 0;
  /**
   * Moves the clock forward (never back). Over a long gap the session is kept active, as someone working would, so
   * the idle lock doesn't close it; after a night the Admin signs in again, since a session lasts 12 hours at most.
   */
  const advanceTo = async (target: number) => {
    if (target <= clock.time) return;
    if (target - clock.time > 10 * 60 * 60_000) {
      clock.time = target;
      await api.post('/auth/sign-in', TRAINING_ACCOUNTS.admin);
      return;
    }
    while (target - lastChange > 40 * 60_000) {
      clock.time = Math.max(clock.time, lastChange + 40 * 60_000);
      await api.post('/auth/activity');
    }
    clock.time = target;
  };
  const setTime = (day: Date, hours: number, minutes = 0) => {
    const at = new Date(day);
    at.setHours(hours, minutes, 0, 0);
    return advanceTo(at.getTime());
  };
  try {
    // ---- The store, its people and its lists ----
    await api.post('/setup', {
      storeName: `${options.storeName} (training)`.slice(0, 80),
      homeCurrency: options.home,
      admin: { username: TRAINING_ACCOUNTS.admin.username, displayName: 'Admin (training)', password: TRAINING_ACCOUNTS.admin.password },
    });
    await api.post('/auth/sign-in', TRAINING_ACCOUNTS.admin);
    await api.put('/settings/store', { storeName: `${options.storeName} (training)`.slice(0, 80), idleLockMinutes: 60 });
    const clerk = await api.post('/users', { username: TRAINING_ACCOUNTS.clerk.username, displayName: 'Clerk (training)', role: 'user', password: TRAINING_ACCOUNTS.clerk.password });
    // A training account needn't choose its own password first.
    options.db.prepare('UPDATE users SET must_change_password = 0 WHERE id = ?').run(clerk.id);

    const category = new Map<string, number>();
    for (const [parent, children] of Object.entries({ Women: ['Dresses', 'Tops', 'Trousers', 'Skirts'], Men: ['Shirts', 'Jackets'], Accessories: ['Scarves', 'Bags'] })) {
      const parentId = (await api.post('/categories', { name: parent })).id;
      for (const child of children) category.set(child, (await api.post('/categories', { name: child, parentId })).id);
    }
    const brand = new Map<string, number>();
    for (const name of ['Aster', 'Lumen', 'Northwind', 'Vela']) brand.set(name, (await api.post('/lists/brands', { name })).id);
    const scales = await api.get<Array<{ id: number; name: string; sizes: Array<{ id: number; name: string }> }>>('/size-scales');
    const colours = await api.get<Array<{ id: number; name: string }>>('/lists/colours');
    const methods = await api.get<PaymentMethodSummary[]>('/payment-methods');
    const accounts = await api.get<MoneyAccountSummary[]>('/money-accounts');
    const locations = await api.get<Location[]>('/locations');
    const cashMethod = methods.find((m) => m.type === 'cash')!.id;
    const cardMethod = (methods.find((m) => m.name === 'Visa') ?? methods.find((m) => m.type !== 'cash' && m.currencyCode === options.home.code))?.id ?? null;
    const drawer = accounts.find((a) => a.kind === 'cash' && a.currencyCode === options.home.code)!.id;
    const bank = (accounts.find((a) => /bank/i.test(a.name)) ?? accounts.find((a) => a.kind !== 'cash'))!.id;
    const store = locations.find((l) => l.kind === 'store')!.id;
    const expenseCategories = await api.get<Array<{ id: number; name: string }>>('/lists/expense-categories');
    const expenseCategory = (pattern: RegExp) => expenseCategories.find((c) => pattern.test(c.name))?.id ?? expenseCategories[0]!.id;
    const returnReason = (await api.get<Array<{ id: number }>>('/lists/return-reasons'))[0]!.id;
    const damageReason = (await api.get<Array<{ id: number }>>('/lists/damage-reasons'))[0]!.id;

    const northwind = (await api.post('/suppliers', { name: 'Northwind Wholesale', currencyCode: options.home.code, sellsToUs: true, consignsToUs: false, paymentTermsDays: 30, phone: '7011 2233' })).id;
    const silkRoad = (await api.post('/suppliers', { name: 'Silk Road Trading', currencyCode: options.home.code, sellsToUs: true, consignsToUs: false, paymentTermsDays: 14 })).id;
    const saran = (await api.post('/suppliers', { name: 'Saran B. (consignor)', currencyCode: options.home.code, sellsToUs: false, consignsToUs: true, payoutRule: { kind: 'consignor_percent', value: 6_000 }, phone: '9911 4455' })).id;
    const anna = (await api.post('/suppliers', { name: 'Anna K. (consignor)', currencyCode: options.home.code, sellsToUs: false, consignsToUs: true, payoutRule: { kind: 'consignor_percent', value: 5_500 } })).id;
    const courier = (await api.post('/couriers', { name: 'Bold (courier)', kind: 'staff', phone: '8800 1122' })).id;
    const eshop = (await api.post('/eshops', { name: 'ShopOnline', currencyCode: options.home.code, commission: { kind: 'percent', value: 1_200 } })).id;

    // ---- The catalogue ----
    const catalogue: DemoProduct[] = [
      { title: 'Linen dress', category: 'Dresses', brand: 'Aster', price: 1, cost: 0.45, scale: 'Letters', sizes: ['S', 'M', 'L'], colours: ['Beige', 'Navy'], weight: 5 },
      { title: 'Wrap dress', category: 'Dresses', brand: 'Vela', price: 1.3, cost: 0.55, scale: 'Letters', sizes: ['S', 'M', 'L'], colours: ['Red', 'Black'], weight: 3 },
      { title: 'Silk blouse', category: 'Tops', brand: 'Lumen', price: 0.7, cost: 0.3, scale: 'Letters', sizes: ['S', 'M', 'L'], colours: ['White', 'Pink'], weight: 5 },
      { title: 'Basic T-shirt', category: 'Tops', brand: 'Northwind', price: 0.25, cost: 0.1, scale: 'Letters', sizes: ['S', 'M', 'L', 'XL'], colours: ['Black', 'White', 'Grey'], weight: 9 },
      { title: 'Wide trousers', category: 'Trousers', brand: 'Aster', price: 0.8, cost: 0.35, scale: 'Letters', sizes: ['S', 'M', 'L'], colours: ['Black', 'Beige'], weight: 4 },
      { title: 'Denim jeans', category: 'Trousers', brand: 'Northwind', price: 0.9, cost: 0.4, scale: 'Numbers', sizes: ['36', '38', '40', '42'], colours: ['Blue'], weight: 6 },
      { title: 'Pleated skirt', category: 'Skirts', brand: 'Vela', price: 0.6, cost: 0.25, scale: 'Letters', sizes: ['S', 'M', 'L'], colours: ['Black', 'Green'], weight: 3 },
      { title: 'Oxford shirt', category: 'Shirts', brand: 'Lumen', price: 0.65, cost: 0.28, scale: 'Letters', sizes: ['M', 'L', 'XL'], colours: ['White', 'Blue'], weight: 4 },
      { title: 'Wool coat', category: 'Jackets', brand: 'Aster', price: 2.5, cost: 1.1, scale: 'Letters', sizes: ['S', 'M', 'L'], colours: ['Grey', 'Brown'], weight: 2 },
      { title: 'Puffer jacket', category: 'Jackets', brand: 'Northwind', price: 2, cost: 0.9, scale: 'Letters', sizes: ['M', 'L', 'XL'], colours: ['Black', 'Navy'], weight: 2 },
      { title: 'Cashmere scarf', category: 'Scarves', brand: 'Lumen', price: 0.5, cost: 0.2, scale: null, sizes: [], colours: ['Grey', 'Red'], weight: 4 },
      { title: 'Leather bag', category: 'Bags', brand: 'Vela', price: 1.8, cost: 0.8, scale: null, sizes: [], colours: ['Brown', 'Black'], weight: 2 },
      { title: 'Vintage silk dress', category: 'Dresses', brand: 'Vela', price: 1.6, cost: 0, scale: null, sizes: [], colours: [], consignor: 'saran', weight: 1 },
      { title: 'Hand-knit cardigan', category: 'Tops', brand: 'Lumen', price: 1.2, cost: 0, scale: 'Letters', sizes: ['S', 'M'], colours: [], consignor: 'anna', weight: 1 },
    ];
    const products: Array<DemoProduct & { detail: ProductDetail; supplier: number }> = [];
    for (const [index, item] of catalogue.entries()) {
      const scale = item.scale ? scales.find((s) => s.name === item.scale)! : null;
      const owner = item.consignor === 'saran' ? saran : item.consignor === 'anna' ? anna : null;
      const supplier = owner ?? (index % 3 === 2 ? silkRoad : northwind);
      const made = await api.post('/products', {
        title: item.title,
        categoryId: category.get(item.category),
        brandId: brand.get(item.brand),
        sellingPrice: nice(unit * item.price),
        costPrice: owner ? 0 : nice(unit * item.cost),
        defaultSupplierId: owner ? null : supplier,
        ownerSupplierId: owner,
        sizeScaleId: scale?.id ?? null,
        sizeIds: scale ? scale.sizes.filter((s) => item.sizes.includes(s.name)).map((s) => s.id) : [],
        colourIds: colours.filter((c) => item.colours.includes(c.name)).map((c) => c.id),
      });
      products.push({ ...item, detail: await api.get<ProductDetail>(`/products/${made.id}`), supplier });
    }
    const own = products.filter((p) => !p.consignor);

    // ---- Goods listed on the e-shop, most a little dearer there ----
    const listed = new Map<number, number>();
    for (const [index, item] of own.entries()) {
      if (index % 3 === 2) continue;
      const price = index % 4 === 0 ? item.detail.sellingPrice : nice((item.detail.sellingPrice * 11) / 10);
      await api.put(`/products/${item.detail.id}/listings/${eshop}`, { listed: true, price: price === item.detail.sellingPrice ? null : price });
      listed.set(item.detail.id, price);
    }
    const onEshop = own.filter((p) => listed.has(p.detail.id));

    // ---- Customers, with their measurements ----
    const customers: Array<{ id: number; heightCm: number; weightKg: number }> = [];
    for (let n = 0; n < 30; n += 1) {
      const heightCm = rnd.int(150, 182);
      const weightKg = Math.round(45 + (heightCm - 150) * 0.6 + rnd.int(-6, 12));
      const name = `${rnd.pick(FIRST_NAMES)} ${rnd.pick(LAST_INITIALS)}`;
      const id = (await api.post('/customers', { name, phone: `99${rnd.int(10, 99)} ${rnd.int(1000, 9999)}`, heightCm, weightKg, gender: rnd.chance(0.85) ? 'female' : 'male' })).id;
      customers.push({ id, heightCm, weightKg });
    }

    // ---- Day 0: the owner's money, the first stock, the consigned goods ----
    let day = new Date(start);
    const date = () => localDate(clock.now());
    await api.post('/money-movements', { kind: 'owner_in', date: date(), toAccountId: bank, toAmount: nice(unit * 150), note: 'Capital (training)' });
    await api.post('/money-movements', { kind: 'owner_in', date: date(), toAccountId: drawer, toAmount: nice(unit * 2), note: 'Float for change' });
    /** A purchase, `paid` of it at once from the bank, and `cash` more from the drawer. */
    const buy = async (supplier: number, lines: Array<{ variantId: number; quantity: number; unitCost: number }>, paid: number, cash = 0) => {
      const total = lines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0);
      const fromBank = Math.min(total - cash, paid);
      await api.post('/purchases', {
        supplierId: supplier,
        date: date(),
        invoiceNo: `INV-${rnd.int(1000, 9999)}`,
        currencyCode: options.home.code,
        lines,
        payments: [...(fromBank > 0 ? [{ accountId: bank, amount: fromBank }] : []), ...(cash > 0 ? [{ accountId: drawer, amount: cash, reference: 'Cash' }] : [])],
      });
    };
    for (const supplier of [northwind, silkRoad]) {
      const lines = own
        .filter((p) => p.supplier === supplier)
        .flatMap((p) => p.detail.variants.map((v) => ({ variantId: v.id, quantity: rnd.int(4, 8), unitCost: nice(unit * p.cost) })));
      const total = lines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0);
      // The first is paid partly in cash from the drawer's float.
      await buy(supplier, lines, Math.round(total / 2), supplier === northwind ? nice(unit) : 0);
    }
    for (const item of products.filter((p) => p.consignor)) {
      await api.post('/consignment-receipts', {
        consignorId: item.consignor === 'saran' ? saran : anna,
        date: date(),
        lines: item.detail.variants.map((v) => ({ variantId: v.id, quantity: 3, rule: { kind: 'consignor_percent', value: item.consignor === 'saran' ? 6_000 : 5_500 } })),
      });
    }

    // ---- Day by day ----
    const onHand = () => new Map((options.db.prepare('SELECT variant_id AS v, quantity AS q FROM stock_levels WHERE location_id = ? AND quantity > 0').all(store) as Array<{ v: number; q: number }>).map((row) => [row.v, row.q]));
    const pickProduct = (from = products) => {
      let at = rnd.next() * from.reduce((sum, p) => sum + p.weight, 0);
      for (const p of from) {
        at -= p.weight;
        if (at <= 0) return p;
      }
      return from[0]!;
    };
    const recent: Array<{ saleId: number; day: number }> = [];
    const deliveriesOut: Array<{ id: number; eshop: boolean }> = [];

    for (let d = 1; d <= days; d += 1) {
      day = new Date(start);
      day.setDate(start.getDate() + d);
      await setTime(day, 9, 30);
      const weekday = day.getDay();
      const lastDay = d === days;

      // Yesterday's deliveries arrive (or, now and then, fail).
      for (const delivery of deliveriesOut.splice(0)) {
        if (lastDay && rnd.chance(0.5)) {
          deliveriesOut.push(delivery);
          continue;
        }
        if (rnd.chance(0.08)) await api.patch(`/deliveries/${delivery.id}`, { status: 'failed', courierId: courier, reason: 'Nobody at home' });
        else await api.patch(`/deliveries/${delivery.id}`, { status: 'delivered', courierId: courier });
      }

      // The sales of the day.
      const count = rnd.int(3, 7) + (weekday === 6 || weekday === 0 ? rnd.int(2, 4) : 0);
      await setTime(day, 10, rnd.int(0, 30));
      for (let n = 0; n < count; n += 1) {
        await advanceTo(clock.time + rnd.int(15, 70) * 60_000);
        const stock = onHand();
        const known = rnd.chance(0.5) ? rnd.pick(customers) : null;
        const heightCm = known?.heightCm ?? rnd.int(150, 182);
        const weightKg = known?.weightKg ?? Math.round(45 + (heightCm - 150) * 0.6 + rnd.int(-6, 12));
        const size = letterSize(heightCm, weightKg);
        const channelRoll = rnd.next();
        const channel = channelRoll < 0.08 ? 'delivery' : channelRoll < 0.15 ? 'eshop' : 'store';
        const lines: Array<{ variantId: number; quantity: number; price: number }> = [];
        for (let tries = 0; lines.length < rnd.int(1, 3) && tries < 12; tries += 1) {
          const product = pickProduct(channel === 'eshop' ? onEshop : products);
          const fits = product.detail.variants.filter((v) => (stock.get(v.id) ?? 0) > 0 && !lines.some((l) => l.variantId === v.id));
          const wanted = fits.filter((v) => !v.sizeName || v.sizeName === size || v.sizeName === NUMBER_FOR_LETTER[size]);
          const variant = wanted.length ? rnd.pick(wanted) : fits.length && rnd.chance(0.3) ? rnd.pick(fits) : null;
          if (!variant) continue;
          lines.push({ variantId: variant.id, quantity: 1, price: channel === 'eshop' ? (listed.get(product.detail.id) ?? variant.price) : variant.price });
          stock.set(variant.id, (stock.get(variant.id) ?? 0) - 1);
        }
        if (lines.length === 0) continue;
        const discount = rnd.chance(0.12) ? { kind: 'percent' as const, value: rnd.pick([500, 1_000]) } : null;
        const deliveryFee = channel === 'store' ? 0 : nice(unit * 0.05);
        const totals = priceSale(lines.map((l) => ({ listPrice: l.price, unitPrice: l.price, quantity: 1, discount: null })), discount, deliveryFee);
        let payments: Array<{ methodId: number; currencyCode: string; amount: number }> = [];
        if (channel === 'store') {
          if (cardMethod && rnd.chance(0.55)) payments = [{ methodId: cardMethod, currencyCode: options.home.code, amount: totals.total }];
          else payments = [{ methodId: cashMethod, currencyCode: options.home.code, amount: Math.ceil(totals.total / nice(unit * 0.1)) * nice(unit * 0.1) }];
        } else if (channel === 'eshop' && cardMethod && rnd.chance(0.4)) {
          // An e-shop customer paying by card in advance; the others pay the courier.
          payments = [{ methodId: cardMethod, currencyCode: options.home.code, amount: totals.total }];
        }
        const address = `${rnd.pick(STREETS)} ${rnd.int(1, 80)}`;
        const sale = await api.post('/sales', {
          customerId: known?.id ?? null,
          heightCm,
          weightKg,
          channel,
          delivery: channel === 'store' ? null : { address, phone: `99${rnd.int(10, 99)} ${rnd.int(1000, 9999)}`, courierId: courier, fee: deliveryFee, courierCost: nice(unit * 0.04) },
          eshop: channel === 'eshop' ? { eshopId: eshop, orderNo: `SO-${10_000 + d * 10 + n}` } : null,
          lines: lines.map((l) => ({ variantId: l.variantId, quantity: 1 })),
          saleDiscount: discount,
          payments,
        });
        salesMade += 1;
        if (channel !== 'store') {
          const detail = await api.get<SaleDetail>(`/sales/${sale.id}`);
          if (detail.delivery) deliveriesOut.push({ id: detail.delivery.id, eshop: channel === 'eshop' });
        } else recent.push({ saleId: sale.id, day: d });
      }

      // Now and then, something bought in the last week comes back.
      if (rnd.chance(0.18)) {
        const candidates = recent.filter((r) => d - r.day >= 1 && d - r.day <= 7);
        if (candidates.length) {
          const chosen = rnd.pick(candidates);
          recent.splice(recent.indexOf(chosen), 1);
          const sale = await api.get<SaleDetail>(`/sales/${chosen.saleId}`);
          const line = sale.lines[0]!;
          await setTime(day, 12, rnd.int(0, 59));
          await api.post('/returns', {
            saleId: sale.id,
            reasonId: returnReason,
            lines: [{ saleLineId: line.id, variantId: line.variantId, quantity: 1, condition: 'resell' }],
            refunds: [{ methodId: cashMethod, currencyCode: options.home.code, amount: line.net }],
          });
        }
      }

      // A damaged item now and then, written off.
      if (rnd.chance(0.04)) {
        const stock = [...onHand().keys()].filter((v) => own.some((p) => p.detail.variants.some((x) => x.id === v)));
        if (stock.length) {
          const report = await api.post('/damage-reports', { variantId: rnd.pick(stock), quantity: 1, reasonId: damageReason });
          await api.post(`/damage-reports/${report.id}/decision`, { decision: 'write_off' });
        }
      }

      // Every week: restocking, paying suppliers, the courier's cash, cash to the bank, supplies.
      await setTime(day, 18, 30);
      if (weekday === 1) {
        const stock = onHand();
        for (const supplier of [northwind, silkRoad]) {
          const lines = own
            .filter((p) => p.supplier === supplier)
            .flatMap((p) => p.detail.variants.filter((v) => (stock.get(v.id) ?? 0) < 2).map((v) => ({ variantId: v.id, quantity: rnd.int(3, 6), unitCost: nice(unit * p.cost) })));
          if (lines.length && !lastDay) await buy(supplier, lines, 0);
        }
        const due = await api.get<Array<{ supplierId: number; owed: number; overdue: number }>>('/payables');
        for (const balance of due) {
          if (balance.overdue > 0) await api.post('/supplier-payments', { supplierId: balance.supplierId, date: date(), accountId: bank, amount: balance.overdue });
        }
        await api.post('/expenses', { date: date(), categoryId: expenseCategory(/suppl/i), description: 'Bags and hangers', accountId: drawer, amount: nice(unit * 0.15) });
      }
      if (weekday === 5) {
        const dashboard = await api.get<{ courierCash: number }>('/dashboard');
        if (dashboard.courierCash > 0) await api.post('/courier-handovers', { courierId: courier, cashAmount: dashboard.courierCash });
      }
      if (weekday === 6) {
        const cash = (await api.get<MoneyAccountSummary[]>('/money-accounts')).find((a) => a.id === drawer)!.balance;
        const keep = nice(unit * 2);
        if (cash > keep * 2) await api.post('/money-movements', { kind: 'transfer', date: date(), fromAccountId: drawer, fromAmount: cash - keep, toAccountId: bank, note: 'Takings to the bank' });
      }

      // Every month: rent and wages, the consignors paid, the e-shop's commission paid.
      if (day.getDate() === 1) {
        await api.post('/expenses', { date: date(), categoryId: expenseCategory(/rent/i), description: 'Rent', accountId: bank, amount: nice(unit * 8) });
        await api.post('/expenses', { date: date(), categoryId: expenseCategory(/wage/i), description: "Clerk's wages", accountId: bank, amount: nice(unit * 6) });
      }
      if (day.getDate() === 5) {
        for (const consignor of [saran, anna]) {
          const owed = await api.get<{ unpaid: Array<{ id: number }> }>(`/consignors/${consignor}/account`);
          if (owed.unpaid.length) await api.post('/consignor-payouts', { consignorId: consignor, date: date(), accountId: bank, entryIds: owed.unpaid.map((e) => e.id) });
        }
      }
      if (day.getDate() === 10) {
        const dashboard = await api.get<{ eshopsOwed: Array<{ eshopId: number; owed: number }> }>('/dashboard');
        const owed = dashboard.eshopsOwed.find((e) => e.eshopId === eshop)?.owed ?? 0;
        if (owed > 0) await api.post('/eshop-payments', { eshopId: eshop, date: date(), accountId: bank, amount: owed, difference: 0 });
      }

      // The day close, with the drawer counted (once in a while a little short). Today isn't closed yet.
      if (!lastDay) {
        await setTime(day, 19, 0);
        const draft = await api.get<DayCloseDraft>('/day-close');
        if (!draft.closed) {
          const short = rnd.chance(0.1) ? 10 ** decimals : 0;
          await api.post('/day-close', { counts: draft.cash.map((c) => ({ accountId: c.accountId, counted: Math.max(0, c.expected - (c.accountId === drawer ? short : 0)) })) });
        }
      }
    }
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
  return { sales: salesMade, days };
}
