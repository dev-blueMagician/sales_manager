# Mock development key pair

This folder holds the **mock** vendor key pair that development builds use. It is committed on purpose, so the
project can be activated from the repository alone.

| File | What it is |
| --- | --- |
| `vendor_private.pem` | The private key, encrypted with the passphrase `mock-vendor-passphrase-2026` |
| `vendor_public_key.txt` | The matching public key, which is in `packages/licence/src/vendorPublicKey.ts` |
| `issued_keys.csv` | SMKeygen's log of the keys issued with it (made by the first `issue`) |

## Activating a PC for development

1. Start the app (see the main README). The activation page shows this PC's machine code, such as
   `7KD2M-Q9X4T-AB3CD-EFGH5`.
2. Issue a key:

   ```sh
   npm run keygen -- issue <machine code> --customer "Development" --dir SMKeygen --out .data/licence.key
   ```

   Give the passphrase `mock-vendor-passphrase-2026` when asked, or set `SMKEYGEN_PASSPHRASE`.
3. Paste the key on the activation page, or load the saved file. (Saving it straight to `.data/licence.key`, the
   development data folder, activates the app at its next start.)

Commit `issued_keys.csv` so the log stays complete. `.gitignore` lets key files and logs through only in this folder.

## The real key pair

**Anyone who can read this repository can issue keys that the mock public key accepts.** So a store never gets a
build with it:

- The real pair is made once with `npm run keygen -- init` and kept in `Documents\SMKeygen`, outside the repository,
  with a copy offline.
- `npm run package` builds the installer with the real public key from that folder, in place of the mock one; the
  source keeps the mock key, so development and tests still work. A build with the mock key must be asked for
  (`--mock`), and its installer's name ends in `MOCK-KEY`.

See the [vendor's guide](../docs/guides/vendor-guide.md).
