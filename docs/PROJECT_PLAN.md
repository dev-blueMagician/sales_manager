# Sales Manager: project plan

Status: **confirmed**, 2026-11-27, together with [REQUIREMENTS.md](REQUIREMENTS.md). Points the client didn't
settle use common-practice defaults (REQUIREMENTS.md section 18, D1–D10), which can be changed after the pilot.
Building started on 2026-11-27.

**Progress:**

- Phase 0 and Phase 1 were done on 2026-11-27.
- Phase 2 was done on 2026-11-28, except the *(Should)* import from Excel or CSV, which moved to Phase 3 with the
  opening stock it also needs.
- Phase 3 was done on 2026-11-28, with the import, the extra costs on purchases and the low stock list. The
  *(Should)* barcode labels move to Phase 4, with the receipts and their printing.
- Phase 4 was done on 2026-11-28, with the *(Should)* receipts, approvals, day close and barcode labels. Not built:
  the *(Could)* holding of a sale and store credit. The browser test works through the whole day at the counter
  that "Done when" asks for.
- Phase 5 was done on 2026-11-28, with the *(Should)* category commissions, fee per order, agreement end dates and
  ageing. The tests reproduce the worked examples "Done when" asks for: the percent rule with a discount, the fixed
  rule, a return after a payout, and an e-shop's commission and settlement.
- Phase 6 was done on 2026-11-28, with the *(Should)* owner's money, comparison, PDF (printed from the browser),
  size advisor, size reports, sell-through and ageing, and the *(Could)* report by clerk. The statements export to
  Excel too. In the tests, every report's totals agree with the ledgers and the money accounts, and every report
  over three years of generated trading (about 33,000 sales) opens in well under 3 seconds.
- Phase 7 was built on 2026-11-29, except what needs the store or the vendor:
  - Built: the daily backups with the *(Should)* copy to a USB drive, restore with every check, the *(Should)*
    training copy with four months of example data, the build chain (one `SalesManager.exe` with the licence code
    obfuscated, WinSW and the Inno Setup installer for both PCs, with the firewall, power and Windows Update
    settings and the kiosk-printing shortcut), and the guides for the clerk, the Admin and the vendor, with
    screenshots taken from the training copy. All 9 browser tests also pass against the packaged
    `SalesManager.exe`.
  - Not built: the *(Should)* HTTPS certificate, so the clerk's PC chooses photos from a file; the *(Could)*
    password on the USB copies.
  - Left for the vendor: creating the real key pair (`npm run keygen -- init`, with the vendor's own passphrase),
    then building the installer with it. Until then, the installer is built with the mock key, for trying only.
  - Left for the store: issuing keys for its PCs, and the tests on two real PCs (restarting the main PC, losing the
    network, moving to a new main PC).
- Phase 9, the client's changes after trying the app, was built on 2026-12-06 (section 3).
- 238 unit and API tests and 10 browser tests pass (2026-12-06).
- Still to do: the clerk trial of the sale screen (it needs the store), and checking the worked examples by hand with
  the client.
- Next: the installation tests on the store's PCs, then Phase 8, the pilot.

## 1. Approach

- The work is split into nine phases, 0 to 8, and a tenth, Phase 9, for the changes the client asked for after
  trying the app. Each phase ends with something you can try on demo data, its tests passing, and a commit.
- **Order.** The foundation and the licence come first, because everything depends on them. Next comes the data that
  sales need, then the sale screen, as early as possible so the clerk can try it. Consignment comes after that,
  then statistics, then packaging.
- Within each phase, required items come first. *(Should)* items are built at the end of the phase if time allows,
  and *(Could)* items wait until after the pilot.
- Estimates assume one developer working full time with Claude Code. Treat them as ±30%.

## 2. Phases at a glance

| Phase | What | What you can try at the end | Estimate |
| --- | --- | --- | --- |
| 0 | Decisions and setup | Requirements confirmed | 2–3 days |
| 1 | Foundation: licence, accounts, devices | Activate, sign in on both PCs | 2 weeks |
| 2 | Master data | The store's catalogue, suppliers, customers set up | 1.5 weeks |
| 3 | Stock and buying | Buy on credit, pay, return, count stock | 1.5 weeks |
| 4 | Selling | A full day at the counter: sales, payments, exchanges, deliveries | 2.5 weeks |
| 5 | Consignment and e-shops | Consignors' goods and e-shop sales, with payouts and settlements | 1.5 weeks |
| 6 | Money and statistics | Expenses, dashboards, every report | 2 weeks |
| 7 | Packaging and installation | Installer working on two real PCs | 1 week |
| 8 | Pilot in the store | Live use, two weeks alongside the current method | 2 weeks |
| 9 | Client changes of 2026-12-06 (done before the pilot) | E-shops as introducers with listed goods, purchases paid in several currencies, three languages and a choice of appearance, Navicat 16 | 1 week |
| | **Total** | | **about 14–15 weeks** |

## 3. Phases in detail

### Phase 0: decisions and setup (2–3 days)

- Done 2026-11-27: the client's answers and the defaults are in REQUIREMENTS.md, section 18.
- Collect from the store:
  - the lists: categories, brands, sizes, colours, payment methods and cards, currencies, couriers
  - each e-shop's agreement: commissions by product, settlement period
  - each consignor's agreement: payout rule, period
  
  These can come at any time before Phase 8; demo data is used until then.
  - a sample of the current sales records, and a receipt layout you like.
- *(Optional)* Rename the folder `sales manager` to `sales-manager`. Some Node build tools fail on paths with
  spaces, but the modules used here come ready-built, so the name is kept unless a tool trips over it.
- Development PC: this PC has Node 24.15. Install Node 18.20 beside it with nvm-windows, or as a portable zip, and set
  `engines` to Node 18 in `package.json`, so the code is always run and tested on the version the store gets,
  including the SQLite module, which is built for one Node version.
- `git init`, a `.gitignore` that leaves out data folders and real vendor keys, and a `CLAUDE.md` pointing to the
  requirements (as in the Restaurant Manager).

### Phase 1: foundation (2 weeks)

- npm workspaces with `shared`, `server` and `web`; TypeScript, lint and Vitest.
- `shared`: the money and rate helpers (BigInt, rounding half away from zero), with thorough tests.
- `server`: the Express app, error handling, logging, configuration and data folder; SQLite with a migration runner;
  the audit log.
- Licence:
  - the machine code, from the registry's MachineGuid and the system drive's serial number, read in a way that
    doesn't depend on the Windows language
  - checking the Ed25519 key, the activation page and the `LICENCE_REQUIRED` gate
  - SMKeygen (`init`, `issue`, `reset`) and the mock development key pair.
- Accounts: first run, sign in with lockout, sessions, roles and the permission checks of FR-A3, devices and seats,
  the idle lock, the Admin PIN, password reset by the Admin, and the vendor reset code.
- `web`: the app shell (navigation on the left, a top bar with the person, the device and Lock); the activation,
  first run and sign-in pages; the translation layer; the Ant Design theme.
- The Server-Sent Events channel.

**Done when:** with an empty data folder, the PC is activated, the first run is completed and the Admin signs in.
A second browser is registered as a device, a third is refused by the seat limit, and a User can sign in only on
registered devices. All tests pass.

### Phase 2: master data (1.5 weeks)

- Currencies and exchange rates; payment methods; money accounts and opening balances.
- Lists: two-level categories, brands, size scales, colours and reasons.
- Products and variants: making the size and colour combinations, photos (shrunk in the browser, then uploaded),
  barcodes and the price history.
- Suppliers (with "sells to us" and "consigns to us"), customers (photo, measurement history, consent, erasing),
  couriers and e-shops.
- *(Should)* Import from Excel or CSV.

**Done when:** the Admin can set up the store's real catalogue, and a User sees products and prices but never a
cost.

### Phase 3: stock and buying (1.5 weeks)

- The stock ledger with its triggers, locations and weighted average cost.
- Opening stock.
- Purchases on credit or partly paid; *(Should)* extra costs spread over the lines.
- Supplier payments, allocation and credit.
- Returns to suppliers and supplier statements.
- Damaged goods and the Admin's decision on each.
- Stock counts.
- *(Should)* Low stock and barcode labels.

**Done when:** in tests, stock always equals the ledger and what we owe suppliers equals purchases less returns
less payments, and the ledger can't be edited or deleted.

### Phase 4: selling (2.5 weeks)

- The sale screen: scanning and search, picking a size and colour, discounts within limits, the customer with height
  and weight, split payments in several currencies, change, and saving in one transaction.
- Deliveries: couriers, status, failed deliveries, cash on delivery and handovers.
- Customer returns, refunds, exchanges, the return period, and voids.
- *(Should)* Receipts, approvals (PIN, and live requests to the other PC), day close with a cash count.
- *(Could)* Holding a sale.
- The User's home screen.

**Done when:** a whole day at the counter can be worked through on demo data: sales, a split payment in two
currencies, an exchange, a delivery paid by COD and its handover, and the day close.

**Clerk trial:** at the end of this phase, the clerk tries the sale screen with real products. Their comments go
into the plan before Phase 5 starts, because speed at the counter matters more than any other screen.

### Phase 5: consignment and e-shops (1.5 weeks)

- Consignment in: receipts with payout rules, what is owed at each sale, customer returns before and after a payout,
  payouts, giving goods back, damaged consigned goods, consignor statements, and *(Should)* ageing.
- E-shop sales: orders entered as delivery sales on the e-shop's channel, commission rules (product, category,
  e-shop), what each e-shop owes, returns, settlements and e-shop statements.

**Done when:** tests reproduce worked examples, checked by hand with you, for: the percent rule with a discount, the
fixed rule, a return after a payout, and an e-shop's commission and settlement.

### Phase 6: money and statistics (2 weeks)

- Expenses, *(Should)* owner's money, transfers between money accounts, and their balances.
- A report framework: period, grouping, the table and chart switch, *(Should)* comparison, and export to Excel, CSV
  and *(Should)* PDF.
- Reports FR-R1 to FR-R19.
- The Admin's live dashboard.
- *(Should)* The size advisor and size reports, sell-through and ageing.

**Done when:** in tests, every report's totals agree with the ledger and the money accounts, and reports over three
years of generated data open within 3 seconds.

### Phase 7: packaging and installation (1 week)

- Build chain: build the web app, bundle the server (esbuild), obfuscate the licence code, and pack
  `SalesManager.exe` with Node 18 (pkg), with the SQLite module beside it.
- WinSW service and an Inno Setup installer for the main PC: the firewall rule, power settings (never sleep,
  Windows Update active hours) and *(Should)* the HTTPS certificate. On the clerk's PC, only a browser shortcut with
  kiosk printing and *(Should)* trusting the certificate.
- Daily backups, *(Should)* the second copy, restore with checks, and *(Should)* demo data.
- Create the real vendor key pair, replace the mock one, and issue keys for the store's PCs.
- A short guide with screenshots for the clerk and for the Admin, and a guide to SMKeygen for the vendor.
- Tests on two real PCs on one network: restarting the main PC, losing the network, and *(Should)* moving to a new
  main PC with a new key and a backup.

### Phase 8: pilot in the store (2 weeks)

- Install, import the real catalogue, and train the Admin and the clerk (1–2 hours each).
- Run for two weeks alongside the current method, comparing the day's totals each evening.
- Fix bugs and adjust lists and settings.
- Hand over: confirm that backups reach the second location, and that a restore works.

### Phase 9: client changes of 2026-12-06 (1 week)

The client's requests after trying the app (REQUIREMENTS.md section 18, "Client changes"):

- **E-shops as introducers** (9.3): the customer pays the store, and the store owes each e-shop its commission per
  order, paid later. A new ledger of what we owe each e-shop, payments to e-shops, and the reports, dashboard and
  training copy changed to match. Orders entered the earlier way are kept and left alone.
- **Goods on e-shops** (FR-E8, FR-E9): listing a product on an e-shop with its own price there, from the product
  page or the new page of each e-shop's goods, which shows stock and the month's sales through it and elsewhere.
- **Purchases paid in several currencies** (FR-P2, FR-P3): several payments on a purchase, from accounts in any
  currency, and a supplier payment from an account in another currency than the purchases it pays.
- **Languages and appearance** (NFR-9, NFR-11): Simplified Chinese and Russian translations of every screen text and
  every server message, chosen by each user, and themes (light, dark, as Windows), accent colours, compact
  spacing, large text and corner styles.
- **Navicat 16** (FR-B6): the tables made without STRICT, so older SQLite can open the file, and a guide to using
  Navicat safely (`docs/guides/navicat-guide.md`).
- **Currency symbols**: symbols shared by several currencies are written in full ("HK$"), so a price in another
  currency no longer reads as dollars.

Done when: the tests reproduce an e-shop order paid on delivery with its commission owed and paid, a purchase paid
from three accounts in two currencies, and a server error answered in each language; every screen text and server
message has its Chinese and Russian (checked by the tests); and the browser test switches language and theme.

## 4. Milestones

| Milestone | Week |
| --- | --- |
| M0 Requirements confirmed | 0.5 |
| M1 Activation and sign-in on two PCs | 2.5 |
| M2 Catalogue set up | 4 |
| M3 Stock and buying | 5.5 |
| M4 Clerk trial of the sale screen | 8 |
| M5 Consignment and e-shops | 9.5 |
| M6 Statistics | 11.5 |
| M7 Installer on two PCs | 12.5 |
| M8 Live in the store | 14.5 |
| M9 Client changes of 2026-12-06 | before M8 |

## 5. Risks

| Risk | What it would cause | What we do |
| --- | --- | --- |
| The Admin's PC is off, asleep or restarting while the store is open | The clerk can't sell | Power settings set by the installer; the service starts before anyone signs in; a UPS |
| Node 18 (below 20, as required) gets no security fixes, and new library versions drop it | Libraries can't be updated | Pin versions; the app is LAN-only and never uses the internet |
| A skilled person patches out the licence check | Copies without a licence | Bundled, obfuscated exe now; a native check later if needed (FR-L8) |
| The main PC breaks | The store can't sell | Daily backups with a copy on USB, a new key for a replacement PC (FR-L7) |
| Wi-Fi between the PCs is unreliable | The clerk's PC stops working | A cable or a good router; the main PC always keeps working |
| Consignment or e-shop rules differ from what is assumed | Rework in Phase 5 | Confirm Q4 and Q5 against real agreements in Phase 0 |
| The clerk finds the sale screen slow | Sales aren't entered | The clerk trial at M4; keyboard and scanner first |
| Customer photos and body measurements | Privacy complaints or legal problems | Consent tick box, erasing, and data kept only on the main PC |

## 6. What is needed from you

- Comments on the defaults D1–D10 at any time. They are cheapest to change before Phase 4 (prices, height and
  weight) and Phase 5 (payout rules, e-shop commissions).
- The lists and agreements from Phase 0.
- Before Phase 7: the Windows version of both PCs, and how they are connected (cable or Wi-Fi, same router).
- Time with the clerk at M4, and in the store for Phase 8.

## 7. Working rules

- REQUIREMENTS.md is the reference. A change is made there first, then in the code.
- Each phase ends with its tests passing and a commit. `CLAUDE.md` keeps the current status, as in the Restaurant
  Manager.
- Money is never floating point. The app makes no internet calls. The real vendor private key is never committed.
