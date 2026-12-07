# Sales Manager

A sales and back-office web app for a store's clothing department. The server (Node 18, Express, SQLite) runs as a
Windows service on the Admin's PC, which holds all data; the clerk's PC uses only a browser.

**Read [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) before any work.** It holds the requirements (FR-/NFR- numbers),
the client's decisions and the defaults D1–D10 (section 18), the architecture and the data model.
[docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md) has the phases; [docs/GLOSSARY.md](docs/GLOSSARY.md) the trade terms.

The Restaurant Manager in `../restaurant_manager` (C++/Qt) is the model for the licence, ledger and money rules. It is
a reference only; no code is shared.

## Status

- 2026-11-27: requirements confirmed (with defaults the client may change later). Phase 0 (setup) and Phase 1
  (foundation) done: licence and SMKeygen, first run, accounts and roles, devices and seats, sessions, idle lock,
  Admin PIN, vendor password reset, audit log, store settings, live events, and the web app shell with those pages.
  Committed as the first commit.
- 2026-11-28: Phase 2 (master data) done:
  - currencies and rates by day
  - payment methods paying into money accounts, with opening balances
  - lists: categories (two levels), brands, size scales, colours, reasons, expense categories
  - products with size and colour variants, SKUs, in-store EAN-13 barcodes, photos and the price history
  - suppliers and consignors, couriers, e-shops with commission rules (product, category, default)
  - customers with measurements, photo consent and erasing

  Committed.
- 2026-11-28: Phase 3 (stock and buying) done:
  - the stock ledger with locations (Store, Damaged), weighted average cost and money account entries
  - opening stock, and import of products and opening stock from CSV
  - purchases on credit or partly paid, with discount and extra costs; supplier payments and allocations, returns
    to suppliers (credit note or refund), reversals, supplier accounts and statements, payments due on Home
  - damaged goods with the Admin's decision, stock counts with scanning, stock on hand with low stock

  Not done: the *(Should)* barcode labels, moved to Phase 4. Committed.
- 2026-11-28: Phase 4 (selling) done:
  - the sale screen (F2 item, F4 customer, F9 complete): discounts shared over the lines, split payments in
    several currencies with change, damaged items at their lower price, selling short with approval
  - deliveries with cash on delivery and courier handovers, failed deliveries, voids
  - customer returns (with or without the sale) and exchanges
  - receipts, barcode labels, approvals by PIN or by request to the Admin's PC, the day close, the User's home

  Not done: the *(Could)* hold a sale and store credit. Committed.
- 2026-11-28: Phase 5 (consignment and e-shops) done:
  - consignment receipts that set each product's payout rule and minimum price; giving goods back; damaged
    consigned goods given back or paid for; what we owe each consignor as a ledger, paid out entry by entry, with
    goods brought back taken off the next payout; statements; ageing
  - e-shop orders on the sale screen with each line's commission (product, category, e-shop default); what each
    e-shop owes as a ledger; returns and failed deliveries; settlements with bank charges; statements

  Committed.
- 2026-11-28: Phase 6 (money and statistics) done:
  - expenses (with a photo of the bill; Users only from the drawer, when the Admin allows it), transfers between
    accounts and the owner's money, each account's history; card fees kept on each payment
  - reports R1 to R18 in one framework (period, grouping, comparison, table or chart, Excel and CSV export,
    printing), statements exported to Excel, the Admin's dashboard, and the size advisor on the sale screen

  Committed.
- 2026-11-29: Phase 7 (packaging and installation) built:
  - daily backups as one `.smbak` zip each (database and photos), the copy to the Admin's USB drive, restore with
    the FR-B3 checks into the open database, the Backups page and the dashboard's warnings
  - the training copy (FR-B5): example trading made through the API, served on the next port
  - the build chain in `tools/package` (esbuild with the licence code obfuscated, pkg, WinSW, Inno Setup, one
    installer for both PCs) and the guides in `docs/guides`

  Not built: the *(Should)* HTTPS, the *(Could)* password on USB copies. Left: the vendor's real key pair and the
  installer built with it (so far only the mock-key installer is built), and the tests on the store's two PCs. The
  browser tests pass against the packaged exe too (last run after Phase 9). ESLint isn't set up yet; `tsc` runs strict.
- 2026-11-29: the offline kit (`tools/offline`, `docs/guides/offline-guide.md`) for working where there is no
  internet, and the installer's box for two PCs joined without a router (the firewall rule on any network, local
  subnet only).
- 2026-12-06: Phase 9, the client's changes after trying the app (REQUIREMENTS.md section 18, "Client changes"):
  - e-shops as introducers: the customer pays the store, and the store owes each e-shop its commission per order;
    goods listed on e-shops with their own price there, and the "Goods on e-shops" page
  - purchases and supplier payments from several accounts, in any currency
  - English, Simplified Chinese and Russian, and a choice of appearance, for each user; the server's messages
    translated too
  - Navicat 16: STRICT taken off every table, and `docs/guides/navicat-guide.md`
  - currency symbols shared by several currencies written in full

  238 unit and API tests and 10 browser tests pass (the browser tests against the packaged
  exe too), and the mock-key installer is rebuilt. Committed.
- Still to do: the clerk trial of the sale screen (needs the store), and the worked examples checked by hand with the
  client. Whether Navicat 16's own SQLite opens the file is reasoned, not tried (no old SQLite here): try it in
  Navicat itself. Next: the installation tests in the store, then Phase 8 (pilot).
- The repository is on GitHub: https://github.com/dev-blueMagician/sales_manager (branch `main`).
- Commit only when the user asks.

## Toolchain

- **Node 18.20.8 only** (the client requires below 20). This PC's default `node` is 24, so prepend the portable
  Node 18 in every shell: `export PATH="/c/Users/a/tools/node-v18.20.8-win-x64:$PATH"` (Git Bash).
  `.npmrc` has `engine-strict=true`, so installing a package that needs Node 20+ fails, which is intended.
- Pinned for Node 18 (newer majors dropped it): better-sqlite3 11.x, Vite 6, Vitest 3, i18next 25 with
  react-i18next 16, @playwright/test 1.61, React 18, react-router-dom 6, Express 5 (needs 18+), Ant Design 5.
  Check `npm view <pkg>@<version> engines` before adding or upgrading anything.
- Commands (from the repository root):
  - `npm run dev:server` (API on 5180, data in `.data/`) and `npm run dev:web` (Vite on 5173, proxies /api)
  - `npm test` (Vitest: `packages/*/src/**/*.test.ts`, `tools/*/src/**/*.test.ts`)
  - `npm run typecheck`
  - `npm run e2e` (builds the web app, then Playwright drives the installed Edge against the real server in
    `.data-e2e/`; the clerk's PC is a second browser using this PC's LAN address)
  - `npm run build` (web app to `packages/web/dist`, which the server serves when present)
  - `npm run keygen -- <command>` (SMKeygen; see `SMKeygen/README.md`)
  - `npm run package` (the installer, with the vendor's public key from `Documents\SMKeygen`; `-- --mock` with the
    mock key, `-- --no-installer` to stop at `build\package\app`); `SM_E2E_EXE=1 npx playwright test` runs the
    browser tests against that exe. Needs `tools/package/vendor/WinSW-x64.exe` and Inno Setup 6 (in
    `C:\Users\a\tools\InnoSetup6`, or `ISCC` set). See `tools/package/README.md`.
  - `powershell -NoProfile -ExecutionPolicy Bypass -File tools\offline\make-offline-kit.ps1` makes the offline kit in
    `Documents\SalesManager-offline-kit` (see `docs/guides/offline-guide.md`). On a PC without internet, never run
    `npm install`: the kit's `node_modules` is all there is.
  - `SM_GUIDE_SCREENS=1 npx playwright test e2e/foundation.spec.ts e2e/guide-screens.spec.ts` retakes the guides'
    screenshots from the training copy, after `npm run build`.
- Packaging tools pinned for Node 18: esbuild 0.25 (as Vite uses), @yao-pkg/pkg 6.13 (6.14+ needs Node 20) and
  javascript-obfuscator 4.1 (4.2+ needs Node 20). The antivirus on this PC (Tencent PC Manager) quarantined pkg's
  Node download in `%USERPROFILE%\.pkg-cache`, leaving a `.lnk` to its quarantine, until the user allowed that
  folder. If a build stops at "Packing" or "Making the installer" again, ask the user; don't work around it.
- The folder name has a space. Nothing has tripped over it so far.
- Foreground `sleep` isn't available in the Bash tool; to wait for a server, use `curl --retry-connrefused`.
- JSON imported by `packages/shared` needs `with { type: 'json' }`: Playwright loads it through Node's own ES module
  loader, which refuses JSON without it (Vite, Vitest, tsx and esbuild don't mind).
- Editing from the shell: backticks inside a double-quoted `node -e "..."` are run by bash, and a replacement string
  for JavaScript's `replace` treats `$'`, `` $` `` and `$&` specially. Put edit scripts in a file (or use the Edit
  tool), and pass replacements as functions: `s.replace(a, () => b)`. A heredoc in the Bash tool can lose
  backslashes, so write edit scripts with the Write tool.
- Development data is in dot folders (`.data`, `.data-e2e`), and the API tests put theirs in one too: Express's
  `res.sendFile` refuses dot folders unless given `dotfiles: 'allow'`.

## Layout

| Folder | What it holds |
| --- | --- |
| `packages/shared` | Money and rate helpers (BigInt, rounding), code alphabet and check characters, GS1 barcodes, roles and permissions, zod schemas (`schemas.ts`; `catalogue.ts` for master data with the commission and margin rules; `stock.ts` for stock and buying with the average-cost arithmetic; `importing.ts` for reading CSV; `selling.ts` for selling, with `priceSale`, `settle` and `consignorPayout`; `consignment.ts` for consignment and e-shops, with `eshopOrder`, `eshopReturn` and `consignmentPriceProblem`; `expenses.ts` for money; `reports.ts` for report periods and the shape of every report; `messages.ts` with `locales/` for the server's messages in Chinese and Russian), API types (`api.ts`, `stockApi.ts`, `sellingApi.ts`, `partnersApi.ts`). Used by browser and server. |
| `packages/licence` | Machine code, licence keys, reset codes, vendor key files (Node crypto only), and the built-in public key |
| `packages/server` | Express app: `http/` (context, guards, security; `messages.ts` translates what is sent), `routes/`, `services/` (`backups.ts` and `zip.ts` for section 13; `training.ts` and `demo.ts` for the training copy; `eshopAccounts.ts` and `eshopListings.ts` for e-shops), `db/` (migrations), `main.ts` (start-up: a backup before migrating, the backup timers, the training copy) |
| `packages/web` | React app: `App.tsx` (start-up gate), `AppShell.tsx`, `data.ts` (shared queries), `components/` (money and % inputs, photos, commission input, `Approvals.tsx`, `Printing.tsx`, `SaleParts.tsx`, `PayoutRuleInput.tsx`, `Chart.tsx`), `exporting.ts` (CSV, and .xlsx written by hand), `preferences.tsx` (each user's language and appearance: antd's theme and locale, dayjs, i18next and the `--sm-*` CSS variables) with `preferencesStore.ts` and `components/AppearanceForm.tsx`, `pages/` (`selling/` for the sale screen and the rest of Phase 4; `consignment/` and `eshops/` for Phase 5, with `eshops/EshopGoodsPage.tsx`; `money/` and `reports/` for Phase 6; `settings/BackupsPage.tsx` and `settings/TrainingPage.tsx` for Phase 7), `locales/` (`en.json`, `zh.json`, `ru.json`) |
| `tools/keygen` | SMKeygen, the vendor's command-line key generator; never shipped |
| `tools/package` | The release build (`src/build.ts`), the Inno Setup script, WinSW's configuration, the setup scripts and the icon; `vendor/` (downloaded WinSW) isn't committed. Output in `build/package` |
| `tools/offline` | The offline kit: `make-offline-kit.ps1` (packs it), `setup-build-pc.ps1` with `Set up this PC.cmd` (runs on the PC without internet, needs no admin rights), `dev-shell.cmd` (a prompt with Node 18 first) |
| `docs/guides` | The clerk's, the Admin's and the vendor's guides, the offline guide and the Navicat guide, with screenshots in `images/` |
| `SMKeygen` | The **mock** development key pair (passphrase `mock-vendor-passphrase-2026`), committed on purpose |
| `e2e` | Playwright browser tests |

## Ground rules

- Money, rates and quantities are integers; conversions go through `packages/shared/src/money.ts` (NFR-3).
- Every rule is enforced on the server; the browser only hides what a role can't do. Input is validated with the
  shared zod schemas. Every change of more than one step is one database transaction.
- Migrations in `packages/server/src/db/migrations.ts` are append-only once shipped. New tables are made **without**
  STRICT, and the schema uses nothing newer than SQLite 3.3x, so Navicat 16's own SQLite can open the file (FR-B6;
  migration 8 took STRICT off the older tables). A migration may be a function of the database. Starting
  lists are seeded by migrations; `DEFAULT_PAYMENT_METHODS` runs in migration 2 and again at the first run.
- Nothing that has been used is deleted (FR-B4): deletes go through `removeUnused` (`services/records.ts`), where
  the foreign keys decide what counts as used, so later tables that refer to a record protect it automatically.
- The audit log is kept for good, so it never holds customers' personal data: only which fields changed.
- Stock only changes through `services/stock.ts` (`receiveStock`, `issueStock`, `transferStock`,
  `reverseMovements`); triggers keep `stock_levels` and `stock_values` equal to `stock_movements`. Money in and out
  of accounts only through `addAccountEntry`. Ledgers, document lines and the audit log are insert-only; documents
  are corrected by reversing. `stockAndBuying.test.ts`, `selling.test.ts` and `consignment.test.ts` check the
  invariants after each scenario (stock equals the ledger; each sale's payments and cash on delivery, or the e-shop's
  share, equal its total; each payout pays exactly its entries): keep doing that.
- What we owe consignors only changes through `consignorEntry` (`services/consignment.ts`), and the commission we owe
  e-shops only through `eshopEntry` (`services/eshopAccounts.ts`, table `eshop_commission_entries`): both are
  insert-only ledgers in the home currency. A sale, return, void or failed delivery writes to them in its own
  transaction; payments to e-shops are `eshop_payments`. E-shops are introducers (client change of 2026-12-06): an
  e-shop order is paid like any delivery sale, and priced at the damaged price, else the e-shop's price where the
  product is listed there (`eshop_listings`), else the store price. `eshop_entries` and `eshop_settlements` hold the
  orders from before, when the e-shop took the money (`paidToEshop`): nothing writes them, and their returns are
  refused.
- A supplier payment's `currency_code`, `amount` and `rate` are always what it pays off, in the purchases' currency;
  `account_currency` and `account_amount` are what left the account when that is in another currency (else NULL).
  Payments on a purchase and later ones both go through `paySupplier` (`services/buying.ts`). A consigned product's payout rule comes from
  `consignmentTerms` (its latest receipt, else the consignor's usual rule); an e-shop line's commission rule from
  `eshopCommissionRule` (`services/products.ts`), which the product page uses too.
- Reports (`services/reports.ts`) only read. Each returns figures and sections in the shared `ReportResult` shape,
  and the web app shows any of them with one page, labelling columns from `reports.columns.*`. `reports.test.ts`
  checks every report's totals against the ledgers, and `reports.speed.test.ts` times them over three years of
  generated data: a new report, or a new kind of ledger entry, needs both. In SQL, `HAVING` sees a table's own
  column before a result's alias of the same name (`amount`), so name sums there in full.
- Setting-type permissions (FR-A3) are read into `req.ctx.permissions` for Users, and the browser gets them in
  the status (`session.permissions`).
- Sale money goes through `recordMoney` (`services/sales.ts`) into `sale_payments`, which is insert-only and signed:
  change, refunds, voids and failed deliveries are rows of their own.
- Approvals (FR-A4): a service that needs one calls `useApproval` inside its saving transaction, so an approval is
  used up only when the action is saved. Without one, the server answers 403 `APPROVAL_REQUIRED` with
  `{ kind, value, subjectId }`, and the browser wraps the call in `useApprovals().run((ids) => ...)`, which asks
  for the PIN or sends the request and then tries again.
- Screens the clerk uses may only call endpoints open to Users. `/money-accounts` is the Admin's, so the sale and
  return screens take the cash currencies from `/currencies`: each active currency has its own drawer.
- In the browser, a form's defaults that come from a query must be set when the data arrives (the form only reads
  `initialValues` once); the default currency comes from the status's `homeCurrency`, which is always loaded.
- Live updates: a change broadcasts `data.changed` with its topics; each topic is the first part of the browser's
  query keys (`web/src/data.ts`).
- All screen text goes through i18next: `packages/web/src/locales/en.json`, with `zh.json` (Simplified Chinese) and
  `ru.json` (Russian, with the plural forms `_one`, `_few`, `_many` and `_other`). A new English text needs its Chinese
  and Russian (`locales.test.ts` fails otherwise), and a changed one needs them changed too. Dates with month or weekday names use the `dates.*`
  formats. Use the proper trade terms of GLOSSARY.md in both.
- The server's messages (errors, field messages, `reverseBlock`, `voidBlock`, approvals' `message`) are written in
  English; the browser sends `X-SM-Language`, and `translateResponses` (`http/messages.ts`) translates them through
  `packages/shared/src/locales/zh.json` and `ru.json`, keyed by the English text with {0}, {1}... for the parts
  filled in. `messages.test.ts` finds every message in the code and fails when one has no translation.
- Each user's language and appearance are `users.preferences` (JSON, read through `readPreferences`; null until
  they choose, when the browser's last choice applies). Stylesheet colours are only the `--sm-*` variables that
  `preferences.tsx` sets from antd's theme; receipts and labels stay black on white, and printing switches to the
  light theme.
- Every antd `Form` has a unique `name`,
  so field ids don't collide between forms on one page. In browser tests, a button's name includes its icon
  ("plus Add"), a Select showing a value needs `click({ force: true })`, and antd's controlled checkboxes need
  `click()` then `expect(...).toBeChecked()` rather than `check()`. An antd Drawer is a `dialog` too, so find a
  modal by its name (`getByRole('dialog', { name })`) and a drawer's buttons through `.ant-drawer`. Shared helpers
  are in `e2e/helpers.ts`.
- The app makes no internet calls. The real vendor private key is never committed. The source keeps the mock public
  key (`packages/licence/src/vendorPublicKey.ts`; keep its `VENDOR_PUBLIC_KEY` line exactly as it is, since the build
  replaces it); `npm run package` puts the vendor's real one in and refuses the mock one unless given `--mock`.
- Backups (section 13): `BackupService` (`services/backups.ts`) runs one backup, copy or restore at a time. What
  happened is in `backups/state.json`, outside the database, so a restore doesn't undo it. A restore checks a copy,
  then copies it into the open database with SQLite's backup API (`source.backup(db.name)`), so every route keeps
  its `db`; while it runs the API answers 503 `RESTORING`. Anything that keeps data must be in `sales.db` or
  `images/` to be backed up. Tests that restore use `createTestApp({ dbFile: true })` and `t.drives` for USB drives.
- The training copy (`services/training.ts`) is a second app on port + 1 over `training/sales.db`, with
  `training: true` in its status. Its data is made by `services/demo.ts` through the HTTP API of an app in the same
  process, with its own clock: only changes (not GETs) count as activity for the idle lock, and a session lasts 12
  hours, so the generator keeps the session active and signs in again each day. A new kind of document should be
  added to the generator, so the training copy and the guides show it.
- Each phase ends with its tests passing; commit only when the user asks.
