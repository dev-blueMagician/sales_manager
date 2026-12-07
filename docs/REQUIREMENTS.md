# Sales Manager: requirements and architecture

Status: **confirmed for building**, 2026-11-27. The client answered Q1, Q2, Q4, Q5 and Q7. The other points follow
common practice as defaults D1–D10 (section 18), which the client can ask to change after trying the app.

**Changed at the client's request on 2026-12-06** (section 18, "Client changes"): e-shops only introduce customers
and are paid a commission (9.3); goods are listed on e-shops with their own price there (FR-E8, FR-E9); purchases
are paid from several accounts and currencies (FR-P2, FR-P3); each user picks a language and appearance (NFR-9,
NFR-11); the database can be opened in Navicat 16 (FR-B6).

Companion documents: [PROJECT_PLAN.md](PROJECT_PLAN.md) (phases and schedule) and [GLOSSARY.md](GLOSSARY.md)
(the trade terms used here, and how they map to the words in the original request).

Items are required unless marked *(Should)*, which are built at the end of their phase if time allows, or *(Could)*,
which wait until after the pilot.

## 1. Product

A sales and back-office web app for the **clothing department of a store**. It runs on the store's own network, on
two Windows PCs, and needs no internet. Every sale is recorded as it happens, and stock, money owed and statistics
follow from those records.

**Who uses it:**

- **Admin**: the store manager. Sets up products, prices, suppliers, payment methods and exchange rates; buys stock;
  pays suppliers and consignors; sees all statistics.
- **User**: the sales clerk, who types each transaction during the day: sales, payments, returns, deliveries and
  customer details. The User never sees costs, profit or balances.

**Three ways of selling** (the original terms in brackets; [GLOSSARY.md](GLOSSARY.md) explains them):

1. **Direct sale**: to a customer in the store, or delivered to them by a courier.
2. **E-shop sales** ("Consignment Sales"): e-shops advertise our goods and pass on orders, and we pay them a
   commission per order, usually 5–10%. The goods stay in our store, where they can also be sold at the counter, and
   we deliver them; the customer pays us. Because the e-shop never holds the goods or the money, this isn't
   consignment: the e-shop is an introducer.
3. **Consignment in** ("sales on behalf of others"): a consignor leaves goods with us. We sell them and pay the
   consignor afterwards, either a fixed amount per item or a percentage of the price.

Around these: customer returns and exchanges, returns to suppliers, damaged goods, buying on credit, expenses,
and statistics.

**Based on:**

- our Restaurant Manager (`../restaurant_manager`): the per-PC licence, the stock ledger that can't be edited,
  exact integer money and per-entry exchange rates
- clothing POS systems such as Lightspeed Retail and Shopify POS: products with size and colour variants, barcode
  labels, sell-through reports
- consignment software such as ConsignCloud, SimpleConsign and Ricochet: consignor agreements, payouts,
  consignor statements and the ageing of consigned items.

Section 16 lists what is taken from them.

**Technology:** React 18 in the browser, Node.js 18 on the server, SQLite for the data (section 15).

**Language:** English, built so that another language can be added (D5).

**Tax:** none. Prices are final, receipts show no tax, and no fiscal printer or e-invoice is needed (Q7).

## 2. Two PCs on the store network

```text
  Main PC (the Admin's PC)                        Clerk's PC (at the counter)
  +---------------------------------+             +----------------------------+
  | SalesManager Windows service    |    store    | Chrome or Edge only        |
  |   Node 18 server and API        |    LAN or   |   ADMIN-PC:5180            |
  |   React app (built files)       |<---Wi-Fi--->|   no data kept on this PC  |
  |   SQLite database, photos,      |             +----------------------------+
  |   backups, licence key          |
  | Chrome/Edge -> localhost:5180   |
  +---------------------------------+
```

- **FR-D1** The **Admin's PC** is the **main PC** (Q1). It runs the app as a Windows service that starts with
  Windows, before anyone signs in, and restarts itself if it stops. All data is kept on it.
  - The service is WinSW running `SalesManager.exe` as "Sales Manager"; it restarts the server 5, 10 and 30 seconds
    after a failure, and its logs are in the data folder's `logs`.
- **FR-D2** The **clerk's PC** uses only a browser, opened at the main PC's address. No data is stored on it: the
  browser keeps only its device cookie (FR-L4). A desktop shortcut opens the address.
  - One installer serves both PCs: on the clerk's PC it asks for the main PC's address and makes only the shortcut.
    The shortcuts on both PCs open Edge as an app window with kiosk printing (FR-S7), in a browser profile of their
    own, so the printing setting applies even when Edge is already open for other things.
- **FR-D3** Either PC can be used by the Admin or the User. What can be done depends on who signs in, not on the PC.
- **FR-D4** **The main PC must be on whenever the store is selling.** If it is off, the clerk's PC can't work, and
  there is no offline mode (Q1). So the installer sets the main PC never to sleep while plugged in, and sets Windows
  Update's active hours to the store's opening hours, so it doesn't restart during them. A UPS, and the BIOS setting
  "power on after power loss", are recommended. Backups (section 13) and FR-L7 cover a main PC that breaks.
  - The installer asks for the opening hours. Windows allows at most 18 active hours, so a longer day is cut to 18.
- **FR-D5** **Live updates.** A record saved on one PC shows on the other within 2 seconds: the dashboard, stock
  levels, deliveries and approval requests update without reloading (Server-Sent Events).
- **FR-D6** **Two people at once.** Stock is checked inside the transaction that saves a sale, so two sales can't
  both take the last item. A record edited on both PCs at once is refused on the second save, with "changed by
  (name) at (time); reload".
- **FR-D7** The server listens only on the local network. The installer adds a Windows firewall rule for its port
  (5180 by default, configurable) on private networks only. Settings shows the addresses the clerk's PC can use. The
  main PC should have a fixed IP address on the router; otherwise its PC name is used.
  - The rule is for `SalesManager.exe` only, and also opens the next port, for the training copy (FR-B5).
  - If the network is public, Windows lets no other PC in. The installer can make it private, when the Admin ticks
    that it is the store's own network.
  - Two PCs joined without a router (one cable, or a plain switch) are on a network Windows can't identify, which it
    keeps public. For that case the installer has a second box: the rule then applies on any network, but only to PCs
    on the local subnet. Both PCs then need fixed addresses (the offline guide, part 4).
- **FR-D8** *(Should)* **HTTPS on the store network.** The installer makes a certificate for the main PC, and the
  clerk's PC is set once to trust it (a one-time step the Admin does in Windows). The clerk's browser can then use a
  webcam for customer and product photos (browsers allow cameras only on HTTPS or on the PC itself), and passwords
  are encrypted over Wi-Fi. Without it, the app works over plain HTTP and photos are chosen from a file.
  - Not built in the first version: the app runs over plain HTTP. It can be added after the pilot, if the clerk's
    PC needs its webcam.

## 3. Licence

The same scheme as the Restaurant Manager, written for Node with its built-in `crypto` module.

```text
  Main PC                                          Vendor (you)
  -------                                          ------------
  Activation page shows the machine code --send--> SMKeygen + private key file
                                                     signs code + seats + options
  The server checks the key with the     <--key--- licence key (about 150 characters)
  public key built into it
```

- **FR-L1** **Machine code.** On start, the server works out the main PC's machine code: 20 characters such as
  `7KD2M-Q9X4T-...`, from the Windows MachineGuid and the serial number of the system drive. It uses letters and
  digits that can't be confused (no I, L, O or U) and ends in a check character, so a mistyped code is rejected.
  - It stays the same after RAM, network card, USB or Windows update changes.
  - It changes after Windows is reinstalled or the system disk is replaced, and a new key is then needed. The data
    is not affected.
  - It uses a different prefix from the Restaurant Manager, so a key for one product never opens the other.
- **FR-L2** **Without a valid key, only the activation page.** Every page on both PCs shows the activation page:
  the machine code with a Copy button, a box to paste the key or load `licence.key`, and Activate. Every API call
  except activation answers `403 LICENCE_REQUIRED`.
- **FR-L3** **Licence key.** An Ed25519 signature, made with the vendor's private key, over: the product name, the
  machine code, the number of **seats** (devices, 2 by default), the issue date, an optional expiry date (for a
  trial or rental) and the customer's name. The server holds only the public key, so it can check keys but can't
  make them. A key without an expiry date is permanent.
- **FR-L4** **Seats (devices).** Every browser that connects gets a device ID, kept in a long-lived cookie. A device
  is registered once, and the number of registered devices can't go over the seats in the key.
  - The main PC's own browser (localhost) is registered automatically.
  - A new device is registered when an Admin signs in on it and gives it a name, such as "Office PC". A User can't
    sign in on an unregistered device, and is told to ask the Admin.
  - The Admin can remove a device in Settings to free its seat. Clearing the browser's data loses the cookie, and
    that device is then registered again.
- **FR-L5** The key is saved in the data folder and checked on every start and every hour. If the machine code
  changes, the app goes back to the activation page and shows the new code. The data is untouched.
- **FR-L6** **Key generator.** `SMKeygen` is a command-line tool for the vendor only, never shipped to the store.
  - `smkeygen init` creates the vendor key pair once. The private key file is encrypted with a passphrase.
  - `smkeygen issue <machine code> --seats 2 --customer "..." [--expires 2027-12-31]` issues a licence key.
  - `smkeygen reset <reset request>` issues a password reset code (FR-A7).
  - Every key and code it issues is logged in `issued_keys.csv` beside the private key file, which is kept outside
    the repository. As in the Restaurant Manager, a mock development key pair is committed for development only,
    and is replaced with a real one before the app goes to a store.
  - The repository keeps the mock public key, so development and tests work. The release build puts the vendor's
    real public key in its place, from the vendor's key folder, and builds with the mock key only when asked to;
    such an installer's name ends in `MOCK-KEY`.
- **FR-L7** *(Should)* **Moving to a new PC.** If the main PC breaks or is replaced, the app is installed on the new
  PC, the vendor issues a key for its machine code (SMKeygen's log notes which key it replaces), and the latest
  backup is restored. The clerk's PC never becomes the main PC, because no data may be kept on it.
- **FR-L8** **How strong this is.** The server is JavaScript. It is bundled, minified and packed into one
  `SalesManager.exe` with its own Node runtime, and the licence code is also obfuscated. That stops the app from
  being copied to another PC and stops casual tampering. A skilled programmer with enough time could still patch
  it, as with most software. A licence check in a native module, or a USB dongle, can be added later if that
  matters.
  - esbuild bundles and minifies the server. The licence files are obfuscated as they are bundled (javascript-
    obfuscator: control flow flattening, dead code, encoded strings), and pkg compiles the bundle to V8 bytecode.

## 4. Accounts, roles and security

- **FR-A1** **First run** (on the main PC, after activation): the store's name, the home currency, and the Admin's
  username and password, entered twice. A password has at least 8 characters and isn't the username. There is no
  default password.
- **FR-A2** **Roles:** Admin and User. The Admin creates User accounts (any number: the licence limits devices,
  not accounts), resets their passwords and deactivates them.
- **FR-A3** **What each role can do.** "Approval" means FR-A4. "Setting" means off by default, and the Admin can
  allow it for Users.

| Action | Admin | User |
| --- | --- | --- |
| Sales in the store and for delivery, payments, printing receipts | yes | yes |
| Discount up to the User's limit (setting, 10% by default) | yes | yes |
| A bigger discount, or a price below the selling price | yes | approval |
| Customer return or exchange within the return period, with the sale | yes | yes |
| A return after the return period, or without the sale | yes | approval |
| Void a sale (same day only) | yes | approval |
| Add and edit customers | yes | yes |
| Report a damaged item | yes | yes (the Admin decides what happens to it) |
| Deliveries: courier, status, cash handed over by the courier | yes | yes |
| Day close and cash count | yes | yes |
| See products, sizes, stock and selling prices | yes | yes |
| See cost prices, profit, balances and statistics | yes | no: only their own sales today |
| Products and prices, suppliers, purchases, supplier payments, returns to suppliers | yes | no |
| E-shop orders (entered as delivery sales) | yes | yes |
| Goods listed on e-shops, and payments of their commission | yes | no |
| Consignment-in receipts and consignor payouts | yes | no |
| Expenses | yes | setting (petty cash only) |
| Settings, users, devices, currencies, rates, payment methods, backup, audit log | yes | no |

- **FR-A4** *(Should)* **Approval.** When a User needs approval, they choose one of:
  - **Admin is here**: the Admin types their PIN on the same screen.
  - **Ask the Admin**: the request (what, how much and why) appears at once on the Admin's screen on the other
    PC. The Admin approves or declines it, and the User's screen goes on.

  Each approval is recorded with who asked, who approved and the reason.
  - An approval is for one action: its kind, an amount at least as big as the one needed, and the sale it is
    about, where there is one. It is used up when that action is saved and lapses after an hour unused.
  - The Admin's own actions need no approval.
  - After 5 wrong PINs in 10 minutes, approval by PIN stops for the rest of the 10 minutes; asking the Admin still
    works.
  - The request's text says what is asked for, such as "A discount of 20% is over the clerk's limit of 10%", and
    the clerk can add why.
- **FR-A5** **Sign in** with username and password. After 5 failed tries in a row, the account waits 30 seconds,
  and the wait doubles after each further failure, up to 15 minutes. Sessions use an HTTP-only cookie and end at
  sign-out or after 12 hours. The Admin also has a **PIN** (4–6 digits), used only for approvals.
- **FR-A6** **Idle lock** on each device after a time without input (10 minutes by default, settable from 1 to 60),
  asking for the password. Work in an open form stays underneath. *(Should)* "Switch user" lets the Admin sign in
  on the User's PC for a moment and then hand it back.
- **FR-A7** **Forgotten password.** The Admin resets a User's password. A forgotten Admin password uses a vendor
  reset code, as in the Restaurant Manager: the app shows a reset request code, the vendor's SMKeygen signs it,
  and the reset code lets the Admin set a new password, once, on this PC only.
- **FR-A8** **Audit log.** It records who, when and on which device: sign-ins and failed sign-ins, approvals, every
  record saved, voided or reversed, price changes, settings changes, devices, backups and restores. It never
  records passwords, PINs or keys. The Admin can filter it by date, person, action and words in the details.
- **FR-A9** Every record keeps who made it, on which device, and when.

## 5. Currencies and payment methods

- **FR-C1** The **home currency** is chosen at first run. Prices, costs, statistics and assets are in the home
  currency.
- **FR-C2** The Admin adds **other currencies** (code, name, symbol, decimal places) and types **exchange rates**
  by date: "1 USD = 12.3456 in the home currency". There is one rate per currency per day, and a newer rate for the
  same day replaces it. Rates are never fetched from the internet.
- **FR-C3** **Payment methods** (the "card names" of the request) are a list the Admin keeps. Each one has:
  - a type: cash, card, bank transfer, e-wallet or other
  - a name, such as "Visa, Bank A terminal", "UnionPay" or "Bank B transfer"
  - a currency: cash takes any active currency; the other methods have a fixed one, usually the home currency
  - *(Should)* a merchant fee %, which the profit report takes off (FR-R2). Each payment keeps the fee it cost
    then, so changing the % later doesn't change the past; a refund or void by card gives its fee back.
  - an active flag and a place in the list.

  The list starts with Cash, Visa, Mastercard, Bank transfer and E-wallet (D7). The clerk picks from it when entering
  a payment. A method that has been used is deactivated, not deleted.
- **FR-C4** **Split payment.** A sale can be paid in several parts, each with its own method, currency and amount:
  for example USD 50 in cash and the rest by Visa. The screen shows what is still due, in the home currency and in
  the chosen currency at today's rate. Cash paid over the total is given back as **change**, in the home currency
  by default or in another cash currency. Each payment line keeps its own currency, amount, rate and home amount,
  so changing a rate later never changes past sales.
  - Cash goes into the drawer of its currency. Card, bank and e-wallet payments can only pay up to the total, so
    only cash gives change.
  - The sale screen has a button for each way of paying the rest: in cash, in each other cash currency, and by the
    first three other methods.
- **FR-C5** **Missing rate.** If a currency has no rate for today, the latest earlier rate is used and the screen
  says how old it is. The Admin's dashboard warns when a rate is more than 1 day old. Only the Admin can override
  the rate on a single payment.
- **FR-C6** **Money accounts.** Each cash currency has its own account, the cash drawer, made when the currency is
  added. Each card, bank or e-wallet payment method pays into an account. Several methods can share one, as Visa and
  Mastercard share one card terminal, and a new method gets its own account unless the Admin picks one. Each
  account keeps a running balance:
  - in: sale payments
  - out: refunds and change, supplier and consignor payments, expenses
  - transfers between accounts, such as cash taken to the bank, or the card terminal's payout to the bank.

  The Admin types each account's opening balance and its date. The starting list is a cash drawer for the home
  currency, Card terminal (Visa and Mastercard), Bank account and E-wallet.
- **FR-C7** *(Should)* **Day close.** At the end of the day the clerk counts the cash in each currency. The app shows
  the expected amount, the counted amount and the difference, and keeps them in the day close report with the
  day's totals by payment method. A difference over a set amount needs approval.
  - The difference is booked to the drawer, so its balance then matches the count.
  - The set amount (10.00 by default) is in the home currency. The differences in all drawers are added up, each
    converted at today's rate; a difference in a drawer whose currency has no rate always needs approval.
  - The day can be closed again later, for example after a late sale; each close is kept.

## 6. Products and stock

**Products and variants.** In clothing, one style comes in several sizes and colours. A **product** is the style:
title, category, brand, prices and photos. Each size-and-colour combination is a **variant**, with its own stock and
barcode. A product that comes in only one size and colour has one variant, "One size".

- **FR-G1** A **product** has:
  - a code (generated, and editable) and a title (the "name" of the request)
  - a category (the "kind" of the request), from a two-level list the Admin edits, such as Women > Dresses
  - a brand, from a list
  - *(Should)* gender or age group, season or collection, material, and tags
  - photos: several, and the first is the main photo
  - prices (FR-G3)
  - a default supplier, notes and an active flag
  - an owner: **our own stock**, or **a consignor's** (section 9.4). A consigned product belongs to one consignor.
- **FR-G2** **Variants.** The Admin picks a **size scale** (letters XS to 3XL, numbers 34 to 56, children by age,
  shoes, one size; the scales can be edited) and the colours, and the app makes every combination. Each variant
  has:
  - an SKU: product code + size + colour
  - a barcode. Each new variant gets an in-store EAN-13 at once, so every item can be scanned (EAN prefixes 200–299
    are kept for in-store use). The supplier's barcode replaces it if it has one. A 12- or 13-digit code must have
    the right check digit, which catches typing mistakes.
  - *(Should)* its own selling price or cost price where it differs from the product's, and its own reorder level.
- **FR-G3** **Prices** (D1), as in Shopify and most POS systems:
  - **cost price**: what we pay the supplier (the "offered price" of the request). It is the expected cost until
    the first purchase; after that, the average cost from purchases is used (FR-G6). Only the Admin sees it.
  - **selling price**: what the customer pays.
  - *(Should)* **compare-at price**: an optional higher "was" price, shown struck through on the screen and on labels
    to show a reduction.

  The Admin can change prices at any time, and every change is kept in the price history. Each sale line keeps the
  price actually charged, so past sales never change. *(Should)* A **markdown** with start and end dates changes
  the selling price on those days by itself. The Admin sees margin and markup while typing prices.
- **FR-G4** **Stock ledger.** Every stock change is a movement in a ledger that can't be edited or deleted. On hand
  is the sum of the movements, for each variant and **location**.
  - In: purchase, opening stock, customer return, consignment-in receipt, a failed delivery coming back, stock
    count gain.
  - Out: sale (including e-shop orders), return to supplier, return to consignor, damaged write-off, stock count
    loss.

  A wrong entry is corrected by an exact opposite entry; both stay in the ledger.
- **FR-G5** **Locations.** "Store" is the default location. "Damaged" holds damaged items until the Admin decides
  what to do with them. *(Could)* A "Storeroom" location. Transfers move stock between locations. E-shops don't
  hold our goods (Q4), so they have no location.
- **FR-G6** **Valuation.** Our own stock is valued at **weighted average cost** in the home currency, as in the
  Restaurant Manager. Consigned goods (section 9.4) are counted but have no value in our assets, because they
  aren't ours.
- **FR-G7** **Selling more than is on hand** is refused for the User. The Admin may allow it once, with a reason
  (for example, the item is on the shelf but was never entered), and it stays flagged until a stock count fixes it.
  At the counter, the clerk asks for this as an approval (FR-A4); the Admin selling types the reason.
- **FR-G8** **Damaged goods.** Anyone can report an item as damaged, with a reason (torn, stained, broken zip,
  missing button, other), a note and a photo. It moves to the Damaged location. The Admin then picks one of:
  - **write off**: it leaves stock at its average cost, recorded as a loss
  - **return to the supplier** (FR-P4)
  - **sell as damaged**: back on sale at a lower price, marked "damaged" on the receipt
  - **repaired**: back to the Store location.
- **FR-G9** **Stock count** (stocktake) of everything, or of one category, brand or location, by scanning barcodes
  or typing the counts. The app shows expected, counted and the difference, in quantity and value. A count can be
  saved as a draft. Posting it writes the differences as movements, and the losses show as shrinkage (FR-R13).
  - The difference is taken from what is on hand when the count is posted, as most retail systems do, so count
    when the store is closed or post soon after counting.
  - Items nobody counted are left as they are, unless the Admin chooses to set them to 0.
  - Counts are done by the Admin; the clerk can report damaged items (FR-G8) but not post counts.
- **FR-G10** *(Should)* **Low stock.** Variants at or below their reorder level are listed, grouped by supplier.
- **FR-G11** *(Should)* **Barcode labels.** Print price labels (title, size, colour, price and barcode) for new stock
  or for chosen items, on a label printer or on A4 label sheets. A USB barcode scanner works wherever a product is
  searched for, including the sale screen.
- **FR-G12** **Photos** are uploaded from a file, or taken with the webcam on the main PC (FR-D8). The browser
  shrinks each photo to at most 1600 pixels and makes a thumbnail before uploading, so the data and the backups
  stay small. Photos are kept as files in the data folder.
- **FR-G13** *(Should)* **Import** products and opening stock from an Excel or CSV file, for setting up.
  - Excel files are saved as CSV first; commas or semicolons, and a decimal point or comma, are all read.
  - One row per size and colour. Missing categories, brands, colours and sizes are added. Quantities become
    opening stock at the cost price.
  - The file is checked first and nothing is saved until every row is right. Only new products are imported;
    existing ones are changed on their own page.

## 7. Suppliers and buying on credit

- **FR-P1** A **supplier** (the "provider" of the request) has a name, contact person, phone, address, default
  currency, payment terms in days, notes and an active flag. A supplier is marked as one or both of:
  - **sells to us**: we buy their goods
  - **consigns to us**: we sell their goods for them (section 9.4).
- **FR-P2** **Purchase** (goods receipt): supplier, date, the supplier's invoice number, currency and rate, and
  lines with variant, quantity and unit cost. *(Should)* A discount, and extra costs such as shipping or customs,
  spread over the lines by value so they become part of the cost. Extra costs are those on the supplier's invoice,
  so they are owed to the supplier; customs or a courier paid separately are expenses (section 10). Posting a
  purchase, in one step:
  - adds the stock and updates the average cost
  - records what we owe the supplier, due on the invoice date plus the payment terms
  - records what is paid now: any number of payments, each from a money account in that account's currency (the
    cash drawer, the bank, an e-wallet), as in FR-P3. What they don't pay off stays owed; paying more leaves a credit
    with the supplier.

  New products and variants can be made from the purchase form, and their labels printed afterwards.
- **FR-P3** **Buying on credit.** What we owe is kept per supplier and per currency. A **payment to a supplier**
  records the date, method, currency, amount, rate and a reference. It is allocated to open purchases, the oldest
  due first by default, or by hand. Anything left over is a credit with that supplier, used against later
  purchases. The Admin's dashboard lists what is overdue or due within 7 days.

  A payment leaves one money account, in that account's currency, and pays purchases in any currency the supplier
  is owed (client change of 2026-12-06).
  - When the two currencies differ, the payment keeps both amounts: what left the account, and what it pays off in
    the purchases' currency. What it pays off is worked out at the day's rates, unless the amount the supplier
    agreed is typed; the rate that amount implies is kept with the payment.
  - With no rate for the day in either currency, what it pays off must be typed.
  - Reversing it puts back into the account exactly what left it.

  Example (home currency USD, 1 EUR = 1.10 USD): a purchase of €100.00 is paid $55.00 from the dollar drawer (€50.00
  at the rates), €20.00 from the euro drawer, and $30.00 from the bank, which the supplier agrees pays off €25.00
  (1 EUR = 1.20 USD for that payment). €5.00 is still owed.
- **FR-P4** **Return to supplier** ("returning the goods to the provider"): the supplier, the purchase the goods
  came from, the lines and quantities, and a reason (damaged, wrong item, unsold). Stock goes out at average cost.
  It makes a credit note that reduces what we owe, or a refund that we receive.
- **FR-P5** **Supplier statement** for a period: purchases, returns and payments, with a running balance for each
  currency. It can be printed, or saved as PDF or Excel.
- **FR-P6** **Posted purchases aren't edited.** A mistake is reversed, with a reason, and entered again. A purchase
  can't be reversed once some of its stock has been sold, or while a payment is allocated to it (the payment is
  unallocated first). Without lot tracking, "sold" is taken strictly: once any of its items has left stock since
  (sold, returned, moved or counted short), it can't be reversed, and a return to the supplier corrects it instead.
  Supplier payments and returns are corrected the same way, by reversing them with a reason; reversing one undoes
  the allocations it made, so the purchases it paid are owed again.

## 8. Customers

- **FR-K1** A **customer** has a name, phone (searched as you type), photo, height (cm) and weight (kg), and
  optionally gender, birthday, addresses, job, email, social media name, preferred sizes, notes and tags such as
  VIP. Only a name or a phone number is needed to create one.
- **FR-K2** **Height and weight on every sale.** A sale can't be saved without the height and weight of the person
  the clothes are for.
  - For a known customer they are filled in from the profile. If they have changed, the profile is updated and the
    old values stay in its measurement history.
  - For a walk-in customer with no name, only height and weight are typed.
  - *(Should)* A line can be marked "for someone else", with that person's height and weight, for example a parent
    buying for a child.

  Each sale keeps its own copy of the values, in centimetres and kilograms (D10).
- **FR-K3** **Customer history:** purchases, returns, total spent, last visit and the sizes they kept.
- **FR-K4** *(Should)* **Size advisor.** When height and weight are typed and a product is picked, the screen shows
  the sizes that people of similar height and weight bought in that category and brand, and didn't return as
  "wrong size". It needs no extra typing: it uses the height and weight that FR-K2 already requires, and gets
  better over time.
  - "Similar" is within 5 cm and 5 kg, widened to 8 when fewer than three people match. The same category and brand
    come first, then the category alone.
  - Only sizes kept count: an item brought back for any reason is left out, as the reason list can be edited.
- **FR-K5** **Privacy.** Photos and body measurements are personal data.
  - The customer form has a "customer agreed" tick box, which must be ticked before a photo is added. Unticking it
    deletes the photo.
  - The audit log records which fields of a customer changed, never their values, so it holds no personal data.
  - On request, the Admin can erase a customer's personal data: the name, contacts, photo, measurements and notes.
    Their past sales stay in the statistics without them.
- **FR-K6** *(Could)* A list of this month's birthdays, and a store-credit balance (FR-S14).

## 9. Sales

### 9.1 The sale screen

The clerk's main screen, built for speed with the keyboard and a barcode scanner.

- **FR-S1** **Adding items:** scan a barcode, or type part of a code or title. Matching products show with their
  photo, the sizes in stock and the price. Picking a size and colour adds the line, with a quantity of 1.
- **FR-S2** **Price and discount.** The price comes from the product, or its markdown price. A discount can be given
  on a line or on the whole sale, as a % or an amount, within the User's limit (FR-A3). Consigned items show the
  consignor's name, and, to the Admin, what the consignor will get.
  - A discount is typed as "10%" or as an amount, "5.00".
  - Line discounts come first. The discount on the sale is then shared over the lines by their value, so each
    line, and a later refund of it, knows what was really paid.
  - The limit is checked on each line: its whole discount, including its share of the sale's and a lower price,
    against the tag price.
  - Items reported damaged and put on sale at a lower price (FR-G8) can be sold at that price.
- **FR-S3** **Customer:** search by phone or name, add a new one without leaving the screen, or choose walk-in; then
  height and weight (FR-K2).
- **FR-S4** **Sale type:** in the store, or for delivery (9.2). An e-shop order is a delivery sale on that
  e-shop's channel (9.3).
- **FR-S5** **Payment:** a split payment in any currency (FR-C4). A delivery sale, including an e-shop order, can be
  paid now, by **cash on delivery**, or partly each: the customer always pays the store (FR-E3).
- **FR-S6** **Saving**, in one transaction: the sale; its lines, each with its cost at that moment (the average
  cost, or what the consignor will get); the stock movements; the payments; the delivery; what we owe consignors;
  and the audit entry. The other PC is told at once (FR-D5). Each sale has a number such as `S-2026-000123`.
- **FR-S7** *(Should)* **Receipt** on an 80 mm receipt printer or on A5 or A4 paper: the store's name and logo, the
  lines, discounts, payments, change and the return policy. Chrome and Edge can print without showing the print
  dialog (kiosk printing, set by the installer's shortcut). The paper is a setting: 80 mm or A4 (A5 is chosen in
  the print dialog). The receipt can be printed again from the sales list.
- **FR-S8** *(Could)* **Hold** a sale to serve someone else, and go back to it.
- **FR-S9** **Saved sales aren't edited.** A mistake is voided (on the same day, by the Admin or with approval), or
  put right with a return.
  - A void puts the goods back on the shelf and gives every payment back to where it came from.
  - It is refused once goods from the sale have been returned or exchanged, or once its delivery has left the
    store (a failed delivery is marked failed instead, FR-S11).
  - The clerk sees only their own sales of the day (FR-A3).

### 9.2 Direct sale with delivery

- **FR-S10** A delivery sale adds: the delivery address and phone (from the customer, editable), the courier, the
  delivery fee charged to the customer (a line of its own), what we pay the courier, and a note. Stock leaves when
  the sale is saved.
- **FR-S11** **Delivery status:** waiting, then with the courier, then delivered, or **failed**. A failed delivery
  brings the goods back into stock and refunds or cancels what was paid, in one step. The deliveries list shows
  what is waiting and what is out. A delivery that ends before any courier took it, such as an order the customer
  cancelled, is marked cancelled rather than failed; the goods and the money come back the same way.
- **FR-S12** **Cash on delivery (COD).** The courier collects the money from the customer. What each courier holds
  is tracked until they hand it over: the clerk records the handover (the amount, and the courier's fee if it is
  taken out of it). The dashboard shows cash still held by couriers, and for how long.
  - What a delivery sale doesn't get paid at the counter is collected on delivery. The delivery fee is part of
    the sale's total.
  - Cash on delivery is in the home currency. When the delivery is marked delivered, the courier holds it; at the
    handover (numbered `HO-2026-000001`) it goes into the home cash drawer.
  - "Held since" is the date of the oldest delivery whose cash hasn't been handed over.
  - A delivery can go back from "with the courier" to "waiting". A finished one (delivered or failed) can't be
    changed.

**Couriers** (the "deliverers" of the request) are a list: name, company, phone, default fee and an active flag.

### 9.3 E-shop sales ("Consignment Sales")

E-shops (online shops and marketplaces) **introduce customers**: they advertise our goods and pass on orders. They
don't hold or store the goods and don't take the customer's money (client change of 2026-12-06, replacing Q4's first
answer). The goods stay in our store, where they can also be sold at the counter; we pack and deliver them (9.2). The
customer pays the store, in cash or by card, at the counter, in advance by transfer, or on delivery to the courier,
and the store pays each e-shop a **commission per order** later. The app doesn't connect to the e-shops' systems:
their orders are typed in.

- **FR-E1** An **e-shop** has a name, contact, website, the currency we pay it in, how often we pay it (weekly or
  monthly), payment terms and a **default commission**.
- **FR-E2** **Commission rules.** A commission is either a **%** of the price (such as 8%) or a **fixed amount** per
  item (such as 50). As in marketplaces' fee tables, the most specific rule wins:
  1. the rule for that product on that e-shop, set on the product's form (Q4: each product can differ)
  2. *(Should)* the rule for the product's category on that e-shop
  3. the e-shop's default.

  *(Should)* An e-shop can also have a fixed fee per order, on top. Fixed amounts are in the home currency, like the
  prices they are taken from.
  - The category rule is looked for on the product's own category, then on its parent category.
  - The product page shows which rule each e-shop would use, and the sale uses the same rule.
- **FR-E3** **Orders.** An e-shop order is entered as a delivery sale (9.2) on that e-shop's channel, with the
  e-shop's order number if it has one. It is paid like any delivery sale: now, by cash on delivery, or partly each
  (FR-S5, FR-S12). Stock leaves when it is saved. The e-shop can't see our stock, so the sale screen warns when an
  item is low, and the clerk tells the e-shop when an ordered item has run out.
  - Each item is priced at the e-shop's own price when it is listed there with one (FR-E8), else at the store price;
    an item on sale as damaged keeps its damaged price.
  - The warning shows when the order leaves the item at or below its reorder level, or with none left.
  - The clerk enters e-shop orders but doesn't see the commission; the Admin sees it on the sale.
  - Height and weight are required on e-shop orders as on every sale (FR-K2). *To confirm with the client: the clerk
    may not know them for an online order.*
- **FR-E4** **What we owe the e-shop.** Each line keeps its commission rule and amount. A % commission is worked out
  on the line's price after discounts, without the delivery fee unless the e-shop's setting includes it (D2). We owe
  the e-shop the order's commission plus its fee per order.

  Example: a dress at 1,000 with an 8% commission and a shirt at 500 with a fixed commission of 50, plus a delivery
  fee of 60. The customer pays the store 1,560. The commission is 80 + 50 = 130, which we owe the e-shop, with its
  fee per order if it has one.
  - When the e-shop takes its commission on the delivery fee as well (D2), it takes its default % on it.
  - What we owe each e-shop is a ledger in the home currency: each order adds; returns, failed deliveries, voids and
    our payments take off.
  - The commission is a cost of the sale: profit (FR-R3) counts it as e-shop fees.
- **FR-E5** **Returns and failed deliveries** of e-shop orders follow FR-S13 and FR-S11. The store refunds the
  customer, as for any sale, and goods from an e-shop order can be exchanged at the counter. A return takes the
  commission on the goods returned off what we owe, less any part the e-shop keeps: as on the big marketplaces, an
  e-shop can be set to keep part of its commission on a return (a %, 0 by default), and its fee per order (D3).
  - A failed delivery is a return of the whole order: the e-shop keeps its fee per order and its share of the lines'
    commission; its commission on the delivery fee goes with the fee.
  - A void, which is a mistake put right on the same day, cancels what the order added completely.
  - Orders entered before 2026-12-06 were paid to the e-shop. Their returns are refused at the counter: the e-shop
    refunds its customer.
- **FR-E6** **Paying an e-shop.** When the store pays an e-shop (from which money account, the amount, a reference),
  the payment covers its orders, the oldest first. Any difference, such as a discount the e-shop gives or bank
  charges, is recorded with a reason.
  - The money leaves any account, in its currency, at the day's rate unless the Admin types one.
  - The difference is in the home currency and can be either way. A small balance can be settled by a difference
    alone. A difference that lowers what we owe lowers the e-shop fees in profit.
  - Orders are covered oldest first: what each order still needs after its returns is worked out from the payments,
    so nothing is allocated by hand.
  - A payment entered by mistake is reversed: the money goes back into the account, and the orders are owed again.
- **FR-E7** **E-shop statement** for a period: orders, returns, commission, our payments and what we still owe it.
  It is printed, or saved as PDF, from the browser, or downloaded as an Excel workbook.
- **FR-E8** **Listing goods on an e-shop** (client change of 2026-12-06). A product is marked as listed on an e-shop,
  with a tick on the product's page or from the e-shop's goods page (FR-E9), and can have its own price there,
  different from the store's; without one, the store price is used.
  - Listing doesn't move stock: the goods stay in the store and can be sold at the counter or through any e-shop.
  - Taking a product off an e-shop keeps its history; listing it again starts a new "listed since" date.
  - Changes of an e-shop price go into the product's price history, marked with the e-shop.
- **FR-E9** **Goods on an e-shop.** For each e-shop, the Admin sees the goods listed there, for a chosen month:
  - each product's store price and price on the e-shop, how many are in the store and their value at the e-shop's price
  - how many were sold through the e-shop that month and for how much; how many were sold elsewhere (at the counter
    or through other e-shops); how many through the e-shop in all; when it last sold there; and since when it is
    listed
  - totals of the products, items in the store, their value, and the month's sales through the e-shop.

  Goods are added (several at once, at the store price), re-priced and taken off from the same page, and the list
  downloads as an Excel workbook.

### 9.4 Consignment in: consignors ("sales on behalf of others")

A consignor leaves goods with us. We sell them like our own and pay the consignor after each sale. Unsold goods go
back to the consignor.

- **FR-N1** **Consignment-in receipt:** the consignor, the date, *(Should)* the agreement's end date, and lines. Each
  line makes or uses a product owned by that consignor, with the quantity, our selling price, *(Should)* a minimum
  price agreed with the consignor, and one of four **payout rules**. All four are supported (Q5):

| Rule | The consignor gets | We keep | Sold for 900 instead of 1,000 |
| --- | --- | --- | --- |
| Consignor gets a fixed amount, such as 700 | 700 | the rest | consignor 700, we 200: we bear the discount |
| Consignor gets a %, such as 70% | 70% of the price | the rest | consignor 630, we 270: shared |
| We keep a fixed amount, such as 300 | the rest | 300 | consignor 600, we 300: the consignor bears it |
| We keep a %, such as 30% | the rest | 30% of the price | consignor 630, we 270: shared |

A default rule is kept on each consignor and can be changed on each line; consignment shops commonly use a split
such as 50/50 or 60/40. When the goods arrive, no money changes hands and nothing is owed.

- The rule and the minimum price belong to the product, set by its latest receipt. They can be changed on the
  product page when they are agreed again with the consignor (FR-N8).
- A product with neither its own rule nor its consignor's usual rule can't be sold until one is set.
- The selling price is the product's; the receipt keeps a copy of it.
- A receipt entered by mistake is reversed while none of its goods have left stock.
- Each receipt can print the goods' price labels (FR-G11).

- **FR-N2** **Selling** consigned items works the same as selling our own (9.1). For each item sold, what we owe the
  consignor is worked out by its rule from the price after discount, and recorded at once. Clerks may discount
  consigned items within their usual limit (D4). A sale below the minimum price, or one that would leave us less
  than nothing under a fixed payout, needs the Admin.
  - For the clerk it is a discount approval (FR-A4), with the reason in the request. The Admin's own sales need none.
  - The sale screen shows the consignor's name on the item, and to the Admin what the consignor will get.
  - A consigned line's cost is what the consignor gets, so the profit on it is what we keep.
- **FR-N3** **Paying a consignor:** the Admin pays what is owed (method, currency, amount), for a period or for
  chosen sales. *(Should)* A payout list shows every consignor who is owed money.
  - What we owe each consignor is a ledger in the home currency. A payout pays the entries picked (goods sold, and
    damaged goods paid for), all of them by default; a period is chosen by picking.
  - It is paid from an account in the home currency; paying in another currency means a transfer first, as for
    suppliers.
  - A payout made by mistake is reversed: the money comes back into the account, and what it paid is owed again.
- **FR-N4** **Customer returns.** If a customer returns a consigned item before the consignor has been paid, what
  was owed for it is cancelled. If the consignor was already paid, it is taken off their next payout.
  - Both come to the same: every payout takes off all the goods brought back that no payout has taken off yet. A
    payout that would come to nothing or less can't be made.
  - The same applies to a voided sale or a failed delivery.
  - A consigned item brought back without its sale comes off at what its rule gives for the price typed.
- **FR-N5** **Giving unsold goods back** to the consignor: lines and quantities. Stock leaves; no money moves.
  The goods can come from the Store or the Damaged location. A mistake is reversed, and the goods come back.
- **FR-N6** **Damaged consigned goods.** The Admin chooses to return the item to the consignor, or to pay for it:
  the payout amount under the fixed rule, or an agreed amount.
  - Paid for, the item is written off as our loss. A consignor's goods are never simply written off.
  - The item can also be repaired, or sold at a lower price; the consignor then gets what their rule gives at that
    price.
- **FR-N7** **Consignor statement:** items received, sold (date, price, payout), given back and still in stock; what
  was paid and what is owed. It can be printed, or saved as PDF or Excel.
  - Goods brought back by customers are listed too, with what came off. Printing and PDF are from the browser;
    it also downloads as an Excel workbook, a sheet for each part.
- **FR-N8** *(Should)* **Ageing.** Consigned items unsold after a set number of days (90 by default), or past the
  agreement's end date, are listed, so they can be given back or repriced with the consignor.
  - The number of days is a setting.
  - Goods are taken to sell oldest first, so the items on hand are the latest received.

### 9.5 Customer returns and exchanges ("getting the goods returned")

- **FR-S13** **Return** against a sale, found by its receipt number, the customer, a phone number or the item's
  barcode. The clerk picks the lines and quantities, a reason (wrong size, faulty, didn't like it, other) and the
  item's condition:
  - **can be sold again**: back to Store
  - **damaged**: to Damaged (FR-G8).
- **FR-S14** **Refund** of what was paid for the returned lines, after discounts, by the original method by default
  or another one. A refund in another currency uses today's rate. *(Could)* Or as **store credit** on the
  customer's account.
  - A line's refund is its share of what was paid for it. What a line has left is tracked, so returning the rest
    later never refunds more than was paid, and a full return gives back exactly the total.
  - Store credit (*Could*) isn't built yet.
- **FR-S15** **Exchange:** a return and a new sale in one step, as when swapping a size. The difference is paid or
  refunded.
  - What comes back is credit that pays the new sale. If the new goods cost less, the rest is refunded in cash.
  - The customer, height and weight carry over from the sale being returned.
- **FR-S16** **Return period** (a setting, 14 days by default). After it, or without the original sale, a User needs
  approval.
  - Without the sale, the clerk scans what comes back and types the price paid.
  - A sale that was voided, or whose delivery failed or isn't done yet, can't be returned.
- **FR-S17** Returns of consigned items also follow FR-N4, returns of e-shop orders FR-E5, and failed deliveries
  FR-S11.

## 10. Expenses ("consuming")

- **FR-X1** An **expense** has a date, a category (rent, wages, electricity, internet, supplies such as bags,
  hangers and tags, marketing, repairs, delivery, bank charges, other; the list can be edited; D9), a description,
  the amount, currency,
  the money account it was paid from (FR-C6), an optional supplier and *(Should)* a photo of the bill.
  - It is in the account's currency, at the day's rate unless the Admin types one.
  - A User may record expenses only when the Admin allows it in Settings › Selling (FR-A3). They are paid from the
    home currency's cash drawer, and a User sees only their own of the day.
- **FR-X2** Expenses aren't deleted. They are voided with a reason, and stay visible. Only the Admin voids one, and
  the money goes back into the account it came from.
- **FR-X3** *(Should)* **Owner's money:** money the owner puts in or takes out is kept apart from expenses, so it
  doesn't distort profit.
  - It is recorded with the transfers between accounts (FR-C6), on Money › Transfers. A transfer between currencies
    keeps what left one account and what arrived in the other. Each movement can be reversed with a reason.
  - Money › Balances shows each account's balance and its history, entry by entry, with the document each came
    from.

## 11. Statistics and reports

Reports are for the Admin only. Every report:

- takes a period: today, this week, this month, last month, this **quarter**, this **year**, or chosen dates
- groups by day, week, month, quarter or year
- shows a **table or a chart**, switched with one button
- *(Should)* compares with the previous period, or the same period last year
- exports to Excel and CSV, and *(Should)* prints or saves as PDF.

How they work:

- A report has headline figures and one or more tables. The comparison shows each headline figure for the other
  period and the change in %.
- Each table with a chart switches between them; a chart shows up to 60 rows.
- Excel gets one sheet for each table, with numbers as numbers; PDF is printed from the browser.
- Sales, returns and stock movements are counted on their own dates, so goods brought back in a period count in
  that period, whenever they were sold.

**Sales and profit:**

- **FR-R1 Sales summary:** gross sales, discounts, returns, net sales, number of sales, items sold and average sale.
  Split by channel (store, delivery, each e-shop) and by owner (our goods, consigned goods).
  - Gross sales are at the tag prices; net sales are what customers paid for the goods, less refunds for goods
    brought back. Delivery fees aren't sales; the profit report counts them against what couriers cost.
- **FR-R2 Profit** (the "benefit" of the request):

  ```text
    net sales
    - cost of goods sold (average cost; for consigned items, what the consignor gets)
    - e-shop commissions and fees
    - card merchant fees (FR-C3)
    - what couriers were paid, less the delivery fees charged to customers
    = gross profit
    - expenses (section 10)
    - damaged goods written off, and stock count losses
    = net profit
  ```

  Consigned goods count in sales at their full price, and their profit is only our share. (For the accounts, only
  our share is our income; the report shows both.)
  - E-shop fees include the fee per order, the commission kept on goods that came back or failed deliveries, and
    differences written off on their payments.
  - Stock losses are goods written off, and stock count and correction differences (gains count against losses),
    with damaged consigned goods paid for. Cash count shortfalls are taken off too, on a line of their own.

**By dimension.** Each of these shows quantity sold, net sales, profit and margin, returns, and stock now. Here
profit is net sales less cost and the e-shop's commission on each line; card fees, delivery and expenses aren't
spread over items. A product's supplier is its default supplier, or its consignor.

- **FR-R3 By product**, and by variant (size and colour)
- **FR-R4 By category** (the "kind" of the request)
- **FR-R5 By brand**
- **FR-R6 By supplier** (the "provider" of the request), with purchases, returns to them and what we owe them
- **FR-R7 By courier** (the "deliverer" of the request): deliveries, delivered and failed, fees paid, COD collected
  and still held, and the average days to deliver
- **FR-R8 By e-shop:** orders, items sold and returned, commission, what we have paid it and what we still owe it
- **FR-R9 By consignor:** sold, payouts, owed, and unsold stock
- **FR-R10 By customer:** top customers, and new and returning customers
- **FR-R11** *(Could)* **By clerk**.

Couriers are reported for the deliveries of sales in the period; the days to deliver run from the sale to
delivered. A new customer is one whose first sale is in the period; the 50 top customers are listed.

**Stock:**

- **FR-R12 Stock movements** (the "inventory transaction information" of the request): every movement (purchases,
  sales, customer returns, returns to suppliers, damaged goods, consigned goods received and given back, counts),
  filtered by type, product, category, location and period, with quantity and value. A summary for each period:
  opening + in − out = closing.
  - The report gives the summary by period and by kind of movement, and lists the movements themselves, the
    latest 1,000 of the period. Each product's page lists its own.
- **FR-R13 Stock on hand and value** by category, brand, location and owner, with damaged items and the shrinkage
  found by counts. Stock is as it is now; the shrinkage is that found in the period.
- **FR-R14** *(Should)* **Sell-through and ageing:** the % of what was received that has sold, by product, brand and
  season; days in stock; slow movers, and items unsold for 90 days with a suggested markdown.
  - Sell-through is what sold, of what there was to sell: the stock at the start of the period and what came in.
  - Slow movers haven't sold for the consignment ageing days (90 by default). The suggested markdown is 20% after
    90 days, 30% after 180 and 50% after a year.
- **FR-R15** *(Should)* **Sizes:** which sizes sell in each category, against which sizes are in stock, and the
  height and weight ranges of the customers who bought each size. This guides which sizes to buy. Only sizes kept
  count, and "for someone else" lines use that person's height and weight.

**Money:**

- **FR-R16 Expenses** (the "consuming" of the request) by category and period, and as a % of sales.
- **FR-R17 Assets** (the "asset statistics" of the request), at a date and as a monthly trend:

  ```text
    cash in each currency (at that date's rate) + card, bank and e-wallet balances
    + our stock, at cost
    + COD cash still held by couriers
    = assets
    - what we owe suppliers                     - what we owe consignors
    - commission we owe e-shops
    = net assets
  ```

  The date is the end of the report's period, and each currency is at that date's rate. The trend shows the end of
  each month, up to three years. A credit with a supplier counts against what we owe them.

- **FR-R18 Payment methods:** takings by method and currency, and the day close reports (FR-C7).
- **FR-R19 Statements:** supplier, e-shop and consignor statements (FR-P5, FR-E7, FR-N7). Each prints, and downloads
  as an Excel workbook; the reports page links to them, and to each money account's history.

**Home screens:**

- **Admin dashboard:** sales today (live) and this month against last month, profit this month, the mix of payment
  methods, approval requests, low stock, deliveries waiting or out, COD still with couriers, e-shop commission due,
  consignor payouts due, supplier payments due, old exchange rates, and slow movers.
  - This month is compared with last month up to the same day. Profit is net profit. The last 30 days are drawn as
    a chart. It updates by itself when anything changes, and every minute.
- **User home:** their own sales today (number and total), deliveries to deal with, and buttons for New sale, Return
  or exchange, Customers, Deliveries and Day close.

## 12. Settings

- Store name, address, phone and logo; receipt header and footer; return policy text.
- Users, devices (FR-L4) and the Admin PIN.
- Currencies and exchange rates; payment methods (FR-C3).
- Lists: categories, brands, size scales, colours, return reasons, damage reasons, expense categories.
- Limits for Users: discount limit, return period, the cash difference that needs approval, and the "setting" items
  of FR-A3.
- Idle lock minutes; the days after which consigned items and slow movers are flagged.
- Each user's language and appearance, under My account (NFR-9, NFR-11).
- Printing: receipt paper size and label layout.

## 13. Backup and data

- **FR-B1** A backup of the database and the photos is made automatically every day, using SQLite's online backup
  (safe while the app is in use). The last 30 are kept in the data folder. A failed backup is shown on the Admin's
  dashboard.
  - A backup is one `.smbak` file: a zip holding `backup.json` (when, which version, what it holds), `sales.db` and
    the photos. One file is easy to copy, and a restore can't mix parts of two backups.
  - The daily one is made a minute after the server starts, and at the first check of each new day (every 15
    minutes). The Admin can also back up at any time. The last 30 daily backups are kept, and 10 made by hand, 10
    saved before a restore and 5 saved before an update.
  - The dashboard shows a failed backup with its reason, and warns when there has been none for two days. What
    happened is kept in `backups\state.json`, outside the database, so a restore doesn't change it.
  - A new version that changes the database saves a backup before it does.
- **FR-B2** *(Should)* **A copy off the main PC.** Following the usual 3-2-1 rule (three copies, on two kinds of
  storage, one kept elsewhere), the backup is also copied to a USB drive the Admin has chosen, whenever it is plugged
  in. The dashboard reminds the Admin when the last such copy is more than 7 days old. The clerk's PC is never used
  for backups (Q1). *(Could)* These copies are protected with a password, because they hold customers' personal
  data.
  - The chosen drive gets a "SalesManager backups" folder with a small marker file, so it is found under any drive
    letter. The server looks for it every 2 minutes and copies the newest backup it doesn't have; the last 10 are
    kept on the drive. The dashboard also asks the Admin to choose a drive while none is chosen.
  - The *(Could)* password is not built in the first version.
- **FR-B3** **Restore** needs the Admin's password. The file is checked first: it must be a Sales Manager database of
  this version or older, pass SQLite's integrity checks, and have stock equal to its ledger. If any check fails,
  nothing changes. The current data is saved as a backup before the restore.
  - The file can be one in the data folder, one on the backup drive, or one sent from the browser (from a USB drive
    in another PC). The checks run on a copy: SQLite's integrity and foreign key checks, the version, and the stock
    ledger; a backup from an older version is brought up to date on the copy first. The dialog shows what the backup
    holds (when it was made, the store, the sales, products, customers and photos) before the password is asked.
  - The restored database is copied into the open one with SQLite's backup API, and the photos folder is swapped,
    so the service needn't restart. For that second or two, the API answers "being restored". Everyone is then
    signed out, since the sessions and devices are those of the backup, and the sign-in page says why.
- **FR-B4** **Nothing that has been used is deleted.** Records are deactivated, voided or reversed. Only drafts can be
  deleted.
- **FR-B6** **Opening the database in Navicat 16** (client change of 2026-12-06), to look at and change data
  directly. The tables are made without SQLite's STRICT keyword (added in SQLite 3.37, 2021), which older SQLite,
  such as Navicat's own, can't read; the server checks every value anyway. Navicat's changes bypass the app's rules,
  so the guide (`docs/guides/navicat-guide.md`) says what is safe: back up first, work on the main PC, and change
  only master data; ledgers are protected by triggers. Changes made in Navicat aren't in the audit log.
- **FR-B5** *(Should)* **Demo data** for training: a separate demo database with a few months of example sales,
  consignments and deliveries.
  - The Admin makes the **training copy** in Settings: a separate store, with its own database and photos in the
    data folder's `training` folder, served by the same server on the next port (5181). Every page there shows a
    banner saying it is the training copy.
  - Its four months of example trading are made through the app's own API, as a clerk and the Admin would make them:
    purchases and supplier payments, sales with customers' heights and weights, discounts, deliveries paid on
    delivery, e-shop orders, listings and commission payments, consigned goods and payouts, returns, damaged goods, expenses, transfers
    and day closes. So every ledger in it agrees. It uses the real store's name, home currency and price level.
  - It has its own accounts (`admin` / `training-admin` and `clerk` / `training-clerk`), shown on the page. It can
    be made again to start over, or removed.

## 14. Non-functional requirements

- **NFR-1 Platform.** Main PC: Windows 10 or 11, 64-bit (Q2). Either PC: a current Chrome or Edge. Screens work at
  1366 × 768 and larger.
- **NFR-2 Offline.** No internet is needed or used: no online fonts, maps, updates or telemetry. Everything the
  browser loads comes from the main PC.
- **NFR-3 Exact numbers.** Money is kept as whole minor units (such as cents), exchange rates as whole units of
  10⁻¹⁰, and quantities as whole items. Conversions use JavaScript's BigInt, never floating point, and round half
  away from zero, in one shared function used by both the browser and the server.
- **NFR-4 Integrity in the database.** Foreign keys, checks and triggers: the stock ledger can't be edited, and stock
  levels always equal the ledger. Every change of more than one step is one transaction. Only the server writes to
  the database.
- **NFR-5 Speed.** Search as you type answers within 0.3 seconds, saving a sale takes under 1 second, and reports
  over 3 years of data open within 3 seconds.
- **NFR-6 The clerk's speed.** A one-item cash sale to a known customer takes under 30 seconds with a scanner.
  Everything on the sale screen can be done from the keyboard.
- **NFR-7 Security.** Passwords and PINs are hashed with scrypt (built into Node) and a random salt. Session cookies
  are HTTP-only and same-site. Every request's role is checked on the server, not just hidden on the screen. Input
  is validated on the server (zod). Uploads are limited to images under 10 MB. Text people type is always shown as
  plain text.
- **NFR-8 Reliability.** The service restarts itself after a crash. SQLite runs in WAL mode. A UPS for the main PC is
  recommended.
- **NFR-9 Languages.** English, Simplified Chinese and Russian (client change of 2026-12-06). Each user picks theirs
  under My account; it follows them to either PC. Before signing in, the sign-in, activation and first-run pages
  have a language picker, and the browser remembers the last language used.
  - All screen text goes through a translation layer (react-i18next), one file per language, so another language
    can be added without changing code. A text not yet translated shows in English.
  - The server's messages (errors, and why something can't be done) are translated too: the browser names its
    language with each request. A test keeps every message in the code translated in both languages.
  - Ant Design's own texts (date pickers, tables) and month and weekday names follow the language. Numbers and money
    keep one format in every language, as on receipts.
  - The product import reads column names in any of the three languages, and its template is written in the user's.
- **NFR-10 Tests.** Money, stock, consignment, commission, profit and licence rules have unit tests. Every API route
  has tests for its rules and its roles. The main flows (sale, split payment, exchange, delivery with COD, an e-shop
  order, consignment in, day close) have end-to-end browser tests.
- **NFR-11 Appearance** (client change of 2026-12-06). Each user picks a light or dark theme, or one that follows
  Windows; an accent colour (eight to choose from); standard or compact spacing; standard or large text; and
  standard, rounded or square corners. Changes apply at once and are kept with the account. Receipts, labels and
  anything printed stay black on white.

## 15. Architecture

### Technology

| Part | Choice | Why |
| --- | --- | --- |
| Runtime | **Node.js 18.20 LTS** (the last 18.x) | Below 20, as asked. Node 16 is too old for today's tools: Vite, Express 5 and others need 18. Neither 16 nor 18 gets security fixes any more; that is acceptable only because the app never touches the internet (Q2). |
| Server | Express 5, with zod for validation | Small and widely known; the zod schemas are shared with the browser |
| Database | SQLite, through better-sqlite3 **11.x** | One file, nothing to install, fast, easy to back up. better-sqlite3 12 dropped Node 18, so 11.x is pinned. |
| Browser app | React 18, TypeScript, Vite 6, Ant Design 5, TanStack Query, React Router | Ant Design has ready-made tables, forms and date pickers for back-office screens, translated into many languages. Vite 7 needs Node 20, so 6 is used. |
| Charts | Apache ECharts | Line, bar and pie charts |
| Live updates | Server-Sent Events | Built into browsers; no extra library |
| Barcodes | JsBarcode | Labels and receipts |
| Crypto | Node's built-in `crypto` only | Ed25519 for licences, scrypt for passwords, secure random numbers |
| Packaging | esbuild 0.25, javascript-obfuscator 4.1, then @yao-pkg/pkg 6.13 | One `SalesManager.exe` with Node 18 inside, plus the SQLite module beside it. The newer pkg and obfuscator releases need Node 20 or 22. |
| Service and installer | WinSW 2.12, Inno Setup 6 | Runs the exe as a Windows service; the installer sets up the service, the firewall rule, the power settings and the shortcuts |
| Tests | Vitest, Supertest, Playwright | |

All are free for commercial use (MIT, Apache 2.0 or similar). Exact versions are fixed in Phase 1, after checking
that each runs on Node 18.20.

### Layers

```text
  Browser (React)          screens and forms; no business rules except the shared money helper
       |  JSON over HTTP, and Server-Sent Events
       v
  API routes (Express)     licence check -> device -> session -> role check -> zod validation
       |
       v
  Services                 every rule, calculation and audit entry; one transaction per change
       |
       v
  Repositories             SQL and migrations
       |
       v
  SQLite (sales.db)        foreign keys, checks and triggers as the last defence
```

### Repository layout

```text
sales-manager/
  package.json             npm workspaces
  packages/shared/         money and rate helpers, zod schemas, roles and permissions, types
  packages/server/         db/ (migrations), licence/, auth/, services/, routes/, events/
  packages/web/            the React app
  tools/keygen/            SMKeygen, vendor only, never shipped
  tools/package/           builds the exe; WinSW config; Inno Setup script
  docs/
```

### Data model (main tables)

```text
  users, sessions, devices, approvals, audit_log, settings
  lists: categories, brands, size_scales, colours, reasons
  currencies --< exchange_rates
  payment_methods            accounts --< account_entries (every money in and out; transfers)

  categories, brands --< products --< variants --< stock_movements >-- locations
                            |                     (insert-only; each row names the document that caused it)
                            +-- owner: us, or a consignor (a supplier), with the payout rule

  suppliers --< purchases --< purchase_lines        suppliers --< consignment_receipts --< lines
            --< supplier_returns --< lines                     --< consignor_returns --< lines
            --< supplier_payments --< allocations              --< consignor_entries >-- sale_lines, return_lines
                                                               --< consignor_payouts --< payout lines >-- entries
  customers --< customer_measurements

  sales --< sale_lines >-- variants        (price charged, discount, cost at the time, height and weight)
        --< sale_payments >-- payment_methods
        --< deliveries >-- couriers --< courier_handovers
  customer_returns --< return_lines, refunds          (an exchange links a return to a sale)

  eshops --< sales (an e-shop order is a sale on that e-shop's channel, with its commission)
         --< eshop_listings >-- products (listed or not, and its price there)
         --< eshop_commission_entries (what we owe it: orders, returns, payments)  --< eshop_payments
         (eshop_entries and eshop_settlements hold orders from before 2026-12-06, when e-shops took the money)
  users.preferences (language and appearance, JSON)
  expenses        day_closes --< cash_counts
```

- **Money rows carry their own currency, rate and home amount**, so changing a rate never changes the past.
- **Snapshots.** A sale line keeps the title, size, colour, price, discount, cost and (for a consigned item) the
  payout as they were then. Later changes to products or prices don't change past sales or profit.
- **The ledger is the truth.** `stock_movements` is insert-only, enforced by triggers, and on-hand figures are kept
  equal to it.
- **Dates.** Business dates are local calendar dates. The time each row was made is kept in UTC.

### Key flows

- **Start.** Read the licence, open the database and run any new migrations, then start serving. Each request
  passes: licence valid, device registered, signed in, role allowed, input valid; then the service runs.
- **Saving a sale**, in one transaction: check the stock of every line; write the sale and its lines with their
  cost snapshots; write the stock movements; convert and write the payments and change; the delivery; what we owe
  consignors; and the audit entry. After the commit, the other PC is told.
- **Average cost.** A purchase recalculates the variant's average cost. Anything going out leaves at the current
  average cost.

### Files on the main PC

- Program: `C:\Program Files\SalesManager\`
- Data: `C:\ProgramData\SalesManager\`, which holds `sales.db`, `licence.key`, `images\`, `backups\` and `logs\`,
  and `training\` once the training copy is made (FR-B5). The uninstaller keeps it.

## 16. Reference apps, and what this plan takes from them

| Idea | Seen in | In this plan |
| --- | --- | --- |
| Products with size and colour variants, stock for each | Lightspeed Retail, Shopify POS | required (FR-G2) |
| Exchange in one step | clothing POS systems | required (FR-S15) |
| Consignor agreements, payouts and statements | ConsignCloud, SimpleConsign, Ricochet | required (9.4) |
| Cash-on-delivery tracking per courier | delivery-based shops | required (FR-S12) |
| Commission per product, fixed or %, the most specific rule winning | marketplaces' fee tables | required (FR-E2) |
| Barcode labels and scanning | most retail POS systems | *(Should)* FR-G11 |
| Sell-through %, ageing, markdown suggestions | Lightspeed Retail | *(Should)* FR-R14 |
| Size reports to guide buying | clothing POS systems | *(Should)* FR-R15 |
| Ageing of consigned items | consignment software | *(Should)* FR-N8 |
| Day close with a cash count per currency | most POS systems | *(Should)* FR-C7 |
| Manager approval of discounts, voids and returns | most POS systems | *(Should)* FR-A4, here sent live to the other PC |
| Card fees taken into profit | accounting-aware POS systems | *(Should)* FR-C3 |
| Size advisor from height and weight | online fashion shops' fit finders | *(Should)* FR-K4, using the height and weight already required |
| Consignor web portal, e-shop connections, loyalty points, gift cards, text messages | various | later (section 17) |

## 17. Not in the first version

- Connecting to card terminals: the clerk records which card was used, and the terminal stays separate.
- Connecting to e-shops' systems: their orders are typed in.
- More than one store, use from outside the store, cloud sync, a phone app.
- Purchase orders to suppliers.
- Loyalty points, gift cards, layaway, and text or WhatsApp messages to customers.
- A web portal for consignors.

Any of these can be added later.

## 18. Decisions and defaults

**Answered by the client** on 2026-11-27:

- **Q1 The two PCs.** The main PC is the Admin's PC. The clerk's PC only uses a browser: no data is stored on it,
  and there is no offline mode (section 2).
- **Q2 Node.** It must be below 20, so Node 18.20 is used.
- **Q4 E-shops.** E-shops don't hold our goods; we keep and deliver them. The commission can be different for each
  product, as a fixed amount or a % (section 9.3). *Changed on 2026-12-06:* e-shops don't take the customer's money
  either (see below).
- **Q5 Consignment in.** All four kinds of payout rule are supported (FR-N1).
- **Q7 Tax.** No tax, and no fiscal printer or e-invoices.

**Defaults.** Where the answer wasn't clear, the app follows common practice in retail software. The client can ask
for any of these to change after trying the app.

- **D1 Prices** (Q3, the "offered price"): cost price, selling price and an optional compare-at price, as in
  Shopify and most POS systems (FR-G3). If "offered price" meant the price on the tag before bargaining, the
  compare-at price covers it.
- **D2 What an e-shop's % commission is taken on** (Q4): the goods' price after discounts, without the delivery
  fee. A setting per e-shop adds the delivery fee, as some marketplaces do (FR-E4). The price is the e-shop's own
  when it has one (FR-E8).
- **D3 E-shop commission on returns** (Q4): we no longer owe it for goods that come back, as most marketplaces do.
  An e-shop can be set to keep part of it, and its fixed per-order fee (FR-E5).
- **D4 Prices of consigned goods** (Q5): the store sets the selling price, with an optional minimum agreed with the
  consignor. Clerks may discount within their usual limit, and the payout rule decides who bears the discount
  (FR-N2).
- **D5 Language** (Q6): English, ready for translation (NFR-9). *Changed on 2026-12-06:* English, Simplified
  Chinese and Russian, chosen by each user.
- **D6 Hardware** (Q8): none is needed. A USB barcode scanner, any printer (80 mm receipt or A4) and a webcam are
  used if present. With no printer, receipts are shown on screen or saved as PDF, and labels are left out.
- **D7 Currencies and payment methods** (Q9): the home currency is picked at first run from the standard currency
  list (ISO 4217). The payment methods list starts with Cash, Visa, Mastercard, Bank transfer and E-wallet, and the
  Admin edits it (FR-C3).
- **D8 Deliveries** (Q10): a courier can be the store's own staff or a courier company, and cash on delivery is
  supported (9.2).
- **D9 "Consuming"** (Q11): expenses, with a "Supplies" category for things that get used up, such as bags,
  hangers and tags (section 10).
- **D10 Height and weight** (Q12): once per sale, and a line can name someone else's (FR-K2); in centimetres and
  kilograms.

**Client changes** of 2026-12-06, after trying the app:

- **E-shops are introducers** (replacing part of Q4). E-shops only advertise our goods. The customer pays the store
  directly, in cash or by card, often on delivery to the courier, and the store pays the courier for the delivery.
  Each e-shop is paid a commission per order, which the store pays it later (9.3, FR-E4, FR-E6).
- **Goods on e-shops.** A product is marked as listed on an e-shop, with its own price there; listed goods are still
  sold in the store. Each e-shop's page of goods shows what is listed, what is in the store and what sold through it
  (FR-E8, FR-E9).
- **Purchases in several currencies and methods.** A purchase, or a later payment to the supplier, can be paid from
  several money accounts, each in its own currency (FR-P2, FR-P3).
- **Languages and styles.** Simplified Chinese and Russian as well as English, and a choice of appearance, for each
  user (NFR-9, NFR-11).
- **Navicat 16.** The database can be opened, and changed, in Navicat 16 (FR-B6).
- **Prices typed in another currency** were shown with another currency's symbol (a Hong Kong dollar price as
  "$ 100.00"). Symbols shared by several currencies are now written in full, such as "HK$" (migration 7).
