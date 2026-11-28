/**
 * Database migrations. Each entry runs once, in order, inside a transaction; PRAGMA user_version records how many
 * have run. Never edit a migration that has shipped: add a new one.
 */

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

export const migrations: string[] = [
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
];
