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
  72 unit and API tests and 1 browser test pass. ESLint isn't set up yet; `tsc` runs strict.
- Next: Phase 2 (master data: currencies and rates, payment methods, lists, products and variants, suppliers,
  customers, couriers, e-shops).
- Nothing has been committed yet; ask before committing.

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

## Layout

| Folder | What it holds |
| --- | --- |
| `packages/shared` | Money and rate helpers (BigInt, rounding), code alphabet and check characters, roles and permissions, zod schemas, API types. Used by browser and server. |
| `packages/licence` | Machine code, licence keys, reset codes, vendor key files (Node crypto only), and the built-in public key |
| `packages/server` | Express app: `http/` (context, guards, security), `routes/`, `services/`, `db/` (migrations) |
| `packages/web` | React app: `App.tsx` (start-up gate), `AppShell.tsx`, `pages/`, `locales/en.json` |
| `tools/keygen` | SMKeygen, the vendor's command-line key generator; never shipped |
| `SMKeygen` | The **mock** development key pair (passphrase `mock-vendor-passphrase-2026`), committed on purpose |
| `e2e` | Playwright browser tests |

## Ground rules

- Money, rates and quantities are integers; conversions go through `packages/shared/src/money.ts` (NFR-3).
- Every rule is enforced on the server; the browser only hides what a role can't do. Input is validated with the
  shared zod schemas. Every change of more than one step is one database transaction.
- Migrations in `packages/server/src/db/migrations.ts` are append-only once shipped. Tables are STRICT.
- All screen text goes through i18next (`packages/web/src/locales/en.json`). Every antd `Form` has a unique `name`,
  so field ids don't collide between forms on one page.
- The app makes no internet calls. The real vendor private key is never committed; replace the mock pair
  (`packages/licence/src/vendorPublicKey.ts`) before the app goes to a store.
- Each phase ends with its tests passing; commit only when the user asks.
