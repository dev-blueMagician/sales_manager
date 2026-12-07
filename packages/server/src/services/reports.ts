/**
 * Reports (section 11). Every figure comes from the ledgers and documents the rest of the app writes: sales and their
 * lines, customer returns, the stock ledger, money account entries, and what e-shops, consignors and suppliers owe.
 * A report is a set of headline figures and of sections, each a table that can also be drawn as a chart.
 */
import {
  previousPeriod,
  periodKeys,
  sameLastYear,
  toHome,
  type ReportColumn,
  type ReportFigure,
  type ReportGroup,
  type ReportQuery,
  type ReportResult,
  type ReportSection,
} from '@sm/shared';
import { localDate, type Clock } from '../clock';
import type { Db } from '../db/database';
import { getCurrency, homeCurrency, rateOn } from './money';
import { addDays } from './records';
import { getSalesSettings } from './settings';

interface Range {
  from: string;
  to: string;
}
type Row = Record<string, string | number | null>;
type Body = Omit<ReportResult, 'report'>;

/** The period a date column falls in, in SQL; the same keys as `periodKey` in the browser. */
export function periodSql(column: string, group: ReportGroup): string {
  switch (group) {
    case 'day':
      return column;
    case 'week':
      return `date(${column}, printf('-%d days', (CAST(strftime('%w', ${column}) AS INTEGER) + 6) % 7))`;
    case 'month':
      return `substr(${column}, 1, 7)`;
    case 'quarter':
      return `substr(${column}, 1, 4) || '-Q' || ((CAST(substr(${column}, 6, 2) AS INTEGER) + 2) / 3)`;
    case 'year':
      return `substr(${column}, 1, 4)`;
  }
}

const bp = (part: number, whole: number) => (whole === 0 ? null : Math.round((part * 10_000) / whole));
const sum = (rows: Row[], key: string) => rows.reduce((total, row) => total + (Number(row[key]) || 0), 0);
const col = (key: string, kind: ReportColumn['kind'], labels?: string): ReportColumn => (labels ? { key, kind, labels } : { key, kind });

/** Fills every period of the range, so periods with nothing in them show as 0. */
function byPeriod(range: Range, group: ReportGroup, sources: Array<{ rows: Array<{ period: string } & Row>; fields: string[] }>): Row[] {
  const table = new Map<string, Row>();
  for (const key of periodKeys(range.from, range.to, group)) table.set(key, { period: key });
  for (const source of sources) {
    for (const row of source.rows) {
      const target = table.get(row.period) ?? table.set(row.period, { period: row.period }).get(row.period)!;
      for (const field of source.fields) target[field] = (Number(target[field]) || 0) + (Number(row[field]) || 0);
    }
  }
  return [...table.values()].sort((a, b) => String(a.period).localeCompare(String(b.period)));
}

function fillZeros(rows: Row[], fields: string[]): Row[] {
  for (const row of rows) for (const field of fields) row[field] = Number(row[field]) || 0;
  return rows;
}

/** The comparison period asked for, if any. */
function comparison(query: ReportQuery): Range | null {
  if (query.compare === 'previous') return previousPeriod(query.from, query.to);
  if (query.compare === 'lastYear') return sameLastYear(query.from, query.to);
  return null;
}

function figures(keys: Array<[string, ReportColumn['kind']]>, now: Record<string, number>, before: Record<string, number> | null): ReportFigure[] {
  return keys.map(([key, kind]) => ({ key, kind, value: now[key] ?? 0, compare: before ? (before[key] ?? 0) : null }));
}

// ---- Sales and profit (FR-R1, FR-R2) ----

function salesTotals(db: Db, range: Range): Record<string, number> {
  const sales = db
    .prepare(
      `SELECT count(*) AS count, ifnull(sum(list_total), 0) AS gross, ifnull(sum(list_total - goods_total), 0) AS discounts, ifnull(sum(goods_total), 0) AS goods,
         ifnull(sum(delivery_fee), 0) AS deliveryFees,
         ifnull(sum((SELECT sum(quantity) FROM sale_lines WHERE sale_id = s.id)), 0) AS items
       FROM sales s WHERE status = 'completed' AND sale_date BETWEEN ? AND ?`,
    )
    .get(range.from, range.to) as { count: number; gross: number; discounts: number; goods: number; deliveryFees: number; items: number };
  const returns = (
    db.prepare('SELECT ifnull(sum(l.refund), 0) AS n FROM return_lines l JOIN customer_returns r ON r.id = l.return_id WHERE r.return_date BETWEEN ? AND ?').get(range.from, range.to) as { n: number }
  ).n;
  return {
    gross: sales.gross,
    discounts: sales.discounts,
    returns,
    net: sales.goods - returns,
    count: sales.count,
    items: sales.items,
    average: sales.count ? Math.round(sales.goods / sales.count) : 0,
    deliveryFees: sales.deliveryFees,
  };
}

function salesReport(db: Db, query: ReportQuery): Body {
  const range = { from: query.from, to: query.to };
  const p = periodSql('s.sale_date', query.group);
  const periods = byPeriod(range, query.group, [
    {
      rows: db
        .prepare(
          `SELECT ${p} AS period, count(*) AS count, sum(list_total) AS gross, sum(list_total - goods_total) AS discounts, sum(goods_total) AS goods,
             sum((SELECT sum(quantity) FROM sale_lines WHERE sale_id = s.id)) AS items
           FROM sales s WHERE status = 'completed' AND sale_date BETWEEN ? AND ? GROUP BY period`,
        )
        .all(range.from, range.to) as Array<{ period: string } & Row>,
      fields: ['count', 'gross', 'discounts', 'goods', 'items'],
    },
    {
      rows: db
        .prepare(`SELECT ${periodSql('r.return_date', query.group)} AS period, sum(l.refund) AS returns FROM return_lines l JOIN customer_returns r ON r.id = l.return_id WHERE r.return_date BETWEEN ? AND ? GROUP BY period`)
        .all(range.from, range.to) as Array<{ period: string } & Row>,
      fields: ['returns'],
    },
  ]);
  for (const row of fillZeros(periods, ['count', 'gross', 'discounts', 'goods', 'items', 'returns'])) {
    row.net = Number(row.goods) - Number(row.returns);
    row.average = row.count ? Math.round(Number(row.goods) / Number(row.count)) : 0;
    delete row.goods;
  }
  // By channel: in the store, for delivery, and each e-shop; goods brought back count against the sale's channel.
  const channels = db
    .prepare(
      `SELECT CASE WHEN s.channel = 'eshop' THEN e.name ELSE s.channel END AS channel, s.channel = 'eshop' AS isEshop, count(*) AS count, sum(s.goods_total) AS goods
       FROM sales s LEFT JOIN eshops e ON e.id = s.eshop_id WHERE s.status = 'completed' AND s.sale_date BETWEEN ? AND ? GROUP BY 1, 2 ORDER BY 2, 1`,
    )
    .all(range.from, range.to) as Array<{ channel: string; isEshop: number; count: number; goods: number }>;
  const channelReturns = new Map(
    (
      db
        .prepare(
          `SELECT CASE WHEN s.channel = 'eshop' THEN e.name ELSE ifnull(s.channel, 'store') END AS channel, sum(l.refund) AS refund
           FROM return_lines l JOIN customer_returns r ON r.id = l.return_id LEFT JOIN sales s ON s.id = r.sale_id LEFT JOIN eshops e ON e.id = s.eshop_id
           WHERE r.return_date BETWEEN ? AND ? GROUP BY 1`,
        )
        .all(range.from, range.to) as Array<{ channel: string; refund: number }>
    ).map((row) => [row.channel, row.refund]),
  );
  const channelRows: Row[] = channels.map((row) => ({ channel: row.isEshop ? row.channel : `channels.${row.channel}`, count: row.count, returns: channelReturns.get(row.channel) ?? 0, net: row.goods - (channelReturns.get(row.channel) ?? 0) }));
  // By owner: our goods, and consigned goods at their full price.
  const owners = db
    .prepare(
      `SELECT l.consignor_id IS NOT NULL AS consigned, sum(l.quantity) AS items, sum(l.net) AS net FROM sale_lines l JOIN sales s ON s.id = l.sale_id
       WHERE s.status = 'completed' AND s.sale_date BETWEEN ? AND ? GROUP BY 1`,
    )
    .all(range.from, range.to) as Array<{ consigned: number; items: number; net: number }>;
  const ownerReturns = db
    .prepare(
      `SELECT sl.consignor_id IS NOT NULL AS consigned, sum(l.quantity) AS items, sum(l.refund) AS refund FROM return_lines l JOIN customer_returns r ON r.id = l.return_id
       LEFT JOIN sale_lines sl ON sl.id = l.sale_line_id WHERE r.return_date BETWEEN ? AND ? GROUP BY 1`,
    )
    .all(range.from, range.to) as Array<{ consigned: number; items: number; refund: number }>;
  const ownerRows: Row[] = [0, 1].map((consigned) => {
    const sold = owners.find((row) => row.consigned === consigned);
    const back = ownerReturns.find((row) => row.consigned === consigned);
    return { owner: consigned ? 'reports.owners.consigned' : 'reports.owners.own', items: (sold?.items ?? 0) - (back?.items ?? 0), net: (sold?.net ?? 0) - (back?.refund ?? 0) };
  });
  const compare = comparison(query);
  const keys: Array<[string, ReportColumn['kind']]> = [
    ['net', 'money'],
    ['gross', 'money'],
    ['discounts', 'money'],
    ['returns', 'money'],
    ['count', 'count'],
    ['items', 'count'],
    ['average', 'money'],
  ];
  return {
    ...base(query, compare),
    figures: figures(keys, salesTotals(db, range), compare ? salesTotals(db, compare) : null),
    sections: [
      {
        key: 'byPeriod',
        columns: [col('period', 'period'), col('count', 'count'), col('items', 'count'), col('gross', 'money'), col('discounts', 'money'), col('returns', 'money'), col('net', 'money'), col('average', 'money')],
        rows: periods,
        totals: { period: null, count: sum(periods, 'count'), items: sum(periods, 'items'), gross: sum(periods, 'gross'), discounts: sum(periods, 'discounts'), returns: sum(periods, 'returns'), net: sum(periods, 'net'), average: null },
        chart: { label: 'period', values: ['net'], type: 'bar' },
      },
      {
        key: 'byChannel',
        columns: [col('channel', 'label'), col('count', 'count'), col('returns', 'money'), col('net', 'money')],
        rows: channelRows,
        totals: { channel: null, count: sum(channelRows, 'count'), returns: sum(channelRows, 'returns'), net: sum(channelRows, 'net') },
        chart: { label: 'channel', values: ['net'], type: 'bar' },
      },
      {
        key: 'byOwner',
        columns: [col('owner', 'label'), col('items', 'count'), col('net', 'money')],
        rows: ownerRows,
        totals: { owner: null, items: sum(ownerRows, 'items'), net: sum(ownerRows, 'net') },
        chart: { label: 'owner', values: ['net'], type: 'bar' },
      },
    ],
  };
}

/** The lines of the profit statement (FR-R2) for a range, each grouped by period when `group` is given. */
function profitParts(db: Db, range: Range, group: ReportGroup | null): Map<string, Record<string, number>> {
  const p = (column: string) => (group ? periodSql(column, group) : `'all'`);
  const out = new Map<string, Record<string, number>>();
  const add = (rows: Array<{ period: string; value: number | null }>, field: string, sign = 1) => {
    for (const row of rows) {
      const target = out.get(row.period) ?? out.set(row.period, {}).get(row.period)!;
      target[field] = (target[field] ?? 0) + sign * (row.value ?? 0);
    }
  };
  const all = (sql: string, ...params: unknown[]) => db.prepare(sql).all(...params) as Array<{ period: string; value: number | null }>;
  const { from, to } = range;
  add(all(`SELECT ${p('s.sale_date')} AS period, sum(goods_total) AS value FROM sales s WHERE status = 'completed' AND sale_date BETWEEN ? AND ? GROUP BY period`, from, to), 'netSales');
  add(all(`SELECT ${p('r.return_date')} AS period, sum(l.refund) AS value FROM return_lines l JOIN customer_returns r ON r.id = l.return_id WHERE r.return_date BETWEEN ? AND ? GROUP BY period`, from, to), 'netSales', -1);
  add(all(`SELECT ${p('s.sale_date')} AS period, sum(l.cost) AS value FROM sale_lines l JOIN sales s ON s.id = l.sale_id WHERE s.status = 'completed' AND s.sale_date BETWEEN ? AND ? GROUP BY period`, from, to), 'cogs');
  add(all(`SELECT ${p('r.return_date')} AS period, sum(l.cost) AS value FROM return_lines l JOIN customer_returns r ON r.id = l.return_id WHERE r.return_date BETWEEN ? AND ? GROUP BY period`, from, to), 'cogs', -1);
  // E-shops: the commission and fee on each order, less what came back with returned goods, plus what they kept on
  // returns and failed deliveries, and payment differences (FR-E4 to FR-E6). A difference settles what the store owes
  // without money, so it lowers the cost; before e-shops became introducers (eshop_entries, migration 9) a difference
  // settled what an e-shop owed us, so it was a cost.
  add(all(`SELECT ${p('s.sale_date')} AS period, sum(eshop_commission + eshop_order_fee) AS value FROM sales s WHERE status = 'completed' AND channel = 'eshop' AND sale_date BETWEEN ? AND ? GROUP BY period`, from, to), 'eshopFees');
  add(all(`SELECT ${p('r.return_date')} AS period, sum(l.commission) AS value FROM return_lines l JOIN customer_returns r ON r.id = l.return_id WHERE r.return_date BETWEEN ? AND ? GROUP BY period`, from, to), 'eshopFees', -1);
  add(
    all(
      `SELECT ${p('e.business_date')} AS period, sum(e.fee + CASE WHEN e.kind = 'failed' THEN s.eshop_order_fee ELSE 0 END - CASE WHEN e.kind = 'difference' THEN e.amount ELSE 0 END) AS value
       FROM eshop_entries e LEFT JOIN sales s ON s.id = e.sale_id WHERE e.kind IN ('return', 'failed', 'difference') AND e.business_date BETWEEN ? AND ? GROUP BY period`,
      from,
      to,
    ),
    'eshopFees',
  );
  add(
    all(
      `SELECT ${p('e.business_date')} AS period, sum(e.kept + CASE WHEN e.kind = 'failed' THEN s.eshop_order_fee ELSE 0 END + CASE WHEN e.kind = 'difference' THEN e.amount ELSE 0 END) AS value
       FROM eshop_commission_entries e LEFT JOIN sales s ON s.id = e.sale_id WHERE e.kind IN ('return', 'failed', 'difference') AND e.business_date BETWEEN ? AND ? GROUP BY period`,
      from,
      to,
    ),
    'eshopFees',
  );
  add(all(`SELECT ${p('business_date')} AS period, sum(merchant_fee) AS value FROM sale_payments WHERE business_date BETWEEN ? AND ? GROUP BY period`, from, to), 'merchantFees');
  add(
    all(
      `SELECT ${p('s.sale_date')} AS period, sum(ifnull(d.courier_cost, 0) - s.delivery_fee) AS value FROM sales s LEFT JOIN deliveries d ON d.sale_id = s.id
       WHERE s.status = 'completed' AND s.sale_date BETWEEN ? AND ? GROUP BY period`,
      from,
      to,
    ),
    'deliveryNet',
  );
  add(all(`SELECT ${p('expense_date')} AS period, sum(home_amount) AS value FROM expenses WHERE voided_at IS NULL AND expense_date BETWEEN ? AND ? GROUP BY period`, from, to), 'expenses');
  // Damaged goods written off and stock count or correction differences, and damaged consigned goods paid for.
  add(
    all(`SELECT ${p('business_date')} AS period, -sum(value) AS value FROM stock_movements WHERE kind IN ('write_off', 'count', 'adjustment') AND business_date BETWEEN ? AND ? GROUP BY period`, from, to),
    'stockLosses',
  );
  add(all(`SELECT ${p('business_date')} AS period, sum(amount) AS value FROM consignor_entries WHERE kind = 'damage' AND business_date BETWEEN ? AND ? GROUP BY period`, from, to), 'stockLosses');
  // Cash count differences, each converted at its day's rate: a shortfall is a loss.
  const home = homeCurrency(db)!;
  const differences = db
    .prepare(
      `SELECT ${p('e.business_date')} AS period, e.business_date AS date, a.currency_code AS code, sum(e.amount) AS amount FROM account_entries e JOIN money_accounts a ON a.id = e.account_id
       WHERE e.kind = 'cash_difference' AND e.business_date BETWEEN ? AND ? GROUP BY 1, 2, 3`,
    )
    .all(from, to) as Array<{ period: string; date: string; code: string; amount: number }>;
  add(
    differences.map((row) => ({ period: row.period, value: -inHome(db, row.code, row.amount, row.date, home) })),
    'cashDifferences',
  );
  for (const parts of out.values()) {
    for (const key of ['netSales', 'cogs', 'eshopFees', 'merchantFees', 'deliveryNet', 'expenses', 'stockLosses', 'cashDifferences']) parts[key] = parts[key] ?? 0;
    parts.grossProfit = parts.netSales! - parts.cogs! - parts.eshopFees! - parts.merchantFees! - parts.deliveryNet!;
    parts.netProfit = parts.grossProfit - parts.expenses! - parts.stockLosses! - parts.cashDifferences!;
  }
  return out;
}

/** An amount in a currency, in the home currency at the rate of that date (the latest before it). */
function inHome(db: Db, code: string, amount: number, date: string, home = homeCurrency(db)!): number {
  if (code === home.code) return amount;
  const rate = rateOn(db, code, date);
  return rate ? toHome(amount, getCurrency(db, code)!.decimals, rate.rate, home.decimals) : 0;
}

const PROFIT_LINES = ['netSales', 'cogs', 'eshopFees', 'merchantFees', 'deliveryNet', 'grossProfit', 'expenses', 'stockLosses', 'cashDifferences', 'netProfit'] as const;

export function profitTotals(db: Db, range: Range): Record<string, number> {
  const parts = profitParts(db, range, null).get('all') ?? {};
  const totals: Record<string, number> = {};
  for (const key of PROFIT_LINES) totals[key] = parts[key] ?? 0;
  // Consigned goods count in sales at their full price; only our share is our income (FR-R2).
  const consigned = db
    .prepare(
      `SELECT ifnull(sum(l.net), 0) AS net, ifnull(sum(l.payout), 0) AS payout FROM sale_lines l JOIN sales s ON s.id = l.sale_id
       WHERE l.consignor_id IS NOT NULL AND s.status = 'completed' AND s.sale_date BETWEEN ? AND ?`,
    )
    .get(range.from, range.to) as { net: number; payout: number };
  const consignedBack = db
    .prepare(
      `SELECT ifnull(sum(l.refund), 0) AS refund, ifnull(sum(l.payout), 0) AS payout FROM return_lines l JOIN customer_returns r ON r.id = l.return_id
       LEFT JOIN sale_lines sl ON sl.id = l.sale_line_id WHERE (sl.consignor_id IS NOT NULL OR l.payout > 0) AND r.return_date BETWEEN ? AND ?`,
    )
    .get(range.from, range.to) as { refund: number; payout: number };
  totals.consignedSales = consigned.net - consignedBack.refund;
  totals.consignedShare = totals.consignedSales - (consigned.payout - consignedBack.payout);
  totals.margin = totals.netSales ? Math.round((totals.grossProfit! * 10_000) / totals.netSales) : 0;
  return totals;
}

function profitReport(db: Db, query: ReportQuery): Body {
  const range = { from: query.from, to: query.to };
  const compare = comparison(query);
  const now = profitTotals(db, range);
  const before = compare ? profitTotals(db, compare) : null;
  const parts = profitParts(db, range, query.group);
  const rows: Row[] = periodKeys(range.from, range.to, query.group).map((period) => {
    const row: Row = { period };
    for (const key of PROFIT_LINES) row[key] = parts.get(period)?.[key] ?? 0;
    return row;
  });
  const statement: Row[] = [...PROFIT_LINES, 'consignedSales', 'consignedShare'].map((line) => ({
    line: `reports.profitLines.${line}`,
    amount: now[line] ?? 0,
    ...(before ? { compare: before[line] ?? 0 } : {}),
  }));
  return {
    ...base(query, compare),
    figures: figures(
      [
        ['netSales', 'money'],
        ['grossProfit', 'money'],
        ['netProfit', 'money'],
        ['margin', 'percent'],
      ],
      now,
      before,
    ),
    sections: [
      {
        key: 'statement',
        columns: [col('line', 'label'), col('amount', 'money'), ...(before ? [col('compare', 'money')] : [])],
        rows: statement,
        totals: null,
        chart: null,
      },
      {
        key: 'byPeriod',
        columns: [col('period', 'period'), ...PROFIT_LINES.map((key) => col(key, 'money'))],
        rows,
        totals: Object.fromEntries([['period', null], ...PROFIT_LINES.map((key) => [key, sum(rows, key)])]),
        chart: { label: 'period', values: ['grossProfit', 'netProfit'], type: 'line' },
      },
    ],
  };
}

// ---- By dimension (FR-R3 to FR-R6, FR-R11) ----

interface Dimension {
  key: string;
  labels: Array<{ column: ReportColumn; sql: string }>;
  stock: boolean;
}

const CATEGORY_NAME = `CASE WHEN cp.name IS NULL THEN c.name ELSE cp.name || ' > ' || c.name END`;
const DIMENSIONS: Record<'product' | 'variant' | 'category' | 'brand' | 'supplier' | 'clerk', Dimension> = {
  product: { key: 'p.id', labels: [{ column: col('code', 'text'), sql: 'p.code' }, { column: col('title', 'text'), sql: 'p.title' }], stock: true },
  variant: {
    key: 'v.id',
    labels: [
      { column: col('sku', 'text'), sql: 'v.sku' },
      { column: col('title', 'text'), sql: 'p.title' },
      { column: col('size', 'text'), sql: 'sz.name' },
      { column: col('colour', 'text'), sql: 'co.name' },
    ],
    stock: true,
  },
  category: { key: 'p.category_id', labels: [{ column: col('category', 'text'), sql: CATEGORY_NAME }], stock: true },
  brand: { key: 'p.brand_id', labels: [{ column: col('brand', 'text'), sql: 'b.name' }], stock: true },
  supplier: { key: 'su.id', labels: [{ column: col('supplier', 'text'), sql: 'su.name' }], stock: true },
  clerk: { key: 'u.id', labels: [{ column: col('clerk', 'text'), sql: 'u.display_name' }], stock: false },
};

const ITEM_JOINS = `
  JOIN variants v ON v.id = l.variant_id JOIN products p ON p.id = v.product_id
  LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN categories cp ON cp.id = c.parent_id LEFT JOIN brands b ON b.id = p.brand_id
  LEFT JOIN sizes sz ON sz.id = v.size_id LEFT JOIN colours co ON co.id = v.colour_id
  LEFT JOIN suppliers su ON su.id = ifnull(p.owner_supplier_id, p.default_supplier_id)`;

function itemFilter(query: ReportQuery, params: unknown[]): string {
  const where: string[] = [];
  if (query.categoryId) {
    where.push('(p.category_id = ? OR c.parent_id = ?)');
    params.push(query.categoryId, query.categoryId);
  }
  if (query.brandId) {
    where.push('p.brand_id = ?');
    params.push(query.brandId);
  }
  return where.length ? ` AND ${where.join(' AND ')}` : '';
}

/** Quantity sold, net sales, profit and margin, goods brought back and stock now, for each item of a dimension. */
function dimensionRows(db: Db, query: ReportQuery, dimension: Dimension): Row[] {
  const labelSql = dimension.labels.map((label) => `${label.sql} AS "${label.column.key}"`).join(', ');
  const salesParams: unknown[] = [query.from, query.to];
  const sold = db
    .prepare(
      `SELECT ${dimension.key} AS k, ${labelSql}, sum(l.quantity) AS qty, sum(l.net) AS net, sum(l.cost) AS cost, sum(l.commission) AS commission
       FROM sale_lines l JOIN sales s ON s.id = l.sale_id ${ITEM_JOINS} LEFT JOIN users u ON u.id = s.created_by
       WHERE s.status = 'completed' AND s.sale_date BETWEEN ? AND ?${itemFilter(query, salesParams)} GROUP BY k`,
    )
    .all(...salesParams) as Row[];
  const returnParams: unknown[] = [query.from, query.to];
  const back = db
    .prepare(
      `SELECT ${dimension.key} AS k, ${labelSql}, sum(l.quantity) AS qty, sum(l.refund) AS refund, sum(l.cost) AS cost, sum(l.commission) AS commission
       FROM return_lines l JOIN customer_returns r ON r.id = l.return_id LEFT JOIN sales s ON s.id = r.sale_id ${ITEM_JOINS} LEFT JOIN users u ON u.id = ifnull(s.created_by, r.created_by)
       WHERE r.return_date BETWEEN ? AND ?${itemFilter(query, returnParams)} GROUP BY k`,
    )
    .all(...returnParams) as Row[];
  const stockParams: unknown[] = [];
  const stock = dimension.stock
    ? (db
        .prepare(
          `SELECT ${dimension.key} AS k, ${labelSql}, sum(l.quantity) AS onHand FROM stock_values l ${ITEM_JOINS} LEFT JOIN users u ON 0
           WHERE l.quantity <> 0${itemFilter(query, stockParams)} GROUP BY k`,
        )
        .all(...stockParams) as Row[])
    : [];
  const rows = new Map<string, Row>();
  const take = (row: Row) => {
    const key = String(row.k);
    if (!rows.has(key)) {
      const fresh: Row = {};
      for (const label of dimension.labels) fresh[label.column.key] = row[label.column.key] ?? null;
      Object.assign(fresh, { qty: 0, net: 0, cost: 0, commission: 0, returnedQty: 0, returned: 0, onHand: 0 });
      rows.set(key, fresh);
    }
    return rows.get(key)!;
  };
  for (const row of sold) Object.assign(take(row), { qty: row.qty ?? 0, net: row.net ?? 0, cost: row.cost ?? 0, commission: row.commission ?? 0 });
  for (const row of back) {
    const target = take(row);
    target.returnedQty = row.qty ?? 0;
    target.returned = row.refund ?? 0;
    target.cost = Number(target.cost) - Number(row.cost);
    target.commission = Number(target.commission) - Number(row.commission);
  }
  for (const row of stock) take(row).onHand = row.onHand ?? 0;
  return [...rows.values()]
    .map((row) => {
      const net = Number(row.net) - Number(row.returned);
      const profit = net - Number(row.cost) - Number(row.commission);
      const { cost: _cost, commission: _commission, ...rest } = row;
      return { ...rest, qty: Number(row.qty) - Number(row.returnedQty), net, profit, margin: bp(profit, net) } as Row;
    })
    .sort((a, b) => Number(b.net) - Number(a.net) || String(a[dimension.labels[0]!.column.key] ?? '').localeCompare(String(b[dimension.labels[0]!.column.key] ?? '')));
}

const MEASURES: ReportColumn[] = [col('qty', 'count'), col('net', 'money'), col('profit', 'money'), col('margin', 'percent'), col('returnedQty', 'count'), col('returned', 'money')];

function dimensionSection(key: string, dimension: Dimension, rows: Row[], extra: ReportColumn[] = []): ReportSection {
  const stock = dimension.stock ? [col('onHand', 'count')] : [];
  const totals: Row = {};
  for (const label of dimension.labels) totals[label.column.key] = null;
  for (const measure of [...MEASURES, ...stock, ...extra]) totals[measure.key] = measure.kind === 'percent' ? null : sum(rows, measure.key);
  totals.margin = bp(Number(totals.profit), Number(totals.net));
  return {
    key,
    columns: [...dimension.labels.map((label) => label.column), ...MEASURES, ...stock, ...extra],
    rows,
    totals,
    chart: { label: dimension.labels[dimension.labels.length > 1 ? 1 : 0]!.column.key, values: ['net', 'profit'], type: 'bar' },
  };
}

function dimensionReport(db: Db, query: ReportQuery, report: 'products' | 'categories' | 'brands' | 'clerks'): Body {
  const which = report === 'products' ? query.detail : report === 'categories' ? 'category' : report === 'brands' ? 'brand' : 'clerk';
  const dimension = DIMENSIONS[which];
  const rows = dimensionRows(db, query, dimension);
  return { ...base(query, null), figures: [], sections: [dimensionSection(report, dimension, rows)] };
}

function suppliersReport(db: Db, query: ReportQuery): Body {
  const rows = dimensionRows(db, query, DIMENSIONS.supplier).filter((row) => row.supplier !== null);
  const today = query.to;
  const purchases = new Map(
    (
      db.prepare('SELECT supplier_id AS id, sum(total_home) AS n FROM purchases WHERE reversed_at IS NULL AND purchase_date BETWEEN ? AND ? GROUP BY 1').all(query.from, query.to) as Array<{ id: number; n: number }>
    ).map((row) => [row.id, row.n]),
  );
  const returned = new Map(
    (
      db
        .prepare(
          `SELECT r.supplier_id AS id, sum(l.value_home) AS n FROM supplier_return_lines l JOIN supplier_returns r ON r.id = l.return_id
           WHERE r.reversed_at IS NULL AND r.return_date BETWEEN ? AND ? GROUP BY 1`,
        )
        .all(query.from, query.to) as Array<{ id: number; n: number }>
    ).map((row) => [row.id, row.n]),
  );
  const owed = suppliersOwedAt(db, today);
  const names = db.prepare('SELECT id, name FROM suppliers WHERE sells_to_us = 1 OR consigns_to_us = 1').all() as Array<{ id: number; name: string }>;
  const byName = new Map(rows.map((row) => [row.supplier, row]));
  for (const supplier of names) {
    const row = byName.get(supplier.name) ?? { supplier: supplier.name, qty: 0, net: 0, profit: 0, margin: null, returnedQty: 0, returned: 0, onHand: 0 };
    row.purchases = purchases.get(supplier.id) ?? 0;
    row.returnedToThem = returned.get(supplier.id) ?? 0;
    row.owed = owed.bySupplier.get(supplier.id) ?? 0;
    if (!byName.has(supplier.name) && (row.purchases || row.returnedToThem || row.owed)) rows.push(row);
  }
  for (const row of rows) for (const key of ['purchases', 'returnedToThem', 'owed']) row[key] = row[key] ?? 0;
  const extra = [col('purchases', 'money'), col('returnedToThem', 'money'), col('owed', 'money')];
  return { ...base(query, null), figures: [], sections: [dimensionSection('suppliers', DIMENSIONS.supplier, rows, extra)] };
}

/** What we owe suppliers at the end of a date, in the home currency at that date's rate. */
function suppliersOwedAt(db: Db, date: string): { total: number; bySupplier: Map<number, number> } {
  const notReversed = `(reversed_at IS NULL OR date(reversed_at) > @date)`;
  const rows = db
    .prepare(
      `SELECT supplier_id, currency_code, sum(owed) AS owed FROM (
         SELECT supplier_id, currency_code, total AS owed FROM purchases WHERE purchase_date <= @date AND ${notReversed}
         UNION ALL SELECT supplier_id, currency_code, -amount FROM supplier_payments WHERE payment_date <= @date AND ${notReversed}
         UNION ALL SELECT supplier_id, currency_code, -amount FROM supplier_returns WHERE return_date <= @date AND refund_account_id IS NULL AND ${notReversed}
       ) GROUP BY 1, 2`,
    )
    .all({ date }) as Array<{ supplier_id: number; currency_code: string; owed: number }>;
  const bySupplier = new Map<number, number>();
  let total = 0;
  for (const row of rows) {
    const home = inHome(db, row.currency_code, row.owed, date);
    bySupplier.set(row.supplier_id, (bySupplier.get(row.supplier_id) ?? 0) + home);
    total += home;
  }
  return { total, bySupplier };
}

// ---- Couriers, e-shops, consignors, customers (FR-R7 to FR-R10) ----

function couriersReport(db: Db, query: ReportQuery): Body {
  const rows = db
    .prepare(
      `SELECT k.id, k.name AS courier, count(d.id) AS deliveries, ifnull(sum(d.status = 'delivered'), 0) AS delivered, ifnull(sum(d.status = 'failed'), 0) AS failed,
         ifnull(sum(CASE WHEN d.status IN ('delivered', 'failed') THEN d.courier_cost END), 0) AS feesPaid,
         ifnull(sum(CASE WHEN d.status = 'delivered' THEN d.cod_amount END), 0) AS codCollected,
         avg(CASE WHEN d.status = 'delivered' THEN julianday(d.done_at) - julianday(d.created_at) END) AS days
       FROM couriers k LEFT JOIN deliveries d ON d.courier_id = k.id AND d.sale_id IN (SELECT id FROM sales WHERE sale_date BETWEEN ? AND ?)
       GROUP BY k.id ORDER BY deliveries DESC, k.name`,
    )
    .all(query.from, query.to) as Array<Row & { id: number; days: number | null }>;
  // Cash still held now: collected less handed over, whatever the period.
  const held = new Map(
    (
      db
        .prepare(
          `SELECT k.id, (SELECT ifnull(sum(cod_amount), 0) FROM deliveries WHERE courier_id = k.id AND status = 'delivered')
             - (SELECT ifnull(sum(cash_amount + fees_kept), 0) FROM courier_handovers WHERE courier_id = k.id) AS held FROM couriers k`,
        )
        .all() as Array<{ id: number; held: number }>
    ).map((row) => [row.id, row.held]),
  );
  const shown = rows.map(({ id, days, ...row }) => ({ ...row, held: held.get(id) ?? 0, days: days === null ? null : Math.round(days * 10) / 10 }));
  return {
    ...base(query, null),
    figures: [],
    sections: [
      {
        key: 'couriers',
        columns: [col('courier', 'text'), col('deliveries', 'count'), col('delivered', 'count'), col('failed', 'count'), col('feesPaid', 'money'), col('codCollected', 'money'), col('held', 'money'), col('days', 'days')],
        rows: shown,
        totals: { courier: null, deliveries: sum(shown, 'deliveries'), delivered: sum(shown, 'delivered'), failed: sum(shown, 'failed'), feesPaid: sum(shown, 'feesPaid'), codCollected: sum(shown, 'codCollected'), held: sum(shown, 'held'), days: null },
        chart: { label: 'courier', values: ['delivered', 'failed'], type: 'bar' },
      },
    ],
  };
}

function eshopsReport(db: Db, query: ReportQuery): Body {
  const rows = db
    .prepare(
      `SELECT e.id, e.name AS eshop,
         (SELECT count(*) FROM sales s WHERE s.eshop_id = e.id AND s.status = 'completed' AND s.sale_date BETWEEN @from AND @to) AS orders,
         (SELECT ifnull(sum(l.quantity), 0) FROM sale_lines l JOIN sales s ON s.id = l.sale_id WHERE s.eshop_id = e.id AND s.status = 'completed' AND s.sale_date BETWEEN @from AND @to) AS items,
         (SELECT ifnull(sum(l.quantity), 0) FROM return_lines l JOIN customer_returns r ON r.id = l.return_id JOIN sales s ON s.id = r.sale_id WHERE s.eshop_id = e.id AND r.return_date BETWEEN @from AND @to) AS returnedItems,
         (SELECT ifnull(sum(s.goods_total), 0) FROM sales s WHERE s.eshop_id = e.id AND s.status = 'completed' AND s.sale_date BETWEEN @from AND @to)
           - (SELECT ifnull(sum(l.refund), 0) FROM return_lines l JOIN customer_returns r ON r.id = l.return_id JOIN sales s ON s.id = r.sale_id WHERE s.eshop_id = e.id AND r.return_date BETWEEN @from AND @to) AS net,
         (SELECT ifnull(sum(s.eshop_commission + s.eshop_order_fee), 0) FROM sales s WHERE s.eshop_id = e.id AND s.status = 'completed' AND s.sale_date BETWEEN @from AND @to)
           - (SELECT ifnull(sum(l.commission), 0) FROM return_lines l JOIN customer_returns r ON r.id = l.return_id JOIN sales s ON s.id = r.sale_id WHERE s.eshop_id = e.id AND r.return_date BETWEEN @from AND @to)
           + (SELECT ifnull(sum(x.fee), 0) FROM eshop_entries x WHERE x.eshop_id = e.id AND x.business_date BETWEEN @from AND @to)
           + (SELECT ifnull(sum(x.kept), 0) FROM eshop_commission_entries x WHERE x.eshop_id = e.id AND x.business_date BETWEEN @from AND @to) AS commission,
         (SELECT ifnull(sum(-x.amount), 0) FROM eshop_commission_entries x WHERE x.eshop_id = e.id AND x.kind IN ('payment', 'difference', 'payment_reversal') AND x.business_date BETWEEN @from AND @to) AS paid,
         (SELECT ifnull(sum(x.amount), 0) FROM eshop_commission_entries x WHERE x.eshop_id = e.id) AS owed
       FROM eshops e ORDER BY net DESC, e.name`,
    )
    .all({ from: query.from, to: query.to }) as Array<Row & { id: number }>;
  const shown = rows.filter((row) => row.orders || row.owed || row.paid).map(({ id: _id, ...row }) => row);
  const totals: Row = { eshop: null };
  for (const key of ['orders', 'items', 'returnedItems', 'net', 'commission', 'paid', 'owed']) totals[key] = sum(shown, key);
  return {
    ...base(query, null),
    figures: [],
    sections: [
      {
        key: 'eshops',
        columns: [col('eshop', 'text'), col('orders', 'count'), col('items', 'count'), col('returnedItems', 'count'), col('net', 'money'), col('commission', 'money'), col('paid', 'money'), col('owed', 'money')],
        rows: shown,
        totals,
        chart: { label: 'eshop', values: ['net', 'commission'], type: 'bar' },
      },
    ],
  };
}

function consignorsReport(db: Db, query: ReportQuery): Body {
  const rows = db
    .prepare(
      `SELECT s.name AS consignor,
         (SELECT ifnull(sum(l.quantity), 0) FROM sale_lines l JOIN sales x ON x.id = l.sale_id WHERE l.consignor_id = s.id AND x.status = 'completed' AND x.sale_date BETWEEN @from AND @to)
           - (SELECT ifnull(sum(rl.quantity), 0) FROM return_lines rl JOIN customer_returns r ON r.id = rl.return_id JOIN sale_lines l ON l.id = rl.sale_line_id WHERE l.consignor_id = s.id AND r.return_date BETWEEN @from AND @to) AS qty,
         (SELECT ifnull(sum(l.net), 0) FROM sale_lines l JOIN sales x ON x.id = l.sale_id WHERE l.consignor_id = s.id AND x.status = 'completed' AND x.sale_date BETWEEN @from AND @to)
           - (SELECT ifnull(sum(rl.refund), 0) FROM return_lines rl JOIN customer_returns r ON r.id = rl.return_id JOIN sale_lines l ON l.id = rl.sale_line_id WHERE l.consignor_id = s.id AND r.return_date BETWEEN @from AND @to) AS net,
         (SELECT ifnull(sum(amount), 0) FROM consignor_entries WHERE consignor_id = s.id AND kind NOT IN ('payout', 'payout_reversal') AND business_date BETWEEN @from AND @to) AS theirShare,
         (SELECT ifnull(sum(amount), 0) FROM consignor_payouts WHERE consignor_id = s.id AND reversed_at IS NULL AND payout_date BETWEEN @from AND @to) AS paid,
         (SELECT ifnull(sum(amount), 0) FROM consignor_entries WHERE consignor_id = s.id) AS owed,
         (SELECT ifnull(sum(sv.quantity), 0) FROM stock_values sv JOIN variants v ON v.id = sv.variant_id JOIN products p ON p.id = v.product_id WHERE p.owner_supplier_id = s.id) AS unsold
       FROM suppliers s WHERE s.consigns_to_us = 1 OR EXISTS (SELECT 1 FROM consignor_entries WHERE consignor_id = s.id) ORDER BY net DESC, s.name`,
    )
    .all({ from: query.from, to: query.to }) as Row[];
  for (const row of rows) row.ourShare = Number(row.net) - Number(row.theirShare);
  const totals: Row = { consignor: null };
  for (const key of ['qty', 'net', 'theirShare', 'ourShare', 'paid', 'owed', 'unsold']) totals[key] = sum(rows, key);
  return {
    ...base(query, null),
    figures: [],
    sections: [
      {
        key: 'consignors',
        columns: [col('consignor', 'text'), col('qty', 'count'), col('net', 'money'), col('theirShare', 'money'), col('ourShare', 'money'), col('paid', 'money'), col('owed', 'money'), col('unsold', 'count')],
        rows,
        totals,
        chart: { label: 'consignor', values: ['theirShare', 'ourShare'], type: 'bar' },
      },
    ],
  };
}

function customerTotals(db: Db, range: Range): Record<string, number> {
  const row = db
    .prepare(
      `SELECT count(DISTINCT customer_id) AS customers,
         count(DISTINCT CASE WHEN (SELECT min(x.sale_date) FROM sales x WHERE x.customer_id = s.customer_id AND x.status = 'completed') >= @from THEN customer_id END) AS newCustomers,
         ifnull(sum(customer_id IS NULL), 0) AS walkInSales
       FROM sales s WHERE status = 'completed' AND sale_date BETWEEN @from AND @to`,
    )
    .get(range) as { customers: number; newCustomers: number; walkInSales: number };
  return { customers: row.customers, newCustomers: row.newCustomers, returning: row.customers - row.newCustomers, walkInSales: row.walkInSales };
}

function customersReport(db: Db, query: ReportQuery): Body {
  const range = { from: query.from, to: query.to };
  const compare = comparison(query);
  const top = db
    .prepare(
      `SELECT c.name AS customer, c.phone, count(*) AS sales, sum(s.goods_total) AS net,
         (SELECT max(x.sale_date) FROM sales x WHERE x.customer_id = c.id AND x.status = 'completed') AS lastVisit
       FROM sales s JOIN customers c ON c.id = s.customer_id
       WHERE s.status = 'completed' AND s.sale_date BETWEEN ? AND ? AND c.erased_at IS NULL GROUP BY c.id ORDER BY net DESC LIMIT 50`,
    )
    .all(range.from, range.to) as Row[];
  return {
    ...base(query, compare),
    figures: figures(
      [
        ['customers', 'count'],
        ['newCustomers', 'count'],
        ['returning', 'count'],
        ['walkInSales', 'count'],
      ],
      customerTotals(db, range),
      compare ? customerTotals(db, compare) : null,
    ),
    sections: [
      {
        key: 'topCustomers',
        columns: [col('customer', 'text'), col('phone', 'text'), col('sales', 'count'), col('net', 'money'), col('lastVisit', 'date')],
        rows: top,
        totals: null,
        chart: { label: 'customer', values: ['net'], type: 'bar' },
      },
    ],
  };
}

// ---- Stock (FR-R12 to FR-R15) ----

function movementsReport(db: Db, query: ReportQuery): Body {
  const params: unknown[] = [];
  const where: string[] = [];
  if (query.kind) {
    where.push('m.kind = ?');
    params.push(query.kind);
  }
  if (query.locationId) {
    where.push('m.location_id = ?');
    params.push(query.locationId);
  }
  const filter = (extra: unknown[]) => {
    const all = [...params, ...extra];
    const items = itemFilter(query, all);
    return { sql: `${where.length ? ` AND ${where.join(' AND ')}` : ''}${items}`, params: all };
  };
  const joins = `JOIN variants v ON v.id = m.variant_id JOIN products p ON p.id = v.product_id LEFT JOIN categories c ON c.id = p.category_id`;
  const before = filter([]);
  const opening = db.prepare(`SELECT ifnull(sum(m.quantity), 0) AS qty, ifnull(sum(m.value), 0) AS value FROM stock_movements m ${joins} WHERE m.business_date < ?${before.sql}`).get(query.from, ...before.params) as {
    qty: number;
    value: number;
  };
  const during = filter([]);
  const periods = byPeriod({ from: query.from, to: query.to }, query.group, [
    {
      rows: db
        .prepare(
          `SELECT ${periodSql('m.business_date', query.group)} AS period,
             sum(CASE WHEN m.quantity > 0 THEN m.quantity ELSE 0 END) AS qtyIn, sum(CASE WHEN m.quantity < 0 THEN -m.quantity ELSE 0 END) AS qtyOut,
             sum(CASE WHEN m.quantity > 0 THEN m.value ELSE 0 END) AS valueIn, sum(CASE WHEN m.quantity < 0 THEN -m.value ELSE 0 END) AS valueOut
           FROM stock_movements m ${joins} WHERE m.business_date BETWEEN ? AND ?${during.sql} GROUP BY period`,
        )
        .all(query.from, query.to, ...during.params) as Array<{ period: string } & Row>,
      fields: ['qtyIn', 'qtyOut', 'valueIn', 'valueOut'],
    },
  ]);
  let qty = opening.qty;
  let value = opening.value;
  for (const row of fillZeros(periods, ['qtyIn', 'qtyOut', 'valueIn', 'valueOut'])) {
    row.openingQty = qty;
    row.openingValue = value;
    qty += Number(row.qtyIn) - Number(row.qtyOut);
    value += Number(row.valueIn) - Number(row.valueOut);
    row.closingQty = qty;
    row.closingValue = value;
  }
  const kinds = filter([]);
  const byKind = db
    .prepare(
      `SELECT m.kind, sum(CASE WHEN m.quantity > 0 THEN m.quantity ELSE 0 END) AS qtyIn, sum(CASE WHEN m.quantity < 0 THEN -m.quantity ELSE 0 END) AS qtyOut, sum(m.value) AS value
       FROM stock_movements m ${joins} WHERE m.business_date BETWEEN ? AND ?${kinds.sql} GROUP BY m.kind ORDER BY m.kind`,
    )
    .all(query.from, query.to, ...kinds.params) as Row[];
  for (const row of byKind) row.kind = `movementKinds.${row.kind}`;
  // The movements themselves, the latest first.
  const listed = filter([]);
  const list = db
    .prepare(
      `SELECT m.business_date AS date, 'movementKinds.' || m.kind AS kind, v.sku, p.title, loc.name AS location, m.quantity AS qty, m.value
       FROM stock_movements m ${joins} JOIN locations loc ON loc.id = m.location_id
       WHERE m.business_date BETWEEN ? AND ?${listed.sql} ORDER BY m.business_date DESC, m.id DESC LIMIT 1000`,
    )
    .all(query.from, query.to, ...listed.params) as Row[];
  return {
    ...base(query, null),
    figures: [
      { key: 'openingValue', kind: 'money', value: opening.value },
      { key: 'closingValue', kind: 'money', value },
      { key: 'closingQty', kind: 'count', value: qty },
    ],
    sections: [
      {
        key: 'byPeriod',
        columns: [col('period', 'period'), col('openingQty', 'count'), col('qtyIn', 'count'), col('qtyOut', 'count'), col('closingQty', 'count'), col('openingValue', 'money'), col('valueIn', 'money'), col('valueOut', 'money'), col('closingValue', 'money')],
        rows: periods,
        totals: { period: null, openingQty: opening.qty, qtyIn: sum(periods, 'qtyIn'), qtyOut: sum(periods, 'qtyOut'), closingQty: qty, openingValue: opening.value, valueIn: sum(periods, 'valueIn'), valueOut: sum(periods, 'valueOut'), closingValue: value },
        chart: { label: 'period', values: ['qtyIn', 'qtyOut'], type: 'bar' },
      },
      {
        key: 'byKind',
        columns: [col('kind', 'label'), col('qtyIn', 'count'), col('qtyOut', 'count'), col('value', 'money')],
        rows: byKind,
        totals: { kind: null, qtyIn: sum(byKind, 'qtyIn'), qtyOut: sum(byKind, 'qtyOut'), value: sum(byKind, 'value') },
        chart: { label: 'kind', values: ['qtyIn', 'qtyOut'], type: 'bar' },
      },
      {
        key: 'movementList',
        columns: [col('date', 'date'), col('kind', 'label'), col('sku', 'text'), col('title', 'text'), col('location', 'text'), col('qty', 'count'), col('value', 'money')],
        rows: list,
        totals: null,
        chart: null,
      },
    ],
  };
}

function stockReport(db: Db, query: ReportQuery): Body {
  // Each variant's stock in each location, valued at its average cost; consigned goods have no value (FR-G6).
  const base_ = `
    SELECT sl.quantity AS qty, CASE WHEN sv.quantity > 0 THEN sl.quantity * sv.value / sv.quantity ELSE 0 END AS value,
      ${CATEGORY_NAME} AS category, b.name AS brand, loc.name AS location, loc.kind AS locationKind, o.name AS consignor
    FROM stock_levels sl JOIN stock_values sv ON sv.variant_id = sl.variant_id JOIN locations loc ON loc.id = sl.location_id
    JOIN variants v ON v.id = sl.variant_id JOIN products p ON p.id = v.product_id
    LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN categories cp ON cp.id = c.parent_id LEFT JOIN brands b ON b.id = p.brand_id
    LEFT JOIN suppliers o ON o.id = p.owner_supplier_id
    WHERE sl.quantity <> 0`;
  const params: unknown[] = [];
  const filter = itemFilter(query, params);
  const items = db.prepare(`${base_}${filter}`).all(...params) as Array<{ qty: number; value: number; category: string | null; brand: string | null; location: string; locationKind: string; consignor: string | null }>;
  const group = (key: (item: (typeof items)[number]) => string, labelKey: string): Row[] => {
    const map = new Map<string, Row>();
    for (const item of items) {
      const name = key(item);
      const row = map.get(name) ?? map.set(name, { [labelKey]: name, qty: 0, value: 0 }).get(name)!;
      row.qty = Number(row.qty) + item.qty;
      row.value = Number(row.value) + Math.round(item.value);
    }
    return [...map.values()].sort((a, b) => Number(b.value) - Number(a.value) || Number(b.qty) - Number(a.qty));
  };
  const section = (key: string, labelKey: string, rows: Row[], kind: ReportColumn['kind'] = 'text'): ReportSection => ({
    key,
    columns: [col(labelKey, kind), col('qty', 'count'), col('value', 'money')],
    rows,
    totals: { [labelKey]: null, qty: sum(rows, 'qty'), value: sum(rows, 'value') },
    chart: { label: labelKey, values: ['value'], type: 'bar' },
  });
  const shrinkage = db
    .prepare("SELECT ifnull(-sum(quantity), 0) AS qty, ifnull(-sum(value), 0) AS value FROM stock_movements WHERE kind = 'count' AND business_date BETWEEN ? AND ?")
    .get(query.from, query.to) as { qty: number; value: number };
  const damaged = items.filter((item) => item.locationKind === 'damaged');
  return {
    ...base(query, null),
    figures: [
      { key: 'items', kind: 'count', value: items.reduce((total, item) => total + item.qty, 0) },
      { key: 'value', kind: 'money', value: items.reduce((total, item) => total + Math.round(item.value), 0) },
      { key: 'damagedItems', kind: 'count', value: damaged.reduce((total, item) => total + item.qty, 0) },
      { key: 'shrinkage', kind: 'money', value: shrinkage.value },
    ],
    sections: [
      section('byCategory', 'category', group((item) => item.category ?? '—', 'category')),
      section('byBrand', 'brand', group((item) => item.brand ?? '—', 'brand')),
      section('byLocation', 'location', group((item) => item.location, 'location')),
      section('byOwner', 'owner', group((item) => item.consignor ?? 'reports.owners.own', 'owner'), 'label'),
    ],
  };
}

/** Suggested markdown for goods unsold this long (FR-R14). */
const markdownFor = (days: number) => (days >= 365 ? 5_000 : days >= 180 ? 3_000 : days >= 90 ? 2_000 : 0);

function sellThroughReport(db: Db, query: ReportQuery, today: string): Body {
  const params: unknown[] = [query.from, query.to, query.from, query.to, query.from];
  const rows = db
    .prepare(
      `SELECT p.id, p.code, p.title, b.name AS brand, p.season,
         (SELECT ifnull(sum(m.quantity), 0) FROM stock_movements m JOIN variants x ON x.id = m.variant_id WHERE x.product_id = p.id AND m.quantity > 0
            AND m.kind IN ('purchase', 'opening', 'consignment_in') AND m.business_date BETWEEN ? AND ?) AS received,
         (SELECT ifnull(sum(l.quantity), 0) FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN variants x ON x.id = l.variant_id WHERE x.product_id = p.id
            AND s.status = 'completed' AND s.sale_date BETWEEN ? AND ?) AS sold,
         (SELECT ifnull(sum(m.quantity), 0) FROM stock_movements m JOIN variants x ON x.id = m.variant_id WHERE x.product_id = p.id AND m.business_date < ?) AS opening,
         (SELECT ifnull(sum(sv.quantity), 0) FROM stock_values sv JOIN variants x ON x.id = sv.variant_id WHERE x.product_id = p.id) AS onHand,
         (SELECT max(s.sale_date) FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN variants x ON x.id = l.variant_id WHERE x.product_id = p.id AND s.status = 'completed') AS lastSold,
         (SELECT max(m.business_date) FROM stock_movements m JOIN variants x ON x.id = m.variant_id WHERE x.product_id = p.id AND m.quantity > 0
            AND m.kind IN ('purchase', 'opening', 'consignment_in')) AS lastReceived
       FROM products p LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN categories c ON c.id = p.category_id WHERE 1 = 1${itemFilter(query, params)}`,
    )
    .all(...params) as Array<{
    id: number;
    code: string;
    title: string;
    brand: string | null;
    season: string | null;
    received: number;
    sold: number;
    opening: number;
    onHand: number;
    lastSold: string | null;
    lastReceived: string | null;
  }>;
  const age = (date: string | null) => (date ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000) : null);
  const products: Row[] = rows
    .filter((row) => row.received || row.sold || row.onHand)
    .map((row) => ({
      code: row.code,
      title: row.title,
      brand: row.brand,
      season: row.season,
      received: row.received,
      sold: row.sold,
      onHand: row.onHand,
      // Of what there was to sell in the period (what was there at its start, and what came in), the part that sold.
      sellThrough: bp(row.sold, Math.max(0, row.opening) + row.received),
      daysInStock: row.onHand > 0 ? age(row.lastReceived) : null,
    }))
    .sort((a, b) => Number(b.sold) - Number(a.sold));
  const days = getSalesSettings(db).consignmentAgeDays;
  const slow: Row[] = rows
    .filter((row) => row.onHand > 0 && (age(row.lastSold ?? row.lastReceived) ?? 0) >= days)
    .map((row) => {
      const unsold = age(row.lastSold ?? row.lastReceived) ?? 0;
      return { code: row.code, title: row.title, onHand: row.onHand, lastSold: row.lastSold, days: unsold, markdown: markdownFor(unsold) };
    })
    .sort((a, b) => Number(b.days) - Number(a.days));
  const groupBy = (key: 'brand' | 'season'): Row[] => {
    const map = new Map<string, { received: number; sold: number; opening: number; onHand: number }>();
    for (const row of rows) {
      const name = row[key] ?? '—';
      const target = map.get(name) ?? map.set(name, { received: 0, sold: 0, opening: 0, onHand: 0 }).get(name)!;
      target.received += row.received;
      target.sold += row.sold;
      target.opening += Math.max(0, row.opening);
      target.onHand += row.onHand;
    }
    return [...map.entries()]
      .filter(([, value]) => value.received || value.sold || value.onHand)
      .map(([name, value]) => ({ [key]: name, received: value.received, sold: value.sold, onHand: value.onHand, sellThrough: bp(value.sold, value.opening + value.received) }))
      .sort((a, b) => Number(b.sold) - Number(a.sold));
  };
  const throughColumns = [col('received', 'count'), col('sold', 'count'), col('onHand', 'count'), col('sellThrough', 'percent')];
  return {
    ...base(query, null),
    figures: [],
    sections: [
      {
        key: 'byProduct',
        columns: [col('code', 'text'), col('title', 'text'), ...throughColumns, col('daysInStock', 'days')],
        rows: products,
        totals: null,
        chart: { label: 'title', values: ['sold', 'onHand'], type: 'bar' },
      },
      { key: 'byBrand', columns: [col('brand', 'text'), ...throughColumns], rows: groupBy('brand'), totals: null, chart: { label: 'brand', values: ['sold'], type: 'bar' } },
      { key: 'bySeason', columns: [col('season', 'text'), ...throughColumns], rows: groupBy('season'), totals: null, chart: { label: 'season', values: ['sold'], type: 'bar' } },
      {
        key: 'slowMovers',
        columns: [col('code', 'text'), col('title', 'text'), col('onHand', 'count'), col('lastSold', 'date'), col('days', 'days'), col('markdown', 'percent')],
        rows: slow,
        totals: null,
        chart: null,
      },
    ],
  };
}

function sizesReport(db: Db, query: ReportQuery): Body {
  const params: unknown[] = [query.from, query.to];
  // What each size sold, kept (not brought back), and the heights and weights of the people it was for.
  const sold = db
    .prepare(
      `SELECT ${CATEGORY_NAME} AS category, l.size_name AS size, sum(l.quantity - ifnull((SELECT sum(rl.quantity) FROM return_lines rl WHERE rl.sale_line_id = l.id), 0)) AS sold,
         min(ifnull(l.for_height_cm, s.height_cm)) AS minHeight, max(ifnull(l.for_height_cm, s.height_cm)) AS maxHeight,
         min(ifnull(l.for_weight_kg, s.weight_kg)) AS minWeight, max(ifnull(l.for_weight_kg, s.weight_kg)) AS maxWeight
       FROM sale_lines l JOIN sales s ON s.id = l.sale_id ${ITEM_JOINS}
       WHERE s.status = 'completed' AND s.sale_date BETWEEN ? AND ? AND l.size_name IS NOT NULL${itemFilter(query, params)}
       GROUP BY 1, 2`,
    )
    .all(...params) as Array<{ category: string | null; size: string; sold: number; minHeight: number; maxHeight: number; minWeight: number; maxWeight: number }>;
  const stockParams: unknown[] = [];
  const stock = db
    .prepare(
      `SELECT ${CATEGORY_NAME} AS category, sz.name AS size, sz.sort_order AS sortOrder, sum(l.quantity) AS onHand FROM stock_values l ${ITEM_JOINS}
       WHERE l.quantity > 0 AND sz.name IS NOT NULL${itemFilter(query, stockParams)} GROUP BY 1, 2`,
    )
    .all(...stockParams) as Array<{ category: string | null; size: string; sortOrder: number; onHand: number }>;
  const order = new Map((db.prepare('SELECT name, min(sort_order) AS n FROM sizes GROUP BY name').all() as Array<{ name: string; n: number }>).map((row) => [row.name, row.n]));
  const map = new Map<string, Row>();
  const keyOf = (category: string | null, size: string) => `${category ?? '—'}\u0000${size}`;
  for (const row of sold) {
    map.set(keyOf(row.category, row.size), {
      category: row.category ?? '—',
      size: row.size,
      sold: row.sold,
      onHand: 0,
      heights: row.minHeight === row.maxHeight ? `${row.minHeight}` : `${row.minHeight}–${row.maxHeight}`,
      weights: row.minWeight === row.maxWeight ? `${row.minWeight}` : `${row.minWeight}–${row.maxWeight}`,
    });
  }
  for (const row of stock) {
    const key = keyOf(row.category, row.size);
    const target = map.get(key) ?? map.set(key, { category: row.category ?? '—', size: row.size, sold: 0, onHand: 0, heights: null, weights: null }).get(key)!;
    target.onHand = row.onHand;
  }
  const rows = [...map.values()].sort((a, b) => String(a.category).localeCompare(String(b.category)) || (order.get(String(a.size)) ?? 0) - (order.get(String(b.size)) ?? 0));
  return {
    ...base(query, null),
    figures: [],
    sections: [
      {
        key: 'sizes',
        columns: [col('category', 'text'), col('size', 'text'), col('sold', 'count'), col('onHand', 'count'), col('heights', 'text'), col('weights', 'text')],
        rows,
        totals: null,
        chart: { label: 'size', values: ['sold', 'onHand'], type: 'bar' },
      },
    ],
  };
}

// ---- Money (FR-R16 to FR-R18) ----

function expensesReport(db: Db, query: ReportQuery): Body {
  const range = { from: query.from, to: query.to };
  const compare = comparison(query);
  const totalsFor = (r: Range) => {
    const expenses = (db.prepare('SELECT ifnull(sum(home_amount), 0) AS n FROM expenses WHERE voided_at IS NULL AND expense_date BETWEEN ? AND ?').get(r.from, r.to) as { n: number }).n;
    const sales = salesTotals(db, r).net ?? 0;
    return { expenses, ofSales: sales ? Math.round((expenses * 10_000) / sales) : 0 };
  };
  const now = totalsFor(range);
  const net = salesTotals(db, range).net ?? 0;
  const byCategory = db
    .prepare(
      `SELECT c.name AS category, sum(x.home_amount) AS amount FROM expenses x JOIN expense_categories c ON c.id = x.category_id
       WHERE x.voided_at IS NULL AND x.expense_date BETWEEN ? AND ? GROUP BY c.id ORDER BY amount DESC`,
    )
    .all(range.from, range.to) as Row[];
  for (const row of byCategory) {
    row.share = bp(Number(row.amount), now.expenses);
    row.ofSales = bp(Number(row.amount), net);
  }
  const periods = fillZeros(
    byPeriod(range, query.group, [
      {
        rows: db
          .prepare(`SELECT ${periodSql('expense_date', query.group)} AS period, sum(home_amount) AS amount FROM expenses WHERE voided_at IS NULL AND expense_date BETWEEN ? AND ? GROUP BY period`)
          .all(range.from, range.to) as Array<{ period: string } & Row>,
        fields: ['amount'],
      },
    ]),
    ['amount'],
  );
  return {
    ...base(query, compare),
    figures: figures(
      [
        ['expenses', 'money'],
        ['ofSales', 'percent'],
      ],
      now,
      compare ? totalsFor(compare) : null,
    ),
    sections: [
      {
        key: 'byCategory',
        columns: [col('category', 'text'), col('amount', 'money'), col('share', 'percent'), col('ofSales', 'percent')],
        rows: byCategory,
        totals: { category: null, amount: now.expenses, share: null, ofSales: now.ofSales },
        chart: { label: 'category', values: ['amount'], type: 'bar' },
      },
      { key: 'byPeriod', columns: [col('period', 'period'), col('amount', 'money')], rows: periods, totals: { period: null, amount: sum(periods, 'amount') }, chart: { label: 'period', values: ['amount'], type: 'bar' } },
    ],
  };
}

/** What the store has and owes at the end of a date (FR-R17), in the home currency at that date's rates. */
export interface Assets {
  cash: number;
  otherAccounts: number;
  stock: number;
  courierCash: number;
  assets: number;
  suppliersOwed: number;
  consignorsOwed: number;
  /** The commission the store owes e-shops. */
  eshopsOwed: number;
  liabilities: number;
  netAssets: number;
  accounts: Array<{ name: string; kind: string; currency: string; amount: number; home: number }>;
}

export function assetsAt(db: Db, date: string): Assets {
  const accounts = (
    db
      .prepare(
        `SELECT a.name, a.kind, a.currency_code AS currency,
           CASE WHEN a.opening_date IS NULL OR a.opening_date <= @date THEN a.opening_balance ELSE 0 END
             + (SELECT ifnull(sum(e.amount), 0) FROM account_entries e WHERE e.account_id = a.id AND e.business_date <= @date) AS amount
         FROM money_accounts a ORDER BY CASE a.kind WHEN 'cash' THEN 0 ELSE 1 END, a.currency_code, a.name`,
      )
      .all({ date }) as Array<{ name: string; kind: string; currency: string; amount: number }>
  ).map((account) => ({ ...account, home: inHome(db, account.currency, account.amount, date) }));
  const one = (sql: string) => (db.prepare(sql).get({ date }) as { n: number }).n;
  const cash = accounts.filter((account) => account.kind === 'cash').reduce((total, account) => total + account.home, 0);
  const otherAccounts = accounts.filter((account) => account.kind !== 'cash').reduce((total, account) => total + account.home, 0);
  const stock = one('SELECT ifnull(sum(value), 0) AS n FROM stock_movements WHERE business_date <= @date');
  const courierCash =
    one("SELECT ifnull(sum(home_amount), 0) AS n FROM sale_payments WHERE kind = 'cod' AND business_date <= @date") -
    one('SELECT ifnull(sum(cash_amount + fees_kept), 0) AS n FROM courier_handovers WHERE handover_date <= @date');
  const suppliersOwed = suppliersOwedAt(db, date).total;
  const consignorsOwed = one('SELECT ifnull(sum(amount), 0) AS n FROM consignor_entries WHERE business_date <= @date');
  const eshopsOwed = one('SELECT ifnull(sum(amount), 0) AS n FROM eshop_commission_entries WHERE business_date <= @date');
  const assets = cash + otherAccounts + stock + courierCash;
  const liabilities = suppliersOwed + consignorsOwed + eshopsOwed;
  return { cash, otherAccounts, stock, courierCash, assets, suppliersOwed, consignorsOwed, eshopsOwed, liabilities, netAssets: assets - liabilities, accounts };
}

function assetsReport(db: Db, query: ReportQuery): Body {
  const now = assetsAt(db, query.to);
  const compare = comparison(query);
  const before = compare ? assetsAt(db, compare.to) : null;
  const lines = ['cash', 'otherAccounts', 'stock', 'courierCash', 'assets', 'suppliersOwed', 'consignorsOwed', 'eshopsOwed', 'liabilities', 'netAssets'];
  // The trend: the end of each month in the range, at most three years of them.
  const ends = periodKeys(query.from, query.to, 'month')
    .slice(-36)
    .map((month) => {
      const next = new Date(`${month}-01T00:00:00Z`);
      next.setUTCMonth(next.getUTCMonth() + 1);
      next.setUTCDate(0);
      const end = next.toISOString().slice(0, 10);
      return end > query.to ? query.to : end;
    });
  const trend = ends.map((end) => {
    const at = assetsAt(db, end);
    return { period: end.slice(0, 7), assets: at.assets, liabilities: at.liabilities, netAssets: at.netAssets };
  });
  return {
    ...base(query, compare),
    figures: figures(
      [
        ['assets', 'money'],
        ['liabilities', 'money'],
        ['netAssets', 'money'],
      ],
      { assets: now.assets, liabilities: now.liabilities, netAssets: now.netAssets },
      before ? { assets: before.assets, liabilities: before.liabilities, netAssets: before.netAssets } : null,
    ),
    sections: [
      {
        key: 'assetsAt',
        columns: [col('line', 'label'), col('amount', 'money'), ...(before ? [col('compare', 'money')] : [])],
        rows: lines.map((line) => ({ line: `reports.assetLines.${line}`, amount: (now as unknown as Record<string, number>)[line] ?? 0, ...(before ? { compare: (before as unknown as Record<string, number>)[line] ?? 0 } : {}) })),
        totals: null,
        chart: null,
      },
      {
        key: 'accounts',
        columns: [col('name', 'text'), col('currency', 'text'), { key: 'amount', kind: 'money', currency: 'currency' }, col('home', 'money')],
        rows: now.accounts.map((account) => ({ name: account.name, currency: account.currency, amount: account.amount, home: account.home })),
        totals: { name: null, currency: null, amount: null, home: now.cash + now.otherAccounts },
        chart: null,
      },
      {
        key: 'trend',
        columns: [col('period', 'period'), col('assets', 'money'), col('liabilities', 'money'), col('netAssets', 'money')],
        rows: trend,
        totals: null,
        chart: { label: 'period', values: ['assets', 'liabilities', 'netAssets'], type: 'line' },
      },
    ],
  };
}

function paymentsReport(db: Db, query: ReportQuery): Body {
  const rows = db
    .prepare(
      `SELECT ifnull(m.name, 'reports.cod') AS method, p.currency_code AS currency, count(*) AS payments, sum(p.amount) AS amount, sum(p.home_amount) AS home, sum(p.merchant_fee) AS fees
       FROM sale_payments p LEFT JOIN payment_methods m ON m.id = p.method_id
       WHERE p.business_date BETWEEN ? AND ? AND p.kind <> 'exchange' GROUP BY m.id, p.currency_code ORDER BY ifnull(m.sort_order, 999), p.currency_code`,
    )
    .all(query.from, query.to) as Row[];
  const closes = db
    .prepare(
      `SELECT d.close_date AS date, u.display_name AS closedBy, d.sales_count AS sales, d.sales_total AS total,
         (SELECT ifnull(sum(c.counted - c.expected), 0) FROM day_close_counts c JOIN money_accounts a ON a.id = c.account_id WHERE c.day_close_id = d.id AND a.currency_code = @home) AS difference
       FROM day_closes d LEFT JOIN users u ON u.id = d.created_by WHERE d.close_date BETWEEN @from AND @to ORDER BY d.close_date DESC, d.id DESC`,
    )
    .all({ from: query.from, to: query.to, home: homeCurrency(db)!.code }) as Row[];
  return {
    ...base(query, null),
    figures: [{ key: 'takings', kind: 'money', value: sum(rows, 'home') }],
    sections: [
      {
        key: 'byMethod',
        columns: [col('method', 'label'), col('currency', 'text'), col('payments', 'count'), { key: 'amount', kind: 'money', currency: 'currency' }, col('home', 'money'), col('fees', 'money')],
        rows,
        totals: { method: null, currency: null, payments: sum(rows, 'payments'), amount: null, home: sum(rows, 'home'), fees: sum(rows, 'fees') },
        chart: { label: 'method', values: ['home'], type: 'bar' },
      },
      {
        key: 'dayCloses',
        columns: [col('date', 'date'), col('closedBy', 'text'), col('sales', 'count'), col('total', 'money'), col('difference', 'money')],
        rows: closes,
        totals: null,
        chart: null,
      },
    ],
  };
}

// ---- Running a report ----

function base(query: ReportQuery, compare: Range | null) {
  return { from: query.from, to: query.to, group: query.group, compareFrom: compare?.from ?? null, compareTo: compare?.to ?? null };
}

export function runReport(db: Db, clock: Clock, report: ReportResult['report'], query: ReportQuery): ReportResult {
  const today = localDate(clock.now());
  const result = ((): Omit<ReportResult, 'report'> => {
    switch (report) {
      case 'sales':
        return salesReport(db, query);
      case 'profit':
        return profitReport(db, query);
      case 'products':
      case 'categories':
      case 'brands':
      case 'clerks':
        return dimensionReport(db, query, report);
      case 'suppliers':
        return suppliersReport(db, query);
      case 'couriers':
        return couriersReport(db, query);
      case 'eshops':
        return eshopsReport(db, query);
      case 'consignors':
        return consignorsReport(db, query);
      case 'customers':
        return customersReport(db, query);
      case 'movements':
        return movementsReport(db, query);
      case 'stock':
        return stockReport(db, query);
      case 'sellThrough':
        return sellThroughReport(db, query, today);
      case 'sizes':
        return sizesReport(db, query);
      case 'expenses':
        return expensesReport(db, query);
      case 'assets':
        return assetsReport(db, query);
      case 'payments':
        return paymentsReport(db, query);
    }
  })();
  return { report, ...result };
}

/** The first day of the month before a date's month, and that month's same day count (for "this month against last"). */
export function lastMonthToDate(today: string): Range {
  const first = `${today.slice(0, 7)}-01`;
  const previous = new Date(`${first}T00:00:00Z`);
  previous.setUTCMonth(previous.getUTCMonth() - 1);
  const from = previous.toISOString().slice(0, 10);
  const day = Math.min(Number(today.slice(8, 10)), Number(addDays(first, -1).slice(8, 10)));
  return { from, to: `${from.slice(0, 8)}${String(day).padStart(2, '0')}` };
}
