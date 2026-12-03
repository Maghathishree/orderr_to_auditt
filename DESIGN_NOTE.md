# Order-to-Audit — Architecture & Design Note

**Organization:** Kaveri Heritage Foods Pvt. Ltd. · **Scope:** End-to-end Factory Order, BOM Production, GST Billing & Audit Ledger

---

## 1. Entity-Relationship Architecture

Every dashboard reads and writes the same normalized PostgreSQL schema. There are no duplicated order tables or cached stock balances stored as mutable columns.

```mermaid
erDiagram
    users ||--o{ orders : "places / approves"
    customers ||--o{ orders : "places"
    customers ||--o{ price_list_items : "custom rate"
    recipes ||--o{ recipe_ingredients : "requires"
    recipes ||--o{ items : "produces family"
    items ||--o{ stock_ledger : "append-only movements"
    items ||--o{ stock_reservations : "reserves"
    orders ||--o{ order_items : "contains"
    orders ||--o| orders : "parent backorder"
    orders ||--o{ stock_reservations : "holds FG"
    orders ||--o| invoices : "bills"
    invoices ||--o{ invoice_items : "GST lines"
    invoices ||--o| dispatches : "ships"
    invoices ||--o{ payments : "collects"
    invoices ||--o| credit_notes : "cancels"
    recipes ||--o{ production_runs : "executes"
    production_runs ||--o{ production_materials : "consumes"
    suppliers ||--o{ purchases : "supplies"
    purchases ||--o{ purchase_items : "receipt lines"
    users ||--o{ audit_logs : "records"
```

### Key Structural Choices
- **Recipes (`recipes` + `recipe_ingredients`) are decoupled from Pack Sizes (`items.pack_weight_grams`, `pouch_item_id`, `carton_item_id`).** Adding a new `500 g` Murukku pack creates one `items` row pointing to `recipe_id = BOM-MURUKKU-01`. Expected output per batch (`40,000 g / 500 g = 80 packets`) updates automatically across Production Plan and Costing without duplicating any recipe ingredients.
- **Role Isolation & Immutable Audit:** `accountant` and `owner` roles have zero write endpoints (`403 Forbidden` enforced server-side). Every mutation inserts an immutable row into `audit_logs` within the same database transaction.

---

## 2. Exact Integer Arithmetic & Stock Ledger Logic

1. **Zero Floating-Point Money or Quantities:**
   - Money is stored in integer **paisa** (`₹1.00 = 100 paisa`).
   - Quantities are stored in integer **milli-base-units**:
     - Mass (`base_unit = 'g'`, `display_unit = 'kg'`, `unit_scale_to_base = 1000`): `1 kg = 1,000,000 milli-g`; `0.5 L = 500,000 milli-ml`.
     - Count (`base_unit = 'piece'`, `unit_scale_to_base = 1`): `1 packet/piece = 1,000 milli-pieces`.
   - All multiplications and divisions use `BigInt` half-up rounding (`divideRoundHalfUp`, `computeBps`) so `0.1 + 0.2` or `₹187.50` CGST/SGST splits never suffer IEEE-754 drift.

2. **Append-Only Stock Ledger & Oversell Blocking:**
   - Current stock is never stored in an editable column. Every inward (`opening`, `purchase`, `production_output`, `production_return`, `credit_note_return`, `overhead_allocation`, `adjustment`) and outward (`production_issue`, `packaging_consume`, `sale_dispatch`, `adjustment`) event appends a signed delta to `stock_ledger`.
   - Inside `db.transaction(...)`, `lockAndGetItemBalance(tx, itemId)` executes `SELECT ... FROM items WHERE id = $1 FOR UPDATE` to serialize concurrent writes on the same SKU, checks `onHandMilli >= qtyOutMilli` and `availableMilli = onHandMilli - reservedMilli`, and rejects any operation that would drive stock below zero.

3. **Order Lifecycle, Reservations & Concurrency:**
   - **Approve:** Creates active rows in `stock_reservations` (reducing `availableMilli` without deducting `onHandMilli`). If stock is short, Admin can hold the order or split-approve available packets while auto-creating a linked backorder (`parent_order_id`).
   - **Invoice -> Dispatch -> Cancel:** Invoicing assigns gapless FY sequence numbers under row lock on `company_settings` and computes intra-state (`CGST + SGST`) vs. inter-state (`IGST`) from place of supply. Dispatch deducts `stock_ledger` and marks reservations `fulfilled`. Invoice cancellation via Credit Note is blocked until all posted payments are reversed, and automatically restores stock if the goods were already dispatched.
   - **Optimistic Locking & Idempotency:** Mutable entities (`orders`, `invoices`, `production_runs`) carry integer `version` columns returning `HTTP 409` on stale updates. Offline PWA orders submit a UUID `clientOrderId` (`UNIQUE` constraint) so retries never create duplicate orders.

---

## 3. Costing & Overhead Allocation Method

- **Raw Material & Packaging Valuation (Weighted Average Cost):**
  $$\text{Weighted Avg Rate} = \frac{\sum \text{value\_delta\_paisa}}{\sum \text{qty\_delta\_milli}} \times (1000 \times \text{unitScaleToBase})$$
  Issues leave inventory at the current weighted average rate.
- **Production Batch Costing:**
  - `Raw Material Cost` = Sum of net consumed material values (`issued + extra - returned`).
  - `Packaging Cost` = `(goodPackets + damagedPouches) * pouchRate + cartonsUsed * cartonRate`.
  - `Run Cost per Good Packet` = `(Raw + Packaging + Labour + Gas/Power + Other Overheads) / actualGoodPackets`.
  - **Post-Dispatch Overhead Handling:** When a run is closed before its output is dispatched, closing posts an append-only `overhead_allocation` ledger row (`qtyDeltaMilli = 0`, `valueDeltaPaisa = overheadDelta`) to capitalize the overhead into finished goods valuation. If goods were already dispatched before overheads were entered, the run is flagged `overheadsAfterDispatch = true` so historical ledger COGS is not retroactively distorted while management still sees the full true packet cost.
- **Wastage in ₹:** Sum of `damagedPouches * pouchAvgCost` plus any positive raw material consumption variance (`netConsumed > planned`). Lost sales value is strictly excluded.
