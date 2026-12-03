# Order-to-Audit — 8-Minute Demo Script

**Target Duration:** ~7–8 minutes · **Starting State:** Cleanly seeded database (`npm run seed -- --reset`)

---

## 0:00 – 0:45 | Opening Context & Single-DB Architecture
- Open the login screen on desktop (`http://localhost:3000`) and briefly introduce **Kaveri Heritage Foods Pvt. Ltd.**: 50 packets of *Murukku 200 g* on hand, 100 kg flour, 30 L cooking oil, 5 kg spice mix, and 500 pouches.
- Explain that all 5 roles share one PostgreSQL ledger with exact integer arithmetic (`paisa` & `milli-units`).

## 0:45 – 2:00 | Salesman Mobile PWA & Offline Sync (Mobile Viewport `375px`)
1. Log in as **`salesman_a`** (Arjun, Tamil Nadu). Show bottom navigation: *Home, New Order, My Orders, Pending Sync, My Sales*.
2. Toggle **Offline Mode** in the top bar (or DevTools Offline).
3. Tap **New Order** -> pick **Retailer A** -> add **150 packets** of *Murukku 200 g* -> notice instant cached price list (`₹50.00/pkt`, total `₹7,875.00`). Submit -> saved to IndexedDB **Pending Sync**.
4. Toggle back **Online** -> watch auto-sync push the order idempotently to the server with status `Submitted`.
5. Briefly switch to **`salesman_b`** (Karthik, Karnataka) -> note he sees only Karnataka distributors; submit **Distributor B** order for **6 cartons (120 packets)**.

## 2:00 – 3:15 | Factory Admin: Purchase & Shortage Detection
1. Log in as **`admin`** (Meenakshi).
2. In **Purchases**, record `60 kg` Flour @ `₹45.00/kg` from *Kongu Agro Flour Mills* (`₹2,700.00`).
3. Open **Orders -> New / Held**: show Retailer A (`150 pkts`) and Distributor B (`120 pkts`) both flagged red against the `50 pkts` available stock.
4. Click **Edit Qty/Price** on a sample or inspect how Admin edits remain visible to the salesman as *old vs. new*, and **Reject** enforces a mandatory reason.

## 3:15 – 5:00 | Production Supervisor: BOM Plan, Variances & Overheads
1. Log in as **`production`** (Senthil).
2. Open **Production Plan**: show pending demand (`270 pkts`) vs. `50 pkts` available -> `2` batches needed, checking raw material & pouch availability.
3. Open **Production Runs** -> Start **1 batch** of *Murukku 200 g* (`40 kg` flour, `10 L` oil, `1.2 kg` spice).
4. Record **Extra Issue** of `0.5 L` cooking oil -> note immediate `+5%` consumption variance flag (exceeding 3% tolerance).
5. Record **Output**: `188` good packets, `6` damaged pouches, `9` cartons (`8` loose packets). Enter variance reason.
6. Enter **Overheads**: `₹1,200` labour + `₹600` gas/power. Show **Wastage & Variance** tab breaking down wastage in `₹`.

## 5:00 – 6:30 | Admin: Close Run, GST Invoicing, Split Backorder & Payment
1. Back in **`admin` -> Production Review**, click **Close Run**: final cost per packet locks at **`₹31.14`** (`(₹3,435 + ₹620 + ₹1,800) / 188`).
2. Approve **Retailer A (150 pkts)** -> available drops `238 -> 88`. Create **GST Invoice** (`₹7,500 + ₹187.50 CGST + ₹187.50 SGST = ₹7,875.00`), download **PDF**, then **Dispatch** with vehicle `TN-45-AK-4821` -> FG on-hand drops to `88 pkts`.
3. On **Distributor B (120 pkts)**: click **Approve Avail + Backorder** -> approves `88 pkts` and auto-creates a linked `BO-...` order for `32 pkts`; invoice the `88 pkts` to show **IGST (5%)** for Karnataka.
4. In **Payments**, record `₹4,000.00` via UPI from Retailer A -> outstanding updates to **`₹3,875.00`**.

## 6:30 – 8:00 | Accountant Audit Checks, Owner Margins & 500 g Pack Demo
1. Log in as **`accountant`** (Lakshmi, Read-Only):
   - Open **GST (GSTR-1 / 3B)** & **Check This Month** -> all 4 automated checks (Ledger, GST vs. Register, Receivables, Invoice Sequence Gaps) pass green.
   - Open **Audit Trail** & **Export Centre** -> highlight one-click **Monthly Audit ZIP**, **Tally XML**, and **Excel** exports.
2. Log in as **`owner`** (Raghavan, View-Only): show **Margins** (`₹31.14` cost vs. `₹50.00` selling price, clearly labelled as an estimate) and **Receivables Ageing**.
3. Bonus Q&A tip: In **`admin` -> Masters**, demonstrate adding a **Murukku 500 g** pack (`500 g`, `10 pkts/carton`, `₹120/pkt`) linked to the existing `BOM-MURUKKU-01` recipe -> immediately appears in Production Plan at `80 pkts/batch`.
