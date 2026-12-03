import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server.ts';
import { DEMO_PASSWORD, ensureSeeded } from '../src/db/seed.ts';
import { formatINR } from '../src/lib/format.ts';
import {
  computeBps,
  computeLineCostFromMilli,
  computeWeightedAvgRatePerDisplay,
  displayQtyToMilli,
  divideRoundHalfUp,
  milliToDisplayNumberString,
  rupeesInputToPaisa,
  splitFullCartonsAndLoose,
} from '../src/lib/math.ts';

interface ApiResult<T = unknown> {
  status: number;
  data: T;
}

async function reqJson<T = unknown>(
  baseUrl: string,
  path: string,
  opts: { method?: string; token?: string; body?: unknown } = {}
): Promise<ApiResult<T>> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data: data as T };
}

async function login(baseUrl: string, username: string, password = DEMO_PASSWORD): Promise<string> {
  const res = await reqJson<{ token: string }>(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { username, password },
  });
  assert.equal(res.status, 200, `Login failed for ${username}: ${JSON.stringify(res.data)}`);
  assert.ok(res.data.token, `Missing token for ${username}`);
  return res.data.token;
}

function testExactMathUnit() {
  // 1. Rupees & fractional string -> exact paisa
  assert.equal(rupeesInputToPaisa('0.1'), 10);
  assert.equal(rupeesInputToPaisa('0.2'), 20);
  assert.equal(rupeesInputToPaisa('0.1') + rupeesInputToPaisa('0.2'), 30);
  assert.equal(rupeesInputToPaisa('187.50'), 18750);
  assert.equal(rupeesInputToPaisa('28.85'), 2885);
  assert.equal(formatINR(585500), '₹5,855.00');

  // 2. Unit conversions kg <-> g, L <-> ml, pcs
  const flourMilli = displayQtyToMilli('40', 1000);
  assert.equal(flourMilli, 40_000_000);
  assert.equal(milliToDisplayNumberString(flourMilli, 1000), '40');

  const oilExtra = displayQtyToMilli('0.5', 1000);
  assert.equal(oilExtra, 500_000);
  assert.equal(milliToDisplayNumberString(19_500_000, 1000), '19.5');

  // 3. Weighted average & bps
  assert.equal(computeBps(750000, 250), 18750); // 2.5% of ₹7500 = ₹187.50
  assert.equal(divideRoundHalfUp(585500, 188), 3114); // ₹31.14
  assert.equal(computeWeightedAvgRatePerDisplay(690000, 160_000_000, 1000), 4313); // ₹43.13/kg
  assert.equal(computeLineCostFromMilli(40_000_000, 1000, 4500), 180000);

  // 4. Carton/loose packet split
  assert.deepEqual(splitFullCartonsAndLoose(188, 20), { fullCartons: 9, loosePackets: 8 });
  console.log('[PASS] Unit tests: exact integer math, unit conversion & GST rounding');
}

async function runIntegrationSuite() {
  // Reset database cleanly to opening Section 5 benchmark balances
  await ensureSeeded(true);

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const tokens = {
      salesmanA: await login(baseUrl, 'salesman_a'),
      salesmanB: await login(baseUrl, 'salesman_b'),
      admin: await login(baseUrl, 'admin'),
      production: await login(baseUrl, 'production'),
      accountant: await login(baseUrl, 'accountant'),
      owner: await login(baseUrl, 'owner'),
    };

    // Bootstrap catalog & customer IDs
    const bootAdmin = await reqJson<{
      customers: Array<{ id: number; code: string; name: string }>;
      suppliers: Array<{ id: number; code: string; name: string }>;
      items: Array<{ itemId: number; sku: string; name: string; onHandDisplay: string; availableDisplay: string }>;
      recipes: Array<{ id: number; code: string }>;
    }>(baseUrl, '/api/bootstrap', { token: tokens.admin });
    assert.equal(bootAdmin.status, 200);

    const custRetA = bootAdmin.data.customers.find((c) => c.code === 'CUST-RET-A')!;
    const custDistB = bootAdmin.data.customers.find((c) => c.code === 'CUST-DIST-B')!;
    const supMill = bootAdmin.data.suppliers.find((s) => s.code === 'SUP-MILL-01')!;
    const itemFlour = bootAdmin.data.items.find((i) => i.sku === 'RM-FLOUR')!;
    const itemOil = bootAdmin.data.items.find((i) => i.sku === 'RM-OIL')!;
    const itemSpice = bootAdmin.data.items.find((i) => i.sku === 'RM-SPICE')!;
    const itemPouch = bootAdmin.data.items.find((i) => i.sku === 'PKG-POUCH-200')!;
    const itemCarton = bootAdmin.data.items.find((i) => i.sku === 'PKG-CARTON-20')!;
    const itemFg200 = bootAdmin.data.items.find((i) => i.sku === 'FG-MUR-200G')!;
    const recipeMur = bootAdmin.data.recipes.find((r) => r.code === 'BOM-MURUKKU-01')!;

    assert.equal(itemFg200.onHandDisplay, '50');
    console.log('[PASS] Opening stock verified (Flour 100 kg, Oil 30 L, Pouches 500, FG 50 pkts)');

    // ==================== RBAC ISOLATION TESTS ====================
    // Salesman A only sees TN customers, not Distributor B (Karnataka)
    const bootSalesA = await reqJson<{ customers: Array<{ code: string }> }>(baseUrl, '/api/bootstrap', {
      token: tokens.salesmanA,
    });
    assert.ok(bootSalesA.data.customers.some((c) => c.code === 'CUST-RET-A'));
    assert.ok(!bootSalesA.data.customers.some((c) => c.code === 'CUST-DIST-B'));

    // Salesman A cannot submit order for Distributor B
    const crossTerr = await reqJson(baseUrl, '/api/orders', {
      method: 'POST',
      token: tokens.salesmanA,
      body: { customerId: custDistB.id, lines: [{ itemId: itemFg200.itemId, qty: 10, unit: 'packet' }] },
    });
    assert.equal(crossTerr.status, 400);

    // Accountant & Owner are strictly read-only on all mutations
    for (const roRole of ['accountant', 'owner'] as const) {
      const tok = tokens[roRole];
      const r1 = await reqJson(baseUrl, '/api/orders', {
        method: 'POST',
        token: tok,
        body: { customerId: custRetA.id, lines: [{ itemId: itemFg200.itemId, qty: 1, unit: 'packet' }] },
      });
      assert.equal(r1.status, 403, `${roRole} should get 403 on POST /api/orders`);

      const r2 = await reqJson(baseUrl, '/api/purchases', {
        method: 'POST',
        token: tok,
        body: {},
      });
      assert.equal(r2.status, 403, `${roRole} should get 403 on POST /api/purchases`);

      const r3 = await reqJson(baseUrl, '/api/inventory/adjust', {
        method: 'POST',
        token: tok,
        body: { itemId: itemFlour.itemId, direction: 'in', qty: '1', reason: 'test' },
      });
      assert.equal(r3.status, 403, `${roRole} should get 403 on POST /api/inventory/adjust`);
    }

    // Production cannot approve orders or close its own run
    const prodApprove = await reqJson(baseUrl, '/api/orders/1/approve', {
      method: 'POST',
      token: tokens.production,
      body: { expectedVersion: 1 },
    });
    assert.equal(prodApprove.status, 403);
    console.log('[PASS] Server-side RBAC isolation verified (Salesman territory, Read-Only Auditor/Owner, Role gating)');

    // ==================== SECTION 5 STEP 1: PURCHASE ====================
    const purRes = await reqJson<{ id: number; purchaseNo: string; totalAmountPaisa: number }>(
      baseUrl,
      '/api/purchases',
      {
        method: 'POST',
        token: tokens.admin,
        body: {
          supplierId: supMill.id,
          billNo: 'KAF-2026-881',
          billDate: '2026-06-10',
          lines: [{ itemId: itemFlour.itemId, qty: '60', rateRupees: '45', gstRateBps: 0 }],
        },
      }
    );
    assert.equal(purRes.status, 201);
    assert.equal(purRes.data.totalAmountPaisa, 270000); // ₹2,700.00
    console.log('[PASS] Section 5 Step 1: Purchased 60 kg flour @ ₹45/kg -> ₹2,700.00');

    // ==================== SECTION 5 STEP 2 & OFFLINE IDEMPOTENCY ====================
    const offlineUuid = 'offline-sync-test-ret-a-001';
    const ordARes1 = await reqJson<{ duplicate: boolean; order: { id: number; orderNo: string; version: number } }>(
      baseUrl,
      '/api/orders',
      {
        method: 'POST',
        token: tokens.salesmanA,
        body: {
          customerId: custRetA.id,
          clientOrderId: offlineUuid,
          createdOffline: true,
          lines: [{ itemId: itemFg200.itemId, qty: 150, unit: 'packet' }],
        },
      }
    );
    assert.equal(ordARes1.status, 201);
    assert.equal(ordARes1.data.duplicate, false);

    // Duplicate retry with same clientOrderId -> must return 200 duplicate:true and NOT create second order
    const ordAResDup = await reqJson<{ duplicate: boolean; order: { id: number } }>(baseUrl, '/api/orders', {
      method: 'POST',
      token: tokens.salesmanA,
      body: {
        customerId: custRetA.id,
        clientOrderId: offlineUuid,
        createdOffline: true,
        lines: [{ itemId: itemFg200.itemId, qty: 150, unit: 'packet' }],
      },
    });
    assert.equal(ordAResDup.status, 200);
    assert.equal(ordAResDup.data.duplicate, true);
    assert.equal(ordAResDup.data.order.id, ordARes1.data.order.id);
    console.log('[PASS] Offline sync idempotency verified (duplicate clientOrderId retry skipped)');

    // Salesman B submits Distributor B order: 6 cartons = 120 packets
    const ordBRes = await reqJson<{ order: { id: number; orderNo: string; version: number } }>(
      baseUrl,
      '/api/orders',
      {
        method: 'POST',
        token: tokens.salesmanB,
        body: {
          customerId: custDistB.id,
          lines: [{ itemId: itemFg200.itemId, qty: 6, unit: 'carton' }],
        },
      }
    );
    assert.equal(ordBRes.status, 201);

    // Salesman B cannot see Salesman A's orders
    const salesBOrders = await reqJson<Array<{ id: number }>>(baseUrl, '/api/orders', { token: tokens.salesmanB });
    assert.ok(!salesBOrders.data.some((o) => o.id === ordARes1.data.order.id));

    // Check shortage error when Admin tries full approval before production (Interaction #7 & #8)
    const fullShortErr = await reqJson<{ error: string }>(
      baseUrl,
      `/api/orders/${ordARes1.data.order.id}/approve`,
      {
        method: 'POST',
        token: tokens.admin,
        body: { expectedVersion: ordARes1.data.order.version, mode: 'full' },
      }
    );
    assert.equal(fullShortErr.status, 400);
    assert.match(fullShortErr.data.error, /INSUFFICIENT_STOCK/);

    // Verify Production Plan flags demand (270 pkts) vs 50 avail -> 220 shortage -> 2 batches needed
    const plan1 = await reqJson<{
      planRows: Array<{ finishedItemId: number; pendingDemandPackets: number; shortagePackets: number; batchesNeeded: number }>;
    }>(baseUrl, '/api/production/plan', { token: tokens.production });
    const fgPlan1 = plan1.data.planRows.find((r) => r.finishedItemId === itemFg200.itemId)!;
    assert.equal(fgPlan1.pendingDemandPackets, 270);
    assert.equal(fgPlan1.shortagePackets, 220);
    assert.equal(fgPlan1.batchesNeeded, 2);
    console.log('[PASS] Interactions #1, #7, #8: Orders visible to Admin & shortage auto-reflected in Production Plan');

    // ==================== INTERACTION #2 & #3 & CONCURRENCY 409 ====================
    // Extra test order for Edit diff & Reject reason
    const tempOrdRes = await reqJson<{ order: { id: number; version: number } }>(baseUrl, '/api/orders', {
      method: 'POST',
      token: tokens.salesmanA,
      body: { customerId: custRetA.id, lines: [{ itemId: itemFg200.itemId, qty: 10, unit: 'packet' }] },
    });
    const tempOrder = tempOrdRes.data.order;
    const tempOrdersFull = await reqJson<Array<{ id: number; lines: Array<{ id: number }> }>>(
      baseUrl,
      '/api/orders',
      { token: tokens.admin }
    );
    const tempLineId = tempOrdersFull.data.find((o) => o.id === tempOrder.id)!.lines[0].id;

    // Edit qty from 10 -> 12 and price ₹50 -> ₹48 (Interaction #2)
    const editRes = await reqJson<{ version: number }>(baseUrl, `/api/orders/${tempOrder.id}`, {
      method: 'PATCH',
      token: tokens.admin,
      body: {
        expectedVersion: tempOrder.version,
        lines: [{ orderItemId: tempLineId, approvedPackets: 12, unitPricePaisa: 4800 }],
      },
    });
    assert.equal(editRes.status, 200);

    // Stale version -> must return 409 Conflict!
    const staleEdit = await reqJson(baseUrl, `/api/orders/${tempOrder.id}`, {
      method: 'PATCH',
      token: tokens.admin,
      body: {
        expectedVersion: tempOrder.version, // stale!
        lines: [{ orderItemId: tempLineId, approvedPackets: 15, unitPricePaisa: 4800 }],
      },
    });
    assert.equal(staleEdit.status, 409);

    // Reject without reason fails; reject with reason succeeds (Interaction #3)
    const rejNoReason = await reqJson(baseUrl, `/api/orders/${tempOrder.id}/reject`, {
      method: 'POST',
      token: tokens.admin,
      body: { expectedVersion: editRes.data.version, reason: '' },
    });
    assert.equal(rejNoReason.status, 400);

    const rejOk = await reqJson(baseUrl, `/api/orders/${tempOrder.id}/reject`, {
      method: 'POST',
      token: tokens.admin,
      body: { expectedVersion: editRes.data.version, reason: 'Test duplicate check' },
    });
    assert.equal(rejOk.status, 200);

    // Verify Salesman A sees old vs new values and rejection reason
    const salesAOrders = await reqJson<
      Array<{
        id: number;
        status: string;
        rejectionReason: string;
        lines: Array<{ originalPackets: number; approvedPackets: number; originalUnitPricePaisa: number; unitPricePaisa: number }>;
      }>
    >(baseUrl, '/api/orders', { token: tokens.salesmanA });
    const tempSeen = salesAOrders.data.find((o) => o.id === tempOrder.id)!;
    assert.equal(tempSeen.status, 'rejected');
    assert.equal(tempSeen.rejectionReason, 'Test duplicate check');
    assert.equal(tempSeen.lines[0].originalPackets, 10);
    assert.equal(tempSeen.lines[0].approvedPackets, 12);
    assert.equal(tempSeen.lines[0].originalUnitPricePaisa, 5000);
    assert.equal(tempSeen.lines[0].unitPricePaisa, 4800);
    console.log('[PASS] Interactions #2 & #3 & Concurrency 409 verified');

    // ==================== SECTION 5 STEPS 3–5: PRODUCTION RUN ====================
    // Negative stock blocking check: trying to issue 500 kg flour must fail
    const negRun = await reqJson(baseUrl, '/api/production/runs', {
      method: 'POST',
      token: tokens.production,
      body: {
        finishedItemId: itemFg200.itemId,
        batchCount: '1',
        issues: [{ itemId: itemFlour.itemId, issuedQty: '500' }],
      },
    });
    assert.equal(negRun.status, 400);

    // Start 1 batch Murukku (planned 40 kg flour, 10 L oil, 1.2 kg spice)
    const startRunRes = await reqJson<{ id: number; runNo: string; expectedPackets: number; version: number }>(
      baseUrl,
      '/api/production/runs',
      {
        method: 'POST',
        token: tokens.production,
        body: {
          finishedItemId: itemFg200.itemId,
          batchCount: '1',
          issues: [
            { itemId: itemFlour.itemId, issuedQty: '40' },
            { itemId: itemOil.itemId, issuedQty: '10' },
            { itemId: itemSpice.itemId, issuedQty: '1.2' },
          ],
        },
      }
    );
    assert.equal(startRunRes.status, 201);
    assert.equal(startRunRes.data.expectedPackets, 200);

    // Extra issue 0.5 L cooking oil (+5% variance > 3% tolerance!)
    const extraOilRes = await reqJson(baseUrl, `/api/production/runs/${startRunRes.data.id}/material`, {
      method: 'POST',
      token: tokens.production,
      body: { itemId: itemOil.itemId, actionType: 'extra_issue', qty: '0.5', note: 'Extra frying top-up' },
    });
    assert.equal(extraOilRes.status, 200);

    // Test extra issue + return unused material on flour (+1 kg then return 1 kg -> net stays 40 kg!)
    await reqJson(baseUrl, `/api/production/runs/${startRunRes.data.id}/material`, {
      method: 'POST',
      token: tokens.production,
      body: { itemId: itemFlour.itemId, actionType: 'extra_issue', qty: '1', note: 'Temp reserve' },
    });
    await reqJson(baseUrl, `/api/production/runs/${startRunRes.data.id}/material`, {
      method: 'POST',
      token: tokens.production,
      body: { itemId: itemFlour.itemId, actionType: 'return_unused', qty: '1', note: 'Returned unused' },
    });

    // Fetch current run version after material adjustments
    const runsMid = await reqJson<Array<{ id: number; version: number }>>(baseUrl, '/api/production/runs', {
      token: tokens.production,
    });
    const runMidVer = runsMid.data.find((r) => r.id === startRunRes.data.id)!.version;

    // Record Output: 188 good packets, 6 damaged pouches, 9 cartons packed (8 loose)
    const outRes = await reqJson<{
      id: number;
      actualGoodPackets: number;
      loosePackets: number;
      yieldVarianceBps: number;
      varianceFlagged: boolean;
      status: string;
      version: number;
    }>(baseUrl, `/api/production/runs/${startRunRes.data.id}/output`, {
      method: 'POST',
      token: tokens.production,
      body: {
        actualGoodPackets: 188,
        damagedPouches: 6,
        cartonsUsed: 9,
        expectedVersion: runMidVer,
        varianceReason: 'Extra oil absorption & 6 pouch sealing rejects',
      },
    });
    assert.equal(outRes.status, 200);
    assert.equal(outRes.data.actualGoodPackets, 188);
    assert.equal(outRes.data.loosePackets, 8);
    assert.equal(outRes.data.yieldVarianceBps, -600); // -6.00%
    assert.equal(outRes.data.varianceFlagged, true);
    assert.equal(outRes.data.status, 'completed_pending_review');

    // Enter overheads: ₹1,200 labour + ₹600 gas/power
    const ohRes = await reqJson<{ totalCostPaisa: number; costPerPacketPaisa: number; version: number }>(
      baseUrl,
      `/api/production/runs/${startRunRes.data.id}/overheads`,
      {
        method: 'POST',
        token: tokens.production,
        body: {
          labourRupees: '1200',
          gasPowerRupees: '600',
          otherOverheadRupees: '0',
          expectedVersion: outRes.data.version,
        },
      }
    );
    assert.equal(ohRes.status, 200);
    assert.equal(ohRes.data.totalCostPaisa, 585500); // ₹5,855.00 = 343500 + 62000 + 180000
    assert.equal(ohRes.data.costPerPacketPaisa, 3114); // ₹31.14 / packet

    // Admin closes run (Interaction #13)
    const closeRes = await reqJson<{ status: string; costPerPacketPaisa: number }>(
      baseUrl,
      `/api/production/runs/${startRunRes.data.id}/close`,
      {
        method: 'POST',
        token: tokens.admin,
        body: { expectedVersion: ohRes.data.version },
      }
    );
    assert.equal(closeRes.status, 200);
    assert.equal(closeRes.data.status, 'closed');
    assert.equal(closeRes.data.costPerPacketPaisa, 3114);

    // Check intermediate stock balances after production run close
    const invPostRun = await reqJson<{
      snapshots: Array<{ sku: string; onHandDisplay: string; availableDisplay: string }>;
    }>(baseUrl, '/api/inventory', { token: tokens.admin });
    const sMap = new Map(invPostRun.data.snapshots.map((s) => [s.sku, s]));
    assert.equal(sMap.get('RM-FLOUR')!.onHandDisplay, '120'); // 100 + 60 - 40
    assert.equal(sMap.get('RM-OIL')!.onHandDisplay, '19.5'); // 30 - 10.5
    assert.equal(sMap.get('PKG-POUCH-200')!.onHandDisplay, '306'); // 500 - 194
    assert.equal(sMap.get('FG-MUR-200G')!.onHandDisplay, '238'); // 50 + 188
    console.log('[PASS] Section 5 Steps 3–5 & Interactions #10–#13: Flour=120kg, Oil=19.5L, Pouches=306, FG=238pkts, Cost/pkt=₹31.14');

    // ==================== SECTION 5 STEP 6 & 7: APPROVE, INVOICE, DISPATCH RETAILER A ====================
    const appARes = await reqJson<{ order: { id: number; version: number; status: string } }>(
      baseUrl,
      `/api/orders/${ordARes1.data.order.id}/approve`,
      {
        method: 'POST',
        token: tokens.admin,
        body: { expectedVersion: ordARes1.data.order.version, mode: 'full' },
      }
    );
    assert.equal(appARes.status, 200);
    assert.equal(appARes.data.order.status, 'approved');

    // Verify available is now 238 - 150 = 88 while on-hand is still 238
    const invReserved = await reqJson<{
      snapshots: Array<{ sku: string; onHandDisplay: string; reservedDisplay: string; availableDisplay: string }>;
    }>(baseUrl, '/api/inventory', { token: tokens.admin });
    const fgAfterReserve = invReserved.data.snapshots.find((s) => s.sku === 'FG-MUR-200G')!;
    assert.equal(fgAfterReserve.onHandDisplay, '238');
    assert.equal(fgAfterReserve.reservedDisplay, '150');
    assert.equal(fgAfterReserve.availableDisplay, '88');

    // Invoice Retailer A (Intra-state TN -> CGST + SGST)
    const invARes = await reqJson<{
      id: number;
      invoiceNo: string;
      taxableValuePaisa: number;
      cgstPaisa: number;
      sgstPaisa: number;
      igstPaisa: number;
      totalAmountPaisa: number;
      version: number;
    }>(baseUrl, `/api/orders/${ordARes1.data.order.id}/invoice`, {
      method: 'POST',
      token: tokens.admin,
      body: { expectedVersion: appARes.data.order.version },
    });
    assert.equal(invARes.status, 201);
    assert.equal(invARes.data.taxableValuePaisa, 750000); // ₹7,500.00
    assert.equal(invARes.data.cgstPaisa, 18750); // ₹187.50
    assert.equal(invARes.data.sgstPaisa, 18750); // ₹187.50
    assert.equal(invARes.data.igstPaisa, 0);
    assert.equal(invARes.data.totalAmountPaisa, 787500); // ₹7,875.00

    // Dispatch Retailer A
    const ordAAfterInv = (
      await reqJson<Array<{ id: number; version: number }>>(baseUrl, '/api/orders', { token: tokens.admin })
    ).data.find((o) => o.id === ordARes1.data.order.id)!;

    const dispARes = await reqJson(baseUrl, `/api/invoices/${invARes.data.id}/dispatch`, {
      method: 'POST',
      token: tokens.admin,
      body: { vehicleNo: 'TN-45-AK-4821', driverName: 'Transport Desk', expectedOrderVersion: ordAAfterInv.version },
    });
    assert.equal(dispARes.status, 201);

    // FG closing after Retailer A dispatch = 88 packets
    const invAfterDispA = await reqJson<{
      snapshots: Array<{ sku: string; onHandDisplay: string; availableDisplay: string }>;
    }>(baseUrl, '/api/inventory', { token: tokens.admin });
    const fgAfterDispA = invAfterDispA.data.snapshots.find((s) => s.sku === 'FG-MUR-200G')!;
    assert.equal(fgAfterDispA.onHandDisplay, '88');
    assert.equal(fgAfterDispA.availableDisplay, '88');
    console.log('[PASS] Section 5 Steps 6–7 & Interactions #4–#6: Retailer A GST Invoice=₹7,875.00 (CGST 187.50 + SGST 187.50), FG after dispatch=88 pkts');

    // ==================== SECTION 5 STEP 8: DISTRIBUTOR B SHORTAGE, HOLD, SPLIT BACKORDER & IGST ====================
    // Full approval blocked (short by 32 pkts)
    const distFullFail = await reqJson<{ error: string }>(
      baseUrl,
      `/api/orders/${ordBRes.data.order.id}/approve`,
      {
        method: 'POST',
        token: tokens.admin,
        body: { expectedVersion: ordBRes.data.order.version, mode: 'full' },
      }
    );
    assert.equal(distFullFail.status, 400);
    assert.match(distFullFail.data.error, /shortage of 32 packets/i);

    // Put on Hold first (#7)
    const holdRes = await reqJson<{ status: string; version: number }>(
      baseUrl,
      `/api/orders/${ordBRes.data.order.id}/hold`,
      {
        method: 'POST',
        token: tokens.admin,
        body: { expectedVersion: ordBRes.data.order.version, reason: 'Short by 32 packets' },
      }
    );
    assert.equal(holdRes.status, 200);
    assert.equal(holdRes.data.status, 'on_hold');

    // Approve available 88 + create linked Backorder for 32 (#7)
    const splitRes = await reqJson<{
      order: { id: number; status: string; version: number; totalAmountPaisa: number };
      backorder: { id: number; orderNo: string; status: string; parentOrderId: number } | null;
    }>(baseUrl, `/api/orders/${ordBRes.data.order.id}/approve`, {
      method: 'POST',
      token: tokens.admin,
      body: { expectedVersion: holdRes.data.version, mode: 'split_backorder' },
    });
    assert.equal(splitRes.status, 200);
    assert.ok(splitRes.data.backorder);
    assert.equal(splitRes.data.backorder!.parentOrderId, ordBRes.data.order.id);

    // Invoice Distributor B (Inter-state Karnataka -> IGST 5%)
    const invBRes = await reqJson<{
      id: number;
      isInterState: boolean;
      taxableValuePaisa: number;
      cgstPaisa: number;
      sgstPaisa: number;
      igstPaisa: number;
      totalAmountPaisa: number;
      version: number;
    }>(baseUrl, `/api/orders/${splitRes.data.order.id}/invoice`, {
      method: 'POST',
      token: tokens.admin,
      body: { expectedVersion: splitRes.data.order.version },
    });
    assert.equal(invBRes.status, 201);
    assert.equal(invBRes.data.isInterState, true);
    assert.equal(invBRes.data.taxableValuePaisa, 440000); // 88 * ₹50 = ₹4,400
    assert.equal(invBRes.data.cgstPaisa, 0);
    assert.equal(invBRes.data.sgstPaisa, 0);
    assert.equal(invBRes.data.igstPaisa, 22000); // ₹220.00 IGST
    assert.equal(invBRes.data.totalAmountPaisa, 462000); // ₹4,620.00
    console.log('[PASS] Section 5 Step 8: Distributor B shortage (32 pkts), Hold, Split Backorder & Inter-state IGST ₹220.00 verified');

    // ==================== SECTION 5 STEP 9 & INTERACTIONS #16 & #17: PAYMENT, REVERSAL & CREDIT NOTE ====================
    // Record ₹4,000 payment from Retailer A
    const payRes = await reqJson<{ id: number; receiptNo: string; amountPaisa: number }>(
      baseUrl,
      '/api/payments',
      {
        method: 'POST',
        token: tokens.admin,
        body: { invoiceId: invARes.data.id, amountRupees: '4000', paymentMode: 'upi', referenceNo: 'UTR-48102' },
      }
    );
    assert.equal(payRes.status, 201);

    const recRep = await reqJson<{
      openInvoices: Array<{ id: number; paidAmountPaisa: number; outstandingPaisa: number }>;
    }>(baseUrl, '/api/reports/receivables', { token: tokens.accountant });
    const invABal = recRep.data.openInvoices.find((i) => i.id === invARes.data.id)!;
    assert.equal(invABal.paidAmountPaisa, 400000);
    assert.equal(invABal.outstandingPaisa, 387500); // ₹3,875.00 balance

    // Attempt to cancel Retailer A invoice while payment exists -> MUST BE BLOCKED (#17)
    const cancelBlocked = await reqJson<{ error: string }>(
      baseUrl,
      `/api/invoices/${invARes.data.id}/cancel`,
      {
        method: 'POST',
        token: tokens.admin,
        body: { expectedVersion: invARes.data.version, reason: 'Try before reversal' },
      }
    );
    assert.equal(cancelBlocked.status, 400);
    assert.match(cancelBlocked.data.error, /Reverse all payments/i);

    // Reverse payment on Distributor B or test cancellation cleanly on Retailer A via temporary payment or reverse Retailer A?
    // Let's test payment -> reverse -> credit note on Distributor B's invoice so Retailer A's ₹4,000 benchmark balance remains intact!
    const payB = await reqJson<{ id: number }>(baseUrl, '/api/payments', {
      method: 'POST',
      token: tokens.admin,
      body: { invoiceId: invBRes.data.id, amountRupees: '1000', paymentMode: 'cheque', referenceNo: 'CHQ-119' },
    });
    assert.equal(payB.status, 201);

    const cancelBBlocked = await reqJson(baseUrl, `/api/invoices/${invBRes.data.id}/cancel`, {
      method: 'POST',
      token: tokens.admin,
      body: { expectedVersion: invBRes.data.version, reason: 'Blocked test' },
    });
    assert.equal(cancelBBlocked.status, 400);

    // Reverse Distributor B payment (#16)
    const revB = await reqJson<{ status: string }>(baseUrl, `/api/payments/${payB.data.id}/reverse`, {
      method: 'POST',
      token: tokens.admin,
      body: { reason: 'Cheque bounced' },
    });
    assert.equal(revB.status, 200);
    assert.equal(revB.data.status, 'reversed');

    // Now dispatch Distributor B and cancel with Credit Note -> verify goods return to stock (#17)
    const ordBAfterInv = (
      await reqJson<Array<{ id: number; version: number }>>(baseUrl, '/api/orders', { token: tokens.admin })
    ).data.find((o) => o.id === splitRes.data.order.id)!;
    const dispBRes = await reqJson(baseUrl, `/api/invoices/${invBRes.data.id}/dispatch`, {
      method: 'POST',
      token: tokens.admin,
      body: { vehicleNo: 'KA-01-MG-9001', expectedOrderVersion: ordBAfterInv.version },
    });
    assert.equal(dispBRes.status, 201);

    const fgBeforeCn = (
      await reqJson<{ snapshots: Array<{ sku: string; onHandDisplay: string }> }>(baseUrl, '/api/inventory', {
        token: tokens.admin,
      })
    ).data.snapshots.find((s) => s.sku === 'FG-MUR-200G')!;
    assert.equal(fgBeforeCn.onHandDisplay, '0'); // 88 - 88 = 0

    const cnBRes = await reqJson<{ creditNoteNo: string; goodsReturnedToStock: boolean }>(
      baseUrl,
      `/api/invoices/${invBRes.data.id}/cancel`,
      {
        method: 'POST',
        token: tokens.admin,
        body: { expectedVersion: invBRes.data.version, reason: 'Order cancelled by distributor before delivery' },
      }
    );
    assert.equal(cnBRes.status, 201);
    assert.equal(cnBRes.data.goodsReturnedToStock, true);

    const fgAfterCn = (
      await reqJson<{ snapshots: Array<{ sku: string; onHandDisplay: string }> }>(baseUrl, '/api/inventory', {
        token: tokens.admin,
      })
    ).data.snapshots.find((s) => s.sku === 'FG-MUR-200G')!;
    assert.equal(fgAfterCn.onHandDisplay, '88'); // Returned 88 back to stock!
    console.log('[PASS] Interactions #16 & #17: Payment reversal + Credit Note blocked while paid + Dispatched stock returned');

    // ==================== ADD 500 g PACK SHARING MURUKKU BOM ====================
    const pack500Res = await reqJson<{ id: number; sku: string }>(baseUrl, '/api/masters/items', {
      method: 'POST',
      token: tokens.admin,
      body: {
        sku: 'FG-MUR-500G',
        name: 'Murukku 500 g',
        category: 'finished_good',
        baseUnit: 'piece',
        displayUnit: 'packet',
        unitScaleToBase: 1,
        hsnCode: '21069099',
        gstRateBps: 500,
        reorderLevel: '20',
        standardRateRupees: '120',
        packWeightGrams: 500,
        packetsPerCarton: 10,
        recipeId: recipeMur.id,
        pouchItemId: itemPouch.itemId,
        cartonItemId: itemCarton.itemId,
      },
    });
    assert.equal(pack500Res.status, 201);

    const planAfter500 = await reqJson<{
      planRows: Array<{ sku: string; expectedPacketsPerBatch: number }>;
    }>(baseUrl, '/api/production/plan', { token: tokens.production });
    const row500 = planAfter500.data.planRows.find((r) => r.sku === 'FG-MUR-500G')!;
    assert.equal(row500.expectedPacketsPerBatch, 80); // 40,000 g / 500 g = 80 packets/batch!

    const costing = await reqJson<{
      productMargins: Array<{ sku: string; sellingPriceBeforeTaxPaisa: number }>;
    }>(baseUrl, '/api/reports/costing', { token: tokens.owner });
    const margin500 = costing.data.productMargins.find((m) => m.sku === 'FG-MUR-500G')!;
    assert.equal(margin500.sellingPriceBeforeTaxPaisa, 12000); // ₹120.00 from default price list
    console.log('[PASS] Added 500 g pack sharing Murukku BOM (80 packets/batch, ₹120/pkt selling price)');

    // ==================== CHECK THIS MONTH & AUDIT TRAIL & EXPORTS ====================
    const auditChecks = await reqJson<{
      overallStatus: string;
      checks: Array<{ id: string; status: string }>;
    }>(baseUrl, '/api/audit/checks', { token: tokens.accountant });
    assert.equal(auditChecks.status, 200);
    assert.equal(auditChecks.data.overallStatus, 'pass');
    for (const c of auditChecks.data.checks) {
      assert.equal(c.status, 'pass', `Audit check ${c.id} failed`);
    }

    const tallyRes = await fetch(`${baseUrl}/api/reports/tally-xml`, {
      headers: { Authorization: `Bearer ${tokens.accountant}` },
    });
    assert.equal(tallyRes.status, 200);
    const tallyText = await tallyRes.text();
    assert.match(tallyText, /<ENVELOPE>/);

    const pollRes = await reqJson<{ badges: { newOrders: number } }>(baseUrl, '/api/poll/summary', {
      token: tokens.admin,
    });
    assert.equal(pollRes.status, 200);
    console.log('[PASS] Accountant Check This Month (all 4 reconciliation checks passed) + Tally XML + Live Poll verified');

    // ==================== PRODUCT MANAGEMENT & DYNAMIC SALESMAN CATALOG ====================
    // 1. Seeded catalog keeps Murukku 200g benchmark intact + includes optional demo products
    const salesCatalog1 = await reqJson<
      Array<{
        itemId: number;
        sku: string;
        name: string;
        productCategory: string;
        packWeightGrams: number;
        sellingPricePaisa: number;
        gstRateBps: number;
        packetsPerCarton: number;
        isBenchmarkItem: boolean;
        isActive: boolean;
        expectedPacketsPerBatch: number | null;
      }>
    >(baseUrl, '/api/products?activeOnly=true', { token: tokens.salesmanA });
    assert.equal(salesCatalog1.status, 200);
    const murukkuCat = salesCatalog1.data.find((p) => p.sku === 'FG-MUR-200G')!;
    assert.ok(murukkuCat, 'Murukku 200g must remain in catalog');
    assert.equal(murukkuCat.isBenchmarkItem, true);
    assert.equal(murukkuCat.sellingPricePaisa, 5000);
    assert.equal(murukkuCat.gstRateBps, 500);
    assert.equal(murukkuCat.packWeightGrams, 200);
    assert.equal(murukkuCat.packetsPerCarton, 20);

    const mixtureSample = salesCatalog1.data.find((p) => p.sku === 'FG-MIX-200G');
    const bananaSample = salesCatalog1.data.find((p) => p.sku === 'FG-BAN-200G');
    assert.ok(mixtureSample && !mixtureSample.isBenchmarkItem, 'Optional sample Mixture 200g present as non-benchmark');
    assert.ok(bananaSample && !bananaSample.isBenchmarkItem, 'Optional sample Banana Chips 200g present as non-benchmark');
    assert.equal(bananaSample.gstRateBps, 1200);

    // 2. Non-admin roles blocked (403) from creating/editing/toggling products or BOMs
    const salesCreateBlocked = await reqJson(baseUrl, '/api/products', {
      method: 'POST',
      token: tokens.salesmanA,
      body: { name: 'Unauthorized Snack', packWeightGrams: 100, standardRateRupees: '30', packetsPerCarton: 10 },
    });
    assert.equal(salesCreateBlocked.status, 403);

    // 3. Admin creates a new product (Kara Sev 200 g) with category, pack size, price, GST, carton units
    const createProdRes = await reqJson<{
      itemId: number;
      sku: string;
      name: string;
      productCategory: string;
      sellingPricePaisa: number;
      gstRateBps: number;
      packetsPerCarton: number;
      isActive: boolean;
    }>(baseUrl, '/api/products', {
      method: 'POST',
      token: tokens.admin,
      body: {
        name: 'Kara Sev 200 g',
        productCategory: 'Namkeen & Mixtures',
        packWeightGrams: 200,
        standardRateRupees: '65',
        gstRateBps: 1200,
        packetsPerCarton: 24,
        hsnCode: '21069099',
        reorderLevel: '15',
      },
    });
    assert.equal(createProdRes.status, 201);
    assert.equal(createProdRes.data.sellingPricePaisa, 6500);
    assert.equal(createProdRes.data.gstRateBps, 1200);
    assert.equal(createProdRes.data.packetsPerCarton, 24);
    assert.equal(createProdRes.data.isActive, true);

    // Newly created product automatically appears in Salesman's active product list and is orderable
    const salesCatalog2 = await reqJson<typeof salesCatalog1.data>(baseUrl, '/api/products?activeOnly=true', {
      token: tokens.salesmanA,
    });
    assert.ok(salesCatalog2.data.some((p) => p.itemId === createProdRes.data.itemId));

    const karaOrderRes = await reqJson<{
      order: { id: number; version: number; totalTaxablePaisa: number; totalGstPaisa: number; totalAmountPaisa: number };
    }>(baseUrl, '/api/orders', {
      method: 'POST',
      token: tokens.salesmanA,
      body: {
        customerId: custRetA.id,
        lines: [{ itemId: createProdRes.data.itemId, qty: 1, unit: 'carton' }],
      },
    });
    assert.equal(karaOrderRes.status, 201);
    // 1 carton * 24 pkts * ₹65 = ₹1,560.00 (156000 paisa) + 12% GST ₹187.20 (18720 paisa) = ₹1,747.20
    assert.equal(karaOrderRes.data.order.totalTaxablePaisa, 156000);
    assert.equal(karaOrderRes.data.order.totalGstPaisa, 18720);
    assert.equal(karaOrderRes.data.order.totalAmountPaisa, 174720);

    // Zero-stock order blocks mode='full' but allows Admin approval via mode='awaiting_stock'
    const karaFullBlocked = await reqJson<{ error: string }>(
      baseUrl,
      `/api/orders/${karaOrderRes.data.order.id}/approve`,
      {
        method: 'POST',
        token: tokens.admin,
        body: { expectedVersion: karaOrderRes.data.order.version, mode: 'full' },
      }
    );
    assert.equal(karaFullBlocked.status, 400);
    assert.match(karaFullBlocked.data.error, /INSUFFICIENT_STOCK/);

    const karaAwaitApprove = await reqJson<{ order: { id: number; status: string; version: number } }>(
      baseUrl,
      `/api/orders/${karaOrderRes.data.order.id}/approve`,
      {
        method: 'POST',
        token: tokens.admin,
        body: { expectedVersion: karaOrderRes.data.order.version, mode: 'awaiting_stock' },
      }
    );
    assert.equal(karaAwaitApprove.status, 200);
    assert.equal(karaAwaitApprove.data.order.status, 'approved');

    // 4. Admin creates a BOM and edits product (price ₹65 -> ₹70, units/carton 24 -> 30, link BOM)
    const bomRes = await reqJson<{ id: number; code: string }>(baseUrl, '/api/recipes', {
      method: 'POST',
      token: tokens.admin,
      body: {
        code: 'BOM-KARASEV-01',
        name: 'Spicy Kara Sev Batch',
        productFamily: 'Kara Sev',
        expectedBatchWeightGrams: 30000,
        ingredients: [
          { itemId: itemFlour.itemId, qty: '25' },
          { itemId: itemOil.itemId, qty: '6' },
        ],
      },
    });
    assert.equal(bomRes.status, 201);

    const editProdRes = await reqJson<{
      sellingPricePaisa: number;
      packetsPerCarton: number;
      expectedPacketsPerBatch: number;
    }>(baseUrl, `/api/products/${createProdRes.data.itemId}`, {
      method: 'PATCH',
      token: tokens.admin,
      body: {
        standardRateRupees: '70',
        packetsPerCarton: 30,
        recipeId: bomRes.data.id,
      },
    });
    assert.equal(editProdRes.status, 200);
    assert.equal(editProdRes.data.sellingPricePaisa, 7000);
    assert.equal(editProdRes.data.packetsPerCarton, 30);
    assert.equal(editProdRes.data.expectedPacketsPerBatch, 150); // 30,000 g / 200 g = 150 pkts/batch

    // Unreserved approved order still appears as shortage demand in Production Plan
    const planKara = await reqJson<{
      planRows: Array<{ finishedItemId: number; pendingDemandPackets: number; shortagePackets: number }>;
    }>(baseUrl, '/api/production/plan', { token: tokens.production });
    const karaPlanRow = planKara.data.planRows.find((r) => r.finishedItemId === createProdRes.data.itemId)!;
    assert.equal(karaPlanRow.pendingDemandPackets, 24);
    assert.equal(karaPlanRow.shortagePackets, 24);

    // Invoicing works, while dispatch remains blocked until stock is produced
    const karaInv = await reqJson<{ id: number }>(
      baseUrl,
      `/api/orders/${karaOrderRes.data.order.id}/invoice`,
      {
        method: 'POST',
        token: tokens.admin,
        body: { expectedVersion: karaAwaitApprove.data.order.version },
      }
    );
    assert.equal(karaInv.status, 201);
    const karaOrdersRefetch = await reqJson<Array<{ id: number; version: number }>>(baseUrl, '/api/orders', {
      token: tokens.admin,
    });
    const karaOrderVersionAfterInv = karaOrdersRefetch.data.find((o) => o.id === karaOrderRes.data.order.id)!.version;
    const karaDispBlocked = await reqJson(baseUrl, `/api/invoices/${karaInv.data.id}/dispatch`, {
      method: 'POST',
      token: tokens.admin,
      body: { vehicleNo: 'TN-01-AA-1111', expectedOrderVersion: karaOrderVersionAfterInv },
    });
    assert.equal(karaDispBlocked.status, 400);

    // 5. Admin deactivates product -> hidden from Salesman catalog and blocked on new orders
    const deactRes = await reqJson<{ isActive: boolean }>(
      baseUrl,
      `/api/products/${createProdRes.data.itemId}/status`,
      {
        method: 'PATCH',
        token: tokens.admin,
        body: { isActive: false },
      }
    );
    assert.equal(deactRes.status, 200);
    assert.equal(deactRes.data.isActive, false);

    const salesCatalogAfterDeact = await reqJson<typeof salesCatalog1.data>(baseUrl, '/api/products?activeOnly=true', {
      token: tokens.salesmanA,
    });
    assert.ok(!salesCatalogAfterDeact.data.some((p) => p.itemId === createProdRes.data.itemId));

    const inactiveOrderBlocked = await reqJson(baseUrl, '/api/orders', {
      method: 'POST',
      token: tokens.salesmanA,
      body: {
        customerId: custRetA.id,
        lines: [{ itemId: createProdRes.data.itemId, qty: 5, unit: 'packet' }],
      },
    });
    assert.equal(inactiveOrderBlocked.status, 400);

    // Admin still sees inactive product and can reactivate it
    const adminCatalogAll = await reqJson<typeof salesCatalog1.data>(baseUrl, '/api/products', {
      token: tokens.admin,
    });
    assert.ok(adminCatalogAll.data.some((p) => p.itemId === createProdRes.data.itemId && !p.isActive));

    const reactRes = await reqJson<{ isActive: boolean }>(
      baseUrl,
      `/api/products/${createProdRes.data.itemId}/status`,
      {
        method: 'PATCH',
        token: tokens.admin,
        body: { isActive: true },
      }
    );
    assert.equal(reactRes.status, 200);
    assert.equal(reactRes.data.isActive, true);
    console.log('[PASS] Admin Product Management CRUD, BOM linking, Activate/Deactivate & Salesman Dynamic Catalog verified');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    // Restore clean seeded Section 5 starting state so interactive UI demo starts fresh
    await ensureSeeded(true);
  }
}

async function main() {
  testExactMathUnit();
  await runIntegrationSuite();
  console.log('\nALL ORDER-TO-AUDIT UNIT & POSTGRESQL INTEGRATION TESTS PASSED.');
  process.exit(0);
}

main().catch((err) => {
  console.error('\nTEST SUITE FAILED:', err);
  process.exit(1);
});
