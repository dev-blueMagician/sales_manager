/** Shapes of API responses that the browser and the server both rely on. */
import type { Audience, CommissionRule, CommissionSource, CourierKind, Gender, MoneyAccountKind, PaymentType, PayoutRule, SettlementPeriod } from './catalogue';
import type { Role, UserPermissionSettings } from './permissions';
import type { Preferences } from './schemas';

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
    details?: unknown;
  };
}

export type ApiErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'FORBIDDEN'
  | 'LICENCE_REQUIRED'
  | 'NOT_SIGNED_IN'
  | 'LOCKED'
  | 'DEVICE_NOT_REGISTERED'
  | 'PASSWORD_CHANGE_REQUIRED'
  | 'SEATS_FULL'
  | 'INVALID_CREDENTIALS'
  | 'TOO_MANY_ATTEMPTS'
  | 'MAIN_PC_ONLY'
  | 'CSRF'
  | 'NETWORK_NOT_ALLOWED'
  | 'APPROVAL_REQUIRED'
  | 'WRONG_PIN'
  | 'BACKUP_REJECTED'
  | 'RESTORING'
  | 'INTERNAL';

export interface LicenceInfo {
  machineCode: string;
  licensed: boolean;
  reason: 'none' | 'malformed' | 'signature' | 'machine' | 'expired' | 'unreadable' | null;
  seats: number | null;
  customer: string | null;
  expires: string | null;
}

export interface SessionUser {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  /** Their language and appearance; null until they choose, when the browser keeps its last choice. */
  preferences: Preferences | null;
}

export interface StatusResponse {
  licence: LicenceInfo;
  firstRunNeeded: boolean;
  storeName: string | null;
  isMainPc: boolean;
  device: { registered: boolean; id: number | null; name: string | null };
  session: null | {
    user: SessionUser;
    locked: boolean;
    mustChangePassword: boolean;
    /** What the Admin has allowed Users to do (FR-A3). */
    permissions: UserPermissionSettings;
  };
  idleLockMinutes: number;
  /** The home currency, once the first run is done. */
  homeCurrency: CurrencyRef | null;
  /** True in the training copy, which holds example data (FR-B5). */
  training: boolean;
}

export interface UserSummary extends SessionUser {
  active: boolean;
  mustChangePassword: boolean;
  hasPin: boolean;
  createdAt: string;
}

export interface DeviceSummary {
  id: number;
  name: string;
  isMain: boolean;
  registeredAt: string;
  lastSeenAt: string | null;
  isCurrent: boolean;
}

export interface DevicesResponse {
  seats: number;
  used: number;
  devices: DeviceSummary[];
  /** Addresses the clerk's PC can open, such as http://192.168.1.20:5180 (FR-D7). */
  addresses: string[];
}

export interface AuditEntry {
  id: number;
  at: string;
  userId: number | null;
  username: string | null;
  deviceName: string | null;
  action: string;
  entity: string | null;
  entityId: string | null;
  details: Record<string, unknown>;
}

export interface AuditResponse {
  total: number;
  entries: AuditEntry[];
}

/** Messages sent to browsers over Server-Sent Events (FR-D5). */
export type ServerEvent =
  | { type: 'users.changed' }
  | { type: 'devices.changed' }
  | { type: 'settings.changed' }
  | { type: 'data.changed'; topics: DataTopic[] }
  /** To the Admins: a User asks for approval (FR-A4). */
  | { type: 'approval.requested'; id: number; summary: string; requestedBy: string }
  /** To the User who asked. */
  | { type: 'approval.decided'; id: number; approved: boolean }
  | { type: 'session.ended'; reason: 'signed_out' | 'device_removed' | 'user_changed' | 'password_changed' | 'restored' };

// ---- Master data (Phase 2) ----

/** What changed, for live updates: each topic is also the first part of the browser's query keys. */
export type DataTopic =
  | 'currencies'
  | 'payment-methods'
  | 'money-accounts'
  | 'lists'
  | 'categories'
  | 'size-scales'
  | 'products'
  | 'suppliers'
  | 'customers'
  | 'couriers'
  | 'eshops'
  | 'stock'
  | 'purchases'
  | 'payables'
  | 'damage'
  | 'stock-counts'
  | 'sales'
  | 'deliveries'
  | 'returns'
  | 'approvals'
  | 'day-close'
  | 'consignment'
  | 'eshop-accounts'
  | 'expenses'
  | 'reports';

export interface CurrencyRef {
  code: string;
  symbol: string;
  decimals: number;
}

export interface CurrencySummary extends CurrencyRef {
  name: string;
  isHome: boolean;
  active: boolean;
  /** The latest rate on or before today, scaled by 10^10; the home currency's is always 1. */
  rate: number | null;
  rateDate: string | null;
}

export interface ExchangeRateEntry {
  date: string;
  rate: number;
  createdAt: string;
  createdBy: string | null;
}

export interface PaymentMethodSummary {
  id: number;
  type: PaymentType;
  name: string;
  /** null for cash, which takes any active currency. */
  currencyCode: string | null;
  active: boolean;
  sortOrder: number;
  /** Admin only. */
  feeBasisPoints?: number;
  accountId?: number | null;
  accountName?: string | null;
}

export interface MoneyAccountSummary {
  id: number;
  name: string;
  kind: MoneyAccountKind;
  currencyCode: string;
  openingBalance: number;
  openingDate: string | null;
  /** The opening balance plus everything recorded since. */
  balance: number;
  active: boolean;
  methods: string[];
}

export interface ListItem {
  id: number;
  name: string;
  active: boolean;
  sortOrder: number;
  /** Colours only. */
  code?: string;
  hex?: string | null;
}

export interface CategoryItem {
  id: number;
  parentId: number | null;
  name: string;
  active: boolean;
  sortOrder: number;
}

export interface SizeItem {
  id: number;
  name: string;
  active: boolean;
  sortOrder: number;
}

export interface SizeScale {
  id: number;
  name: string;
  active: boolean;
  sortOrder: number;
  sizes: SizeItem[];
}

export interface SupplierSummary {
  id: number;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  currencyCode: string;
  paymentTermsDays: number;
  sellsToUs: boolean;
  consignsToUs: boolean;
  payoutRule: PayoutRule | null;
  notes: string | null;
  active: boolean;
  createdAt: string;
}

export interface CourierSummary {
  id: number;
  name: string;
  kind: CourierKind;
  company: string | null;
  phone: string | null;
  defaultFee: number;
  notes: string | null;
  active: boolean;
}

export interface EshopSummary {
  id: number;
  name: string;
  active: boolean;
  /** The rest is for the Admin only. */
  contact?: string | null;
  phone?: string | null;
  website?: string | null;
  currencyCode?: string;
  settlementPeriod?: SettlementPeriod;
  paymentTermsDays?: number;
  commission?: CommissionRule;
  orderFee?: number;
  commissionOnDelivery?: boolean;
  returnKeepBasisPoints?: number;
  notes?: string | null;
  categoryRules?: Array<{ categoryId: number; rule: CommissionRule }>;
}

export interface PhotoRef {
  id: number;
  /** Paths under /api/images. */
  url: string;
  thumbUrl: string;
}

export interface VariantDetail {
  id: number;
  sizeId: number | null;
  sizeName: string | null;
  colourId: number | null;
  colourName: string | null;
  colourHex: string | null;
  sku: string;
  barcode: string | null;
  /** The variant's own selling price, or null to use the product's. */
  sellingPrice: number | null;
  /** The price charged: the variant's own, else the product's. */
  price: number;
  reorderLevel: number | null;
  active: boolean;
  /** On hand for sale (every location but Damaged), and in the Damaged location. */
  onHand: number;
  damaged: number;
  /** Admin only. */
  costPrice?: number | null;
  /** Admin only: the average cost of one item now (FR-G6). */
  averageCost?: number;
}

export interface ProductListItem {
  id: number;
  code: string;
  title: string;
  categoryName: string | null;
  brandName: string | null;
  ownerName: string | null;
  sellingPrice: number;
  compareAtPrice: number | null;
  variantCount: number;
  /** On hand for sale, all variants together. */
  onHand: number;
  thumbUrl: string | null;
  active: boolean;
  /** Admin only. */
  costPrice?: number;
}

export interface ProductListResponse {
  total: number;
  products: ProductListItem[];
}

export interface ProductDetail {
  id: number;
  code: string;
  title: string;
  categoryId: number | null;
  categoryName: string | null;
  brandId: number | null;
  brandName: string | null;
  audience: Audience | null;
  season: string | null;
  material: string | null;
  tags: string[];
  ownerSupplierId: number | null;
  ownerName: string | null;
  notes: string | null;
  sellingPrice: number;
  compareAtPrice: number | null;
  sizeScaleId: number | null;
  active: boolean;
  variants: VariantDetail[];
  photos: PhotoRef[];
  createdAt: string;
  /** Admin only. */
  costPrice?: number;
  defaultSupplierId?: number | null;
  commissions?: Array<{ eshopId: number; rule: CommissionRule }>;
  /** Admin only, for a consignor's product: what the consignor gets, and the lowest price agreed (FR-N1). */
  consignment?: { rule: PayoutRule | null; minPrice: number | null } | null;
}

export interface PriceChange {
  at: string;
  username: string | null;
  variantSku: string | null;
  costPrice: number | null;
  sellingPrice: number | null;
  compareAtPrice: number | null;
  /** A price on this e-shop (sellingPrice null: back to the store price); null for the store's own prices. */
  eshopName: string | null;
}

/** The commission each e-shop would take on one product, and where the rule comes from (FR-E2). */
export interface ProductCommissionPreview {
  eshopId: number;
  eshopName: string;
  rule: CommissionRule;
  source: CommissionSource;
}

export interface CustomerSummary {
  id: number;
  name: string | null;
  phone: string | null;
  heightCm: number | null;
  weightKg: number | null;
  tags: string[];
  thumbUrl: string | null;
  erased: boolean;
}

export interface CustomerListResponse {
  total: number;
  customers: CustomerSummary[];
}

export interface Measurement {
  heightCm: number | null;
  weightKg: number | null;
  measuredAt: string;
  source: 'profile' | 'sale';
}

export interface CustomerDetail extends CustomerSummary {
  email: string | null;
  address: string | null;
  job: string | null;
  social: string | null;
  gender: Gender | null;
  birthday: string | null;
  preferredSizes: string | null;
  notes: string | null;
  photoUrl: string | null;
  photoConsent: boolean;
  createdAt: string;
  measurements: Measurement[];
}
