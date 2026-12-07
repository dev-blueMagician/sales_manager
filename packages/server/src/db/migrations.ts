/**
 * Database migrations. Each entry runs once, in order, inside a transaction; PRAGMA user_version records how many
 * have run. Never edit a migration that has shipped: add a new one. Tables made by migrations 1 to 6 were STRICT;
 * migration 8 took that off (for Navicat 16), so new tables are made without it.
 */
import { AMBIGUOUS_SYMBOLS } from '@sm/shared';
import type { Db } from './database';

/** When a row was made, by whom and on which device (FR-A9). Part of shipped migrations: never change it. */
const MADE = 'created_at TEXT NOT NULL, created_by INTEGER REFERENCES users (id), created_device INTEGER REFERENCES devices (id)';
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/**
 * The default money accounts and payment methods (D7), for a store whose home currency is set and which has no
 * payment methods yet. Migration 2 runs it for stores set up before it existed; the first run runs it for new ones.
 * Part of a shipped migration: never change it; a new default needs a new statement.
 */
export const DEFAULT_PAYMENT_METHODS = `
  INSERT INTO money_accounts (name, kind, currency_code, created_at)
    SELECT CASE v.column2 WHEN 'cash' THEN 'Cash ' || c.code ELSE v.column1 END, v.column2, c.code, ${NOW}
    FROM currencies c, (VALUES ('Cash', 'cash', 1), ('Card terminal', 'card', 2), ('Bank account', 'bank', 3), ('E-wallet', 'ewallet', 4)) v
    WHERE c.is_home = 1 AND NOT EXISTS (SELECT 1 FROM payment_methods) AND NOT EXISTS (SELECT 1 FROM money_accounts)
    ORDER BY v.column3;
  INSERT INTO payment_methods (type, name, currency_code, account_id, sort_order, created_at)
    SELECT v.column1, v.column2, CASE v.column1 WHEN 'cash' THEN NULL ELSE c.code END,
      (SELECT a.id FROM money_accounts a WHERE a.kind = v.column1 AND a.kind <> 'cash' AND a.currency_code = c.code ORDER BY a.id LIMIT 1),
      v.column3, ${NOW}
    FROM currencies c,
      (VALUES ('cash', 'Cash', 1), ('card', 'Visa', 2), ('card', 'Mastercard', 3), ('bank', 'Bank transfer', 4), ('ewallet', 'E-wallet', 5)) v
    WHERE c.is_home = 1 AND NOT EXISTS (SELECT 1 FROM payment_methods)
    ORDER BY v.column3;
`;

const simpleList = (table: string) => `
  CREATE TABLE ${table} (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(name) > 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    ${MADE}
  ) STRICT;`;

const seedSizes = (scale: string, names: string[]) => `
  INSERT INTO sizes (scale_id, name, sort_order, created_at)
    SELECT s.id, v.column1, v.column2, ${NOW} FROM size_scales s,
      (VALUES ${names.map((name, index) => `('${name}', ${index + 1})`).join(', ')}) v
    WHERE s.name = '${scale}' ORDER BY v.column2;`;

const seedNames = (table: string, names: string[]) => `
  INSERT INTO ${table} (name, sort_order, created_at) VALUES
    ${names.map((name, index) => `('${name.replace(/'/g, "''")}', ${index + 1}, ${NOW})`).join(',\n    ')};`;

/** 2: master data (Phase 2): rates, payment methods, money accounts, lists, products, partners and customers. */
const MASTER_DATA = `
  CREATE TABLE exchange_rates (
    currency_code TEXT NOT NULL REFERENCES currencies (code),
    rate_date     TEXT NOT NULL CHECK (rate_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    rate          INTEGER NOT NULL CHECK (rate > 0),
    ${MADE},
    PRIMARY KEY (currency_code, rate_date)
  ) STRICT;

  CREATE TABLE money_accounts (
    id              INTEGER PRIMARY KEY,
    name            TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(name) > 0),
    kind            TEXT NOT NULL CHECK (kind IN ('cash', 'card', 'bank', 'ewallet', 'other')),
    currency_code   TEXT NOT NULL REFERENCES currencies (code),
    opening_balance INTEGER NOT NULL DEFAULT 0,
    opening_date    TEXT,
    active          INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    ${MADE}
  ) STRICT;
  CREATE UNIQUE INDEX money_accounts_one_drawer ON money_accounts (currency_code) WHERE kind = 'cash';

  CREATE TABLE payment_methods (
    id            INTEGER PRIMARY KEY,
    type          TEXT NOT NULL CHECK (type IN ('cash', 'card', 'bank', 'ewallet', 'other')),
    name          TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(name) > 0),
    currency_code TEXT REFERENCES currencies (code),
    account_id    INTEGER REFERENCES money_accounts (id),
    fee_bp        INTEGER NOT NULL DEFAULT 0 CHECK (fee_bp BETWEEN 0 AND 10000),
    sort_order    INTEGER NOT NULL DEFAULT 0,
    active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    ${MADE},
    CHECK ((type = 'cash') = (currency_code IS NULL)),
    CHECK ((type = 'cash') = (account_id IS NULL))
  ) STRICT;
  CREATE UNIQUE INDEX payment_methods_one_cash ON payment_methods (type) WHERE type = 'cash';

  CREATE TABLE categories (
    id         INTEGER PRIMARY KEY,
    parent_id  INTEGER REFERENCES categories (id),
    name       TEXT NOT NULL CHECK (length(name) > 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    ${MADE}
  ) STRICT;
  CREATE UNIQUE INDEX categories_name ON categories (ifnull(parent_id, 0), name COLLATE NOCASE);

  ${simpleList('brands')}
  ${simpleList('return_reasons')}
  ${simpleList('damage_reasons')}
  ${simpleList('expense_categories')}

  CREATE TABLE colours (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(name) > 0),
    code       TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(code) BETWEEN 1 AND 6),
    hex        TEXT CHECK (hex IS NULL OR hex GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'),
    sort_order INTEGER NOT NULL DEFAULT 0,
    active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    ${MADE}
  ) STRICT;

  ${simpleList('size_scales')}

  CREATE TABLE sizes (
    id         INTEGER PRIMARY KEY,
    scale_id   INTEGER NOT NULL REFERENCES size_scales (id),
    name       TEXT NOT NULL COLLATE NOCASE CHECK (length(name) > 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    ${MADE},
    UNIQUE (scale_id, name)
  ) STRICT;

  CREATE TABLE suppliers (
    id                 INTEGER PRIMARY KEY,
    name               TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(name) > 0),
    contact_person     TEXT,
    phone              TEXT,
    email              TEXT,
    address            TEXT,
    currency_code      TEXT NOT NULL REFERENCES currencies (code),
    payment_terms_days INTEGER NOT NULL DEFAULT 0 CHECK (payment_terms_days BETWEEN 0 AND 365),
    sells_to_us        INTEGER NOT NULL CHECK (sells_to_us IN (0, 1)),
    consigns_to_us     INTEGER NOT NULL CHECK (consigns_to_us IN (0, 1)),
    payout_kind        TEXT CHECK (payout_kind IN ('consignor_percent', 'store_percent', 'consignor_fixed', 'store_fixed')),
    payout_value       INTEGER CHECK (payout_value >= 0),
    notes              TEXT,
    active             INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    ${MADE},
    CHECK (sells_to_us = 1 OR consigns_to_us = 1),
    CHECK ((payout_kind IS NULL) = (payout_value IS NULL)),
    CHECK (payout_kind NOT LIKE '%_percent' OR payout_value <= 10000)
  ) STRICT;

  CREATE TABLE couriers (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(name) > 0),
    kind        TEXT NOT NULL CHECK (kind IN ('staff', 'company')),
    company     TEXT,
    phone       TEXT,
    default_fee INTEGER NOT NULL DEFAULT 0 CHECK (default_fee >= 0),
    notes       TEXT,
    active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    ${MADE}
  ) STRICT;

  CREATE TABLE eshops (
    id                     INTEGER PRIMARY KEY,
    name                   TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(name) > 0),
    contact                TEXT,
    phone                  TEXT,
    website                TEXT,
    currency_code          TEXT NOT NULL REFERENCES currencies (code),
    settlement_period      TEXT NOT NULL CHECK (settlement_period IN ('weekly', 'monthly')),
    payment_terms_days     INTEGER NOT NULL DEFAULT 0 CHECK (payment_terms_days BETWEEN 0 AND 365),
    commission_kind        TEXT NOT NULL CHECK (commission_kind IN ('percent', 'fixed')),
    commission_value       INTEGER NOT NULL CHECK (commission_value >= 0),
    order_fee              INTEGER NOT NULL DEFAULT 0 CHECK (order_fee >= 0),
    commission_on_delivery INTEGER NOT NULL DEFAULT 0 CHECK (commission_on_delivery IN (0, 1)),
    return_keep_bp         INTEGER NOT NULL DEFAULT 0 CHECK (return_keep_bp BETWEEN 0 AND 10000),
    notes                  TEXT,
    active                 INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    ${MADE},
    CHECK (commission_kind <> 'percent' OR commission_value <= 10000)
  ) STRICT;

  CREATE TABLE eshop_category_commissions (
    eshop_id    INTEGER NOT NULL REFERENCES eshops (id),
    category_id INTEGER NOT NULL REFERENCES categories (id),
    kind        TEXT NOT NULL CHECK (kind IN ('percent', 'fixed')),
    value       INTEGER NOT NULL CHECK (value >= 0),
    CHECK (kind <> 'percent' OR value <= 10000),
    PRIMARY KEY (eshop_id, category_id)
  ) STRICT;

  CREATE TABLE products (
    id                  INTEGER PRIMARY KEY,
    code                TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(code) BETWEEN 1 AND 20),
    title               TEXT NOT NULL CHECK (length(title) > 0),
    category_id         INTEGER REFERENCES categories (id),
    brand_id            INTEGER REFERENCES brands (id),
    size_scale_id       INTEGER REFERENCES size_scales (id),
    audience            TEXT CHECK (audience IN ('women', 'men', 'unisex', 'girls', 'boys', 'kids', 'baby')),
    season              TEXT,
    material            TEXT,
    tags                TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
    default_supplier_id INTEGER REFERENCES suppliers (id),
    owner_supplier_id   INTEGER REFERENCES suppliers (id),
    cost_price          INTEGER NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
    selling_price       INTEGER NOT NULL CHECK (selling_price >= 0),
    compare_at_price    INTEGER CHECK (compare_at_price IS NULL OR compare_at_price > selling_price),
    notes               TEXT,
    active              INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    ${MADE},
    updated_at          TEXT
  ) STRICT;
  CREATE INDEX products_title ON products (title COLLATE NOCASE);
  CREATE INDEX products_category ON products (category_id);
  CREATE INDEX products_brand ON products (brand_id);

  CREATE TABLE variants (
    id            INTEGER PRIMARY KEY,
    product_id    INTEGER NOT NULL REFERENCES products (id),
    size_id       INTEGER REFERENCES sizes (id),
    colour_id     INTEGER REFERENCES colours (id),
    sku           TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(sku) > 0),
    barcode       TEXT UNIQUE COLLATE NOCASE,
    selling_price INTEGER CHECK (selling_price >= 0),
    cost_price    INTEGER CHECK (cost_price >= 0),
    reorder_level INTEGER CHECK (reorder_level >= 0),
    active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    ${MADE}
  ) STRICT;
  CREATE UNIQUE INDEX variants_combination ON variants (product_id, ifnull(size_id, 0), ifnull(colour_id, 0));

  CREATE TABLE product_photos (
    id         INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products (id),
    file       TEXT NOT NULL UNIQUE,
    thumb      TEXT NOT NULL UNIQUE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    ${MADE}
  ) STRICT;
  CREATE INDEX product_photos_product ON product_photos (product_id);

  -- Each row holds the prices as they became. variant_id has no foreign key, so an unused variant can still be removed.
  CREATE TABLE price_changes (
    id               INTEGER PRIMARY KEY,
    product_id       INTEGER NOT NULL REFERENCES products (id),
    variant_id       INTEGER,
    variant_sku      TEXT,
    cost_price       INTEGER,
    selling_price    INTEGER,
    compare_at_price INTEGER,
    ${MADE}
  ) STRICT;
  CREATE INDEX price_changes_product ON price_changes (product_id);
  CREATE TRIGGER price_changes_no_update BEFORE UPDATE ON price_changes
    BEGIN SELECT RAISE(ABORT, 'The price history cannot be changed'); END;
  CREATE TRIGGER price_changes_no_delete BEFORE DELETE ON price_changes
    BEGIN SELECT RAISE(ABORT, 'The price history cannot be changed'); END;

  CREATE TABLE product_commissions (
    product_id INTEGER NOT NULL REFERENCES products (id),
    eshop_id   INTEGER NOT NULL REFERENCES eshops (id),
    kind       TEXT NOT NULL CHECK (kind IN ('percent', 'fixed')),
    value      INTEGER NOT NULL CHECK (value >= 0),
    CHECK (kind <> 'percent' OR value <= 10000),
    PRIMARY KEY (product_id, eshop_id)
  ) STRICT;

  CREATE TABLE customers (
    id              INTEGER PRIMARY KEY,
    name            TEXT,
    phone           TEXT,
    phone_digits    TEXT,
    email           TEXT,
    address         TEXT,
    job             TEXT,
    social          TEXT,
    gender          TEXT CHECK (gender IN ('female', 'male', 'other')),
    birthday        TEXT,
    height_cm       INTEGER CHECK (height_cm BETWEEN 40 AND 250),
    weight_kg       INTEGER CHECK (weight_kg BETWEEN 2 AND 300),
    preferred_sizes TEXT,
    notes           TEXT,
    tags            TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
    photo           TEXT,
    photo_thumb     TEXT,
    photo_consent   INTEGER NOT NULL DEFAULT 0 CHECK (photo_consent IN (0, 1)),
    erased_at       TEXT,
    erased_by       INTEGER REFERENCES users (id),
    ${MADE},
    updated_at      TEXT,
    CHECK (erased_at IS NOT NULL OR name IS NOT NULL OR phone IS NOT NULL),
    CHECK (photo IS NULL OR photo_consent = 1)
  ) STRICT;
  CREATE INDEX customers_phone ON customers (phone_digits);
  CREATE INDEX customers_name ON customers (name COLLATE NOCASE);

  CREATE TABLE customer_measurements (
    id          INTEGER PRIMARY KEY,
    customer_id INTEGER NOT NULL REFERENCES customers (id),
    height_cm   INTEGER,
    weight_kg   INTEGER,
    source      TEXT NOT NULL CHECK (source IN ('profile', 'sale')),
    ${MADE}
  ) STRICT;
  CREATE INDEX customer_measurements_customer ON customer_measurements (customer_id);

  -- Starting lists (section 12); the Admin edits them.
  INSERT INTO size_scales (name, sort_order, created_at) VALUES
    ('Letters', 1, ${NOW}), ('Numbers', 2, ${NOW}), ('Children by age', 3, ${NOW}), ('Shoes', 4, ${NOW});
  ${seedSizes('Letters', ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'])}
  ${seedSizes('Numbers', ['34', '36', '38', '40', '42', '44', '46', '48', '50', '52', '54', '56'])}
  ${seedSizes('Children by age', ['2Y', '3Y', '4Y', '5Y', '6Y', '7Y', '8Y', '10Y', '12Y', '14Y'])}
  ${seedSizes('Shoes', ['35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46'])}
  INSERT INTO colours (name, code, hex, sort_order, created_at) VALUES
    ('Black', 'BLK', '#111111', 1, ${NOW}), ('White', 'WHT', '#ffffff', 2, ${NOW}), ('Grey', 'GRY', '#9ca3af', 3, ${NOW}),
    ('Navy', 'NVY', '#1e3a8a', 4, ${NOW}), ('Blue', 'BLU', '#3b82f6', 5, ${NOW}), ('Red', 'RED', '#dc2626', 6, ${NOW}),
    ('Pink', 'PNK', '#f472b6', 7, ${NOW}), ('Green', 'GRN', '#16a34a', 8, ${NOW}), ('Beige', 'BGE', '#e7d8b8', 9, ${NOW}),
    ('Brown', 'BRN', '#92400e', 10, ${NOW}), ('Yellow', 'YLW', '#facc15', 11, ${NOW}), ('Purple', 'PRP', '#7c3aed', 12, ${NOW}),
    ('Orange', 'ORG', '#f97316', 13, ${NOW}), ('Multicolour', 'MLT', NULL, 14, ${NOW});
  ${seedNames('return_reasons', ['Wrong size', 'Faulty', "Didn't like it", 'Other'])}
  ${seedNames('damage_reasons', ['Torn', 'Stained', 'Broken zip', 'Missing button', 'Other'])}
  ${seedNames('expense_categories', [
    'Rent',
    'Wages',
    'Electricity',
    'Internet and phone',
    'Supplies (bags, hangers, tags)',
    'Marketing',
    'Repairs',
    'Delivery',
    'Bank charges',
    'Other',
  ])}
  ${DEFAULT_PAYMENT_METHODS}
`;

const insertOnly = (table: string, what: string) => `
  CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table}
    BEGIN SELECT RAISE(ABORT, '${what} cannot be changed'); END;
  CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table}
    BEGIN SELECT RAISE(ABORT, '${what} cannot be changed'); END;`;

/**
 * 3: stock and buying (Phase 3): the stock ledger and its locations, money account entries, purchases, supplier
 * payments and returns, damaged goods, stock counts and stock adjustments.
 */
const STOCK_AND_BUYING = `
  -- Document numbers such as P-2026-000123, one series per prefix and year.
  CREATE TABLE doc_counters (
    prefix TEXT NOT NULL,
    year   INTEGER NOT NULL,
    last   INTEGER NOT NULL,
    PRIMARY KEY (prefix, year)
  ) STRICT;

  CREATE TABLE locations (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(name) > 0),
    kind       TEXT NOT NULL CHECK (kind IN ('store', 'damaged', 'storeroom')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    ${MADE}
  ) STRICT;
  CREATE UNIQUE INDEX locations_one_each ON locations (kind) WHERE kind IN ('store', 'damaged');
  INSERT INTO locations (name, kind, sort_order, created_at) VALUES ('Store', 'store', 1, ${NOW}), ('Damaged', 'damaged', 2, ${NOW});

  -- The stock ledger (FR-G4). value is in home minor units with the sign of quantity; consigned goods have no value.
  CREATE TABLE stock_movements (
    id            INTEGER PRIMARY KEY,
    variant_id    INTEGER NOT NULL REFERENCES variants (id),
    location_id   INTEGER NOT NULL REFERENCES locations (id),
    quantity      INTEGER NOT NULL CHECK (quantity <> 0),
    value         INTEGER NOT NULL,
    kind          TEXT NOT NULL CHECK (length(kind) > 0),
    doc_type      TEXT NOT NULL CHECK (length(doc_type) > 0),
    doc_id        INTEGER NOT NULL,
    business_date TEXT NOT NULL CHECK (business_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    ${MADE}
  ) STRICT;
  CREATE INDEX stock_movements_variant ON stock_movements (variant_id, id);
  CREATE INDEX stock_movements_doc ON stock_movements (doc_type, doc_id);
  CREATE INDEX stock_movements_date ON stock_movements (business_date);
  ${insertOnly('stock_movements', 'The stock ledger')}

  -- Kept equal to the ledger by the trigger below: on hand per variant and location, and per variant in total with its
  -- value, from which the weighted average cost comes (FR-G6).
  CREATE TABLE stock_levels (
    variant_id  INTEGER NOT NULL REFERENCES variants (id),
    location_id INTEGER NOT NULL REFERENCES locations (id),
    quantity    INTEGER NOT NULL,
    PRIMARY KEY (variant_id, location_id)
  ) STRICT, WITHOUT ROWID;

  CREATE TABLE stock_values (
    variant_id     INTEGER PRIMARY KEY REFERENCES variants (id),
    quantity       INTEGER NOT NULL,
    value          INTEGER NOT NULL,
    -- The unit cost of the latest goods received, used while nothing is on hand.
    last_unit_cost INTEGER
  ) STRICT;

  CREATE TRIGGER stock_movements_totals AFTER INSERT ON stock_movements BEGIN
    INSERT OR IGNORE INTO stock_levels (variant_id, location_id, quantity) VALUES (NEW.variant_id, NEW.location_id, 0);
    UPDATE stock_levels SET quantity = quantity + NEW.quantity WHERE variant_id = NEW.variant_id AND location_id = NEW.location_id;
    INSERT OR IGNORE INTO stock_values (variant_id, quantity, value) VALUES (NEW.variant_id, 0, 0);
    UPDATE stock_values SET quantity = quantity + NEW.quantity, value = value + NEW.value WHERE variant_id = NEW.variant_id;
  END;

  -- Money in and out of each account (FR-C6), in the account's currency.
  CREATE TABLE account_entries (
    id            INTEGER PRIMARY KEY,
    account_id    INTEGER NOT NULL REFERENCES money_accounts (id),
    amount        INTEGER NOT NULL CHECK (amount <> 0),
    kind          TEXT NOT NULL CHECK (length(kind) > 0),
    doc_type      TEXT NOT NULL CHECK (length(doc_type) > 0),
    doc_id        INTEGER NOT NULL,
    business_date TEXT NOT NULL CHECK (business_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    ${MADE}
  ) STRICT;
  CREATE INDEX account_entries_account ON account_entries (account_id, business_date);
  CREATE INDEX account_entries_doc ON account_entries (doc_type, doc_id);
  ${insertOnly('account_entries', 'Money entries')}

  -- Purchases (FR-P2): amounts in the purchase's currency, and value_home as the goods entered stock.
  CREATE TABLE purchases (
    id              INTEGER PRIMARY KEY,
    number          TEXT NOT NULL UNIQUE,
    supplier_id     INTEGER NOT NULL REFERENCES suppliers (id),
    purchase_date   TEXT NOT NULL,
    invoice_no      TEXT,
    currency_code   TEXT NOT NULL REFERENCES currencies (code),
    rate            INTEGER NOT NULL CHECK (rate > 0),
    due_date        TEXT NOT NULL,
    subtotal        INTEGER NOT NULL CHECK (subtotal >= 0),
    discount        INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
    extra_costs     INTEGER NOT NULL DEFAULT 0 CHECK (extra_costs >= 0),
    total           INTEGER NOT NULL CHECK (total >= 0),
    total_home      INTEGER NOT NULL CHECK (total_home >= 0),
    note            TEXT,
    reversed_at     TEXT,
    reversed_by     INTEGER REFERENCES users (id),
    reversal_reason TEXT,
    ${MADE},
    CHECK (total = subtotal - discount + extra_costs),
    CHECK ((reversed_at IS NULL) = (reversal_reason IS NULL))
  ) STRICT;
  CREATE INDEX purchases_supplier ON purchases (supplier_id, purchase_date);

  CREATE TABLE purchase_lines (
    id          INTEGER PRIMARY KEY,
    purchase_id INTEGER NOT NULL REFERENCES purchases (id),
    variant_id  INTEGER NOT NULL REFERENCES variants (id),
    quantity    INTEGER NOT NULL CHECK (quantity > 0),
    unit_cost   INTEGER NOT NULL CHECK (unit_cost >= 0),
    line_total  INTEGER NOT NULL CHECK (line_total = quantity * unit_cost),
    value_home  INTEGER NOT NULL CHECK (value_home >= 0)
  ) STRICT;
  CREATE INDEX purchase_lines_purchase ON purchase_lines (purchase_id);
  ${insertOnly('purchase_lines', 'Purchase lines')}

  -- Payments to suppliers (FR-P3), paid from a money account in the same currency.
  CREATE TABLE supplier_payments (
    id              INTEGER PRIMARY KEY,
    number          TEXT NOT NULL UNIQUE,
    supplier_id     INTEGER NOT NULL REFERENCES suppliers (id),
    payment_date    TEXT NOT NULL,
    account_id      INTEGER NOT NULL REFERENCES money_accounts (id),
    currency_code   TEXT NOT NULL REFERENCES currencies (code),
    amount          INTEGER NOT NULL CHECK (amount > 0),
    rate            INTEGER NOT NULL CHECK (rate > 0),
    reference       TEXT,
    note            TEXT,
    reversed_at     TEXT,
    reversed_by     INTEGER REFERENCES users (id),
    reversal_reason TEXT,
    ${MADE},
    CHECK ((reversed_at IS NULL) = (reversal_reason IS NULL))
  ) STRICT;
  CREATE INDEX supplier_payments_supplier ON supplier_payments (supplier_id, payment_date);

  -- Returns to suppliers (FR-P4). amount is the credit in the return's currency; with a refund account the supplier
  -- paid it back at once.
  CREATE TABLE supplier_returns (
    id                INTEGER PRIMARY KEY,
    number            TEXT NOT NULL UNIQUE,
    supplier_id       INTEGER NOT NULL REFERENCES suppliers (id),
    purchase_id       INTEGER REFERENCES purchases (id),
    return_date       TEXT NOT NULL,
    currency_code     TEXT NOT NULL REFERENCES currencies (code),
    rate              INTEGER NOT NULL CHECK (rate > 0),
    reason            TEXT NOT NULL CHECK (reason IN ('damaged', 'wrong_item', 'unsold', 'other')),
    amount            INTEGER NOT NULL CHECK (amount >= 0),
    refund_account_id INTEGER REFERENCES money_accounts (id),
    note              TEXT,
    reversed_at       TEXT,
    reversed_by       INTEGER REFERENCES users (id),
    reversal_reason   TEXT,
    ${MADE},
    CHECK ((reversed_at IS NULL) = (reversal_reason IS NULL))
  ) STRICT;
  CREATE INDEX supplier_returns_supplier ON supplier_returns (supplier_id, return_date);

  CREATE TABLE supplier_return_lines (
    id          INTEGER PRIMARY KEY,
    return_id   INTEGER NOT NULL REFERENCES supplier_returns (id),
    variant_id  INTEGER NOT NULL REFERENCES variants (id),
    location_id INTEGER NOT NULL REFERENCES locations (id),
    quantity    INTEGER NOT NULL CHECK (quantity > 0),
    unit_price  INTEGER NOT NULL CHECK (unit_price >= 0),
    amount      INTEGER NOT NULL CHECK (amount = quantity * unit_price),
    value_home  INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX supplier_return_lines_return ON supplier_return_lines (return_id);
  ${insertOnly('supplier_return_lines', 'Return lines')}

  -- Which payment or credit note pays which purchase (FR-P3). Allocations can be undone; the documents can't.
  CREATE TABLE supplier_allocations (
    id          INTEGER PRIMARY KEY,
    purchase_id INTEGER NOT NULL REFERENCES purchases (id),
    payment_id  INTEGER REFERENCES supplier_payments (id),
    return_id   INTEGER REFERENCES supplier_returns (id),
    amount      INTEGER NOT NULL CHECK (amount > 0),
    ${MADE},
    CHECK ((payment_id IS NULL) <> (return_id IS NULL))
  ) STRICT;
  CREATE INDEX supplier_allocations_purchase ON supplier_allocations (purchase_id);
  CREATE INDEX supplier_allocations_payment ON supplier_allocations (payment_id);
  CREATE INDEX supplier_allocations_return ON supplier_allocations (return_id);

  -- Damaged goods (FR-G8): held in the Damaged location until the Admin decides.
  CREATE TABLE damage_reports (
    id                 INTEGER PRIMARY KEY,
    number             TEXT NOT NULL UNIQUE,
    variant_id         INTEGER NOT NULL REFERENCES variants (id),
    quantity           INTEGER NOT NULL CHECK (quantity > 0),
    reason_id          INTEGER NOT NULL REFERENCES damage_reasons (id),
    note               TEXT,
    photo              TEXT,
    photo_thumb        TEXT,
    status             TEXT NOT NULL CHECK (status IN ('open', 'written_off', 'returned', 'for_sale', 'repaired')),
    decided_at         TEXT,
    decided_by         INTEGER REFERENCES users (id),
    decision_note      TEXT,
    sale_price         INTEGER CHECK (sale_price >= 0),
    supplier_return_id INTEGER REFERENCES supplier_returns (id),
    ${MADE},
    CHECK ((status = 'open') = (decided_at IS NULL)),
    CHECK ((status = 'for_sale') = (sale_price IS NOT NULL))
  ) STRICT;
  CREATE INDEX damage_reports_status ON damage_reports (status);

  -- Stock counts (FR-G9): a draft holds the counts; posting writes the differences to the ledger.
  CREATE TABLE stock_counts (
    id          INTEGER PRIMARY KEY,
    number      TEXT NOT NULL UNIQUE,
    location_id INTEGER NOT NULL REFERENCES locations (id),
    scope       TEXT NOT NULL CHECK (scope IN ('all', 'category', 'brand')),
    scope_id    INTEGER,
    status      TEXT NOT NULL CHECK (status IN ('draft', 'posted', 'cancelled')),
    note        TEXT,
    posted_at   TEXT,
    posted_by   INTEGER REFERENCES users (id),
    count_date  TEXT,
    ${MADE},
    CHECK ((scope = 'all') = (scope_id IS NULL)),
    CHECK ((status = 'posted') = (posted_at IS NOT NULL))
  ) STRICT;

  CREATE TABLE stock_count_lines (
    count_id   INTEGER NOT NULL REFERENCES stock_counts (id),
    variant_id INTEGER NOT NULL REFERENCES variants (id),
    counted    INTEGER CHECK (counted >= 0),
    -- On hand when the count was posted.
    expected   INTEGER,
    PRIMARY KEY (count_id, variant_id)
  ) STRICT, WITHOUT ROWID;

  -- Opening stock and other adjustments typed by the Admin.
  CREATE TABLE stock_adjustments (
    id              INTEGER PRIMARY KEY,
    number          TEXT NOT NULL UNIQUE,
    kind            TEXT NOT NULL CHECK (kind IN ('opening', 'correction')),
    adjustment_date TEXT NOT NULL,
    location_id     INTEGER NOT NULL REFERENCES locations (id),
    note            TEXT,
    ${MADE}
  ) STRICT;

  CREATE TABLE stock_adjustment_lines (
    id            INTEGER PRIMARY KEY,
    adjustment_id INTEGER NOT NULL REFERENCES stock_adjustments (id),
    variant_id    INTEGER NOT NULL REFERENCES variants (id),
    quantity      INTEGER NOT NULL CHECK (quantity <> 0),
    value         INTEGER NOT NULL
  ) STRICT;
  ${insertOnly('stock_adjustment_lines', 'Adjustment lines')}
`;

/**
 * 4: selling (Phase 4): sales with their lines, payments and deliveries, courier handovers, customer returns and
 * refunds, approvals and day closes. Lines keep their prices and costs as they were (the snapshot rule).
 */
const SELLING = `
  CREATE TABLE sales (
    id             INTEGER PRIMARY KEY,
    number         TEXT NOT NULL UNIQUE,
    sale_date      TEXT NOT NULL,
    channel        TEXT NOT NULL CHECK (channel IN ('store', 'delivery', 'eshop')),
    eshop_id       INTEGER REFERENCES eshops (id),
    eshop_order_no TEXT,
    customer_id    INTEGER REFERENCES customers (id),
    height_cm      INTEGER NOT NULL CHECK (height_cm BETWEEN 40 AND 250),
    weight_kg      INTEGER NOT NULL CHECK (weight_kg BETWEEN 2 AND 300),
    list_total     INTEGER NOT NULL CHECK (list_total >= 0),
    goods_total    INTEGER NOT NULL CHECK (goods_total >= 0),
    discount_total INTEGER NOT NULL,
    delivery_fee   INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
    total          INTEGER NOT NULL CHECK (total = goods_total + delivery_fee),
    cod_amount     INTEGER NOT NULL DEFAULT 0 CHECK (cod_amount >= 0),
    note           TEXT,
    status         TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'voided', 'failed')),
    voided_at      TEXT,
    voided_by      INTEGER REFERENCES users (id),
    void_reason    TEXT,
    ${MADE},
    CHECK ((channel = 'eshop') = (eshop_id IS NOT NULL))
  ) STRICT;
  CREATE INDEX sales_date ON sales (sale_date);
  CREATE INDEX sales_customer ON sales (customer_id);
  CREATE INDEX sales_created_by ON sales (created_by, sale_date);

  CREATE TABLE sale_lines (
    id               INTEGER PRIMARY KEY,
    sale_id          INTEGER NOT NULL REFERENCES sales (id),
    variant_id       INTEGER NOT NULL REFERENCES variants (id),
    title            TEXT NOT NULL,
    sku              TEXT NOT NULL,
    size_name        TEXT,
    colour_name      TEXT,
    quantity         INTEGER NOT NULL CHECK (quantity > 0),
    list_price       INTEGER NOT NULL CHECK (list_price >= 0),
    unit_price       INTEGER NOT NULL CHECK (unit_price >= 0),
    line_discount    INTEGER NOT NULL CHECK (line_discount >= 0),
    sale_discount    INTEGER NOT NULL CHECK (sale_discount >= 0),
    net              INTEGER NOT NULL CHECK (net = quantity * unit_price - line_discount - sale_discount),
    cost             INTEGER NOT NULL,
    consignor_id     INTEGER REFERENCES suppliers (id),
    payout           INTEGER NOT NULL DEFAULT 0 CHECK (payout >= 0),
    damage_report_id INTEGER REFERENCES damage_reports (id),
    oversold         INTEGER NOT NULL DEFAULT 0 CHECK (oversold IN (0, 1)),
    for_name         TEXT,
    for_height_cm    INTEGER,
    for_weight_kg    INTEGER
  ) STRICT;
  CREATE INDEX sale_lines_sale ON sale_lines (sale_id);
  CREATE INDEX sale_lines_variant ON sale_lines (variant_id);
  ${insertOnly('sale_lines', 'Sale lines')}

  -- Money of a sale or a return: payments in, change and refunds out, cash on delivery, and exchange credit.
  -- amount is in currency_code, signed (+ in, - out); home_amount is the same in the home currency.
  CREATE TABLE sale_payments (
    id            INTEGER PRIMARY KEY,
    sale_id       INTEGER REFERENCES sales (id),
    return_id     INTEGER,
    kind          TEXT NOT NULL CHECK (kind IN ('payment', 'change', 'cod', 'exchange', 'refund', 'void', 'failed')),
    method_id     INTEGER REFERENCES payment_methods (id),
    account_id    INTEGER REFERENCES money_accounts (id),
    currency_code TEXT NOT NULL REFERENCES currencies (code),
    amount        INTEGER NOT NULL,
    rate          INTEGER NOT NULL CHECK (rate > 0),
    home_amount   INTEGER NOT NULL,
    business_date TEXT NOT NULL,
    ${MADE},
    CHECK (sale_id IS NOT NULL OR return_id IS NOT NULL)
  ) STRICT;
  CREATE INDEX sale_payments_sale ON sale_payments (sale_id);
  CREATE INDEX sale_payments_return ON sale_payments (return_id);
  CREATE INDEX sale_payments_date ON sale_payments (business_date);
  ${insertOnly('sale_payments', 'Payments')}

  CREATE TABLE deliveries (
    id           INTEGER PRIMARY KEY,
    sale_id      INTEGER NOT NULL UNIQUE REFERENCES sales (id),
    address      TEXT NOT NULL,
    phone        TEXT NOT NULL,
    courier_id   INTEGER REFERENCES couriers (id),
    fee          INTEGER NOT NULL DEFAULT 0 CHECK (fee >= 0),
    courier_cost INTEGER NOT NULL DEFAULT 0 CHECK (courier_cost >= 0),
    cod_amount   INTEGER NOT NULL DEFAULT 0 CHECK (cod_amount >= 0),
    status       TEXT NOT NULL CHECK (status IN ('waiting', 'out', 'delivered', 'failed', 'cancelled')),
    out_at       TEXT,
    done_at      TEXT,
    fail_reason  TEXT,
    note         TEXT,
    ${MADE},
    CHECK (status IN ('waiting', 'cancelled') OR courier_id IS NOT NULL)
  ) STRICT;
  CREATE INDEX deliveries_status ON deliveries (status);
  CREATE INDEX deliveries_courier ON deliveries (courier_id, status);

  -- Cash a courier collected on delivery, handed over to the store (FR-S12).
  CREATE TABLE courier_handovers (
    id            INTEGER PRIMARY KEY,
    number        TEXT NOT NULL UNIQUE,
    courier_id    INTEGER NOT NULL REFERENCES couriers (id),
    handover_date TEXT NOT NULL,
    account_id    INTEGER REFERENCES money_accounts (id),
    cash_amount   INTEGER NOT NULL CHECK (cash_amount >= 0),
    fees_kept     INTEGER NOT NULL CHECK (fees_kept >= 0),
    note          TEXT,
    ${MADE},
    CHECK (cash_amount + fees_kept > 0),
    CHECK ((cash_amount = 0) = (account_id IS NULL))
  ) STRICT;
  ${insertOnly('courier_handovers', 'Handovers')}

  CREATE TABLE customer_returns (
    id               INTEGER PRIMARY KEY,
    number           TEXT NOT NULL UNIQUE,
    sale_id          INTEGER REFERENCES sales (id),
    customer_id      INTEGER REFERENCES customers (id),
    return_date      TEXT NOT NULL,
    reason_id        INTEGER NOT NULL REFERENCES return_reasons (id),
    -- The value of the goods brought back, in the home currency.
    credit           INTEGER NOT NULL CHECK (credit >= 0),
    exchange_sale_id INTEGER REFERENCES sales (id),
    note             TEXT,
    ${MADE}
  ) STRICT;
  CREATE INDEX customer_returns_sale ON customer_returns (sale_id);

  CREATE TABLE return_lines (
    id               INTEGER PRIMARY KEY,
    return_id        INTEGER NOT NULL REFERENCES customer_returns (id),
    sale_line_id     INTEGER REFERENCES sale_lines (id),
    variant_id       INTEGER NOT NULL REFERENCES variants (id),
    quantity         INTEGER NOT NULL CHECK (quantity > 0),
    condition        TEXT NOT NULL CHECK (condition IN ('resell', 'damaged')),
    refund           INTEGER NOT NULL CHECK (refund >= 0),
    cost             INTEGER NOT NULL,
    payout           INTEGER NOT NULL DEFAULT 0,
    damage_report_id INTEGER REFERENCES damage_reports (id)
  ) STRICT;
  CREATE INDEX return_lines_sale_line ON return_lines (sale_line_id);
  ${insertOnly('return_lines', 'Return lines')}

  -- Approvals by the Admin (FR-A4): by PIN on the User's screen, or asked for and decided on the Admin's PC.
  CREATE TABLE approvals (
    id               INTEGER PRIMARY KEY,
    kind             TEXT NOT NULL CHECK (kind IN ('discount', 'oversell', 'void', 'return', 'cash_difference')),
    subject_id       INTEGER,
    value            INTEGER NOT NULL DEFAULT 0,
    summary          TEXT NOT NULL,
    status           TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined')),
    via              TEXT NOT NULL CHECK (via IN ('pin', 'request')),
    requested_by     INTEGER NOT NULL REFERENCES users (id),
    requested_device INTEGER REFERENCES devices (id),
    decided_by       INTEGER REFERENCES users (id),
    decided_at       TEXT,
    note             TEXT,
    used_at          TEXT,
    created_at       TEXT NOT NULL
  ) STRICT;
  CREATE INDEX approvals_pending ON approvals (status) WHERE status = 'pending';

  CREATE TABLE day_closes (
    id          INTEGER PRIMARY KEY,
    close_date  TEXT NOT NULL,
    note        TEXT,
    sales_count INTEGER NOT NULL,
    sales_total INTEGER NOT NULL,
    approval_id INTEGER REFERENCES approvals (id),
    ${MADE}
  ) STRICT;
  CREATE INDEX day_closes_date ON day_closes (close_date);

  CREATE TABLE day_close_counts (
    day_close_id INTEGER NOT NULL REFERENCES day_closes (id),
    account_id   INTEGER NOT NULL REFERENCES money_accounts (id),
    expected     INTEGER NOT NULL,
    counted      INTEGER NOT NULL,
    PRIMARY KEY (day_close_id, account_id)
  ) STRICT, WITHOUT ROWID;
`;

/**
 * 5: consignment and e-shops (Phase 5). Consignors' goods come in on receipts that set each product's payout rule;
 * what we owe each consignor is a ledger, paid out entry by entry. E-shop orders keep their commission on each line,
 * and what each e-shop owes us is a ledger too, settled by its payments.
 */
const CONSIGNMENT_AND_ESHOPS = `
  -- A consignor's product carries the terms of its latest receipt (FR-N1); with none, the consignor's usual rule.
  ALTER TABLE products ADD COLUMN payout_kind TEXT CHECK (payout_kind IN ('consignor_percent', 'store_percent', 'consignor_fixed', 'store_fixed'));
  ALTER TABLE products ADD COLUMN payout_value INTEGER CHECK (payout_value >= 0);
  ALTER TABLE products ADD COLUMN min_price INTEGER CHECK (min_price >= 0);

  CREATE TABLE consignment_receipts (
    id              INTEGER PRIMARY KEY,
    number          TEXT NOT NULL UNIQUE,
    consignor_id    INTEGER NOT NULL REFERENCES suppliers (id),
    receipt_date    TEXT NOT NULL,
    end_date        TEXT,
    note            TEXT,
    reversed_at     TEXT,
    reversed_by     INTEGER REFERENCES users (id),
    reversal_reason TEXT,
    ${MADE},
    CHECK (end_date IS NULL OR end_date >= receipt_date),
    CHECK ((reversed_at IS NULL) = (reversal_reason IS NULL))
  ) STRICT;
  CREATE INDEX consignment_receipts_consignor ON consignment_receipts (consignor_id, receipt_date);

  CREATE TABLE consignment_receipt_lines (
    id           INTEGER PRIMARY KEY,
    receipt_id   INTEGER NOT NULL REFERENCES consignment_receipts (id),
    variant_id   INTEGER NOT NULL REFERENCES variants (id),
    quantity     INTEGER NOT NULL CHECK (quantity > 0),
    price        INTEGER NOT NULL CHECK (price >= 0),
    min_price    INTEGER CHECK (min_price >= 0),
    payout_kind  TEXT NOT NULL CHECK (payout_kind IN ('consignor_percent', 'store_percent', 'consignor_fixed', 'store_fixed')),
    payout_value INTEGER NOT NULL CHECK (payout_value >= 0),
    CHECK (payout_kind NOT LIKE '%_percent' OR payout_value <= 10000)
  ) STRICT;
  CREATE INDEX consignment_receipt_lines_receipt ON consignment_receipt_lines (receipt_id);
  CREATE INDEX consignment_receipt_lines_variant ON consignment_receipt_lines (variant_id);
  ${insertOnly('consignment_receipt_lines', 'Receipt lines')}

  -- Unsold goods given back to their consignor (FR-N5, FR-N6).
  CREATE TABLE consignor_returns (
    id              INTEGER PRIMARY KEY,
    number          TEXT NOT NULL UNIQUE,
    consignor_id    INTEGER NOT NULL REFERENCES suppliers (id),
    return_date     TEXT NOT NULL,
    note            TEXT,
    reversed_at     TEXT,
    reversed_by     INTEGER REFERENCES users (id),
    reversal_reason TEXT,
    ${MADE},
    CHECK ((reversed_at IS NULL) = (reversal_reason IS NULL))
  ) STRICT;
  CREATE INDEX consignor_returns_consignor ON consignor_returns (consignor_id, return_date);

  CREATE TABLE consignor_return_lines (
    id          INTEGER PRIMARY KEY,
    return_id   INTEGER NOT NULL REFERENCES consignor_returns (id),
    variant_id  INTEGER NOT NULL REFERENCES variants (id),
    location_id INTEGER NOT NULL REFERENCES locations (id),
    quantity    INTEGER NOT NULL CHECK (quantity > 0)
  ) STRICT;
  CREATE INDEX consignor_return_lines_return ON consignor_return_lines (return_id);
  ${insertOnly('consignor_return_lines', 'Return lines')}

  ALTER TABLE damage_reports ADD COLUMN consignor_return_id INTEGER REFERENCES consignor_returns (id);

  -- Payouts to consignors (FR-N3), in the home currency from a home-currency account.
  CREATE TABLE consignor_payouts (
    id              INTEGER PRIMARY KEY,
    number          TEXT NOT NULL UNIQUE,
    consignor_id    INTEGER NOT NULL REFERENCES suppliers (id),
    payout_date     TEXT NOT NULL,
    account_id      INTEGER NOT NULL REFERENCES money_accounts (id),
    amount          INTEGER NOT NULL CHECK (amount > 0),
    reference       TEXT,
    note            TEXT,
    reversed_at     TEXT,
    reversed_by     INTEGER REFERENCES users (id),
    reversal_reason TEXT,
    ${MADE},
    CHECK ((reversed_at IS NULL) = (reversal_reason IS NULL))
  ) STRICT;
  CREATE INDEX consignor_payouts_consignor ON consignor_payouts (consignor_id, payout_date);

  -- What we owe each consignor, in the home currency (FR-N2 to FR-N6): + for goods sold or damaged goods paid for,
  -- - for goods coming back, - for a payout. Each payout pays a set of the other entries.
  CREATE TABLE consignor_entries (
    id               INTEGER PRIMARY KEY,
    consignor_id     INTEGER NOT NULL REFERENCES suppliers (id),
    kind             TEXT NOT NULL CHECK (kind IN ('sale', 'return', 'void', 'failed', 'damage', 'payout', 'payout_reversal')),
    amount           INTEGER NOT NULL CHECK (amount <> 0),
    sale_line_id     INTEGER REFERENCES sale_lines (id),
    return_line_id   INTEGER REFERENCES return_lines (id),
    damage_report_id INTEGER REFERENCES damage_reports (id),
    payout_id        INTEGER REFERENCES consignor_payouts (id),
    business_date    TEXT NOT NULL,
    ${MADE}
  ) STRICT;
  CREATE INDEX consignor_entries_consignor ON consignor_entries (consignor_id, business_date);
  CREATE INDEX consignor_entries_sale_line ON consignor_entries (sale_line_id);
  ${insertOnly('consignor_entries', "What is owed to consignors")}

  CREATE TABLE consignor_payout_lines (
    payout_id INTEGER NOT NULL REFERENCES consignor_payouts (id),
    entry_id  INTEGER NOT NULL REFERENCES consignor_entries (id),
    PRIMARY KEY (payout_id, entry_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX consignor_payout_lines_entry ON consignor_payout_lines (entry_id);
  ${insertOnly('consignor_payout_lines', 'Payout lines')}

  -- E-shop orders (FR-E3, FR-E4): each line keeps its commission and the rule it came from; the sale keeps the whole
  -- commission (with any on the delivery fee), the e-shop's fee per order, and what the e-shop owes for it.
  ALTER TABLE sales ADD COLUMN eshop_commission INTEGER NOT NULL DEFAULT 0 CHECK (eshop_commission >= 0);
  ALTER TABLE sales ADD COLUMN eshop_order_fee INTEGER NOT NULL DEFAULT 0 CHECK (eshop_order_fee >= 0);
  ALTER TABLE sales ADD COLUMN eshop_due INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sale_lines ADD COLUMN commission INTEGER NOT NULL DEFAULT 0 CHECK (commission >= 0);
  ALTER TABLE sale_lines ADD COLUMN commission_kind TEXT CHECK (commission_kind IN ('percent', 'fixed'));
  ALTER TABLE sale_lines ADD COLUMN commission_value INTEGER CHECK (commission_value >= 0);
  ALTER TABLE sale_lines ADD COLUMN commission_source TEXT CHECK (commission_source IN ('product', 'category', 'eshop'));
  ALTER TABLE return_lines ADD COLUMN commission INTEGER NOT NULL DEFAULT 0 CHECK (commission >= 0);

  -- What an e-shop pays us (FR-E6): money into an account, and any difference, such as bank charges, with a reason.
  CREATE TABLE eshop_settlements (
    id                INTEGER PRIMARY KEY,
    number            TEXT NOT NULL UNIQUE,
    eshop_id          INTEGER NOT NULL REFERENCES eshops (id),
    settlement_date   TEXT NOT NULL,
    account_id        INTEGER REFERENCES money_accounts (id),
    currency_code     TEXT NOT NULL REFERENCES currencies (code),
    amount            INTEGER NOT NULL CHECK (amount >= 0),
    rate              INTEGER NOT NULL CHECK (rate > 0),
    home_amount       INTEGER NOT NULL CHECK (home_amount >= 0),
    difference        INTEGER NOT NULL DEFAULT 0,
    difference_reason TEXT,
    reference         TEXT,
    note              TEXT,
    reversed_at       TEXT,
    reversed_by       INTEGER REFERENCES users (id),
    reversal_reason   TEXT,
    ${MADE},
    CHECK (amount > 0 OR difference <> 0),
    CHECK ((amount = 0) = (account_id IS NULL)),
    CHECK ((difference = 0) = (difference_reason IS NULL)),
    CHECK ((reversed_at IS NULL) = (reversal_reason IS NULL))
  ) STRICT;
  CREATE INDEX eshop_settlements_eshop ON eshop_settlements (eshop_id, settlement_date);

  -- What each e-shop owes us, in the home currency (FR-E4 to FR-E7): + an order, - returns, failed deliveries, voids
  -- and settlements. fee is the commission the e-shop keeps on goods that came back (D3).
  CREATE TABLE eshop_entries (
    id            INTEGER PRIMARY KEY,
    eshop_id      INTEGER NOT NULL REFERENCES eshops (id),
    kind          TEXT NOT NULL CHECK (kind IN ('order', 'return', 'void', 'failed', 'settlement', 'difference', 'settlement_reversal')),
    amount        INTEGER NOT NULL,
    fee           INTEGER NOT NULL DEFAULT 0 CHECK (fee >= 0),
    sale_id       INTEGER REFERENCES sales (id),
    return_id     INTEGER REFERENCES customer_returns (id),
    settlement_id INTEGER REFERENCES eshop_settlements (id),
    business_date TEXT NOT NULL,
    ${MADE},
    CHECK (amount <> 0 OR fee <> 0)
  ) STRICT;
  CREATE INDEX eshop_entries_eshop ON eshop_entries (eshop_id, business_date);
  CREATE INDEX eshop_entries_sale ON eshop_entries (sale_id);
  ${insertOnly('eshop_entries', 'What e-shops owe')}
`;

/**
 * 6: money and statistics (Phase 6): expenses, money moved between accounts or by the owner, the card fee each payment
 * cost, and indexes for the reports.
 */
const MONEY_AND_REPORTS = `
  -- Expenses (FR-X1, FR-X2): paid from a money account, in its currency; voided with a reason, never deleted.
  CREATE TABLE expenses (
    id            INTEGER PRIMARY KEY,
    number        TEXT NOT NULL UNIQUE,
    expense_date  TEXT NOT NULL,
    category_id   INTEGER NOT NULL REFERENCES expense_categories (id),
    description   TEXT NOT NULL CHECK (length(description) > 0),
    account_id    INTEGER NOT NULL REFERENCES money_accounts (id),
    currency_code TEXT NOT NULL REFERENCES currencies (code),
    amount        INTEGER NOT NULL CHECK (amount > 0),
    rate          INTEGER NOT NULL CHECK (rate > 0),
    home_amount   INTEGER NOT NULL CHECK (home_amount > 0),
    supplier_id   INTEGER REFERENCES suppliers (id),
    photo         TEXT,
    photo_thumb   TEXT,
    voided_at     TEXT,
    voided_by     INTEGER REFERENCES users (id),
    void_reason   TEXT,
    ${MADE},
    CHECK ((voided_at IS NULL) = (void_reason IS NULL))
  ) STRICT;
  CREATE INDEX expenses_date ON expenses (expense_date);
  CREATE INDEX expenses_category ON expenses (category_id, expense_date);

  -- Money moved between accounts (FR-C6), or put in or taken out by the owner (FR-X3). A transfer between currencies
  -- is a currency exchange: what left one account and what arrived in the other are both kept. home_amount is the
  -- home value of what left (or, for money put in, of what arrived).
  CREATE TABLE money_movements (
    id              INTEGER PRIMARY KEY,
    number          TEXT NOT NULL UNIQUE,
    kind            TEXT NOT NULL CHECK (kind IN ('transfer', 'owner_in', 'owner_out')),
    movement_date   TEXT NOT NULL,
    from_account_id INTEGER REFERENCES money_accounts (id),
    from_amount     INTEGER CHECK (from_amount > 0),
    to_account_id   INTEGER REFERENCES money_accounts (id),
    to_amount       INTEGER CHECK (to_amount > 0),
    home_amount     INTEGER NOT NULL CHECK (home_amount >= 0),
    note            TEXT,
    reversed_at     TEXT,
    reversed_by     INTEGER REFERENCES users (id),
    reversal_reason TEXT,
    ${MADE},
    CHECK ((from_account_id IS NULL) = (from_amount IS NULL)),
    CHECK ((to_account_id IS NULL) = (to_amount IS NULL)),
    CHECK (kind <> 'transfer' OR (from_account_id IS NOT NULL AND to_account_id IS NOT NULL AND from_account_id <> to_account_id)),
    CHECK (kind <> 'owner_in' OR (from_account_id IS NULL AND to_account_id IS NOT NULL)),
    CHECK (kind <> 'owner_out' OR (from_account_id IS NOT NULL AND to_account_id IS NULL)),
    CHECK ((reversed_at IS NULL) = (reversal_reason IS NULL))
  ) STRICT;
  CREATE INDEX money_movements_date ON money_movements (movement_date);

  -- What the card terminal or bank charged for each payment (FR-C3, FR-R2), in the home currency, as it was then.
  ALTER TABLE sale_payments ADD COLUMN merchant_fee INTEGER NOT NULL DEFAULT 0;

  -- Reports read by date.
  CREATE INDEX customer_returns_date ON customer_returns (return_date);
  CREATE INDEX account_entries_date ON account_entries (business_date);
  CREATE INDEX consignor_payouts_date ON consignor_payouts (payout_date);
  CREATE INDEX deliveries_created ON deliveries (created_at);
`;

/**
 * 7: currency symbols that read as another currency's (a Hong Kong dollar price shown as "$ 100.00"), corrected where
 * the store kept the short symbol the app suggested. A symbol the Admin typed differently is left alone.
 */
const CLEAR_SYMBOLS = Object.entries(AMBIGUOUS_SYMBOLS)
  .map(([code, [narrow, clear]]) => `UPDATE currencies SET symbol = '${clear}' WHERE code = '${code}' AND symbol = '${narrow}';`)
  .join('\n');

/**
 * 8: the STRICT keyword taken off every table, so that SQLite before 3.37 (2021) can open the file, as Navicat 16
 * does with its own SQLite. STRICT only checks types when rows are written; the file's format is the same, so this is
 * SQLite's documented way of changing a table's definition in place (writable_schema, then a new schema version).
 * Every column is INTEGER or TEXT, which keep their meaning without it, and the server checks every value anyway.
 * New tables are made without STRICT.
 */
function withoutStrict(db: Db): void {
  // LIKE would also find "ON DELETE RESTRICT"; the keyword is only ever at the end.
  const strict = /\)\s*STRICT\s*(,\s*WITHOUT ROWID\s*)?$/i;
  const tables = (db.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'table' AND sql IS NOT NULL").all() as { name: string; sql: string }[]).filter((table) => strict.test(table.sql));
  if (tables.length === 0) return;
  const version = db.pragma('schema_version', { simple: true }) as number;
  db.unsafeMode(true); // better-sqlite3 otherwise keeps SQLite's defensive mode on, which forbids writable_schema
  try {
    db.pragma('writable_schema = ON');
    const update = db.prepare("UPDATE sqlite_schema SET sql = ? WHERE type = 'table' AND name = ?");
    for (const table of tables) {
      const relaxed = table.sql.replace(/\)\s*STRICT\s*,\s*WITHOUT ROWID\s*$/i, ') WITHOUT ROWID').replace(/\)\s*STRICT\s*$/i, ')');
      if (relaxed === table.sql) throw new Error(`Table ${table.name} ends in an unexpected way; its STRICT keyword was left on.`);
      update.run(relaxed, table.name);
    }
    db.pragma(`schema_version = ${version + 1}`);
    db.pragma('writable_schema = OFF');
  } finally {
    db.unsafeMode(false);
  }
  const check = db.pragma('quick_check', { simple: true });
  if (check !== 'ok') throw new Error(`The database check failed after taking STRICT off: ${String(check)}`);
}

/**
 * 9: e-shops as introducers (client change of 2026-12-06). E-shops only advertise our goods: the customer pays the
 * store, as for any delivery, and the store pays each e-shop its commission later. So the store now owes the e-shops
 * (eshop_commission_entries, insert-only, in the home currency) and pays them (eshop_payments).
 *
 * E-shop orders entered before this were paid to the e-shop. Their rows stay in eshop_entries and eshop_settlements,
 * which nothing writes to or counts any more: no store traded that way, so they hold test and training data only.
 *
 * Products are listed on e-shops, each with its own price there (null: the store price). A listing taken off keeps
 * its row with listed = 0. E-shop prices go into the price history with the e-shop's id.
 */
const ESHOPS_AS_INTRODUCERS = `
  CREATE TABLE eshop_payments (
    id                INTEGER PRIMARY KEY,
    number            TEXT NOT NULL UNIQUE,
    eshop_id          INTEGER NOT NULL REFERENCES eshops (id),
    payment_date      TEXT NOT NULL,
    account_id        INTEGER REFERENCES money_accounts (id),
    currency_code     TEXT NOT NULL REFERENCES currencies (code),
    amount            INTEGER NOT NULL CHECK (amount >= 0),
    rate              INTEGER NOT NULL CHECK (rate > 0),
    home_amount       INTEGER NOT NULL CHECK (home_amount >= 0),
    difference        INTEGER NOT NULL DEFAULT 0,
    difference_reason TEXT,
    reference         TEXT,
    note              TEXT,
    reversed_at       TEXT,
    reversed_by       INTEGER REFERENCES users (id),
    reversal_reason   TEXT,
    ${MADE},
    CHECK (amount > 0 OR difference <> 0),
    CHECK ((amount = 0) = (account_id IS NULL)),
    CHECK ((difference = 0) = (difference_reason IS NULL)),
    CHECK ((reversed_at IS NULL) = (reversal_reason IS NULL))
  );
  CREATE INDEX eshop_payments_eshop ON eshop_payments (eshop_id, payment_date);

  -- What the store owes each e-shop: + an order's commission and fee, - commission given back on returns, failed
  -- deliveries and voids, - payments. kept is the commission the e-shop keeps on goods that came back (D3).
  CREATE TABLE eshop_commission_entries (
    id            INTEGER PRIMARY KEY,
    eshop_id      INTEGER NOT NULL REFERENCES eshops (id),
    kind          TEXT NOT NULL CHECK (kind IN ('order', 'return', 'void', 'failed', 'payment', 'difference', 'payment_reversal')),
    amount        INTEGER NOT NULL,
    kept          INTEGER NOT NULL DEFAULT 0 CHECK (kept >= 0),
    sale_id       INTEGER REFERENCES sales (id),
    return_id     INTEGER REFERENCES customer_returns (id),
    payment_id    INTEGER REFERENCES eshop_payments (id),
    business_date TEXT NOT NULL,
    ${MADE},
    CHECK (amount <> 0 OR kept <> 0)
  );
  CREATE INDEX eshop_commission_entries_eshop ON eshop_commission_entries (eshop_id, business_date);
  CREATE INDEX eshop_commission_entries_sale ON eshop_commission_entries (sale_id);
  ${insertOnly('eshop_commission_entries', 'What the store owes e-shops')}

  CREATE TABLE eshop_listings (
    eshop_id   INTEGER NOT NULL REFERENCES eshops (id),
    product_id INTEGER NOT NULL REFERENCES products (id),
    listed     INTEGER NOT NULL DEFAULT 1 CHECK (listed IN (0, 1)),
    price      INTEGER CHECK (price >= 0),
    listed_at  TEXT,
    updated_at TEXT NOT NULL,
    updated_by INTEGER REFERENCES users (id),
    PRIMARY KEY (eshop_id, product_id)
  );
  CREATE INDEX eshop_listings_product ON eshop_listings (product_id);

  ALTER TABLE price_changes ADD COLUMN eshop_id INTEGER REFERENCES eshops (id);
`;

/**
 * 10: purchases paid from several accounts, in any currency (client change of 2026-12-06). A payment to a supplier
 * still holds what it pays off in the purchases' currency (currency_code, amount, rate); when the money left an
 * account in another currency, account_currency and account_amount hold what left it. Both are empty otherwise.
 */
const SUPPLIER_PAYMENTS_IN_ANY_CURRENCY = `
  ALTER TABLE supplier_payments ADD COLUMN account_currency TEXT REFERENCES currencies (code);
  ALTER TABLE supplier_payments ADD COLUMN account_amount INTEGER CHECK (account_amount IS NULL OR account_amount > 0);
`;

/** 11: each user's language and appearance (client change of 2026-12-06), as JSON; see readPreferences. */
const USER_PREFERENCES = `
  ALTER TABLE users ADD COLUMN preferences TEXT NOT NULL DEFAULT '{}';
`;

/** A migration: SQL, or for the rare change SQL can't make, a function given the database. Both run in a transaction. */
export type Migration = string | ((db: Db) => void);

export const migrations: Migration[] = [
  // 1: foundation (Phase 1)
  `
  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;

  CREATE TABLE currencies (
    code       TEXT PRIMARY KEY CHECK (length(code) = 3 AND code = upper(code)),
    name       TEXT NOT NULL CHECK (length(name) > 0),
    symbol     TEXT NOT NULL CHECK (length(symbol) > 0),
    decimals   INTEGER NOT NULL CHECK (decimals BETWEEN 0 AND 3),
    is_home    INTEGER NOT NULL DEFAULT 0 CHECK (is_home IN (0, 1)),
    active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE UNIQUE INDEX currencies_one_home ON currencies (is_home) WHERE is_home = 1;

  CREATE TABLE users (
    id                   INTEGER PRIMARY KEY,
    username             TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name         TEXT NOT NULL,
    role                 TEXT NOT NULL CHECK (role IN ('admin', 'user')),
    password_hash        TEXT NOT NULL,
    pin_hash             TEXT,
    must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
    active               INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    failed_count         INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
    locked_until         INTEGER NOT NULL DEFAULT 0,
    created_at           TEXT NOT NULL,
    created_by           INTEGER REFERENCES users (id)
  ) STRICT;

  CREATE TABLE devices (
    id            INTEGER PRIMARY KEY,
    token_hash    TEXT UNIQUE,
    name          TEXT NOT NULL CHECK (length(name) > 0),
    is_main       INTEGER NOT NULL DEFAULT 0 CHECK (is_main IN (0, 1)),
    registered_at TEXT NOT NULL,
    registered_by INTEGER REFERENCES users (id),
    last_seen_at  TEXT,
    removed_at    TEXT,
    removed_by    INTEGER REFERENCES users (id),
    CHECK ((removed_at IS NULL) = (token_hash IS NOT NULL))
  ) STRICT;

  CREATE TABLE sessions (
    id                TEXT PRIMARY KEY,
    user_id           INTEGER NOT NULL REFERENCES users (id),
    device_id         INTEGER REFERENCES devices (id),
    device_token_hash TEXT NOT NULL,
    created_at        INTEGER NOT NULL,
    last_active_at    INTEGER NOT NULL,
    expires_at        INTEGER NOT NULL,
    locked            INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
    ended_at          INTEGER
  ) STRICT;
  CREATE INDEX sessions_user ON sessions (user_id) WHERE ended_at IS NULL;
  CREATE INDEX sessions_device ON sessions (device_id) WHERE ended_at IS NULL;

  CREATE TABLE reset_requests (
    id            INTEGER PRIMARY KEY,
    request       TEXT NOT NULL,
    created_at    INTEGER NOT NULL,
    used_at       INTEGER,
    superseded_at INTEGER
  ) STRICT;

  CREATE TABLE audit_log (
    id        INTEGER PRIMARY KEY,
    at        TEXT NOT NULL,
    user_id   INTEGER REFERENCES users (id),
    device_id INTEGER REFERENCES devices (id),
    action    TEXT NOT NULL,
    entity    TEXT,
    entity_id TEXT,
    details   TEXT NOT NULL DEFAULT '{}'
  ) STRICT;
  CREATE INDEX audit_log_at ON audit_log (at);
  CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'The audit log cannot be changed'); END;
  CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'The audit log cannot be changed'); END;
  `,
  MASTER_DATA,
  STOCK_AND_BUYING,
  SELLING,
  CONSIGNMENT_AND_ESHOPS,
  MONEY_AND_REPORTS,
  // 7 to 11: client changes of 2026-12-06 (Phase 9)
  CLEAR_SYMBOLS,
  withoutStrict,
  ESHOPS_AS_INTRODUCERS,
  SUPPLIER_PAYMENTS_IN_ANY_CURRENCY,
  USER_PREFERENCES,
];
