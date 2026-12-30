# Kedai Seruput – Small Cafe Management System

A web app for the cafe **Kedai Seruput** (Palembang), built from the group's design deck
[`docs/Kedai_Seruput_Web_Design.pptx`](docs/Kedai_Seruput_Web_Design.pptx) ("From flowchart to web mockups").
Colours and fonts follow the deck's theme: deep green, mint, orange, Cambria headings and Calibri text.

## Three separate areas

| Who | Opens | Login | What they can do |
| --- | --- | --- | --- |
| **Customer** | Scans the QR code on their table → `/?table=5` | none | See the menu, order, pay (cash or digital), follow their own order and queue number |
| **Cashier** | `/staff` or `/cashier` | cashier PIN | Confirm payments and add orders by hand for customers at the counter |
| **Kitchen** | `/kitchen` | kitchen PIN | See only paid/confirmed orders and move them from New → Preparing → Ready → Served |
| **Owner** | `/owner` | owner PIN | Store overview (today's sales, live queue, unpaid orders, payment methods, stock alerts), **Order dashboard** (the staff order queue, read-only, live), Sales Report, Inventory (menu, prices, stock), printable table QR codes |

Customer pages never link to the staff or owner pages, and the server refuses staff and owner data
without the right login: a customer gets "please sign in", staff get "owner only" on owner data, and the owner
gets "staff only" on the staff page. Each role has its own page; the owner watches orders on the Order dashboard.
`/queue` is a public screen for the cafe showing order numbers only.

## How an order flows (the deck's system flowchart)

1. The **customer scans the QR code** on their table, which opens the menu with the table number filled in.
   *Or* a staff member enters the order at the counter (**New order** on the staff page).
2. The order gets a **queue number** (`#A012`) right away and appears in the staff **Order queue** under *New*.
3. Staff move it to *Preparing*, then *Ready to serve*.
4. **Cash or digital?** Cash is confirmed by staff. Digital payments (QRIS, DANA, GoPay, mobile banking) go through Midtrans and are confirmed automatically.
5. Once paid, the **transaction is recorded**, the **stock is updated**, and it counts in the **sales report**. Staff then complete the order.

## Pages

| Area | Page | Address |
| --- | --- | --- |
| Customer (phone) | Menu | `/` or `/?table=5` |
| Customer (phone) | Cart & checkout | `/cart` |
| Customer (phone) | Payment & order status | `/order?id=…` |
| Cafe screen | Queue board | `/queue` |
| Cashier | Payments and counter orders | `/staff/orders` or `/cashier/orders` |
| Cashier | New order (counter customer) | `/staff/new` or `/cashier/new` |
| Kitchen | Confirmed order queue | `/kitchen/orders` |
| Owner | Store overview | `/owner/overview` |
| Owner | Order dashboard (read-only queue) | `/owner/orders` |
| Owner | Sales report | `/owner/sales` |
| Owner | Inventory & products | `/owner/inventory` |
| Owner | Table QR codes | `/owner/tables` |

The old `/admin` address now goes to `/staff`.

## Run it

Requires Node.js 22.9 or newer.

```bash
npm install
npm start
```

Then open http://localhost:3000/?table=5 (customer), http://localhost:3000/staff (staff PIN `1234`)
and http://localhost:3000/owner (owner PIN `9999`), unless you set your own PINs.
Run the tests with `npm test`. The tests never call Midtrans; they use a stubbed `fetch`.

## Settings (environment variables)

Copy `.env.example` to `.env` and fill it in. `npm start` reads `.env`, which is git-ignored.

| Variable | Default | Purpose |
| --- | --- | --- |
| `CASHIER_PIN` | `123456` | PIN for the cashier page. `STAFF_PIN` remains a backwards-compatible alias. Use **6 or more digits**. |
| `KITCHEN_PIN` | `654321` | PIN for the kitchen page. Must differ from cashier and owner PINs. Use **6 or more digits**. |
| `OWNER_PIN` | `9999` | PIN for the owner page. Must differ from the staff PIN. Same 6-digit rule. |
| `SESSION_SECRET` | random at each start | Signs login cookies. Required on Vercel so all server instances share the same secret; use **32 or more characters**. Make one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. |
| `PAYMENT_PROVIDER` | `simulated` | `midtrans` for real digital payments, `simulated` for the demo |
| `MIDTRANS_SERVER_KEY` | — | Midtrans **server** key (starts with `SB-Mid-server-` in the sandbox). Required for `midtrans`. |
| `MIDTRANS_ENV` | `sandbox` | `sandbox` for testing, `production` for real money |
| `PUBLIC_URL` | address the owner page was opened on | Address printed in the table QR codes, e.g. `https://kedai-seruput.example`. Phones cannot open `localhost`. When it starts with `https:`, login cookies are marked Secure. |
| `PORT` | `3000` | HTTP port |
| `MONGODB_URI` | not set | MongoDB connection string. When set, orders and the menu are kept in MongoDB instead of a file. **Required on Vercel.** |
| `MONGODB_DB` | `kedai_seruput` | Database name inside MongoDB. Use another name (e.g. `kedai_seruput_dev`) to test without touching the live data. |
| `DATA_FILE` | `data/db.json` | Without `MONGODB_URI`: the JSON file where orders and the menu are stored (created on first run) |
| `SIMULATED_PAYMENTS` | on | Set to `off` to hide the demo "Simulate payment" button |
| `TRUST_PROXY` | off | Set to `1` only when a hosting platform or reverse proxy sits in front of the app, so each customer's own address is used for the limits below. Leave it off otherwise. |

## Logins

- The **PIN decides the role**: cashier, kitchen and owner each have a separate PIN.
- Signing in sets a signed, HttpOnly, SameSite=Strict cookie. Cashier, kitchen and owner sessions last up to 1 month and renew while the page is actively used; pages don't store the PIN.
- **Changing either PIN signs everyone out.** Do this if a PIN leaks or a staff member leaves.
- After **5 wrong PINs** from one address, logins from it are refused for 5 minutes. After **30 wrong PINs from anywhere** in 15 minutes, all PIN sign-ins pause for 15 minutes (people already signed in keep working).
- PINs are shared by everyone in a role (no personal accounts). Use HTTPS before real use.

## Security

- Every staff and owner API checks the signed-in role on the server; customer pages never link to them.
- Pages may only run scripts from this server (Content-Security-Policy), cannot be framed, and send HSTS when `PUBLIC_URL` is HTTPS.
- Changes (POST/PATCH/DELETE) from another website are refused, and request bodies must be JSON.
- Prices always come from the menu on the server, never from the phone.
- Abuse limits without login: 30 orders per address per 10 minutes, and 10 digital payment attempts per order per 10 minutes (each one creates a Midtrans charge).
- Midtrans notifications must carry a valid signature, and the payment status and amount are then read back from Midtrans itself before an order is marked paid (the signature does not cover the status).
- The Midtrans server key is only sent to `*.midtrans.com`; payment links must be HTTPS (or the GoPay app).
- `.env` and `data/` are git-ignored: never commit keys, PINs or the order file.

## Orders at the counter (staff → New order)

Tap items, choose dine in (with table) or take away, an optional name and notes, then how the customer pays:

- **Cash, paid now:** the order is created already paid.
- **Pay later at the cashier:** unpaid; confirm it later in the queue (*Confirm payment*).
- **QRIS, show QR to the customer:** the QR code appears on the staff screen; it turns *Paid* by itself once the customer pays.

The order joins the same queue as table orders and is tagged **Counter** (table orders are tagged **Table QR**).

## Payments

Digital payment goes through Midtrans (`src/midtrans.js`), or through the demo provider when `PAYMENT_PROVIDER=simulated`:

| Customer chooses | Midtrans API | What the customer sees |
| --- | --- | --- |
| QRIS | Core API `qris` | QR code (any QRIS app works: GoPay, OVO, ShopeePay, DANA, LinkAja, banks) |
| DANA | Snap, `enabled_payments: ["dana"]` | Button to Midtrans' payment page, which goes to DANA |
| GoPay | Core API `gopay` | QR code, or an "Open the GoPay app" button on a phone |
| Mobile banking, BCA / BRI / BNI | Core API `bank_transfer` | Virtual account number |
| Mobile banking, Mandiri | Core API `echannel` (Bill Payment) | Company code (70012) and bill key |

- Order pages check Midtrans' **Get Status** API every few seconds, so payments are picked up even without a public address.
- In production, set the Midtrans payment notification URL to `https://<your-domain>/api/payments/midtrans/notification`. Each notification's SHA512 signature is checked, and the amount must match the order.
- If a customer switches payment method after scanning, a payment on the earlier charge still counts.
- If a digital payment expires or is refused, the order stays and the customer can choose again (or pay cash).
- Midtrans key permissions this app needs: Core API **Write**, Snap Checkout **Write** (for DANA); everything else **None**.

## Stock and sales

- Each menu item has a stock level. **Paying** for an order takes its items off the stock.
- At 10 or fewer an item shows *Low stock* (also on the owner overview). At 0 it is *Out of stock* and shows as sold out.
- The Sales Report shows today, this week (Monday to Sunday) or this month from paid orders, in Jakarta time.

## Hosting on Vercel with MongoDB

Vercel does not keep files between requests, so the live site keeps its data in MongoDB.

1. **Create the database.** In the Vercel dashboard open your project, then *Storage*, then *MongoDB Atlas*, and
   follow the steps (the free M0 cluster is enough). Vercel adds `MONGODB_URI` to the project for you.
   You can also create a free cluster on mongodb.com yourself: then add `MONGODB_URI` under
   *Settings, Environment Variables*, and in Atlas allow access from anywhere (0.0.0.0/0), because Vercel's
   addresses change.
2. **Add the other settings** in *Settings, Environment Variables*: `STAFF_PIN`, `OWNER_PIN` (6+ digits),
   `SESSION_SECRET` (32+ characters), `PAYMENT_PROVIDER`, `MIDTRANS_SERVER_KEY`, `MIDTRANS_ENV`,
   `PUBLIC_URL` (your site's address) and `TRUST_PROXY=1`.
3. **Redeploy** (Deployments, the latest one, *Redeploy*). On the first request the app fills an empty database
   with the sample menu; edit it on the owner's Inventory page.
4. In the Midtrans dashboard, set the payment notification URL to
   `https://<your-site>/api/payments/midtrans/notification`.

**If every change fails on the live site** — "Something went wrong" when saving the menu or stock, or
orders cannot be placed or paid — the deployment is probably running without `MONGODB_URI`. Vercel's
filesystem is read-only, so the JSON file store cannot save anything. Add `MONGODB_URI` (and
`MONGODB_DB`) in *Settings, Environment Variables* and redeploy. The message "The cafe database is not
connected" in the page means the same thing.

To use the same cluster from this computer, run `npm run db:connect`: it asks for the database user and
password (hidden), checks the connection and writes `MONGODB_URI` into `.env`, with `MONGODB_DB=kedai_seruput_dev`
so local testing never touches the live data. Copy that `MONGODB_URI` line into Vercel.

The app stores the menu, the orders and the day's queue counter in three collections (`menu`, `orders`,
`meta`). Every change runs in a MongoDB transaction, so two customers ordering at the same moment always get
different queue numbers. To run the MongoDB tests against a database of your own (they create and delete a
throwaway database): `MONGODB_TEST_URI=<connection string> npm test`.

## Menu photos

Each menu card shows a drawn illustration until you add a photo. Put the photo in `public/img/menu/`, named
after the item's id, for example `public/img/menu/americano.jpg`. The sample menu's ids are in `src/menu.js`
(e.g. `kopi-tubruk`); items the owner adds get their name in lowercase with dashes (Es Kopi Pandan → `es-kopi-pandan`). JPG, PNG and WebP work; square-ish photos (5:4) look best. No restart needed.

## Project layout

```
server.js                entry point: PINs, payment provider and settings from the environment
src/app.js               HTTP server: pages, security headers, login checks, dispatch to the routes below
src/routes/customer.js   customer API (no login): menu, place order, own order, payment, queue, Midtrans webhook
src/routes/staff.js      staff API: order queue, kitchen status, confirm payment, counter orders
src/routes/owner.js      owner API: overview, sales, inventory, table QR codes
src/routes/session.js    sign in / sign out
src/auth.js              PIN check, signed session cookies, wrong-PIN lockout
src/rate-limit.js        attempt counter for the order and payment limits
src/order-service.js     order views, starting payments, payment status checks (shared by the routes)
src/orders.js            order rules: queue numbers, kitchen status, payment choice, paying
src/overview.js          the owner's store overview
src/inventory.js         menu items, stock levels, stock taken by a paid order
src/sales.js             sales report by period
src/tables.js            table QR codes
src/midtrans.js          Midtrans client: Core API, Snap, Get Status, signature check
src/payment.js           digital payment methods, banks, and the demo provider
src/store.js             the store interface and the JSON file store (atomic writes, upgrade of older files)
src/mongo-store.js       the MongoDB store (Vercel): collections, transactions, first-run sample menu
src/scope.js             which orders each request loads, and what an update changed (shared by both stores)
src/menu.js              sample menu (placeholder prices and stock)
public/index.html, cart.html, order.html   customer pages  → public/js/customer/
public/queue.html                          cafe screen     → public/js/display/
public/staff.html                          staff page      → public/js/staff/
public/owner.html                          owner page      → public/js/owner/
public/js/login.js, common.js              shared sign-in screen and helpers
docs/                    the design deck this app follows
test/                    order, inventory, sales, login, Midtrans (stubbed) and HTTP API tests
```

## Limits of this MVP

- Without MongoDB the data is a single JSON file: fine for one cafe on one machine with a lasting disk, but not on
  Vercel or other serverless hosts, which do not keep files. Set `MONGODB_URI` there.
- PINs are shared per role, not personal accounts. Serve the app over HTTPS before real use.
- Stock is checked when an order is placed and taken when it is paid, so two unpaid orders can both claim the last item.
- A digital payment that arrives after an order was cancelled is logged, not refunded. Refund it in Midtrans.
- No receipts or tax (PB1) yet.
