# Sales Manager

A sales and back-office web app for the clothing department of a store: direct sales and deliveries, e-shop sales,
consignment, returns, suppliers on credit, customers, expenses and statistics. It runs on the store's own network with
no internet: the server and all data are on the Admin's PC, and the clerk's PC uses a browser. Each copy is licensed
to one PC by a key from the vendor.

- What it does, and why: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)
- Phases and schedule: [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md)
- Trade terms: [docs/GLOSSARY.md](docs/GLOSSARY.md)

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

## Before giving it to a store

`packages/licence/src/vendorPublicKey.ts` holds the public half of a **mock** key pair whose private key and
passphrase are in this repository. Create a real key pair with `npm run keygen -- init` (kept outside the repository),
put its public key line in that file, and rebuild.
