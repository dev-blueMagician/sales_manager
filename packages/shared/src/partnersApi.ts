/** Shapes of the consignment and e-shop account API responses (Phase 5). All of them are the Admin's. */
import type { CommissionRule, CommissionSource, PayoutRule } from './catalogue';
import type { DocumentLine } from './stockApi';

// ---- Consignment in (section 9.4) ----

export interface ConsignmentReceiptSummary {
  id: number;
  number: string;
  consignorId: number;
  consignorName: string;
  date: string;
  endDate: string | null;
  /** Items received. */
  items: number;
  reversed: boolean;
}

export interface ConsignmentReceiptLine extends DocumentLine {
  quantity: number;
  /** Our selling price when it came in. */
  price: number;
  minPrice: number | null;
  rule: PayoutRule;
}

export interface ConsignmentReceiptDetail extends ConsignmentReceiptSummary {
  note: string | null;
  createdBy: string | null;
  reversedAt: string | null;
  reversalReason: string | null;
  lines: ConsignmentReceiptLine[];
  /** Why it can't be reversed now, or null. */
  reverseBlock: string | null;
}

export interface ConsignorReturnSummary {
  id: number;
  number: string;
  consignorId: number;
  consignorName: string;
  date: string;
  items: number;
  reversed: boolean;
}

export interface ConsignorReturnDetail extends ConsignorReturnSummary {
  note: string | null;
  createdBy: string | null;
  reversedAt: string | null;
  reversalReason: string | null;
  lines: Array<DocumentLine & { quantity: number; locationName: string }>;
  reverseBlock: string | null;
}

export type ConsignorEntryKind = 'sale' | 'return' | 'void' | 'failed' | 'damage' | 'payout' | 'payout_reversal';

/** One change in what we owe a consignor (FR-N2 to FR-N6). */
export interface ConsignorEntry {
  id: number;
  kind: ConsignorEntryKind;
  date: string;
  /** + we owe more, - we owe less or paid. */
  amount: number;
  /** The document it comes from: a sale, a customer return, a damage report or a payout. */
  docNumber: string | null;
  /** The item, for goods sold or brought back. */
  sku: string | null;
  title: string | null;
  quantity: number | null;
  /** What the item sold for, for goods sold or brought back. */
  price: number | null;
  /** The payout that paid it, for goods sold, brought back or damaged. */
  paidBy: string | null;
}

export interface ConsignorBalance {
  consignorId: number;
  consignorName: string;
  /** What we owe now: goods sold and damaged goods paid for, less goods brought back and payouts. */
  owed: number;
  /** Items of theirs still in stock. */
  inStock: number;
  lastPayoutDate: string | null;
}

export interface ConsignorPayoutSummary {
  id: number;
  number: string;
  consignorId: number;
  consignorName: string;
  date: string;
  accountName: string;
  amount: number;
  reference: string | null;
  note: string | null;
  entries: number;
  reversedAt: string | null;
  reversalReason: string | null;
}

export interface ConsignorAccount {
  balance: ConsignorBalance;
  /** Entries no payout has paid yet, oldest first: what the next payout can pay, and must take off. */
  unpaid: ConsignorEntry[];
  payouts: ConsignorPayoutSummary[];
}

/** A consignor's statement (FR-N7): their goods received, sold, brought back and given back, and the money. */
export interface ConsignorStatement {
  consignorName: string;
  from: string | null;
  to: string | null;
  received: Array<DocumentLine & { date: string; number: string; quantity: number; price: number }>;
  sold: Array<DocumentLine & { date: string; number: string; quantity: number; price: number; payout: number }>;
  broughtBack: Array<DocumentLine & { date: string; number: string; quantity: number; payout: number }>;
  givenBack: Array<DocumentLine & { date: string; number: string; quantity: number }>;
  inStock: Array<DocumentLine & { quantity: number; price: number }>;
  /** What we owed at the start, every change in the period, and what we owe at the end. */
  opening: number;
  entries: Array<ConsignorEntry & { balance: number }>;
  closing: number;
}

/** A consigned item unsold for too long, or past its agreement's end date (FR-N8). */
export interface AgeingRow extends DocumentLine {
  consignorId: number;
  consignorName: string;
  quantity: number;
  price: number;
  /** When the oldest of these items came in, and how many days ago. */
  receivedDate: string;
  days: number;
  endDate: string | null;
  why: 'old' | 'ended';
}

// ---- E-shops (section 9.3) ----

export interface EshopBalance {
  eshopId: number;
  eshopName: string;
  currencyCode: string;
  /** What the e-shop owes us now, in the home currency. */
  owed: number;
  /** Orders not yet fully paid. */
  openOrders: number;
  oldestOpenDate: string | null;
  lastSettlementDate: string | null;
}

/** An order with something still owed for it: the payments cover the orders oldest first (FR-E6). */
export interface EshopOpenOrder {
  saleId: number;
  saleNumber: string;
  orderNo: string | null;
  date: string;
  total: number;
  commission: number;
  /** What the e-shop owes for it after returns, and what is still unpaid. */
  due: number;
  left: number;
}

export interface EshopSettlementSummary {
  id: number;
  number: string;
  eshopId: number;
  eshopName: string;
  date: string;
  accountName: string | null;
  currencyCode: string;
  amount: number;
  rate: number;
  homeAmount: number;
  difference: number;
  differenceReason: string | null;
  reference: string | null;
  note: string | null;
  reversedAt: string | null;
  reversalReason: string | null;
}

export interface EshopAccount {
  balance: EshopBalance;
  openOrders: EshopOpenOrder[];
  settlements: EshopSettlementSummary[];
}

export type EshopEntryKind = 'order' | 'return' | 'void' | 'failed' | 'settlement' | 'difference' | 'settlement_reversal';

/** An e-shop's statement (FR-E7). */
export interface EshopStatement {
  eshopName: string;
  from: string | null;
  to: string | null;
  opening: number;
  rows: Array<{
    date: string;
    kind: EshopEntryKind;
    number: string;
    orderNo: string | null;
    description: string | null;
    /** For orders: their total and commission. */
    total: number | null;
    commission: number | null;
    /** The e-shop's commission kept on goods that came back. */
    fee: number;
    increase: number;
    decrease: number;
    balance: number;
  }>;
  closing: number;
  totals: { orders: number; returns: number; commission: number; fees: number; settled: number };
}

/** An e-shop order line's commission, for the sale's details (Admin only). */
export interface LineCommission {
  commission: number;
  rule: CommissionRule | null;
  source: CommissionSource | null;
}
