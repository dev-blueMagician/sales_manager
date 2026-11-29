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

  210 unit and API tests and 7 browser tests pass. ESLint isn't set up yet; `tsc` runs strict.
- Still to do: the clerk trial of the sale screen (needs the store), and the worked examples checked by hand with the
  client. Next: Phase 7 (packaging and installation).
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
- The folder name has a space. Nothing has tripped over it so far.
- Foreground `sleep` isn't available in the Bash tool; to wait for a server, use `curl --retry-connrefused`.
- Editing from the shell: backticks inside a double-quoted `node -e "..."` are run by bash, and a replacement string
  for JavaScript's `replace` treats `$'`, `` $` `` and `$&` specially. Put edit scripts in a file (or use the Edit
  tool), and pass replacements as functions: `s.replace(a, () => b)`. A heredoc in the Bash tool can lose
  backslashes, so write edit scripts with the Write tool.
- Development data is in dot folders (`.data`, `.data-e2e`), and the API tests put theirs in one too: Express's
  `res.sendFile` refuses dot folders unless given `dotfiles: 'allow'`.

## Layout

| Folder | What it holds |
| --- | --- |
| `packages/shared` | Money and rate helpers (BigInt, rounding), code alphabet and check characters, GS1 barcodes, roles and permissions, zod schemas (`schemas.ts`; `catalogue.ts` for master data with the commission and margin rules; `stock.ts` for stock and buying with the average-cost arithmetic; `importing.ts` for reading CSV; `selling.ts` for selling, with `priceSale`, `settle` and `consignorPayout`; `consignment.ts` for consignment and e-shops, with `eshopOrder`, `eshopReturn` and `consignmentPriceProblem`; `expenses.ts` for money; `reports.ts` for report periods and the shape of every report), API types (`api.ts`, `stockApi.ts`, `sellingApi.ts`, `partnersApi.ts`). Used by browser and server. |
| `packages/licence` | Machine code, licence keys, reset codes, vendor key files (Node crypto only), and the built-in public key |
| `packages/server` | Express app: `http/` (context, guards, security), `routes/`, `services/`, `db/` (migrations) |
| `packages/web` | React app: `App.tsx` (start-up gate), `AppShell.tsx`, `data.ts` (shared queries), `components/` (money and % inputs, photos, commission input, `Approvals.tsx`, `Printing.tsx`, `SaleParts.tsx`, `PayoutRuleInput.tsx`, `Chart.tsx`), `exporting.ts` (CSV, and .xlsx written by hand), `pages/` (`selling/` for the sale screen and the rest of Phase 4; `consignment/` and `eshops/` for Phase 5; `money/` and `reports/` for Phase 6), `locales/en.json` |
| `tools/keygen` | SMKeygen, the vendor's command-line key generator; never shipped |
| `SMKeygen` | The **mock** development key pair (passphrase `mock-vendor-passphrase-2026`), committed on purpose |
| `e2e` | Playwright browser tests |

## Ground rules

- Money, rates and quantities are integers; conversions go through `packages/shared/src/money.ts` (NFR-3).
- Every rule is enforced on the server; the browser only hides what a role can't do. Input is validated with the
  shared zod schemas. Every change of more than one step is one database transaction.
- Migrations in `packages/server/src/db/migrations.ts` are append-only once shipped. Tables are STRICT. Starting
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
- What we owe consignors only changes through `consignorEntry` (`services/consignment.ts`), and what e-shops owe us
  only through `eshopEntry` (`services/eshopAccounts.ts`): both are insert-only ledgers in the home currency. A sale,
  return, void or failed delivery writes to them in its own transaction. A consigned product's payout rule comes from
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
- All screen text goes through i18next (`packages/web/src/locales/en.json`). Every antd `Form` has a unique `name`,
  so field ids don't collide between forms on one page. In browser tests, a button's name includes its icon
  ("plus Add"), a Select showing a value needs `click({ force: true })`, and antd's controlled checkboxes need
  `click()` then `expect(...).toBeChecked()` rather than `check()`. An antd Drawer is a `dialog` too, so find a
  modal by its name (`getByRole('dialog', { name })`) and a drawer's buttons through `.ant-drawer`. Shared helpers
  are in `e2e/helpers.ts`.
- The app makes no internet calls. The real vendor private key is never committed; replace the mock pair
  (`packages/licence/src/vendorPublicKey.ts`) before the app goes to a store.
- Each phase ends with its tests passing; commit only when the user asks.
