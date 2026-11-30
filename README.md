# Sales Manager

A sales and back-office web app for the clothing department of a store: direct sales and deliveries, e-shop sales,
consignment, returns, suppliers on credit, customers, expenses and statistics. It runs on the store's own network with
no internet: the server and all data are on the Admin's PC, and the clerk's PC uses a browser. Each copy is licensed
to one PC by a key from the vendor.

- What it does, and why: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)
- Phases and schedule: [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md)
- Trade terms: [docs/GLOSSARY.md](docs/GLOSSARY.md)
- Guides: [the clerk](docs/guides/clerk-guide.md), [the Admin](docs/guides/admin-guide.md) and [the vendor](docs/guides/vendor-guide.md)
- Working on a PC without internet: [the offline guide](docs/guides/offline-guide.md)

## Development

You need **Node.js 18.20** (the app must run below Node 20) and Windows with Edge for the browser tests.

```sh
npm install
npm run dev:server     # API on http://localhost:5180, data in .data/
npm run dev:web        # app on http://localhost:5173
```

Open http://localhost:5173. The activation page shows this PC's machine code; issue a development key with the mock
key pair (see [SMKeygen/README.md](SMKeygen/README.md)):

```sh
npm run keygen -- issue <machine code> --customer "Development" --dir SMKeygen
```

Paste the key, then complete the first run on the same PC.

```sh
npm test               # unit and API tests
npm run typecheck
npm run e2e            # build, then browser tests in Edge
```

## Building the installer

```sh
npm run package        # build\package\SalesManager-Setup-<version>.exe
```

`packages/licence/src/vendorPublicKey.ts` holds the public half of a **mock** key pair whose private key and
passphrase are in this repository. The installer is built with the vendor's real public key instead, from
`Documents\SMKeygen` (made once with `npm run keygen -- init`, and kept outside the repository). The
[vendor's guide](docs/guides/vendor-guide.md) has the whole procedure.

## Working without internet

```sh
powershell -NoProfile -ExecutionPolicy Bypass -File tools\offline\make-offline-kit.ps1
```

This makes `Documents\SalesManager-offline-kit`: the project with its history, `node_modules`, the portable Node 18,
Inno Setup, pkg's Node base and the vendor key folder, each zipped, with a setup script for the PC without internet.
The [offline guide](docs/guides/offline-guide.md) explains the rest.
