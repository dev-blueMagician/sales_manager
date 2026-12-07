# Sales Manager: opening the database in Navicat 16

This guide is for whoever looks at or changes the store's data directly with Navicat 16, outside the app. It assumes
you know Navicat and SQL. In the project it is `docs\guides\navicat-guide.md`.

The app keeps everything in one SQLite file. Navicat can open it, browse every table, run queries, export to Excel,
and change data. The app's screens check every rule before saving; Navicat doesn't, so read part 4 before changing
anything.

## 1. Before you start

- **Use the main PC** (the Admin's PC, which runs Sales Manager). Never open the file from the clerk's PC through a
  shared folder: SQLite over a network share can damage the file.
- **Run Navicat as administrator** (right-click its icon, then *Run as administrator*). The data folder belongs to
  the Sales Manager service, so a normal Windows account can read it but not write to it, and SQLite needs to write
  even to read this file (part 2).
- **Make a backup first** if you will change anything: in Sales Manager, *Settings > Backups > Back up now*. If
  something goes wrong, restore it on the same page.
- The app can stay running. SQLite lets Navicat and the app use the file at the same time (part 2).

## 2. Connecting

1. In Navicat: *Connection > SQLite*.
2. *Type*: **Existing Database File**.
3. *Database File*: `C:\ProgramData\SalesManager\sales.db`. (`ProgramData` is hidden: type the path, or show hidden
   items in File Explorer.)
4. Leave *User Name* and *Password* empty; there is no encryption.
5. *Test Connection*, then *OK*. The tables are under *main*.

The training copy, if it has been made, is a separate file you can open the same way:
`C:\ProgramData\SalesManager\training\sales.db`.

Next to `sales.db` are `sales.db-wal` and `sales.db-shm`. They are part of the database while it is in use (SQLite's
write-ahead log): never delete or move them, and don't copy `sales.db` on its own as a backup. Use the app's backups.

**If Navicat can't open the file:**

- *"unable to open database file"* or *"attempt to write a readonly database"*: Navicat isn't running as
  administrator.
- *"malformed database schema … STRICT"*: the database is from a version of Sales Manager before 2026-12-06. Install
  the current version and start it once; it takes off the `STRICT` keyword, which SQLite before 3.37 can't read.
- *"database is locked"*: the app is saving something. Try again in a moment.

## 3. Reading the data

- **Money is in whole minor units**: cents, kopecks or fen. A price of 89.50 is stored as `8950`. How many decimals
  each currency has is in `currencies.decimals` (`MNT` and `JPY` have 0, so 3450 means 3,450). Prices of products are
  in the home currency, the one with `currencies.is_home = 1`.
- **Exchange rates are whole numbers of 10⁻¹⁰** home currency units for one unit of the currency: `exchange_rates.rate`
  `11000000000` means 1.10. One rate per currency per day (`rate_date`).
- **Dates** are text: business dates as `YYYY-MM-DD` (the store's local date), and the times rows were made
  (`created_at`) in UTC, such as `2026-12-06T07:45:00.000Z`.
- **Yes or no** columns hold `1` or `0` (`active`, `listed`).
- **Stock** on hand is in `stock_levels` (per variant and location), and its value in `stock_values`. Both are
  totals of `stock_movements`, kept by a trigger.
- **Names to look for:**

  | What | Tables |
  | --- | --- |
  | Products and their sizes and colours | `products`, `variants` (each with its `sku` and `barcode`), `sizes`, `colours`, `categories`, `brands`, `price_changes` |
  | Sales | `sales`, `sale_lines`, `sale_payments` (money in and out, signed), `deliveries` |
  | Returns from customers | `customer_returns`, `return_lines` |
  | Buying | `suppliers`, `purchases`, `purchase_lines`, `supplier_payments`, `supplier_allocations`, `supplier_returns` |
  | Consigned goods | `consignment_receipts`, `consignor_entries` (what we owe consignors), `consignor_payouts` |
  | E-shops | `eshops`, `eshop_listings` (goods listed on each, with its price there), `eshop_commission_entries` (the commission we owe), `eshop_payments` |
  | Money | `money_accounts`, `account_entries` (every movement of money, signed), `expenses`, `money_movements` |
  | People and settings | `customers`, `users` (with each user's `preferences`: language and appearance, as JSON), `settings`, `audit_log` |

- A supplier payment from an account in another currency than the purchases it pays has `account_currency` and
  `account_amount` (what left the account); `currency_code`, `amount` and `rate` are always what it pays off.
- `eshop_entries` and `eshop_settlements` hold e-shop orders from before 2026-12-06, when e-shops took the
  customer's money. Nothing uses them now.

Reading is always safe. Navicat's export (*Export Wizard*) to Excel works on any table or query.

## 4. Changing data

Navicat writes straight into the file, without the app's checks, its audit log or its live updates. So:

- **Safe to change:** names, phone numbers, addresses, notes and other text of products, variants, suppliers,
  customers, couriers, e-shops and the lists (categories, brands, colours, sizes, reasons); `active` flags; reorder
  levels; whether a product is listed on an e-shop.
- **Better in the app:** prices (the app records each change in the price history, which Navicat doesn't), barcodes
  (the app checks the check digit and that no two items share one), and exchange rates.
- **Never change:** documents and their amounts (`sales`, `purchases`, `supplier_payments`, returns, payouts,
  `expenses`), `stock_levels` and `stock_values`, `users` passwords and PINs, `sessions`, `devices`, `settings` rows
  you don't understand, and the database's `user_version`. Totals elsewhere depend on them, and the app would show
  wrong stock or money. Mistakes in documents are put right in the app, by reversing or voiding them.
- **Never delete rows.** Something that has been used is deactivated instead (`active = 0`). Navicat doesn't check
  foreign keys unless told to, so a deleted row can leave others pointing at nothing.
- **Ledgers refuse changes.** `stock_movements`, `account_entries`, the lines of documents, `sale_payments`,
  `consignor_entries`, `eshop_commission_entries`, `price_changes` and `audit_log` can only be added to; Navicat will
  show an error such as *"The stock ledger cannot be changed"*. That is on purpose.
- **Save quickly.** Navicat saves each edit at once by default. Don't leave a transaction open: while it is, the
  app can't save sales, and after five seconds it gives up with an error.
- **`products` and `customers`** have a `tags` column that must be valid JSON (`[]` when empty). If Navicat says
  *"no such function: json_valid"* when you save a row there, its SQLite has no JSON functions: change those two tables
  in the app instead.

Changes show in the app the next time a screen loads its data (move to another page and back, or press F5). The
audit log doesn't record them.

## 5. If something goes wrong

Restore the backup you made in part 1: *Settings > Backups*, pick it, and type the Admin's password. The app checks
the file and saves the current data as a backup before restoring, so nothing is lost by trying.
