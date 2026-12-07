# Sales Manager without internet: the offline kit

This guide is for you, the developer and vendor. It covers taking Sales Manager to a place with no internet, where
two PCs are joined only to each other. In the kit it is `READ ME FIRST.txt`; in the project it is
`docs\guides\offline-guide.md`.

Three PCs are named here, although two of them can be the same PC:

- the **build PC**: where you develop, run the tests, build the installer and issue licence keys;
- the **main PC**: the Admin's PC, which runs Sales Manager and keeps all the data;
- the **clerk's PC**: it only opens Sales Manager from the main PC in a browser window.

## Is it ready to work without internet?

- **Sales Manager itself: yes.** It never uses the internet. The two PCs only need to reach each other over a cable,
  a switch or a router. Licences work offline too: the PC shows a machine code, you issue a key on the build PC, and
  the key goes across on a USB drive.
- **One fix was needed for two PCs joined without a router, and this version has it.** With a plain cable or switch,
  Windows can't identify the network and treats it as public, and the installer's firewall rule only opened the
  port on private networks, so the clerk's PC couldn't connect. The installer now has a tick box for this case
  (part 4).
- **Developing there: yes, with this kit.** It holds the project, every package in `node_modules`, Node 18, Inno
  Setup and the Node base that the installer build needs. Never run `npm install` there: it needs the internet.
- **Claude Code needs the internet**, so it won't work there.
- **Needed before a store uses it:**
  - your real key pair (part 5);
  - the installer built with it (part 6).

## 1. Before you leave, while you still have internet

1. Push your latest work to GitHub (`git push`).
2. Make your real key pair now if you can (part 5). The kit then carries it, and the setup puts it in place.
3. Make the kit. In a terminal in the project folder:

   ```
   powershell -NoProfile -ExecutionPolicy Bypass -File tools\offline\make-offline-kit.ps1
   ```

   It takes a few minutes and makes `Documents\SalesManager-offline-kit`. Make it again whenever the project changes,
   or after you make the real key pair.
4. Copy that whole folder to a USB drive.
5. Also bring:
   - a second USB drive, for the store's backups (the Admin's guide, section 9) and for a copy of your key folder;
   - the **receipt printer's driver** (Windows can't download it there);
   - an Ethernet cable (any cable works between two PCs today), or a switch or router;
   - the **Git for Windows** and **VS Code** installers, if the build PC doesn't have them. Git is optional: without
     it you can work, but you can't commit until you can use Git again (part 9).

What the kit holds:

- `READ ME FIRST.txt`: this guide.
- `Set up this PC.cmd` and `setup-build-pc.ps1`: they set up the build PC (part 2).
- `1-project.zip`: the project, with its history (`.git`) and WinSW. It has no `node_modules`, no data and no build
  output.
- `2-SMKeygen.zip`: the vendor key folder. That is your real one if `Documents\SMKeygen` existed when the kit was
  made; otherwise it is the project's mock one.
- `3-node_modules.zip`: every package the project uses, already installed for Node 18 on 64-bit Windows.
- `4-tools.zip`: the portable Node 18.20.8, Inno Setup 6, and pkg's Node 18 base (`.pkg-cache`).
- `kit-contents.txt`: what was packed, from which commit, and each zip's checksum.

## 2. Setting up the build PC, once

The build PC needs:

- Windows 10 (version 1803 or later) or Windows 11, 64-bit;
- Microsoft Edge, which is part of Windows;
- about 2 GB free on drive C.

No administrator rights are needed.

1. Copy the kit folder from the USB drive onto the PC, for example to the Desktop. It also runs from the USB drive,
   only more slowly.
2. Double-click **`Set up this PC.cmd`**. If Windows asks whether to run it, choose **Run** (or **More info**, then
   **Run anyway**).
3. It asks where to put the project. Press **Enter** to use `C:\dev`, so the project goes in `C:\dev\sales manager`.
   Keep the folder short: Windows can't handle paths over 260 characters, and some files in `node_modules` are 173
   characters deep. The script refuses a folder that is too long.
4. Wait 5 to 15 minutes. It shows each step:
   - it checks that the zips arrived undamaged;
   - it unpacks the project and `node_modules`;
   - it links the project's own packages (`node_modules\@sm`);
   - it puts Node 18 and Inno Setup in `C:\Users\<you>\tools`, and pkg's Node base in `C:\Users\<you>\.pkg-cache`;
   - it puts Node 18 first in your PATH;
   - it puts a **Sales Manager (dev)** shortcut on the desktop;
   - it checks that everything works.

   It ends with **All set** in green. If it stops with a red **STOPPED**, the message says why (see part 8).
5. Check it. Double-click **Sales Manager (dev)** on the desktop. It opens a Command Prompt in the project folder,
   which shows `Node v18.20.8`. Type:

   ```
   npm test
   ```

   After two or three minutes it shows `Tests  223 passed`. Then `npm run e2e` runs the browser tests in Edge: after
   about three minutes it shows `9 passed` (and `1 skipped`, which is normal).

Running `Set up this PC.cmd` again is safe. If the project is already there, it asks first. Answer **y** to keep the
project's files as they are and only put `node_modules`, the links and the tools back. That repairs a damaged
`node_modules`.

### By hand, only if the script can't run

1. Unzip `1-project.zip` into `C:\dev`, which gives `C:\dev\sales manager`.
2. Unzip `3-node_modules.zip` into `C:\dev\sales manager` itself. `C:\dev\sales manager\node_modules` must hold the
   packages directly. Windows' own **Extract All** is very slow with this many files, so use a Command Prompt
   instead:

   ```
   tar -xf 3-node_modules.zip -C "C:\dev\sales manager"
   ```

3. Unzip `4-tools.zip` into your user folder, `C:\Users\<you>`. It holds `tools\node-v18.20.8-win-x64`,
   `tools\InnoSetup6` and `.pkg-cache\v3.5\fetched-v18.20.8-win-x64`.
4. Link the project's own packages. In a Command Prompt in `C:\dev\sales manager`:

   ```
   mkdir node_modules\@sm
   mklink /J node_modules\@sm\shared packages\shared
   mklink /J node_modules\@sm\licence packages\licence
   mklink /J node_modules\@sm\server packages\server
   mklink /J node_modules\@sm\web packages\web
   mklink /J node_modules\@sm\keygen tools\keygen
   mklink /J node_modules\@sm\package tools\package
   ```

5. Put Node 18 first in your PATH:
   1. In the Start menu, search for "Edit environment variables for your account".
   2. Under your user's variables, open **Path**.
   3. Choose **New** and add `C:\Users\<you>\tools\node-v18.20.8-win-x64`.
   4. Use **Move Up** until it is first, then click **OK**.
6. If `2-SMKeygen.zip` holds your real key pair, unzip it into `C:\Users\<you>\Documents`, which gives
   `Documents\SMKeygen`.
7. Open a new Command Prompt and check that `node -v` shows `v18.20.8`.

## 3. Working there

Open **Sales Manager (dev)** from the desktop.

You can also work in VS Code: open `C:\dev\sales manager` there, and its terminal has Node 18 once the setup has
run. Restart VS Code if it was already open. Check with `node -v`.

**Running the app while you develop** takes two windows:

1. In the first, run `npm run dev:server` (the server, on port 5180).
2. In the second, run `npm run dev:web`.
3. Open http://localhost:5173 in Edge.

The development data is new on this PC, in the project's `.data` folder, so the app first asks for activation.
Activate it with the mock key:

1. Copy the machine code from the activation page.
2. In a third window, run:

   ```
   npm run keygen -- issue <machine code> --customer "Development" --dir SMKeygen --out .data\licence.key
   ```

   When it asks for the passphrase, type `mock-vendor-passphrase-2026`.
3. Stop the server with Ctrl+C and start it again with `npm run dev:server`. You can also paste the key on the
   activation page instead.

**Other commands:**

- `npm test`: the unit and API tests.
- `npm run typecheck`: the type checks.
- `npm run e2e`: the browser tests. It builds the web app first.
- `npm run package`: the installer (part 6).
- `npm run keygen -- --help`: licence keys and password reset codes.

**Rules there:**

- **Never run `npm install`, `npm ci` or `npm update`**, and never run `npx` with a package the project doesn't have.
  They need the internet. A new or upgraded package waits until you are back online.
- **With Git**, commit as usual (`git add -A`, then `git commit -m "..."`), and push when you are back online.
- **Without Git**, the history is still in the project's `.git` folder: commit when you can use Git again (part 9).
  Now and then, zip the project folder onto the USB drive as a spare copy.
- **If the build PC is also the main PC**, the installed Sales Manager uses ports 5180 and 5181, so
  `npm run dev:server` can't start. In a Command Prompt run as administrator:
  - stop the installed service first with `net stop SalesManager`;
  - start it again afterwards with `net start SalesManager`.

  `npm test` and `npm run e2e` use other ports, so they work alongside it.
- **Looking at the data with Navicat 16:** read `docs\guides\navicat-guide.md` in the project first. The store's
  data is `C:\ProgramData\SalesManager\sales.db` on the main PC; while you develop, it is `.data\sales.db` in the
  project folder. Make a backup before changing anything.

## 4. Joining the two PCs

### A. Through a router (even one without internet)

Plug both PCs into the router, by cable or Wi-Fi. The router gives them addresses, so Windows can recognise the
network and make it private.

- When you install on the main PC, tick **Make the network this PC is on private**.
- The clerk's PC uses the address the installer shows at the end, such as `http://ADMIN-PC:5180`.
- If that address doesn't open, use the one shown in **Settings → Devices** on the main PC, such as
  `http://192.168.1.10:5180`.

### B. Without a router (one cable between the PCs, or a plain switch)

Nothing gives out addresses. Windows can't identify this network, so it treats it as public. Do three things:

1. **Give each PC a fixed address.** Do this on both PCs; it needs an administrator.
   1. Press **Windows key + R**, type `ncpa.cpl` and press **Enter**.
   2. Right-click **Ethernet** (the card the cable is plugged into) and choose **Properties**.
   3. Select **Internet Protocol Version 4 (TCP/IPv4)** and click **Properties**.
   4. Choose **Use the following IP address**:
      - on the main PC: IP address `192.168.50.1`, subnet mask `255.255.255.0`;
      - on the clerk's PC: IP address `192.168.50.2`, subnet mask `255.255.255.0`.

      Leave **Default gateway** and the DNS servers empty.
   5. Click **OK**, then **Close**.
2. When you install on the main PC, **tick "The two PCs are joined without a router"**. The firewall then lets in
   PCs on this local network only, even though Windows calls it public.
3. The clerk's PC uses the address `http://192.168.50.1:5180`.

If the store later gets a router, switch both PCs back:

1. On both PCs, choose **Obtain an IP address automatically** again (same steps).
2. Run the installer again on the main PC. It keeps the data. Tick the router box this time.

### Checking the connection

On the clerk's PC, open **PowerShell** from the Start menu and type the main PC's address in place of `192.168.50.1`:

```
Test-NetConnection 192.168.50.1 -Port 5180
```

`TcpTestSucceeded : True` means the clerk's PC can reach Sales Manager. Don't test with `ping`: Windows' firewall
doesn't answer pings, even when everything works.

## 5. Your real key pair, once

The installer for a store must hold your own public key. The mock pair in the project is public on GitHub, so anyone
could make keys for a build that has it.

1. In **Sales Manager (dev)**, on your own PC before you leave or on the build PC there, run:

   ```
   npm run keygen -- init
   ```

2. Choose a passphrase of at least 12 characters and type it twice. **Write it down and keep it away from the PC.**
3. It makes `C:\Users\<you>\Documents\SMKeygen`, with `vendor_private.pem` (encrypted with the passphrase) and
   `vendor_public_key.txt`.
4. **Copy that folder to your second USB drive** and keep it safe. Without the folder and the passphrase, no key can
   be made for this store again. Anyone who has both can make keys.
5. Never put it in the project folder or give it to the store. If the build PC is one of the store's PCs, take the
   folder with you when you leave: copy it to your USB drive with its log of issued keys (`issued_keys.csv`), then
   delete it from that PC.

If you made the pair before leaving, make the kit again (part 1, step 3) so it carries the pair.

## 6. Building the installer for the store

In **Sales Manager (dev)**:

```
npm test
npm run e2e
npm run package
```

`npm run package` takes about three minutes and makes `build\package\SalesManager-Setup-0.1.0.exe`. Copy it to the
USB drive.

- **It refuses to build without your real key pair** (part 5).
- `npm run package -- --mock` builds with the mock key instead. That installer is named `…-MOCK-KEY.exe` and is for
  trying on your own PCs only, **never for the store**.
- If it stops at "Packing SalesManager.exe" or "Making the installer", see part 8.
- To give the store a new version later:
  1. Raise `"version"` in `package.json`, for example to `0.1.1`.
  2. Run `npm run package`.
  3. Run the new installer over the old one. The data is kept.

## 7. Installing at the store

### On the main PC (the Admin's)

1. Join the PCs first (part 4). For a network without a router, set the fixed addresses before you install.
2. Run `SalesManager-Setup-0.1.0.exe` from the USB drive, and allow it to make changes (it needs an administrator).
3. Choose **The main PC**. Keep port **5180**, and type the hours the store opens and closes.
4. Tick the one network box that fits (part 4):
   - with a router: **Make the network this PC is on private**;
   - without a router: **The two PCs are joined without a router**.
5. Click **Install**. At the end, Sales Manager opens on the **activation page**.
6. **Activate it:**
   1. Click **Copy** next to the machine code, paste it into Notepad and save it on the USB drive. A machine code
      has 20 characters, such as `7KD2M-Q9X4T-AB3CD-EFGH5`.
   2. On the build PC, in **Sales Manager (dev)**, issue a key. Change `E:` to your USB drive's letter:

      ```
      npm run keygen -- issue 7KD2M-Q9X4T-AB3CD-EFGH5 --customer "Store name" --seats 2 --out E:\licence.key
      ```

      Type your passphrase when asked. `--seats 2` lets the main PC and the clerk's PC both use it.
   3. Back on the main PC, click **Load from file…** on the activation page, pick `licence.key` on the USB drive, and
      click **Activate**.

   If the build PC is the main PC, do all of this on that one PC.
7. **The first run:** type the store's name, choose the home currency, and create the Admin account. Then follow the
   **Getting started** list on the home page:
   - set your Admin PIN;
   - create the clerk's account;
   - register the clerk's PC.

   The Admin's guide (`docs\guides\admin-guide.md`, sections 2 and 3) has the details.
8. **Backups:** in **Settings → Backups**, choose the backup USB drive (the Admin's guide, section 9).

### On the clerk's PC

1. Run the same installer and choose **The clerk's PC**.
2. Type the main PC's address:
   - without a router: `http://192.168.50.1:5180`;
   - with a router: the address the main PC's installer showed, or the one in **Settings → Devices**.
3. Open **Sales Manager** from the desktop and **sign in as the Admin**.
4. Give the PC a name, such as "Counter", then sign out. The clerk can now sign in there.

### On both PCs

- **Receipt printer:** install its driver from the USB drive, and make it the default printer. Receipts print to the
  default printer without a dialog.
- **Date and time:** with no internet, Windows can't correct its clock. The main PC's clock dates every sale, backup
  and day close, so check it on the first day and then once a month:
  1. Open **Settings → Time & language → Date & time**.
  2. Turn off **Set time automatically**.
  3. Click **Change** to set the date and time.

## 8. When something goes wrong

- **`node -v` shows another version** (v20, v22…): a Node installed for all users comes first in PATH. Work in the
  **Sales Manager (dev)** window, which always puts Node 18 first, or uninstall the other Node.
- **npm shows `ENOTCACHED` or tries to reach registry.npmjs.org:** something ran `npm install`. Run
  `Set up this PC.cmd` again with the same folder and answer **y**: it puts `node_modules` back.
- **`Cannot find module '@sm/shared'`** (or another `@sm/…`): the links are missing. Run the setup again and answer
  **y**.
- **Files missing, or errors about long paths, after unpacking:** the folder's path was too long. Use `C:\dev`.
- **The setup says a zip is damaged:** copy that zip from the original kit again; the USB copy went wrong.
- **`npm run package` stops at "Packing SalesManager.exe":** the antivirus has probably removed pkg's Node base.
  1. Allow the folder `C:\Users\<you>\.pkg-cache` in the antivirus.
  2. Run the setup again, answering **y**, to put the file back.
  3. Build again.
- **It stops at "Making the installer":** allow `C:\Users\<you>\tools\InnoSetup6` in the antivirus.
- **`npm run dev:server` says the port is in use:** the installed Sales Manager runs on this PC (part 3).
- **The clerk's PC can't open Sales Manager:**
  1. Does it open on the main PC itself? If not, the service isn't running. Press Windows key + R, type
     `services.msc`, find **Sales Manager** and click **Start**. Its logs are in `C:\ProgramData\SalesManager\logs`.
  2. Is the address right? **Settings → Devices** on the main PC shows the addresses that work.
  3. On the clerk's PC, run `Test-NetConnection <address> -Port 5180` (part 4). If it shows `False`, the firewall or
     the network blocks it. Run the installer again on the main PC (it keeps the data) and tick the network box that
     fits. With fixed addresses, check that both PCs have `192.168.50.x` and the mask `255.255.255.0`.

## 9. Back online

- **With Git:** run `git push`.
- **Without Git:** install Git, or copy the whole project folder (with its `.git`) to a PC that has Git. Then:
  1. `git status` shows what changed;
  2. commit;
  3. run `git push`.
- **Your key folder:** copy `Documents\SMKeygen` from the build PC back to where you keep it. Its `issued_keys.csv`
  now logs the keys you issued there, so the log stays complete.
- **New or upgraded packages:** run `npm install` now, then make the kit again before your next trip.
