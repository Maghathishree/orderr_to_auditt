# Order-to-Audit — Food Factory Operations, GST Billing & Audit System

**Order-to-Audit** is a multi-role operations, BOM production, GST invoicing, and monthly audit platform built for **Kaveri Heritage Foods Pvt. Ltd.** (Tiruchirappalli, Tamil Nadu). It connects mobile field salesmen, factory administration, the production floor, the accountant/auditor, and the owner onto a single MongoDB Atlas database.

---

## Stack Note (Prompt vs. Runtime Environment)

- The problem statement PDF allows the developer to choose the stack (`web, mobile (native or PWA)...`).
- The original prompt suggested Django 5.2 + Docker Compose, while this environment runs **Node.js, Express, React 19, Vite, Tailwind CSS, TypeScript, and MongoDB Atlas** (via the official `mongodb` Node.js driver).
- Following the PDF as the source of truth, the entire application is implemented with **MongoDB Atlas** (using multi-document ACID transactions), **server-enforced RBAC**, **exact integer arithmetic** (safe-integer paisa & milli-units), and an **installable React PWA** with IndexedDB offline order queueing for salesmen.

---

## Setup & Running Locally

1. **Environment variables** (`.env` / runtime secrets):
   - `MONGODB_URI` (MongoDB Atlas connection string, e.g. `mongodb+srv://...`)
   - `MONGODB_DB_NAME` (optional database name, defaults to `manufacture_os`)
   - `SESSION_SECRET` (optional HMAC secret for staff login tokens; ephemeral 256-bit fallback if unset)
2. **Install dependencies**:
   ```bash
   npm install
   ```
3. **Seed benchmark data**:
   ```bash
   npm run seed
   ```
   To reset back to the clean Section 5 opening balances:
   ```bash
   npm run seed -- --reset
   ```
4. **Start the application (port 3000)**:
   ```bash
   npm run dev
   ```
5. **Run automated unit & MongoDB integration tests**:
   ```bash
   npm test
   ```

---

## Demo Logins (All 5 Roles)

All demo accounts use password **`demo1234`** (plus a one-tap quick demo switcher on the login screen):

| Role | Username | Scope |
| :--- | :--- | :--- |
| **Salesman A** | `salesman_a` | Tamil Nadu customers (`Retailer A`, `Anandha Super Market`), mobile PWA & offline sync |
| **Salesman B** | `salesman_b` | Karnataka customers (`Distributor B`, `Cauvery Wholesale Mart`), territory-isolated |
| **Factory Admin** | `admin` | Approvals, reservations, backorders, GST invoices, dispatch, payments, masters, run closure |
| **Production Supervisor** | `production` | Material receipts, production plan, run start/issue/extra/return, output, overheads, wastage |
| **Accountant / Auditor** | `accountant` | Strictly read-only reports, GSTR-1 / GSTR-3B, Check This Month, Audit Trail, Export Centre |
| **Owner** | `owner` | View-only business KPIs, sales trends, margins (estimated), receivables ageing |

---

## Implemented Features vs. Problem Statement Section 6 Tiers

### Tier 1 — Must-Have Core (Implemented & Tested)
- Server-verified authentication, profile modal, password change, and strict server-side RBAC across all 5 roles.
- Mobile-first **Salesman PWA** (`375px` touch UI, bottom navigation, carton/packet unit switcher, repeat order, offline IndexedDB queue, `clientOrderId` idempotent retry sync).
- **Append-only `stock_ledger`** (`SUM(qty_delta_milli)` & `SUM(value_delta_paisa)`) with `SELECT ... FOR UPDATE` row locking to block negative stock and concurrent overselling.
- **Orders -> Reserve -> GST Invoice -> Dispatch -> Payment -> Reversal -> Credit Note** workflow with intra-state (`CGST + SGST`) vs. inter-state (`IGST`) place-of-supply calculation, sequential FY invoice numbers, and order edit diffs (`original` vs. `approved` values visible to salesman).
- **BOM Production Runs** separating recipes (`BOM-MURUKKU-01`) from pack sizes (`200 g`, `500 g`), supporting planned issue, extra issue, unused return, damaged pouches, loose packets + full cartons, >3% variance flags + reasons, and overhead entry.
- **Optimistic concurrency control (`version`)** returning `409 Conflict` when stale records are edited concurrently, plus entity timelines and immutable `audit_logs`.

### Tier 2 — Strong Polish (Implemented & Tested)
- **Split partial approvals & linked backorders** (`BO-...`) synced into the **Production Plan**.
- **Accountant Check This Month** verifying ledger integrity, GST vs. sales register reconciliation, customer dues vs. posted receipts, and FY invoice number sequence gaps.
- **Exports**: Client-generated GST Invoice PDFs, CSV, multi-sheet Excel (`.xlsx`), one-click Monthly Audit ZIP bundle, and Tally Sales Voucher XML (`/api/reports/tally-xml`).
- **Live 12-second background polling** updating dashboards and badges without overwriting active forms.

### Tier 3 — Nice-to-Have / Documented Gaps
- **Real WhatsApp Business API / SMTP email delivery**: Currently generates pre-filled `wa.me` and `mailto:` share links rather than sending via an external paid gateway.
- **Batch/Expiry FEFO auto-picker**: Ledger stores `batchNo` and `expiryDate` per movement; FIFO/FEFO auto-lot splitting on dispatch is not enforced automatically.
- **Django / Docker Compose stack**: Adapted to Node.js + Express + React + Cloud SQL PostgreSQL due to sandbox constraints.

---

## Section 5 Benchmark Verification (Expected vs. Actual from `npm test`)

| Check | Expected (PDF Section 5) | Verified Output |
| :--- | :--- | :--- |
| Opening FG Stock | 50 packets Murukku 200 g | `50` packets |
| Flour Purchase (60 kg @ ₹45/kg) | ₹2,700.00 | `270000` paisa (`₹2,700.00`) |
| Flour Closing (after 40 kg issue) | 120 kg | `120` kg |
| Cooking Oil Closing (after 10 L + 0.5 L extra) | 19.5 L (+5% variance flagged) | `19.5` L, `+5%` flagged |
| 200 g Pouches Closing (after 188 good + 6 damaged) | 306 pieces | `306` pieces |
| Yield Variance (188 vs 200 expected) | -6% (flagged) | `-600` bps (`-6%`), flagged |
| FG Stock After Production Run | 238 packets (9 cartons + 8 loose added) | `238` packets |
| Closed Run Cost per Packet (with ₹1,800 overheads) | `(₹3,435 + ₹620 + ₹1,800) / 188 = ₹31.14` | `3114` paisa (`₹31.14`) |
| Retailer A GST Invoice (150 pkts @ ₹50, TN -> TN) | ₹7,500 + ₹187.50 CGST + ₹187.50 SGST = ₹7,875.00 | `₹7,875.00` exact |
| FG Stock After Retailer A Dispatch | 88 packets | `88` packets |
| Distributor B Order (120 pkts) | Shortage of 32 pkts flagged; Split + IGST 5% | Shortage `32`, BO linked, `₹220.00` IGST |
| Retailer A Payment (₹4,000) | Balance ₹3,875.00 | `387500` paisa (`₹3,875.00`) |

---

## Documented Costing Assumptions

1. **Opening FG Valuation**: Opening 50 packets of `Murukku 200 g` are valued at **₹28.85/packet** (`₹19.85` standard raw/packaging + `₹9.00` standard overhead).
2. **Weighted Average Rate**: Raw materials and packaging are issued at live ledger weighted average cost (`SUM(value_delta_paisa) / SUM(qty_delta_milli)`).
3. **Wastage in ₹**: Sums damaged pouches at ledger weighted average cost plus excess raw material consumed above BOM planned quantities; lost retail sales value is never added.
4. **Gross Margin Estimate**: Calculated as `Default Selling Price (ex-GST) − Cost per Packet` and explicitly labelled as an estimate, not net profit.
