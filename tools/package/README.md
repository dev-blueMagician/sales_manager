# tools/package

Builds Sales Manager's installer (Phase 7). How to set up the build PC and make a release is in the
[vendor's guide](../../docs/guides/vendor-guide.md), section 2. In short:

```sh
npm run package                         # the real installer, with the public key from Documents\SMKeygen
npm run package -- --mock               # for trying the installer only: built with the mock key
npm run package -- --mock --no-installer && SM_E2E_EXE=1 npx playwright test   # browser tests on the exe
```

| File | What it is |
| --- | --- |
| `src/build.ts` | The build: web app, esbuild bundle with the licence code obfuscated, pkg exe, WinSW, Inno Setup |
| `src/make-icon.ts` | Draws `files/SalesManager.ico` (committed; run it again only to change the icon) |
| `installer.iss` | The Inno Setup script: one installer for the main PC and the clerk's PC |
| `files/SalesManagerService.xml` | The WinSW service configuration |
| `files/setup-main-pc.ps1`, `files/remove-main-pc.ps1` | The service, firewall, power and Windows Update settings, and their removal |
| `vendor/WinSW-x64.exe` | WinSW 2.12, downloaded once; not committed |

The output goes to `build\package`: `app\` (what is installed) and `SalesManager-Setup-<version>.exe`.
