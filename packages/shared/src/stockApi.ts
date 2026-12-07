/** Shapes of the stock and buying API responses (Phase 3). Fields marked "Admin only" are left out for Users. */
import type { PayoutRule } from './catalogue';
import type { SupplierReturnReason } from './stock';

/** A variant found by code, title, SKU or barcode, for picking it on a form or scanning it. */
export interface VariantHit {
  variantId: number;
  productId: number;
  code: string;
  title: string;
  sizeName: string | null;
  colourName: string | null;
  colourHex: string | null;
  sku: string;
  barcode: string | null;
  price: number;
  /** On hand in the Store location. */
  onHand: number;
  consigned: boolean;
  /** For a consignor's item: whose it is, and the lowest price agreed with them (FR-N2). */
  consignorId: number | null;
  consignorName: string | null;
  minPrice: number | null;
  /** Stock at or below this is low (FR-G10); an e-shop order warns of it (FR-E3). */
  reorderLevel: number | null;
  active: boolean;
  thumbUrl: string | null;
  /** Admin only: the average cost of one item now, in the home currency. */
  unitCost?: number;
  /** Admin only: what the consignor gets for a consigned item (FR-S2). */
  payoutRule?: PayoutRule | null;
}

export interface Location {
  id: number;
  name: string;
  kind: 'store' | 'damaged' | 'storeroom';
}

export interface StockRow {
  variantId: number;
  productId: number;
  code: string;
  title: string;
  sizeName: string | null;
  colourName: string | null;
  sku: string;
  barcode: string | null;
  categoryName: string | null;
  brandName: string | null;
  consigned: boolean;
  /** On hand per location id. */
  onHand: Record<number, number>;
  total: number;
  reorderLevel: number | null;
  price: number;
  /** Admin only. */
  supplierName?: string | null;
  unitCost?: number;
  value?: number;
}

export interface StockListResponse {
  total: number;
  rows: StockRow[];
  /** Admin only: the value of everything that matches, at cost. */
  totalValue?: number;
  totalQuantity: number;
}

export interface MovementRow {
  id: number;
  date: string;
  kind: string;
  docType: string;
  docId: number;
  docNumber: string | null;
  locationName: string;
  productId: number;
  sku: string;
  title: string;
  quantity: number;
  value: number;
  username: string | null;
  createdAt: string;
}

export interface MovementListResponse {
  total: number;
  movements: MovementRow[];
}

export interface DocumentLine {
  id: number;
  variantId: number;
  productId: number;
  sku: string;
  title: string;
  sizeName: string | null;
  colourName: string | null;
  quantity: number;
}

export interface PurchaseSummary {
  id: number;
  number: string;
  supplierId: number;
  supplierName: string;
  date: string;
  invoiceNo: string | null;
  currencyCode: string;
  total: number;
  /** Still owed on this purchase. */
  open: number;
  dueDate: string;
  quantity: number;
  reversed: boolean;
}

export interface PurchaseListResponse {
  total: number;
  purchases: PurchaseSummary[];
}

export interface Allocation {
  id: number;
  purchaseId: number;
  purchaseNumber: string;
  kind: 'payment' | 'return';
  docId: number;
  docNumber: string;
  date: string;
  amount: number;
}

export interface PurchaseDetail extends PurchaseSummary {
  rate: number;
  subtotal: number;
  discount: number;
  extraCosts: number;
  totalHome: number;
  note: string | null;
  reversedAt: string | null;
  reversalReason: string | null;
  createdBy: string | null;
  lines: Array<DocumentLine & { unitCost: number; lineTotal: number; valueHome: number; returned: number }>;
  allocations: Allocation[];
  /** Why it can't be reversed now, or null if it can (FR-P6). */
  reverseBlock: string | null;
}

export interface SupplierPaymentSummary {
  id: number;
  number: string;
  supplierId: number;
  supplierName: string;
  date: string;
  accountName: string;
  /** What it pays off, in the currency of the purchases it pays. */
  currencyCode: string;
  amount: number;
  /** What left the account, when the account is in another currency; otherwise null (the same as above). */
  accountCurrencyCode: string | null;
  accountAmount: number | null;
  /** Not yet set against a purchase: a credit with the supplier. */
  unallocated: number;
  reference: string | null;
  note: string | null;
  reversed: boolean;
  reversalReason: string | null;
  allocations: Allocation[];
}

export interface SupplierReturnSummary {
  id: number;
  number: string;
  supplierId: number;
  supplierName: string;
  purchaseId: number | null;
  purchaseNumber: string | null;
  date: string;
  reason: SupplierReturnReason;
  currencyCode: string;
  amount: number;
  refundAccountName: string | null;
  unallocated: number;
  note: string | null;
  reversed: boolean;
  reversalReason: string | null;
  lines: Array<DocumentLine & { locationName: string; unitPrice: number; amount: number }>;
  allocations: Allocation[];
}

export interface SupplierBalance {
  supplierId: number;
  supplierName: string;
  currencyCode: string;
  /** What we owe: open purchases less unused credits. Below 0, the supplier owes us. */
  owed: number;
  openPurchases: number;
  credit: number;
  overdue: number;
  /** Open amount due in the next 7 days. */
  dueSoon: number;
}

export interface SupplierCredit {
  kind: 'payment' | 'return';
  id: number;
  number: string;
  date: string;
  currencyCode: string;
  unallocated: number;
}

export interface SupplierAccount {
  balances: SupplierBalance[];
  openPurchases: PurchaseSummary[];
  credits: SupplierCredit[];
}

export interface StatementRow {
  date: string;
  kind: 'purchase' | 'purchase_reversal' | 'payment' | 'payment_reversal' | 'return' | 'return_reversal' | 'refund' | 'refund_reversal';
  number: string;
  description: string | null;
  /** What we owe goes up (a purchase) or down (a payment, a return). */
  increase: number;
  decrease: number;
  balance: number;
}

export interface SupplierStatement {
  supplierName: string;
  currencyCode: string;
  from: string | null;
  to: string | null;
  opening: number;
  rows: StatementRow[];
  closing: number;
}

export interface PayableDue {
  purchaseId: number;
  number: string;
  supplierId: number;
  supplierName: string;
  dueDate: string;
  currencyCode: string;
  open: number;
  /** Days past the due date; 0 or less means not yet due. */
  daysOverdue: number;
}

export type DamageStatus = 'open' | 'written_off' | 'returned' | 'for_sale' | 'repaired';

export interface DamageReport {
  id: number;
  number: string;
  variantId: number;
  productId: number;
  sku: string;
  title: string;
  sizeName: string | null;
  colourName: string | null;
  quantity: number;
  reasonName: string;
  note: string | null;
  photoUrl: string | null;
  thumbUrl: string | null;
  status: DamageStatus;
  createdAt: string;
  createdBy: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
  salePrice: number | null;
  supplierReturnId: number | null;
  /** For a consignor's goods: whose they are; they are given back or paid for, not written off (FR-N6). */
  consignorId: number | null;
  consignorName: string | null;
  /** Admin only: its value at cost. */
  value?: number;
  /** Admin only, for a consignor's goods under a fixed payout: what paying for them costs. */
  fixedPayout?: number | null;
}

export interface StockCountSummary {
  id: number;
  number: string;
  locationId: number;
  locationName: string;
  scope: 'all' | 'category' | 'brand';
  scopeName: string | null;
  status: 'draft' | 'posted' | 'cancelled';
  note: string | null;
  createdAt: string;
  createdBy: string | null;
  postedAt: string | null;
  lines: number;
  counted: number;
}

export interface StockCountLine {
  variantId: number;
  productId: number;
  sku: string;
  barcode: string | null;
  title: string;
  sizeName: string | null;
  colourName: string | null;
  /** On hand now for a draft; when it was posted for a posted count. */
  expected: number;
  counted: number | null;
  unitCost: number;
}

export interface StockCountDetail extends StockCountSummary {
  rows: StockCountLine[];
}

export interface StockAdjustmentSummary {
  id: number;
  number: string;
  kind: 'opening' | 'correction';
  date: string;
  locationName: string;
  note: string | null;
  lines: number;
  quantity: number;
  value: number;
  createdAt: string;
  createdBy: string | null;
}
