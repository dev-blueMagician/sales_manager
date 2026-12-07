# Glossary

The trade terms used in [REQUIREMENTS.md](REQUIREMENTS.md) and in the app, in plain words.

## The words in the request, and the terms used instead

| In the request | Term used | Why |
| --- | --- | --- |
| Consignment Sales (contract with e-shops, fee 5–10%) | **E-shop sales** (marketplace sales) | The e-shop advertises the store's goods and passes on orders, but never holds the goods or the money. In consignment the goods are handed over to the seller, so this isn't consignment: the e-shop is an **introducer** paid a commission. |
| Sales on behalf of others | **Consignment in** | The store is the *consignee*: it sells someone else's goods and pays them after the sale. This is how consignment shops work; in the UK it is also called "sale or return". |
| Provider | **Supplier**; for consignment in, **consignor** | "Supplier" is the usual word. |
| Kind | **Category** | |
| Deliverer | **Courier** | The person or company that delivers to customers. |
| Getting the goods returned | **Customer return**, ending in a refund or an exchange | |
| Returning the goods to the provider | **Return to supplier** (RTV, "return to vendor") | |
| Damaged products | **Damaged goods**, and **write-off** when they are taken out of stock as a loss | |
| Offered price | **Cost price** (default D1) | What the store pays the supplier. If it meant the price on the tag before bargaining, see **compare-at price**. |
| Sales price | **Selling price**, or retail price | What the customer pays. |
| Benefit | **Profit**: gross profit and net profit | |
| Consuming | **Expenses** (default D9) | Rent, wages, electricity, supplies such as bags and hangers, and so on. |
| Asset statistics | **Assets report** | |
| Inventory transaction information | **Stock movements** | |
| Goods management | **Products** | |
| Buying on credit | **Buying on credit**; what the store owes is **accounts payable** | |
| Machine number | **Machine code** | |
| E-shops "don't take the goods price" | E-shops **don't collect the customer's payment** | The customer pays the store; the store pays the e-shop its commission. |
| Registered on an e-shop | **Listed** on an e-shop | |
| Cache | **Cash** | |
| Navicate | **Navicat** | The database tool (Navicat 16). |
| UI style | **Appearance**: theme, accent colour, spacing, text size, corners | |
| Multi-language | **Languages**: English, Simplified Chinese, Russian | |

## Ways of selling

- **Direct sale**: the store sells its own goods straight to the customer, in the store or by delivery.
- **Channel**: where a sale happens: the store, delivery, or a particular e-shop.
- **Consignment**: goods are handed to someone else to sell, but stay the property of their owner until they are
  sold. The owner is the **consignor**; the one who sells them is the **consignee**.
- **E-shop sale** (marketplace sale): an order an e-shop passes on for the store's goods. The store keeps the goods
  and delivers them, the customer pays the store, and the store owes the e-shop a commission. (If an e-shop held the
  store's goods and sold them from its own stock, that would be *consignment out*. This store doesn't do that.)
- **Introducer**: someone who brings a customer and is paid a commission for it, without selling anything
  themselves. Here, the e-shops.
- **Listing**: a product shown for sale on an e-shop. A listed product can have its own **e-shop price**, different
  from the store price; it is still sold in the store as well.
- **Consignment in**: the store is the consignee. A consignor leaves goods at the store; the store sells them and pays
  the consignor after each sale. Unsold goods go back.
- **Marketplace**: a website where many sellers list their goods. Treated here like an e-shop.
- **Commission**: what the store pays an e-shop for an order it brought, as a % of the price or a fixed amount per
  item, sometimes with a fee per order. Example: an e-shop passes on an order for a dress at 1,000 at 8%; the customer
  pays the store 1,000, and the store owes the e-shop 80.
- **Commission rule**: which commission applies to an item. The most specific one wins: the product's own rule on
  that e-shop, then its category's, then the e-shop's default.
- **Payout**: the money paid to a consignor for their items that were sold.
- **Payout rule**: how a payout is worked out for each item. It says either what the consignor gets or what the store
  keeps, as a fixed amount or a %. Example, an item sold for 500:
  - "consignor gets a fixed 300": the consignor gets 300
  - "consignor gets 80%": the consignor gets 400
  - "store keeps a fixed 150": the consignor gets 350
  - "store keeps 20%": the consignor gets 400.
- **Split**: a % payout rule written as two numbers, such as 60/40: one side gets 60% and the other 40%. The
  agreement says which side is which.
- **Minimum price**: the lowest price a consignor agrees their item may be sold for.
- **Commission payment**: the store paying an e-shop the commission it owes for a period's orders. (Before
  2026-12-06 e-shops took the customer's money, and a **settlement** was the e-shop paying the store.)
- **Statement**: a list of everything between the store and one supplier, e-shop or consignor over a period, with
  the balance after each entry.
- **Ageing** (of consigned items): how long they have been in the store unsold.

## At the counter

- **Sale**: one transaction with a customer: lines, discounts, payments. It has a number and a receipt.
- **Walk-in customer**: a customer whose name isn't recorded. Height and weight are still typed.
- **Split payment** (split tender): one sale paid in several parts, for example part in cash and part by card, or in
  two currencies.
- **Change**: money given back when the customer pays more than the total in cash.
- **Discount**: a reduction on a line or a whole sale, as a % or an amount.
- **Markdown**: a lowered selling price, for example for a seasonal sale.
- **Compare-at price**: an optional higher "was" price, shown struck through next to the selling price to show a
  reduction.
- **Refund**: money paid back to a customer for a return.
- **Exchange**: a return and a new sale together, for example swapping size M for size L. Only the difference is
  paid or refunded.
- **Store credit**: a refund kept on the customer's account, to spend later.
- **Return period**: how many days after a sale a customer may return goods.
- **Void**: cancelling a sale entered by mistake, on the same day. It stays on record, marked void.
- **Cash on delivery (COD)**: the courier collects the money when delivering, and hands it to the store later.
- **Handover**: the courier giving the store the COD cash they collected.
- **Day close** (also called a Z report): at the end of the day, counting the cash in each currency and comparing it
  with what the app expects.
- **Approval**: the Admin allowing something a User may not do alone, such as a big discount.

## Products and stock

- **Product** (style): one design, such as "Linen shirt, model 204". It has a title, category, brand, prices and
  photos.
- **Variant**: one size and colour of a product, such as "Linen shirt 204, M, white". Stock is counted per variant.
- **Size scale**: the set of sizes a product comes in: XS–3XL, 34–56, children's ages, shoes, or one size.
- **SKU** (stock keeping unit): the code of one variant.
- **Barcode** / **EAN-13**: the striped code on the label that a scanner reads. EAN-13 is the common 13-digit kind;
  codes starting 200–299 are reserved for use inside one store.
- **Stock** (inventory): the goods the store holds.
- **On hand**: how many of a variant are in stock now.
- **Location**: where stock is: the store, or the Damaged shelf.
- **Stock movement**: one change in stock: a purchase, a sale, a return, a transfer and so on.
- **Stock ledger**: the full list of stock movements. It can't be edited; mistakes are corrected by an opposite
  entry.
- **Transfer**: moving stock from one location to another, for example from the Damaged shelf back to the store
  after a repair.
- **Stock count** (stocktake): counting what is really there and recording the differences.
- **Shrinkage**: stock that has gone missing (theft, loss, mistakes), found by a stock count.
- **Write-off**: taking stock out as a loss, for example a damaged item that can't be sold.
- **Weighted average cost**: the cost of an item, averaged over every purchase still in stock. Example: 10 shirts
  bought at 100 and 10 more at 120 make an average of 110.
- **Reorder level**: when stock falls to this number, the item is listed as low stock.
- **Sell-through rate**: how much of what was received has sold. Example: 50 received, 35 sold: 70%.
- **Slow mover** / **dead stock**: items that sell slowly, or haven't sold for a long time (90 days by default).
- **Size curve**: how sales spread over sizes, for example S 15%, M 35%, L 30%, XL 20%. It shows how many of each size
  to buy.
- **Size advisor**: suggests sizes from the height and weight of earlier customers who kept what they bought.

## Money

- **Home currency**: the store's main currency. Prices, costs and reports are in it.
- **Exchange rate**: how much one unit of another currency is worth in the home currency on a date.
- **Minor unit**: the smallest unit of a currency, such as a cent. The app keeps money as whole minor units, so it is
  exact.
- **Payment method**: how a customer pays: cash, a particular card, bank transfer, e-wallet.
- **Merchant fee**: the % the card company or bank takes from each card payment.
- **Money account**: where money is: the cash drawer (one per currency), a card or bank account, an e-wallet.
- **Accounts payable**: money the store owes: to suppliers for goods bought on credit, to consignors for their goods
  that were sold, and to e-shops for their commission.
- **Accounts receivable**: money owed to the store: the COD cash couriers still hold.
- **Payment terms**: how many days the store has to pay a supplier, such as 30 days.
- **Due date**: the day a payment must be made: the invoice date plus the payment terms.
- **Allocation**: which purchases a payment pays off.
- **Pays off**: for a payment in another currency than the purchases, the amount of the purchases' currency it
  settles, worked out at the day's rates or as agreed with the supplier.
- **Credit note**: a document that reduces what the store owes a supplier, for example after a return.
- **Owner's money**: money the owner puts into or takes out of the business. It isn't an expense.

## Results

- **Gross sales**: the total of all sales before discounts and returns.
- **Net sales**: gross sales less discounts and returns.
- **Cost of goods sold (COGS)**: what the goods that were sold cost the store. For consigned goods, it is what the
  consignor gets.
- **Gross profit**: net sales less the cost of goods sold, commissions, card fees and delivery costs.
- **Net profit**: gross profit less expenses and stock losses.
- **Margin**: profit as a % of the selling price. Example: cost 60, price 100: margin 40%.
- **Markup**: profit as a % of the cost. Example: cost 60, price 100: markup 66.7%.
- **Average sale** (average basket): net sales divided by the number of sales.
- **Return rate**: returned items as a % of items sold.
- **Assets**: what the store has: cash, bank balances, stock at cost, and money owed to it.
- **Liabilities**: what the store owes: to suppliers, consignors and e-shops.
- **Net assets**: assets less liabilities.

## People, licence and system

- **Admin**: the store manager, who can do everything.
- **User**: the sales clerk, who enters the day's transactions.
- **Customer**: a person who buys. A profile is optional, but height and weight are recorded on every sale.
- **Supplier**: a business the store buys goods from. **Consignor**: a supplier whose goods the store sells for them.
- **E-shop**: an online shop or marketplace that advertises the store's goods and passes on orders, for a
  commission. It doesn't hold the goods or take the money; the store delivers them and the customer pays the store.
- **Courier**: a person or company that delivers goods to customers.
- **Vendor**: whoever sells and licenses the app (you), and runs SMKeygen.
- **Machine code**: a code worked out from the main PC's Windows and system disk, which identifies that PC.
- **Licence key**: a code from the vendor that unlocks the app on one machine code.
- **Activation**: entering the licence key on a new PC.
- **Seat**: one device allowed to use the app at the same time. The key says how many.
- **Device**: a browser on a PC that has been registered to use the app.
- **SMKeygen**: the vendor's tool that makes licence keys and password reset codes. It is never given to the store.
- **Main PC**: the Admin's PC, which runs the server and holds all the data. **Clerk's PC**: uses only a browser;
  nothing is stored on it.
- **HTTPS** and **certificate**: an encrypted connection between the browser and the main PC. The certificate proves
  to the clerk's browser that it is talking to the main PC.
- **LAN** (local area network): the store's own network of cables or Wi-Fi, not the internet.
- **Windows service**: a program that runs in the background from when Windows starts, even before anyone signs in.
- **Audit log**: the record of who did what, and when.
- **Backup / restore**: a copy of all the data, and putting that copy back.
- **3-2-1 rule**: the usual advice for backups: three copies of the data, on two kinds of storage, with one kept
  somewhere else.
- **Theme**: the screen's colours: light, dark, or following Windows. **Accent colour**: the colour of buttons,
  links and the selected menu item.
- **Navicat**: a program for looking at and changing databases directly, outside the app.
