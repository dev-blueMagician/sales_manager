/** Shapes of the selling API responses (Phase 4). Fields marked "Admin only" are left out for Users. */
import type { ApprovalKind } from './selling';

export type SaleChannel = 'store' | 'delivery' | 'eshop';
export type SaleStatus = 'completed' | 'voided' | 'failed';
export type DeliveryStatus = 'waiting' | 'out' | 'delivered' | 'failed' | 'cancelled';

export interface SaleSummary {
  id: number;
  number: string;
  date: string;
  createdAt: string;
  channel: SaleChannel;
  status: SaleStatus;
  customerId: number | null;
  customerName: string | null;
  items: number;
  total: number;
  /** Still to be collected on delivery. */
  cod: number;
  deliveryStatus: DeliveryStatus | null;
  createdBy: string | null;
  returned: boolean;
  /** For an e-shop order (FR-E3). */
  eshopName: string | null;
  eshopOrderNo: string | null;
}

export interface SaleListResponse {
  total: number;
  sales: SaleSummary[];
  /** Over every sale that matches, not only this page. */
  totals: { count: number; amount: number };
}

export interface SaleLineDetail {
  id: number;
  variantId: number;
  productId: number;
  title: string;
  sku: string;
  sizeName: string | null;
  colourName: string | null;
  quantity: number;
  listPrice: number;
  unitPrice: number;
  lineDiscount: number;
  saleDiscount: number;
  net: number;
  damaged: boolean;
  forName: string | null;
  forHeightCm: number | null;
  forWeightKg: number | null;
  consignorName: string | null;
  /** Already brought back on returns. */
  returned: number;
  /** What returns can still refund for this line: its net price less what earlier returns refunded. */
  refundLeft: number;
  /** Admin only. */
  cost?: number;
  payout?: number;
  oversold?: boolean;
  /** Admin only: what the e-shop takes for the line, and the rule it came from (FR-E4). */
  commission?: number;
  commissionRule?: { kind: 'percent' | 'fixed'; value: number; source: 'product' | 'category' | 'eshop' } | null;
}

export interface SalePaymentDetail {
  id: number;
  kind: 'payment' | 'change' | 'cod' | 'exchange' | 'refund';
  methodName: string | null;
  currencyCode: string;
  amount: number;
  rate: number;
  homeAmount: number;
}

export interface DeliveryDetail {
  id: number;
  saleId: number;
  saleNumber: string;
  customerName: string | null;
  address: string;
  phone: string;
  courierId: number | null;
  courierName: string | null;
  fee: number;
  courierCost: number;
  cod: number;
  status: DeliveryStatus;
  createdAt: string;
  outAt: string | null;
  doneAt: string | null;
  failReason: string | null;
  note: string | null;
  items: number;
  /** For an e-shop order. */
  eshopName: string | null;
  eshopOrderNo: string | null;
}

export interface SaleDetail extends SaleSummary {
  heightCm: number;
  weightKg: number;
  customerPhone: string | null;
  listTotal: number;
  goods: number;
  discount: number;
  deliveryFee: number;
  paid: number;
  note: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  lines: SaleLineDetail[];
  payments: SalePaymentDetail[];
  delivery: DeliveryDetail | null;
  returns: Array<{ id: number; number: string; date: string; credit: number }>;
  /** Why it can't be voided now, or null (FR-S9). */
  voidBlock: string | null;
  /** Admin only, for an e-shop order: its commission (with any on the delivery fee) and its fee per order, which the store owes the e-shop (FR-E4). */
  eshopCommission?: number;
  eshopOrderFee?: number;
  /** An e-shop order from before e-shops became introducers: the e-shop took the money, and owed this for it (Admin only). */
  paidToEshop?: boolean;
  eshopDue?: number;
}

export interface ReceiptStore {
  name: string;
  address: string | null;
  phone: string | null;
  footer: string | null;
  returnPolicy: string | null;
  paper: '80mm' | 'a4';
  currency: { code: string; symbol: string; decimals: number };
}

export interface CourierBalance {
  courierId: number;
  courierName: string;
  /** Cash collected on delivery and not yet handed over. */
  held: number;
  /** Since the oldest delivery whose cash is still held. */
  heldSince: string | null;
  /** What we still owe the courier for deliveries, after the fees they kept. */
  feesOwed: number;
  out: number;
}

export interface ReturnDetail {
  id: number;
  number: string;
  date: string;
  saleId: number | null;
  saleNumber: string | null;
  customerName: string | null;
  reasonName: string;
  credit: number;
  refunded: number;
  exchangeSaleId: number | null;
  exchangeSaleNumber: string | null;
  note: string | null;
  createdBy: string | null;
  lines: Array<{ title: string; sku: string; sizeName: string | null; colourName: string | null; quantity: number; condition: 'resell' | 'damaged'; refund: number }>;
  refunds: SalePaymentDetail[];
}

export interface ApprovalRequest {
  id: number;
  kind: ApprovalKind;
  subjectId: number | null;
  value: number;
  summary: string;
  status: 'pending' | 'approved' | 'declined';
  requestedBy: string;
  deviceName: string | null;
  createdAt: string;
  decidedBy: string | null;
  note: string | null;
}

export interface DayCloseDraft {
  date: string;
  closed: DayCloseSummary | null;
  sales: { count: number; total: number; discount: number };
  returns: { count: number; refunded: number };
  /** Money taken today, by payment method and currency, less refunds and change. */
  /** Money taken by payment method; `methodName` is null for cash on delivery handed over by couriers. */
  byMethod: Array<{ methodName: string | null; currencyCode: string; amount: number; homeAmount: number }>;
  /** Each cash drawer, with what should be in it now. */
  cash: Array<{ accountId: number; accountName: string; currencyCode: string; expected: number }>;
  differenceLimit: number;
}

export interface DayCloseSummary {
  id: number;
  date: string;
  closedAt: string;
  closedBy: string | null;
  note: string | null;
  counts: Array<{ accountName: string; currencyCode: string; expected: number; counted: number; difference: number }>;
  salesCount: number;
  salesTotal: number;
}

/** The User's home screen: their own day (section 11). */
export interface MyDay {
  sales: number;
  total: number;
  deliveriesWaiting: number;
  deliveriesOut: number;
  pendingApprovals: number;
}
