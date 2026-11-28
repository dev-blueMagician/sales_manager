/**
 * Deliveries (FR-S10 to FR-S12): waiting, out with a courier, delivered or failed. Cash on delivery stays with the
 * courier until it is handed over; what each courier holds is always known.
 */
import type { CourierBalance, DeliveryDetail, DeliveryStatus, deliveryUpdateSchema, handoverSchema } from '@sm/shared';
import { RATE_SCALE } from '@sm/shared';
import type { z } from 'zod';
import { isoUtc, localDate, type Clock } from '../clock';
import type { Db } from '../db/database';
import { conflict, invalid, notFound } from '../errors';
import type { Actor } from './audit';
import { addAccountEntry, homeCurrency } from './money';
import { made, nextNumber } from './records';
import { failSale, recordMoney } from './sales';

const SELECT = `
  SELECT d.*, s.number AS sale_number, c.name AS customer_name, k.name AS courier_name, e.name AS eshop_name, s.eshop_order_no,
    (SELECT sum(quantity) FROM sale_lines WHERE sale_id = d.sale_id) AS items
  FROM deliveries d JOIN sales s ON s.id = d.sale_id LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN couriers k ON k.id = d.courier_id
    LEFT JOIN eshops e ON e.id = s.eshop_id`;

interface Row {
  id: number;
  sale_id: number;
  sale_number: string;
  customer_name: string | null;
  address: string;
  phone: string;
  courier_id: number | null;
  courier_name: string | null;
  fee: number;
  courier_cost: number;
  cod_amount: number;
  status: DeliveryStatus;
  created_at: string;
  out_at: string | null;
  done_at: string | null;
  fail_reason: string | null;
  note: string | null;
  items: number;
  eshop_name: string | null;
  eshop_order_no: string | null;
}

function toDetail(row: Row): DeliveryDetail {
  return {
    id: row.id,
    saleId: row.sale_id,
    saleNumber: row.sale_number,
    customerName: row.customer_name,
    address: row.address,
    phone: row.phone,
    courierId: row.courier_id,
    courierName: row.courier_name,
    fee: row.fee,
    courierCost: row.courier_cost,
    cod: row.cod_amount,
    status: row.status,
    createdAt: row.created_at,
    outAt: row.out_at,
    doneAt: row.done_at,
    failReason: row.fail_reason,
    note: row.note,
    items: row.items,
    eshopName: row.eshop_name,
    eshopOrderNo: row.eshop_order_no,
  };
}

export function deliveryOfSale(db: Db, saleId: number): DeliveryDetail | null {
  const row = db.prepare(`${SELECT} WHERE d.sale_id = ?`).get(saleId) as Row | undefined;
  return row ? toDetail(row) : null;
}

/** Deliveries to deal with: waiting and out, and those finished in the last 30 days. */
export function listDeliveries(db: Db, clock: Clock, status: DeliveryStatus | 'open' | 'all'): DeliveryDetail[] {
  const since = isoUtc(clock.now() - 30 * 24 * 60 * 60 * 1000);
  const where =
    status === 'open' ? "d.status IN ('waiting', 'out')" : status === 'all' ? "(d.status IN ('waiting', 'out') OR d.created_at >= ?)" : 'd.status = ? AND d.created_at >= ?';
  const params = status === 'open' ? [] : status === 'all' ? [since] : [status, since];
  return (db.prepare(`${SELECT} WHERE ${where} ORDER BY d.status = 'out' DESC, d.status = 'waiting' DESC, d.id DESC LIMIT 500`).all(...params) as Row[]).map(toDetail);
}

/**
 * Moves a delivery on: out with a courier, delivered (the courier now holds the cash on delivery), or failed (the goods
 * come back and what was paid goes back, FR-S11). Back to waiting takes it from the courier.
 */
export function updateDelivery(db: Db, clock: Clock, actor: Actor, id: number, input: z.infer<typeof deliveryUpdateSchema>): { from: DeliveryStatus; to: DeliveryStatus } {
  return db.transaction(() => {
    const row = db.prepare('SELECT sale_id, status, courier_id, cod_amount FROM deliveries WHERE id = ?').get(id) as
      | { sale_id: number; status: DeliveryStatus; courier_id: number | null; cod_amount: number }
      | undefined;
    if (!row) throw notFound('That delivery');
    if (row.status === 'delivered' || row.status === 'failed' || row.status === 'cancelled') throw conflict('This delivery is finished.');
    const courierId = input.courierId === undefined ? row.courier_id : input.courierId;
    if (courierId !== null && input.courierId !== undefined) {
      const courier = db.prepare('SELECT active FROM couriers WHERE id = ?').get(courierId) as { active: number } | undefined;
      if (!courier || courier.active !== 1) throw invalid('Some fields are not valid.', { fields: { courierId: 'Not an active courier' } });
    }
    const now = isoUtc(clock.now());
    if (input.courierId !== undefined || input.courierCost !== undefined) {
      db.prepare('UPDATE deliveries SET courier_id = ?, courier_cost = ifnull(?, courier_cost) WHERE id = ?').run(courierId, input.courierCost ?? null, id);
    }
    switch (input.status) {
      case 'waiting':
        db.prepare("UPDATE deliveries SET status = 'waiting', out_at = NULL WHERE id = ?").run(id);
        break;
      case 'out':
        if (courierId === null) throw invalid('Some fields are not valid.', { fields: { courierId: 'Pick the courier' } });
        db.prepare("UPDATE deliveries SET status = 'out', out_at = ifnull(out_at, ?) WHERE id = ?").run(now, id);
        break;
      case 'delivered': {
        if (courierId === null) throw invalid('Some fields are not valid.', { fields: { courierId: 'Pick the courier' } });
        const home = homeCurrency(db)!;
        // The cash on delivery is now with the courier: the sale is paid, and the courier owes it (FR-S12).
        recordMoney(db, clock, actor, {
          saleId: row.sale_id,
          returnId: null,
          kind: 'cod',
          methodId: null,
          accountId: null,
          currencyCode: home.code,
          amount: row.cod_amount,
          rate: Number(RATE_SCALE),
          homeAmount: row.cod_amount,
          date: localDate(clock.now()),
        });
        db.prepare("UPDATE deliveries SET status = 'delivered', out_at = ifnull(out_at, ?), done_at = ? WHERE id = ?").run(now, now, id);
        break;
      }
      case 'failed': {
        failSale(db, clock, actor, row.sale_id);
        // A delivery that ends before any courier took it, such as an order the customer cancelled, is cancelled.
        const status: DeliveryStatus = courierId === null ? 'cancelled' : 'failed';
        db.prepare('UPDATE deliveries SET status = ?, done_at = ?, fail_reason = ? WHERE id = ?').run(status, now, input.reason, id);
        return { from: row.status, to: status };
      }
    }
    return { from: row.status, to: input.status };
  })();
}

// ---- Couriers' cash (FR-S12) ----

export function courierBalances(db: Db): CourierBalance[] {
  const couriers = db.prepare('SELECT id, name FROM couriers ORDER BY name').all() as Array<{ id: number; name: string }>;
  return couriers
    .map((courier) => {
      const collected = db
        .prepare("SELECT cod_amount, done_at FROM deliveries WHERE courier_id = ? AND status = 'delivered' AND cod_amount > 0 ORDER BY done_at, id")
        .all(courier.id) as Array<{ cod_amount: number; done_at: string }>;
      const handed = db.prepare('SELECT ifnull(sum(cash_amount + fees_kept), 0) AS n, ifnull(sum(fees_kept), 0) AS fees FROM courier_handovers WHERE courier_id = ?').get(courier.id) as {
        n: number;
        fees: number;
      };
      const costs = (
        db.prepare("SELECT ifnull(sum(courier_cost), 0) AS n FROM deliveries WHERE courier_id = ? AND status IN ('delivered', 'failed')").get(courier.id) as { n: number }
      ).n;
      const out = (db.prepare("SELECT count(*) AS n FROM deliveries WHERE courier_id = ? AND status = 'out'").get(courier.id) as { n: number }).n;
      const total = collected.reduce((sum, row) => sum + row.cod_amount, 0);
      // The oldest cash still held: handovers pay off the oldest deliveries first.
      let left = handed.n;
      let heldSince: string | null = null;
      for (const row of collected) {
        if (left >= row.cod_amount) {
          left -= row.cod_amount;
          continue;
        }
        heldSince = row.done_at;
        break;
      }
      return { courierId: courier.id, courierName: courier.name, held: total - handed.n, heldSince, feesOwed: costs - handed.fees, out };
    })
    .filter((balance) => balance.held !== 0 || balance.feesOwed !== 0 || balance.out > 0);
}

/** The courier hands over the cash collected, keeping their fee if agreed (FR-S12). */
export function recordHandover(db: Db, clock: Clock, actor: Actor, input: z.infer<typeof handoverSchema>): number {
  const balance = courierBalances(db).find((item) => item.courierId === input.courierId);
  if (!db.prepare('SELECT 1 FROM couriers WHERE id = ?').get(input.courierId)) throw notFound('That courier');
  const held = balance?.held ?? 0;
  if (input.cashAmount + input.feesKept === 0) throw invalid('Some fields are not valid.', { fields: { cashAmount: 'More than 0' } });
  if (input.cashAmount + input.feesKept > held) throw invalid('Some fields are not valid.', { fields: { cashAmount: 'More than the courier holds' } });
  const home = homeCurrency(db)!;
  // Cash on delivery is always in the home currency, so it goes into that drawer unless another is named.
  const account = (
    input.accountId === undefined
      ? db.prepare("SELECT id FROM money_accounts WHERE kind = 'cash' AND currency_code = ? AND active = 1").get(home.code)
      : db.prepare("SELECT id FROM money_accounts WHERE id = ? AND kind = 'cash' AND currency_code = ? AND active = 1").get(input.accountId, home.code)
  ) as { id: number } | undefined;
  if (input.cashAmount > 0 && !account) throw invalid('Some fields are not valid.', { fields: { accountId: `Pick the ${home.code} cash drawer` } });
  const today = localDate(clock.now());
  return db.transaction(() => {
    const id = Number(
      db
        .prepare(
          `INSERT INTO courier_handovers (number, courier_id, handover_date, account_id, cash_amount, fees_kept, note, created_at, created_by, created_device)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(nextNumber(db, 'HO', today), input.courierId, today, input.cashAmount > 0 ? account!.id : null, input.cashAmount, input.feesKept, input.note, ...made(clock, actor))
        .lastInsertRowid,
    );
    if (input.cashAmount > 0) addAccountEntry(db, clock, actor, { accountId: account!.id, amount: input.cashAmount, kind: 'cod_handover', doc: { type: 'handover', id, date: today } });
    return id;
  })();
}
