# Sales Manager: the vendor's guide

For you, the vendor: the licence keys (SMKeygen), building the installer for a store, and supporting a store
afterwards. Nothing here is ever given to a store except the installer and the keys.

## 1. The vendor key pair, once

Licence keys and password reset codes are signed with your **private key**. Each build of Sales Manager holds the
matching **public key**, so it can check keys but never make them.

```sh
npm run keygen -- init
```

- It asks for a passphrase (at least 12 characters) and saves the pair in `Documents\SMKeygen`:
  `vendor_private.pem` (the private key, encrypted with the passphrase) and `vendor_public_key.txt`.
- **Keep the folder and the passphrase safe, with a copy offline** (an encrypted USB drive in a safe place). Without
  them no new key or reset code can be made; anyone who has both can make keys.
- **Never put the private key in the repository.** `.gitignore` refuses `*.pem` outside `SMKeygen/`, and the
  repository's `SMKeygen/` folder holds only the mock development pair.

Making a new pair later stops every key issued with the old one, so `init` refuses if a pair is already there.

## 2. Building the installer

What the build PC needs, once:

- Node 18.20 (the portable one in `C:\Users\<you>\tools`, first in `PATH`), and `npm install` in the repository.
- **WinSW 2.12**, the service wrapper: `WinSW-x64.exe` from its GitHub releases, saved as
  `tools\package\vendor\WinSW-x64.exe` (not committed).
- **Inno Setup 6**, installed for your user into `C:\Users\<you>\tools\InnoSetup6`, or anywhere if you set `ISCC`
  to its `ISCC.exe`.
- pkg downloads its Node 18 base into `%USERPROFILE%\.pkg-cache` on the first build. Some antivirus programs
  quarantine that file, or new programs such as Inno Setup's; if the build stops at "Packing SalesManager.exe" or
  "Making the installer", allow those folders in the antivirus and build again.
- A build PC without internet gets all of this from the offline kit: see the [offline guide](offline-guide.md).

Then:

```sh
npm test
npm run e2e
npm run package
```

`npm run package`:

1. builds the web app;
2. bundles the server with esbuild, with the licence code obfuscated, and **your public key** put in from
   `Documents\SMKeygen\vendor_public_key.txt` (or `--vendor-key <file>`);
3. packs `SalesManager.exe` with Node 18 inside (@yao-pkg/pkg), with the SQLite module beside it;
4. adds WinSW and the setup scripts, and makes the installer with Inno Setup.

The result is `build\package\SalesManager-Setup-<version>.exe`. The version comes from the root `package.json`: raise
it for every release, so the store can tell versions apart.

- `npm run package -- --mock` builds with the repository's mock key instead. Such an installer is named
  `…-MOCK-KEY.exe`: anyone with the repository can make keys for it, so **never give it to a store**. It is for
  trying the installer.
- `npm run package -- --mock --no-installer` stops after `build\package\app`. Then
  `SM_E2E_EXE=1 npx playwright test` runs every browser test against that `SalesManager.exe`.

Before a store gets a new version, also try the installer on a spare PC: install as the main PC, activate, then
install as the clerk's PC on a second one, restart the main PC and check the clerk's PC carries on.

**Code signing** (optional): Windows SmartScreen warns about an unsigned installer downloaded from the internet, and
some antivirus programs distrust unsigned programs. A code-signing certificate, applied to `SalesManager.exe` and the
installer, avoids both. Copying the installer on a USB drive avoids the SmartScreen warning.

## 3. Licence keys

The store's Admin sends you the **machine code** from the activation page (20 characters, such as
`7KD2M-Q9X4T-AB3CD-EFGH5`; a mistyped one is refused).

```sh
npm run keygen -- issue 7KD2M-Q9X4T-AB3CD-EFGH5 --customer "Store name" --seats 2
```

- `--seats`: how many browsers may use it, including the main PC's (2: the main PC and the clerk's PC).
- `--expires 2027-12-31`: for a trial or a rental; without it the key never expires.
- `--out licence.key`: also save the key to a file to send.
- `--note "…"`: a note for your log.

Send the key back; the Admin pastes it or loads the file. Every key is logged in `Documents\SMKeygen\issued_keys.csv`.

### A new main PC

When the main PC is replaced, or Windows reinstalled, its machine code changes. Issue a key for the new code and say
which one it replaces, so the log shows the history:

```sh
npm run keygen -- issue <new code> --customer "Store name" --replaces <old code>
```

The Admin then restores the latest backup on the new PC (the Admin's guide, section 9).

## 4. A forgotten Admin password

On the sign-in page, **Forgot password?** shows a reset request (30 characters). **Make sure the person asking really
is the store's Admin** (call them back on a number you know), then:

```sh
npm run keygen -- reset <reset request> --confirmed
```

The reset code works once, on that PC only, and is logged too.

## 5. Supporting a store

| Where | What |
| --- | --- |
| `C:\Program Files\SalesManager` | The program. The installer replaces it on an update. |
| `C:\ProgramData\SalesManager` | `sales.db`, `licence.key`, `images\`, `backups\`, `training\` and `logs\`. The uninstaller keeps it. |
| `…\logs\SalesManager.out.log`, `…err.log` | What the server wrote, kept by WinSW. `setup.log` is the installer's setup script. |
| Windows Services | **Sales Manager** (`SalesManager`): starts automatically, restarts itself on failure. |
| Firewall | **Sales Manager (store network)**: the port and the next one (the training copy), private networks only; with the installer's no-router box ticked, any network, but only from the local subnet. |

The server answers `http://localhost:5180/api/status` on the main PC. The Admin's **Settings → Audit log** shows who
did what. A backup file (`.smbak`) is a zip holding `backup.json`, `sales.db` and the photos.
