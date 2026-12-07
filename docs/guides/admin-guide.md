# Sales Manager: the Admin's guide

This guide is for the store's Admin: installing Sales Manager, setting it up, the work only the Admin does, and
keeping the data safe. What the clerk does at the counter is in the [clerk's guide](clerk-guide.md), and the Admin
can do all of that too. The pictures come from the training copy (see [Practising](#practising-the-training-copy)).

## 1. How it works

- Sales Manager runs on **your PC, the main PC**. It keeps all the data there: sales, stock, customers, photos and
  backups. It starts with Windows, before anyone signs in, and restarts itself if it stops.
- The **clerk's PC** only opens Sales Manager in a browser window, over the store network. Nothing is kept on it.
- So **the main PC must be on whenever the store is selling.** The installer sets it never to sleep while plugged
  in, and stops Windows Update from restarting it during opening hours. A UPS (a battery that keeps it running
  through a power cut) is a good idea.

## 2. Installing

### On the main PC

1. Run `SalesManager-Setup-<version>.exe` and allow it to make changes.
2. Choose **The main PC**.
3. Keep port **5180** unless your IT person says otherwise, and type the hours the store opens and closes.
4. Tick **Make the network this PC is on private** only if it is your store's own network and the clerk's PC can't
   reach this PC otherwise. (Windows only lets other PCs in on private networks.) If the two PCs are joined without a
   router (one cable, or a plain switch), tick **The two PCs are joined without a router** instead, and give both PCs
   fixed addresses first (the [offline guide](offline-guide.md), part 4).
5. Click **Install**. It sets up the Sales Manager service, the firewall, the power settings and Windows Update's
   active hours. At the end it shows the address the clerk's PC uses, such as `http://ADMIN-PC:5180`.

The program goes into `C:\Program Files\SalesManager`, and the data into `C:\ProgramData\SalesManager`.

### Activating

The first time Sales Manager opens, it shows the **activation page** with this PC's **machine code**.

1. Click **Copy** and send the machine code to your vendor.
2. The vendor sends back a **licence key**. Paste it into the box (or load the `licence.key` file) and click
   **Activate**.

The key works on this PC only. If Windows is reinstalled or the main PC is replaced, the machine code changes and
the vendor issues a new key; the data isn't affected.

### The first run

On the main PC, type the store's name, choose the **home currency** (the currency of prices, costs and reports),
and create your Admin account. Then sign in.

The home page's **Getting started** list walks you through the rest:

- **Set your Admin PIN** (in **My account**): you type it on the clerk's screen to approve a discount above their
  limit, a void or a late return.
- **Create the clerk's account** (**Settings → Accounts**). They choose their own password at first sign-in.
- **Register the clerk's PC** (see below).

### On the clerk's PC

1. Run the same installer there and choose **The clerk's PC**.
2. Type the main PC's address. **Settings → Devices** on the main PC shows it.
3. Open **Sales Manager** from the desktop, **sign in as the Admin** and give the PC a name, such as "Counter".
   Then sign out: the clerk can now sign in there.

![Devices: the addresses the clerk's PC can use](images/admin-devices.png)

The licence allows a number of **seats**, which are browsers on PCs (2 by default: the main PC and the clerk's PC).
If a browser's data is cleared, it registers again; remove the old one in **Settings → Devices** to free its seat.

Receipts print straight to the PC's default printer, without a print dialog. Set the receipt printer as the default
printer on each PC that prints receipts.

## 3. Every day

Your **home page** is a live dashboard: today's sales, this month against last month, the profit, the last 30 days,
how customers paid, and a **To look at** list: approvals waiting, low stock, deliveries, cash with couriers, what
e-shops and consignors are owed, supplier payments due, old exchange rates, goods unsold for a long time, and
backups that need you.

![The Admin's dashboard](images/admin-dashboard.png)

When the clerk asks for approval, a request appears at the top right (the bell). Approve or refuse it there.

Check the **day close** the clerk made (**Selling → Day close**): a difference in the cash drawer above the limit
needed your approval.

![The day close](images/admin-day-close.png)

## 4. The catalogue

- **Settings → Lists**: categories, brands, sizes, colours and reasons. **Settings → Currencies**: other currencies
  and their daily rates. **Settings → Payment methods** and **Money accounts**: how customers pay, and where the
  money goes.
- **Products**: each product has its sizes and colours. Sales Manager makes every combination as a variant, with its
  own SKU and barcode. Add photos, a cost price (only the Admin sees costs), and the selling price; a price change is
  kept in the product's price history.
- **Stock → Barcode labels** prints labels for products without their own barcode.
- A whole catalogue, with its opening stock, can be imported from a spreadsheet: **Import** on the **Products**
  page.

![The products](images/admin-products.png)

![A product, with its variants](images/admin-product.png)

## 5. Buying and stock

- **Buying → Purchases**: what you bought, on credit or paid in part, with any discount and extra costs such as
  shipping. Stock goes up, and each item's average cost is worked out again. To pay at once, click **Add a payment**
  once for each part: for example some from the cash drawer and the rest from the bank. Each part is paid in its
  account's currency; when that isn't the purchase's, the app works out what it pays off at the day's rates, or you
  type what the supplier agreed.
- **Buying → Supplier payments**: paying suppliers later, from any account. **Pays purchases in** chooses which
  purchases a payment from an account in another currency pays off. The supplier's page shows what you owe, what is
  overdue, and a statement to print or export to Excel.
- **Buying → Returns to suppliers**: goods sent back, against a credit note or a refund.
- **Stock → Stock on hand**, **Damaged goods** (you decide what happens to each: repaired, sold as damaged at a lower
  price, written off, or given back to its consignor) and **Stock counts** (scan everything on the shelves; differences are posted when you confirm).

![Purchases](images/admin-purchases.png)

![Stock on hand](images/admin-stock.png)

Stock is never changed by hand: every change is a document (a purchase, a sale, a return, a count) that can be
seen later. A mistake is put right by reversing the document.

## 6. Consigned goods

Consignors are suppliers whose goods you sell for them.

- **Consignment → Receipts**: the goods they bring, with what they get when each sells (a percentage or a fixed
  amount) and, if you like, a lowest price.
- Each sale adds what you owe the consignor; a return takes it back. **Consignment → Consignors** shows each one's
  account: pay what is owed there, and print or export their statement.
- **Consignment → Given back**: goods returned to the consignor. **Unsold too long** lists goods that have been in
  the store longer than the time you set.

![A consignor's account](images/admin-consignor.png)

## 7. E-shops

E-shops only advertise your goods and pass on orders. The customer pays the store, usually in cash to the courier on
delivery, and you pay each e-shop its commission later.

- **Listing goods**: on a product's page, tick **Listed** for each e-shop that shows it, and type its **Price
  there** if it differs from the store's. Or open **E-shops → Goods on e-shops**, choose the e-shop and click **Add
  goods** to list several at once. Listed goods stay in the store and can still be sold at the counter.
- **Goods on e-shops** also shows, for the month you choose, how many of each item are in the store, how many sold
  through that e-shop and elsewhere, and for how much. Change a price or take an item off from there, and export
  the list to Excel.
- **Orders**: the clerk enters them on the sale screen like a delivery, with the e-shop chosen. Items are priced at
  the e-shop's price.
- **Paying the commission**: **E-shops → Commission owed** shows what you owe each e-shop and for which orders.
  Choose the e-shop, click **Record a payment**, and note any discount the e-shop gives, or bank charges, as written
  off. Goods that come back take their commission off what you owe.

![The goods on an e-shop](images/admin-eshop-goods.png)

![The commission owed to an e-shop](images/admin-eshop.png)

## 8. Money and reports

- **Money → Expenses**: rent, wages, supplies, with a photo of the bill. You can let the clerk pay small expenses
  from the drawer (**Settings → Selling**).
- **Money → Transfers**: cash taken to the bank, currency changed, and money you put in or take out.
- **Money → Balances**: every money account, with its history.
- **Reports**: sales, profit, stock, customers, sizes, sell-through, consignors, e-shops, money, and more. Choose the
  period and the grouping, compare with an earlier period, switch between a table and a chart, and export to Excel
  or CSV, or print.

![Reports](images/admin-reports.png)

![The sales report](images/admin-report-sales.png)

## 9. Backups

Sales Manager backs up the data and the photos **every day** by itself, a minute after the main PC starts and then
each new day. The last 30 daily backups are kept on the main PC. If a backup fails, the dashboard says so.

A backup on the same PC doesn't help if the PC is stolen, broken or burnt. So:

1. Plug a USB drive into the main PC, go to **Settings → Backups**, click **Choose a drive** and choose it.
2. From then on, whenever that drive is plugged in, the newest backup is copied to it, into its
   "SalesManager backups" folder.
3. **Take the drive home.** Bring it in once a week or so: the dashboard reminds you when the last copy is more than
   7 days old.

![Backups](images/admin-backups.png)

**Restoring** puts all the data back as it was when a backup was made. Choose the backup in the list (on the main PC
or on the USB drive), or **Restore from a file**. Sales Manager checks the file first, shows what it holds, and asks
for your password. The current data is saved as a backup before anything changes, and everyone signs in again
afterwards. Anything entered after the backup was made is lost, so restore only when something has gone wrong.

### If the main PC breaks

1. Install Sales Manager on the new PC (**The main PC**).
2. Send its machine code to the vendor and activate the new key.
3. In the first run, the store's details don't matter: they are replaced by the backup.
4. Go to **Settings → Backups**, choose **Restore from a file** and pick the newest backup from the USB drive.
5. Register the clerk's PC again, and on the clerk's PC run the installer to point it at the new address.

## 10. Practising: the training copy

**Settings → Training copy** makes a separate store with four months of example trading, for practice and for
training the clerk. Nothing done there touches the real data. It opens at its own address (the real address with
the next port, such as `http://ADMIN-PC:5181`), with its own Admin and clerk accounts, and a yellow banner on every
page. **Make it again** to start over.

![The training copy](images/admin-training.png)

## 11. Accounts, devices and settings

- **Settings → Accounts**: the people who sign in. An Admin can do everything; a User (the clerk) can't see costs or
  profit, change settings, or approve. Reset a forgotten password here. **Settings → Selling** sets the clerk's
  discount limit, the return period, the receipt and what the clerk may do.
- **Settings → Audit log**: who did what, and when. It keeps no customers' personal details.
- If you forget the Admin password, click **Forgot password?** on the sign-in page and call the vendor with the
  code it shows.
- **My account → Language and appearance**: English, Chinese or Russian, a light or dark theme (or as Windows is
  set), the accent colour, compact spacing, large text and the corners. Each person's choice is kept with their
  account and applies on either PC. Before signing in, the language can be changed under the sign-in box.
- To look at or change the data with Navicat 16, follow the [Navicat guide](navicat-guide.md), and back up first.

![Accounts](images/admin-users.png)

## 12. Updating and removing

- **To update**, run the new installer on the main PC (choose **The main PC** again). The data stays where it is,
  and if the new version changes the database, it saves a backup first.
- **To remove** Sales Manager, use Windows' **Installed apps**. The data in `C:\ProgramData\SalesManager` is kept:
  delete that folder only if you are sure you no longer need it.

## 13. When something is wrong

| What happens | What to do |
| --- | --- |
| Neither PC can open Sales Manager | Restart the main PC. The service starts by itself. If it still doesn't open, look at the logs in `C:\ProgramData\SalesManager\logs` and call the vendor. |
| Only the clerk's PC can't reach it | Check the clerk's PC is on the store network. On the main PC, check the network is private (Windows Settings → Network). The address may have changed if the router gave the main PC a new one: see **Settings → Devices**, and ask whoever looks after the router to give the main PC a fixed address. |
| The activation page appears again | The machine code changed (Windows reinstalled, or the system disk replaced). Send the new code to the vendor. The data is safe. |
| "This device isn't registered" | Sign in there as the Admin and give it a name. If all seats are used, remove an old device in **Settings → Devices**. |
| A backup failed | The dashboard shows why. Usually the disk is full: free some space, then click **Back up now** in **Settings → Backups**. |
