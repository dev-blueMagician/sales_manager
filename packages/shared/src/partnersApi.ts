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
  /** The commission the store owes the e-shop now, in the home currency. */
  owed: number;
  /** Orders whose commission isn't fully paid. */
  openOrders: number;
  oldestOpenDate: string | null;
  lastPaymentDate: string | null;
}

/** An order whose commission isn't fully paid: the payments cover the orders oldest first (FR-E6). */
export interface EshopOpenOrder {
  saleId: number;
  saleNumber: string;
  orderNo: string | null;
  date: string;
  total: number;
  /** What the store owes for it after returns, and what is still unpaid. */
  owed: number;
  left: number;
}

export interface EshopPaymentSummary {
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
  payments: EshopPaymentSummary[];
}

export type EshopEntryKind = 'order' | 'return' | 'void' | 'failed' | 'payment' | 'difference' | 'payment_reversal';

/** An e-shop's statement (FR-E7): the orders it brought, their commission, goods back, and what the store paid it. */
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
    /** For orders: their total. */
    total: number | null;
    /** The commission the e-shop keeps on goods that came back. */
    kept: number;
    increase: number;
    decrease: number;
    balance: number;
  }>;
  closing: number;
  /** orders: the orders' totals; commission: their commission and fees; returned: commission given back; paid: payments and differences. */
  totals: { orders: number; commission: number; returned: number; kept: number; paid: number };
}

/** A product listed on an e-shop, with what the e-shop goods page shows about it. */
export interface EshopListingRow {
  productId: number;
  code: string;
  title: string;
  photo: string | null;
  categoryName: string | null;
  /** The store price, and the price on the e-shop (null: the store price). */
  storePrice: number;
  price: number | null;
  /** Items on hand in the store (all sizes and colours), and their value at the e-shop price. */
  onHand: number;
  value: number;
  /** Through this e-shop: items sold this month and their amount; items sold ever. */
  soldThisMonth: number;
  amountThisMonth: number;
  soldTotal: number;
  /** Items sold in the store and on other channels this month. */
  soldElsewhereThisMonth: number;
  lastSold: string | null;
  listedAt: string | null;
}

export interface EshopListings {
  eshopId: number;
  eshopName: string;
  month: string;
  rows: EshopListingRow[];
  totals: { products: number; onHand: number; value: number; soldThisMonth: number; amountThisMonth: number };
}

/** A product's listing on each e-shop, for its page. */
export interface ProductListing {
  eshopId: number;
  eshopName: string;
  active: boolean;
  listed: boolean;
  price: number | null;
  listedAt: string | null;
}

/** An e-shop order line's commission, for the sale's details (Admin only). */
export interface LineCommission {
  commission: number;
  rule: CommissionRule | null;
  source: CommissionSource | null;
}
