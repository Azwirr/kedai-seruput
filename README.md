# Kedai Seruput – Small Cafe Management System

A web app for the cafe **Kedai Seruput** (Palembang), built from the group's design deck
[`docs/Kedai_Seruput_Web_Design.pptx`](docs/Kedai_Seruput_Web_Design.pptx) ("From flowchart to web mockups").
Colours and fonts follow the deck's theme: deep green, mint, orange, Cambria headings and Calibri text.

## Three separate areas

| Who | Opens | Login | What they can do |
| --- | --- | --- | --- |
| **Customer** | Scans the QR code on their table → `/?table=5` | none | See the menu, order, pay (cash or digital), follow their own order and queue number |
| **Staff** | `/staff` | staff PIN | Order queue (New → Preparing → Ready to serve → complete), confirm payments at the cashier, **add orders by hand** for customers at the counter |
| **Owner** | `/owner` | owner PIN | Store overview (today's sales, live queue, unpaid orders, payment methods, stock alerts), Sales Report, Inventory (menu, prices, stock), printable table QR codes. The owner can also open `/staff`. |

Customer pages never link to the staff or owner pages, and the server refuses staff and owner data
without the right login: a customer gets "please sign in", and staff get "owner only" on owner data.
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
| Staff | Order queue | `/staff/orders` |
| Staff | New order (counter customer) | `/staff/new` |
| Owner | Store overview | `/owner/overview` |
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
| `STAFF_PIN` | `1234` | PIN for the staff page. Use **6 or more digits**; with `MIDTRANS_ENV=production` the app refuses to start with a shorter or demo PIN. |
| `OWNER_PIN` | `9999` | PIN for the owner page. Must differ from the staff PIN. Same 6-digit rule. |
| `SESSION_SECRET` | random at each start | Signs the login cookies and keeps people signed in across restarts. Must be **32 or more characters**, or it is ignored. Make one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. |
| `PAYMENT_PROVIDER` | `simulated` | `midtrans` for real digital payments, `simulated` for the demo |
| `MIDTRANS_SERVER_KEY` | — | Midtrans **server** key (starts with `SB-Mid-server-` in the sandbox). Required for `midtrans`. |
| `MIDTRANS_ENV` | `sandbox` | `sandbox` for testing, `production` for real money |
| `PUBLIC_URL` | address the owner page was opened on | Address printed in the table QR codes, e.g. `https://kedai-seruput.example`. Phones cannot open `localhost`. When it starts with `https:`, login cookies are marked Secure. |
| `PORT` | `3000` | HTTP port |
| `DATA_FILE` | `data/db.json` | Where orders and the menu are stored (JSON file, created on first run) |
| `SIMULATED_PAYMENTS` | on | Set to `off` to hide the demo "Simulate payment" button |
| `TRUST_PROXY` | off | Set to `1` only when a hosting platform or reverse proxy sits in front of the app, so each customer's own address is used for the limits below. Leave it off otherwise. |

## Logins

- The **PIN decides the role**: the staff PIN signs in as staff, the owner PIN as owner.
- Signing in sets a signed, HttpOnly, SameSite=Strict cookie that lasts 12 hours or until *Sign out*. Pages don't store the PIN.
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
src/store.js             JSON file storage (atomic writes) and upgrade of older data files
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

- Storage is a single JSON file: fine for one cafe with one till, not for several branches or heavy traffic.
  It needs a host with a lasting disk (a VPS, Railway or Render with a volume, a PC in the cafe). Serverless hosts
  such as Vercel do not keep files, so orders would be lost there.
- PINs are shared per role, not personal accounts. Serve the app over HTTPS before real use.
- Stock is checked when an order is placed and taken when it is paid, so two unpaid orders can both claim the last item.
- A digital payment that arrives after an order was cancelled is logged, not refunded. Refund it in Midtrans.
- No receipts or tax (PB1) yet.
