import crypto from 'node:crypto';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  companySettings,
  items,
  orderItems,
  orders,
  productionMaterials,
  productionRuns,
  purchaseItems,
  purchases,
  recipeIngredients,
  recipes,
  stockLedger,
  stockReservations,
  suppliers,
} from '../db/schema.ts';
import {
  computeBps,
  computeLineCostFromMilli,
  displayQtyToMilli,
  divideRoundHalfUp,
  milliToDisplayNumberString,
  rupeesInputToPaisa,
} from '../lib/math.ts';
import type { AuthenticatedUser } from '../middleware/auth.ts';
import { recordAudit } from './audit.ts';
import {
  getAllStockSnapshots,
  lockAndGetItemBalance,
  postStockInward,
  postStockOutward,
} from './inventory.ts';

export interface PurchaseLineInput {
  itemId: number;
  qty: string;
  rateRupees: string;
  gstRateBps?: number;
  batchNo?: string;
  expiryDate?: string;
}

export async function recordPurchase(
  actor: AuthenticatedUser,
  input: {
    supplierId: number;
    billNo: string;
    billDate: string;
    notes?: string;
    lines: PurchaseLineInput[];
  }
) {
  if (!input.lines || input.lines.length === 0) {
    throw new Error('At least one purchase line item is required.');
  }

  return await db.transaction(async (tx) => {
    const supplierId = Number(input.supplierId);
    const [sup] = await tx.select().from(suppliers).where(eq(suppliers.id, supplierId));
    if (!sup) throw new Error('Supplier not found.');

    let totalTaxablePaisa = 0;
    let totalGstPaisa = 0;
    const preparedLines: Array<{
      itemId: number;
      qtyMilli: number;
      inputQty: string;
      ratePaisa: number;
      gstRateBps: number;
      lineTaxablePaisa: number;
      lineGstPaisa: number;
      lineTotalPaisa: number;
      batchNo: string;
      expiryDate: string;
    }> = [];

    for (const line of input.lines) {
      const lineItemId = Number(line.itemId);
      const [item] = await tx.select().from(items).where(eq(items.id, lineItemId));
      if (!item) throw new Error(`Item #${line.itemId} not found.`);

      const qtyMilli = displayQtyToMilli(line.qty, item.unitScaleToBase);
      if (qtyMilli <= 0) throw new Error(`Quantity for ${item.name} must be positive.`);

      const ratePaisa = rupeesInputToPaisa(line.rateRupees);
      if (ratePaisa <= 0) throw new Error(`Rate for ${item.name} must be positive.`);

      const gstRateBps = line.gstRateBps ?? item.gstRateBps ?? 0;
      const lineTaxablePaisa = computeLineCostFromMilli(qtyMilli, item.unitScaleToBase, ratePaisa);
      const lineGstPaisa = computeBps(lineTaxablePaisa, gstRateBps);
      const lineTotalPaisa = lineTaxablePaisa + lineGstPaisa;

      totalTaxablePaisa += lineTaxablePaisa;
      totalGstPaisa += lineGstPaisa;

      preparedLines.push({
        itemId: item.id,
        qtyMilli,
        inputQty: String(line.qty),
        ratePaisa,
        gstRateBps,
        lineTaxablePaisa,
        lineGstPaisa,
        lineTotalPaisa,
        batchNo: line.batchNo ?? '',
        expiryDate: line.expiryDate ?? '',
      });
    }

    const tempPurNo = `PUR-TMP-${crypto.randomUUID()}`;
    const [inserted] = await tx
      .insert(purchases)
      .values({
        purchaseNo: tempPurNo,
        supplierId,
        billNo: String(input.billNo),
        billDate: String(input.billDate),
        receivedById: actor.id,
        totalTaxablePaisa,
        totalGstPaisa,
        totalAmountPaisa: totalTaxablePaisa + totalGstPaisa,
        notes: input.notes ?? '',
        createdAt: new Date(),
      })
      .returning();

    const purchaseNo = `PUR-${new Date().getFullYear()}-${String(inserted.id).padStart(4, '0')}`;
    const [created] = await tx
      .update(purchases)
      .set({ purchaseNo })
      .where(eq(purchases.id, inserted.id))
      .returning();

    for (const pl of preparedLines) {
      await tx.insert(purchaseItems).values({
        purchaseId: created.id,
        itemId: pl.itemId,
        qtyMilli: pl.qtyMilli,
        inputQty: pl.inputQty,
        ratePaisaPerDisplayUnit: pl.ratePaisa,
        gstRateBps: pl.gstRateBps,
        lineTaxablePaisa: pl.lineTaxablePaisa,
        lineGstPaisa: pl.lineGstPaisa,
        lineTotalPaisa: pl.lineTotalPaisa,
        batchNo: pl.batchNo,
        expiryDate: pl.expiryDate,
      });

      await postStockInward(tx, {
        itemId: pl.itemId,
        qtyInMilli: pl.qtyMilli,
        unitCostPaisaPerDisplay: pl.ratePaisa,
        totalValuePaisa: pl.lineTaxablePaisa,
        movementType: 'purchase',
        sourceType: 'purchase',
        sourceId: created.id,
        sourceRef: created.purchaseNo,
        batchNo: pl.batchNo,
        expiryDate: pl.expiryDate,
        notes: `Bill ${input.billNo} from ${sup.name}`,
        createdById: actor.id,
      });
    }

    await recordAudit(tx, {
      entityType: 'purchase',
      entityId: created.id,
      entityRef: created.purchaseNo,
      action: 'purchase_recorded',
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      afterJson: {
        purchaseNo: created.purchaseNo,
        billNo: created.billNo,
        totalAmountPaisa: created.totalAmountPaisa,
      },
      note: `Recorded purchase ${created.purchaseNo} (${sup.name})`,
    });

    return created;
  });
}

export async function getPurchasesList() {
  const [purRows, supRows, lineRows, itemRows] = await Promise.all([
    db.select().from(purchases).orderBy(desc(purchases.id)),
    db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers),
    db.select().from(purchaseItems),
    db.select({ id: items.id, name: items.name, displayUnit: items.displayUnit }).from(items),
  ]);

  const supMap = new Map(supRows.map((s) => [s.id, s]));
  const itemMap = new Map(itemRows.map((it) => [it.id, it]));

  const linesByPur = new Map<
    number,
    Array<{
      purchaseId: number;
      itemId: number;
      itemName: string;
      displayUnit: string;
      inputQty: string;
      ratePaisaPerDisplayUnit: number;
      lineTaxablePaisa: number;
      lineGstPaisa: number;
      lineTotalPaisa: number;
      batchNo: string;
      expiryDate: string;
    }>
  >();

  for (const l of lineRows) {
    const it = itemMap.get(l.itemId);
    if (!it) continue;
    const arr = linesByPur.get(l.purchaseId) ?? [];
    arr.push({
      purchaseId: l.purchaseId,
      itemId: l.itemId,
      itemName: it.name,
      displayUnit: it.displayUnit,
      inputQty: l.inputQty,
      ratePaisaPerDisplayUnit: l.ratePaisaPerDisplayUnit,
      lineTaxablePaisa: l.lineTaxablePaisa,
      lineGstPaisa: l.lineGstPaisa,
      lineTotalPaisa: l.lineTotalPaisa,
      batchNo: l.batchNo,
      expiryDate: l.expiryDate,
    });
    linesByPur.set(l.purchaseId, arr);
  }

  return purRows
    .map((p) => {
      const sup = supMap.get(p.supplierId);
      if (!sup) return null;
      return {
        id: p.id,
        purchaseNo: p.purchaseNo,
        supplierId: p.supplierId,
        supplierName: sup.name,
        billNo: p.billNo,
        billDate: p.billDate,
        totalTaxablePaisa: p.totalTaxablePaisa,
        totalGstPaisa: p.totalGstPaisa,
        totalAmountPaisa: p.totalAmountPaisa,
        notes: p.notes,
        createdAt: p.createdAt,
        lines: linesByPur.get(p.id) ?? [],
      };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);
}

export async function getProductionPlan() {
  const [snapshots, pendingOrders, approvedOrders, allRecipes, allIngs] = await Promise.all([
    getAllStockSnapshots(),
    db.select({ id: orders.id }).from(orders).where(inArray(orders.status, ['submitted', 'on_hold'])),
    db.select({ id: orders.id }).from(orders).where(eq(orders.status, 'approved')),
    db.select().from(recipes),
    db.select().from(recipeIngredients),
  ]);

  const snapMap = new Map(snapshots.map((s) => [s.itemId, s]));
  const pendingOrderIds = pendingOrders.map((o) => o.id);
  const approvedOrderIds = approvedOrders.map((o) => o.id);
  const demandByItem = new Map<number, number>();

  if (pendingOrderIds.length > 0) {
    const oItems = await db
      .select()
      .from(orderItems)
      .where(inArray(orderItems.orderId, pendingOrderIds));
    for (const oi of oItems) {
      demandByItem.set(oi.itemId, (demandByItem.get(oi.itemId) ?? 0) + oi.approvedPackets);
    }
  }

  if (approvedOrderIds.length > 0) {
    const [appItems, appRes] = await Promise.all([
      db.select().from(orderItems).where(inArray(orderItems.orderId, approvedOrderIds)),
      db
        .select()
        .from(stockReservations)
        .where(and(eq(stockReservations.status, 'active'), inArray(stockReservations.orderId, approvedOrderIds))),
    ]);

    const reservedByOrderItem = new Map<string, number>();
    for (const r of appRes) {
      const snap = snapMap.get(r.itemId);
      const scale = snap?.unitScaleToBase ?? 1;
      const pkts = Math.floor(r.reservedQtyMilli / (1000 * scale));
      const key = `${r.orderId}:${r.itemId}`;
      reservedByOrderItem.set(key, (reservedByOrderItem.get(key) ?? 0) + pkts);
    }
    for (const oi of appItems) {
      const key = `${oi.orderId}:${oi.itemId}`;
      const resPkts = reservedByOrderItem.get(key) ?? 0;
      const unreserved = Math.max(0, oi.approvedPackets - resPkts);
      if (unreserved > 0) {
        demandByItem.set(oi.itemId, (demandByItem.get(oi.itemId) ?? 0) + unreserved);
      }
    }
  }

  const fgItems = snapshots.filter((s) => s.category === 'finished_good' && s.recipeId);
  const recipeMap = new Map(allRecipes.map((r) => [r.id, r]));

  const planRows = fgItems.map((fg) => {
    const pendingDemandPackets = demandByItem.get(fg.itemId) ?? 0;
    const availablePackets = Math.floor(fg.availableMilli / (1000 * fg.unitScaleToBase));
    const onHandPackets = Math.floor(fg.onHandMilli / (1000 * fg.unitScaleToBase));
    const reservedPackets = Math.floor(fg.reservedMilli / (1000 * fg.unitScaleToBase));
    const shortagePackets = Math.max(0, pendingDemandPackets - availablePackets);

    const recipe = fg.recipeId ? recipeMap.get(fg.recipeId) : null;
    const expectedPacketsPerBatch =
      recipe && fg.packWeightGrams ? Math.floor(recipe.expectedBatchWeightGrams / fg.packWeightGrams) : 200;

    const batchesNeeded =
      shortagePackets > 0 ? Math.ceil(shortagePackets / expectedPacketsPerBatch) : 0;

    const materialChecks: Array<{
      itemId: number;
      itemName: string;
      role: 'raw_material' | 'packaging';
      displayUnit: string;
      requiredDisplay: string;
      availableDisplay: string;
      shortageDisplay: string;
      isShort: boolean;
    }> = [];

    if (batchesNeeded > 0 && recipe) {
      const ings = allIngs.filter((i) => i.recipeId === recipe.id);
      for (const ing of ings) {
        const mat = snapMap.get(ing.itemId);
        if (!mat) continue;
        const reqMilli = ing.qtyMilliPerBatch * batchesNeeded;
        const shortMilli = Math.max(0, reqMilli - mat.availableMilli);
        materialChecks.push({
          itemId: mat.itemId,
          itemName: mat.name,
          role: 'raw_material',
          displayUnit: mat.displayUnit,
          requiredDisplay: milliToDisplayNumberString(reqMilli, mat.unitScaleToBase),
          availableDisplay: mat.availableDisplay,
          shortageDisplay: milliToDisplayNumberString(shortMilli, mat.unitScaleToBase),
          isShort: shortMilli > 0,
        });
      }
      if (fg.pouchItemId) {
        const pouch = snapMap.get(fg.pouchItemId);
        if (pouch) {
          const reqPackets = batchesNeeded * expectedPacketsPerBatch;
          const reqMilli = reqPackets * 1000 * pouch.unitScaleToBase;
          const shortMilli = Math.max(0, reqMilli - pouch.availableMilli);
          materialChecks.push({
            itemId: pouch.itemId,
            itemName: pouch.name,
            role: 'packaging',
            displayUnit: pouch.displayUnit,
            requiredDisplay: milliToDisplayNumberString(reqMilli, pouch.unitScaleToBase),
            availableDisplay: pouch.availableDisplay,
            shortageDisplay: milliToDisplayNumberString(shortMilli, pouch.unitScaleToBase),
            isShort: shortMilli > 0,
          });
        }
      }
      if (fg.cartonItemId && fg.packetsPerCarton) {
        const carton = snapMap.get(fg.cartonItemId);
        if (carton) {
          const reqCartons = Math.ceil((batchesNeeded * expectedPacketsPerBatch) / fg.packetsPerCarton);
          const reqMilli = reqCartons * 1000 * carton.unitScaleToBase;
          const shortMilli = Math.max(0, reqMilli - carton.availableMilli);
          materialChecks.push({
            itemId: carton.itemId,
            itemName: carton.name,
            role: 'packaging',
            displayUnit: carton.displayUnit,
            requiredDisplay: milliToDisplayNumberString(reqMilli, carton.unitScaleToBase),
            availableDisplay: carton.availableDisplay,
            shortageDisplay: milliToDisplayNumberString(shortMilli, carton.unitScaleToBase),
            isShort: shortMilli > 0,
          });
        }
      }
    }

    return {
      finishedItemId: fg.itemId,
      productName: fg.name,
      sku: fg.sku,
      recipeId: fg.recipeId,
      recipeName: recipe?.name ?? '',
      expectedPacketsPerBatch,
      onHandPackets,
      reservedPackets,
      availablePackets,
      pendingDemandPackets,
      shortagePackets,
      batchesNeeded,
      hasMaterialShortage: materialChecks.some((m) => m.isShort),
      materialChecks,
    };
  });

  const lowMaterials = snapshots.filter(
    (s) => (s.category === 'raw_material' || s.category === 'packaging') && s.isLowStock
  );

  return {
    planRows,
    lowMaterials,
    pendingOrdersCount: pendingOrders.length,
  };
}

export async function startProductionRun(
  actor: AuthenticatedUser,
  input: {
    finishedItemId: number;
    batchCount?: string;
    issues: Array<{ itemId: number; issuedQty: string }>;
    batchCode?: string;
    expiryDate?: string;
  }
) {
  return await db.transaction(async (tx) => {
    const [fg] = await tx.select().from(items).where(eq(items.id, Number(input.finishedItemId)));
    if (!fg || fg.category !== 'finished_good' || !fg.recipeId) {
      throw new Error('Selected product does not have a valid recipe (BOM).');
    }
    const [recipe] = await tx.select().from(recipes).where(eq(recipes.id, fg.recipeId));
    if (!recipe) throw new Error('Recipe not found.');

    const [settings] = await tx.select().from(companySettings).limit(1);
    const toleranceBps = settings?.varianceToleranceBps ?? 300;

    const batchCountMilli = displayQtyToMilli(input.batchCount || '1', 1);
    if (batchCountMilli <= 0) throw new Error('Batch count must be positive.');

    const packetsPerBatch = fg.packWeightGrams
      ? Math.floor(recipe.expectedBatchWeightGrams / fg.packWeightGrams)
      : 200;
    const expectedPackets = divideRoundHalfUp(packetsPerBatch * batchCountMilli, 1000);

    const tempRunNo = `RUN-TMP-${crypto.randomUUID()}`;
    const [inserted] = await tx
      .insert(productionRuns)
      .values({
        runNo: tempRunNo,
        recipeId: recipe.id,
        finishedItemId: fg.id,
        batchCountMilli,
        expectedPackets,
        actualGoodPackets: 0,
        damagedPouches: 0,
        cartonsUsed: 0,
        loosePackets: 0,
        labourCostPaisa: 0,
        gasPowerCostPaisa: 0,
        otherOverheadPaisa: 0,
        rawMaterialCostPaisa: 0,
        packagingCostPaisa: 0,
        totalCostPaisa: 0,
        costPerPacketPaisa: 0,
        status: 'in_progress',
        yieldVarianceBps: 0,
        varianceFlagged: false,
        varianceSummary: '',
        varianceReason: '',
        overheadsAfterDispatch: false,
        batchCode: input.batchCode || '',
        expiryDate: input.expiryDate || '2027-05-31',
        startedById: actor.id,
        closedById: null,
        startedAt: new Date(),
        version: 1,
      })
      .returning();

    const runNo = `RUN-${new Date().getFullYear()}-${String(inserted.id).padStart(4, '0')}`;
    const batchCode = input.batchCode || runNo;
    const [runDoc] = await tx
      .update(productionRuns)
      .set({ runNo, batchCode })
      .where(eq(productionRuns.id, inserted.id))
      .returning();

    const ings = await tx.select().from(recipeIngredients).where(eq(recipeIngredients.recipeId, recipe.id));
    const issueMap = new Map<number, string>();
    for (const iss of input.issues || []) {
      issueMap.set(Number(iss.itemId), String(iss.issuedQty));
    }

    let totalRawCostPaisa = 0;
    let anyVarianceFlagged = false;
    const varMessages: string[] = [];

    for (const ing of ings) {
      const [matItem] = await tx.select().from(items).where(eq(items.id, ing.itemId));
      if (!matItem) continue;

      const plannedMilli = divideRoundHalfUp(ing.qtyMilliPerBatch * batchCountMilli, 1000);
      const issuedStr = issueMap.get(ing.itemId);
      const issuedMilli =
        issuedStr !== undefined
          ? displayQtyToMilli(issuedStr, matItem.unitScaleToBase)
          : plannedMilli;

      if (issuedMilli <= 0) {
        throw new Error(`Issued quantity for ${matItem.name} must be positive.`);
      }

      const outRes = await postStockOutward(tx, {
        itemId: matItem.id,
        qtyOutMilli: issuedMilli,
        movementType: 'production_issue',
        sourceType: 'production_run',
        sourceId: runDoc.id,
        sourceRef: runDoc.runNo,
        notes: `Issued to ${runDoc.runNo} (${fg.name})`,
        createdById: actor.id,
      });

      totalRawCostPaisa += outRes.valueOutPaisa;

      const diffMilli = issuedMilli - plannedMilli;
      const varianceBps = plannedMilli > 0 ? divideRoundHalfUp(diffMilli * 10000, plannedMilli) : 0;
      const varianceFlagged = Math.abs(varianceBps) > toleranceBps;
      if (varianceFlagged) {
        anyVarianceFlagged = true;
        varMessages.push(
          `${matItem.name} consumption variance ${varianceBps > 0 ? '+' : ''}${(varianceBps / 100).toFixed(2)}%`
        );
      }

      await tx.insert(productionMaterials).values({
        runId: runDoc.id,
        itemId: matItem.id,
        plannedQtyMilli: plannedMilli,
        issuedQtyMilli: issuedMilli,
        extraIssuedQtyMilli: 0,
        returnedQtyMilli: 0,
        netConsumedQtyMilli: issuedMilli,
        ratePaisaAtIssue: outRes.unitCostPaisaPerDisplay,
        costPaisa: outRes.valueOutPaisa,
        varianceBps,
        varianceFlagged,
        varianceReason: '',
      });
    }

    const [updatedRun] = await tx
      .update(productionRuns)
      .set({
        rawMaterialCostPaisa: totalRawCostPaisa,
        totalCostPaisa: totalRawCostPaisa,
        varianceFlagged: anyVarianceFlagged,
        varianceSummary: varMessages.join('; '),
      })
      .where(eq(productionRuns.id, runDoc.id))
      .returning();

    await recordAudit(tx, {
      entityType: 'production_run',
      entityId: runDoc.id,
      entityRef: runDoc.runNo,
      action: 'run_started',
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      afterJson: {
        runNo: runDoc.runNo,
        product: fg.name,
        expectedPackets,
        rawMaterialCostPaisa: totalRawCostPaisa,
        varianceFlagged: anyVarianceFlagged,
      },
      note: `Started ${runDoc.runNo} for ${fg.name} (expected ${expectedPackets} pkts)`,
    });

    return updatedRun;
  });
}

export async function adjustRunMaterial(
  actor: AuthenticatedUser,
  runId: number,
  input: {
    itemId: number;
    actionType: 'extra_issue' | 'return_unused';
    qty: string;
    note?: string;
  }
) {
  return await db.transaction(async (tx) => {
    const rId = Number(runId);
    const iId = Number(input.itemId);

    const [run] = await tx.select().from(productionRuns).where(eq(productionRuns.id, rId)).for('update');
    if (!run) throw new Error('Production run not found.');
    if (run.status === 'closed') throw new Error('Closed runs cannot be modified.');

    const [mat] = await tx
      .select()
      .from(productionMaterials)
      .where(and(eq(productionMaterials.runId, rId), eq(productionMaterials.itemId, iId)));
    if (!mat) throw new Error('Material line not found on this run.');

    const [item] = await tx.select().from(items).where(eq(items.id, iId));
    if (!item) throw new Error('Item not found.');

    const [settings] = await tx.select().from(companySettings).limit(1);
    const toleranceBps = settings?.varianceToleranceBps ?? 300;

    const deltaMilli = displayQtyToMilli(input.qty, item.unitScaleToBase);
    if (deltaMilli <= 0) throw new Error('Quantity must be positive.');

    let newExtra = mat.extraIssuedQtyMilli;
    let newReturned = mat.returnedQtyMilli;
    let newCost = mat.costPaisa;

    if (input.actionType === 'extra_issue') {
      const outRes = await postStockOutward(tx, {
        itemId: item.id,
        qtyOutMilli: deltaMilli,
        movementType: 'production_issue',
        sourceType: 'production_run',
        sourceId: run.id,
        sourceRef: run.runNo,
        notes: input.note || `Extra issue for ${run.runNo}`,
        createdById: actor.id,
      });
      newExtra += deltaMilli;
      newCost += outRes.valueOutPaisa;
    } else {
      if (deltaMilli > mat.netConsumedQtyMilli) {
        throw new Error('Cannot return more material than net consumed on this run.');
      }
      const valReturn = divideRoundHalfUp(deltaMilli * mat.costPaisa, mat.netConsumedQtyMilli);
      await postStockInward(tx, {
        itemId: item.id,
        qtyInMilli: deltaMilli,
        unitCostPaisaPerDisplay: mat.ratePaisaAtIssue,
        totalValuePaisa: valReturn,
        movementType: 'production_return',
        sourceType: 'production_run',
        sourceId: run.id,
        sourceRef: run.runNo,
        notes: input.note || `Unused material returned from ${run.runNo}`,
        createdById: actor.id,
      });
      newReturned += deltaMilli;
      newCost -= valReturn;
    }

    const newNet = mat.issuedQtyMilli + newExtra - newReturned;
    const diff = newNet - mat.plannedQtyMilli;
    const varianceBps = mat.plannedQtyMilli > 0 ? divideRoundHalfUp(diff * 10000, mat.plannedQtyMilli) : 0;
    const varianceFlagged = Math.abs(varianceBps) > toleranceBps;

    await tx
      .update(productionMaterials)
      .set({
        extraIssuedQtyMilli: newExtra,
        returnedQtyMilli: newReturned,
        netConsumedQtyMilli: newNet,
        costPaisa: newCost,
        varianceBps,
        varianceFlagged,
      })
      .where(eq(productionMaterials.id, mat.id));

    const allMats = await tx.select().from(productionMaterials).where(eq(productionMaterials.runId, rId));
    const totalRaw = allMats.reduce((sum, m) => sum + m.costPaisa, 0);
    const totalCost =
      totalRaw + run.packagingCostPaisa + run.labourCostPaisa + run.gasPowerCostPaisa + run.otherOverheadPaisa;
    const costPerPkt = run.actualGoodPackets > 0 ? divideRoundHalfUp(totalCost, run.actualGoodPackets) : 0;
    const anyFlagged = allMats.some((m) => m.varianceFlagged) || Math.abs(run.yieldVarianceBps) > toleranceBps;

    await tx
      .update(productionRuns)
      .set({
        rawMaterialCostPaisa: totalRaw,
        totalCostPaisa: totalCost,
        costPerPacketPaisa: costPerPkt,
        varianceFlagged: anyFlagged,
        version: run.version + 1,
      })
      .where(eq(productionRuns.id, run.id));

    await recordAudit(tx, {
      entityType: 'production_run',
      entityId: run.id,
      entityRef: run.runNo,
      action: input.actionType,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      afterJson: { item: item.name, qty: input.qty, newNetMilli: newNet },
      note: `${input.actionType === 'extra_issue' ? 'Extra issue' : 'Returned'} ${input.qty} ${item.displayUnit} of ${item.name}`,
    });

    return { ok: true };
  });
}

export async function recordProductionOutput(
  actor: AuthenticatedUser,
  runId: number,
  input: {
    actualGoodPackets: number;
    damagedPouches: number;
    cartonsUsed: number;
    expectedVersion: number;
    varianceReason?: string;
  }
) {
  return await db.transaction(async (tx) => {
    const rId = Number(runId);

    const [run] = await tx.select().from(productionRuns).where(eq(productionRuns.id, rId)).for('update');
    if (!run) throw new Error('Production run not found.');
    if (run.version !== input.expectedVersion) {
      throw new Error('CONFLICT: This production run was modified by another user. Please refresh.');
    }
    if (run.status !== 'in_progress') {
      throw new Error('Output can only be recorded for runs in progress.');
    }
    if (input.actualGoodPackets <= 0) throw new Error('Actual good packets must be positive.');
    if (input.damagedPouches < 0 || input.cartonsUsed < 0) {
      throw new Error('Damaged pouches and cartons cannot be negative.');
    }

    const [fg] = await tx.select().from(items).where(eq(items.id, run.finishedItemId));
    if (!fg) throw new Error('Finished item not found.');

    const [settings] = await tx.select().from(companySettings).limit(1);
    const toleranceBps = settings?.varianceToleranceBps ?? 300;

    let packagingCostPaisa = 0;

    if (fg.pouchItemId) {
      const pouchesTotal = input.actualGoodPackets + input.damagedPouches;
      if (pouchesTotal > 0) {
        const [pouchItem] = await tx.select().from(items).where(eq(items.id, fg.pouchItemId));
        if (pouchItem) {
          const outRes = await postStockOutward(tx, {
            itemId: pouchItem.id,
            qtyOutMilli: pouchesTotal * 1000 * pouchItem.unitScaleToBase,
            movementType: 'packaging_consume',
            sourceType: 'production_run',
            sourceId: run.id,
            sourceRef: run.runNo,
            notes: `${input.actualGoodPackets} good + ${input.damagedPouches} damaged pouches`,
            createdById: actor.id,
          });
          packagingCostPaisa += outRes.valueOutPaisa;
        }
      }
    }

    if (fg.cartonItemId && input.cartonsUsed > 0) {
      const [cartonItem] = await tx.select().from(items).where(eq(items.id, fg.cartonItemId));
      if (cartonItem) {
        const outRes = await postStockOutward(tx, {
          itemId: cartonItem.id,
          qtyOutMilli: input.cartonsUsed * 1000 * cartonItem.unitScaleToBase,
          movementType: 'packaging_consume',
          sourceType: 'production_run',
          sourceId: run.id,
          sourceRef: run.runNo,
          notes: `${input.cartonsUsed} cartons packed on ${run.runNo}`,
          createdById: actor.id,
        });
        packagingCostPaisa += outRes.valueOutPaisa;
      }
    }

    const pktsPerCarton = fg.packetsPerCarton ?? 20;
    const packedInCartons = input.cartonsUsed * pktsPerCarton;
    if (packedInCartons > input.actualGoodPackets) {
      throw new Error(
        `Cartons used (${input.cartonsUsed} x ${pktsPerCarton} = ${packedInCartons} pkts) exceeds good output (${input.actualGoodPackets} pkts).`
      );
    }
    const loosePackets = input.actualGoodPackets - packedInCartons;

    const yieldDiff = input.actualGoodPackets - run.expectedPackets;
    const yieldVarianceBps =
      run.expectedPackets > 0 ? divideRoundHalfUp(yieldDiff * 10000, run.expectedPackets) : 0;

    const mats = await tx.select().from(productionMaterials).where(eq(productionMaterials.runId, run.id));
    const matFlagged = mats.some((m) => m.varianceFlagged);
    const yieldFlagged = Math.abs(yieldVarianceBps) > toleranceBps;
    const varianceFlagged = matFlagged || yieldFlagged;

    const summaryParts: string[] = [];
    for (const m of mats) {
      if (m.varianceFlagged) {
        const [mItem] = await tx.select().from(items).where(eq(items.id, m.itemId));
        summaryParts.push(
          `${mItem?.name ?? 'Material'} ${m.varianceBps > 0 ? '+' : ''}${(m.varianceBps / 100).toFixed(2)}%`
        );
      }
    }
    if (yieldFlagged) {
      summaryParts.push(
        `Yield ${input.actualGoodPackets} vs ${run.expectedPackets} (${yieldVarianceBps > 0 ? '+' : ''}${(yieldVarianceBps / 100).toFixed(2)}%)`
      );
    }

    const totalCostPaisa =
      run.rawMaterialCostPaisa + packagingCostPaisa + run.labourCostPaisa + run.gasPowerCostPaisa + run.otherOverheadPaisa;
    const costPerPacketPaisa = divideRoundHalfUp(totalCostPaisa, input.actualGoodPackets);

    await postStockInward(tx, {
      itemId: fg.id,
      qtyInMilli: input.actualGoodPackets * 1000 * fg.unitScaleToBase,
      unitCostPaisaPerDisplay: costPerPacketPaisa,
      totalValuePaisa: totalCostPaisa,
      movementType: 'production_output',
      sourceType: 'production_run',
      sourceId: run.id,
      sourceRef: run.runNo,
      batchNo: run.batchCode || run.runNo,
      expiryDate: run.expiryDate,
      notes: `Output ${input.actualGoodPackets} pkts (${input.cartonsUsed} full cartons + ${loosePackets} loose)`,
      createdById: actor.id,
    });

    const [updated] = await tx
      .update(productionRuns)
      .set({
        actualGoodPackets: input.actualGoodPackets,
        damagedPouches: input.damagedPouches,
        cartonsUsed: input.cartonsUsed,
        loosePackets,
        packagingCostPaisa,
        totalCostPaisa,
        costPerPacketPaisa,
        yieldVarianceBps,
        varianceFlagged,
        varianceSummary: summaryParts.join('; '),
        varianceReason: input.varianceReason ?? run.varianceReason,
        status: 'completed_pending_review',
        completedAt: new Date(),
        version: run.version + 1,
      })
      .where(and(eq(productionRuns.id, run.id), eq(productionRuns.version, run.version)))
      .returning();

    if (!updated) throw new Error('CONFLICT: Run modified concurrently.');

    await recordAudit(tx, {
      entityType: 'production_run',
      entityId: run.id,
      entityRef: run.runNo,
      action: 'output_recorded',
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      afterJson: {
        actualGoodPackets: input.actualGoodPackets,
        damagedPouches: input.damagedPouches,
        cartonsUsed: input.cartonsUsed,
        loosePackets,
        yieldVarianceBps,
      },
      note: `Recorded output: ${input.actualGoodPackets} good pkts, ${input.damagedPouches} damaged pouches, ${input.cartonsUsed} cartons`,
    });

    return updated;
  });
}

export async function enterRunOverheads(
  actor: AuthenticatedUser,
  runId: number,
  input: {
    labourRupees: string;
    gasPowerRupees: string;
    otherOverheadRupees?: string;
    varianceReason?: string;
    expectedVersion: number;
  }
) {
  return await db.transaction(async (tx) => {
    const rId = Number(runId);

    const [run] = await tx.select().from(productionRuns).where(eq(productionRuns.id, rId)).for('update');
    if (!run) throw new Error('Production run not found.');
    if (run.version !== input.expectedVersion) {
      throw new Error('CONFLICT: Run was updated by another user. Please refresh.');
    }
    if (run.status === 'closed') {
      throw new Error('Cannot edit overheads on a closed run.');
    }

    const labourCostPaisa = rupeesInputToPaisa(input.labourRupees || '0');
    const gasPowerCostPaisa = rupeesInputToPaisa(input.gasPowerRupees || '0');
    const otherOverheadPaisa = rupeesInputToPaisa(input.otherOverheadRupees || '0');
    if (labourCostPaisa < 0 || gasPowerCostPaisa < 0 || otherOverheadPaisa < 0) {
      throw new Error('Overhead costs cannot be negative.');
    }

    let overheadsAfterDispatch = run.overheadsAfterDispatch;
    if (run.completedAt) {
      const dispOrders = await tx
        .select({ id: orders.id })
        .from(orders)
        .where(and(eq(orders.status, 'dispatched'), gte(orders.dispatchedAt, run.completedAt)));
      if (dispOrders.length > 0) {
        overheadsAfterDispatch = true;
      }
    }

    const totalCostPaisa =
      run.rawMaterialCostPaisa + run.packagingCostPaisa + labourCostPaisa + gasPowerCostPaisa + otherOverheadPaisa;
    const costPerPacketPaisa =
      run.actualGoodPackets > 0 ? divideRoundHalfUp(totalCostPaisa, run.actualGoodPackets) : 0;

    const [updated] = await tx
      .update(productionRuns)
      .set({
        labourCostPaisa,
        gasPowerCostPaisa,
        otherOverheadPaisa,
        totalCostPaisa,
        costPerPacketPaisa,
        overheadsAfterDispatch,
        varianceReason: input.varianceReason !== undefined ? input.varianceReason : run.varianceReason,
        version: run.version + 1,
      })
      .where(and(eq(productionRuns.id, run.id), eq(productionRuns.version, run.version)))
      .returning();

    if (!updated) throw new Error('CONFLICT: Run modified concurrently.');

    await recordAudit(tx, {
      entityType: 'production_run',
      entityId: run.id,
      entityRef: run.runNo,
      action: 'overheads_entered',
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      afterJson: {
        labourCostPaisa,
        gasPowerCostPaisa,
        otherOverheadPaisa,
        totalCostPaisa,
        costPerPacketPaisa,
        overheadsAfterDispatch,
      },
      note: `Entered overheads (Labour ₹${input.labourRupees}, Gas/Power ₹${input.gasPowerRupees})${
        overheadsAfterDispatch ? ' [Entered after dispatch]' : ''
      }`,
    });

    return updated;
  });
}

export async function recordVarianceReason(
  actor: AuthenticatedUser,
  runId: number,
  reason: string,
  materialReasons?: Array<{ materialId: number; reason: string }>
) {
  if (!reason.trim()) throw new Error('Variance explanation reason is required.');

  return await db.transaction(async (tx) => {
    const rId = Number(runId);

    const [run] = await tx.select().from(productionRuns).where(eq(productionRuns.id, rId)).for('update');
    if (!run) throw new Error('Production run not found.');

    const [updated] = await tx
      .update(productionRuns)
      .set({ varianceReason: reason.trim(), version: run.version + 1 })
      .where(eq(productionRuns.id, rId))
      .returning();

    if (materialReasons && materialReasons.length > 0) {
      for (const mr of materialReasons) {
        await tx
          .update(productionMaterials)
          .set({ varianceReason: String(mr.reason).trim() })
          .where(and(eq(productionMaterials.id, Number(mr.materialId)), eq(productionMaterials.runId, rId)));
      }
    }

    await recordAudit(tx, {
      entityType: 'production_run',
      entityId: run.id,
      entityRef: run.runNo,
      action: 'variance_reason_recorded',
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      afterJson: { varianceReason: reason.trim() },
      note: `Variance reason logged: ${reason.trim()}`,
    });

    return updated;
  });
}

export async function closeProductionRun(
  actor: AuthenticatedUser,
  runId: number,
  expectedVersion: number
) {
  return await db.transaction(async (tx) => {
    const rId = Number(runId);

    const [run] = await tx.select().from(productionRuns).where(eq(productionRuns.id, rId)).for('update');
    if (!run) throw new Error('Production run not found.');
    if (run.version !== expectedVersion) {
      throw new Error('CONFLICT: Run was modified by another user. Please refresh.');
    }
    if (run.status !== 'completed_pending_review') {
      throw new Error('Only completed runs awaiting review can be closed.');
    }

    const totalCostPaisa =
      run.rawMaterialCostPaisa +
      run.packagingCostPaisa +
      run.labourCostPaisa +
      run.gasPowerCostPaisa +
      run.otherOverheadPaisa;
    const costPerPacketPaisa =
      run.actualGoodPackets > 0 ? divideRoundHalfUp(totalCostPaisa, run.actualGoodPackets) : 0;

    const overheadDelta = run.labourCostPaisa + run.gasPowerCostPaisa + run.otherOverheadPaisa;
    if (overheadDelta > 0) {
      const bal = await lockAndGetItemBalance(tx, run.finishedItemId);
      if (!run.overheadsAfterDispatch && bal.onHandMilli >= run.actualGoodPackets * 1000) {
        const [postedAgg] = await tx
          .select({
            totalVal: sql<string>`COALESCE(SUM(${stockLedger.valueDeltaPaisa}), 0)`,
          })
          .from(stockLedger)
          .where(
            and(
              eq(stockLedger.sourceType, 'production_run'),
              eq(stockLedger.sourceId, run.id),
              inArray(stockLedger.movementType, ['production_output', 'overhead_allocation'])
            )
          );
        const alreadyPostedVal = Number(postedAgg?.totalVal ?? 0);
        const revalDelta = totalCostPaisa - alreadyPostedVal;
        if (revalDelta !== 0) {
          await tx.insert(stockLedger).values({
            itemId: run.finishedItemId,
            movementType: 'overhead_allocation',
            qtyDeltaMilli: 0,
            unitCostPaisaPerDisplay: costPerPacketPaisa,
            valueDeltaPaisa: revalDelta,
            sourceType: 'production_run',
            sourceId: run.id,
            sourceRef: run.runNo,
            batchNo: run.batchCode || run.runNo,
            expiryDate: run.expiryDate,
            notes: `Overhead capitalization on close (${run.runNo})`,
            createdById: actor.id,
            createdAt: new Date(),
          });
        }
      }
    }

    const [closed] = await tx
      .update(productionRuns)
      .set({
        totalCostPaisa,
        costPerPacketPaisa,
        status: 'closed',
        closedById: actor.id,
        closedAt: new Date(),
        version: run.version + 1,
      })
      .where(and(eq(productionRuns.id, run.id), eq(productionRuns.version, run.version)))
      .returning();

    if (!closed) throw new Error('CONFLICT: Run modified concurrently.');

    await recordAudit(tx, {
      entityType: 'production_run',
      entityId: run.id,
      entityRef: run.runNo,
      action: 'run_closed',
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      afterJson: { totalCostPaisa, costPerPacketPaisa, overheadsAfterDispatch: run.overheadsAfterDispatch },
      note: `Closed ${run.runNo}; final cost per packet: ₹${(costPerPacketPaisa / 100).toFixed(2)}`,
    });

    return closed;
  });
}

export async function getProductionRunsList() {
  const [runs, allRecipes, allItems, allMats, snapshots] = await Promise.all([
    db.select().from(productionRuns).orderBy(desc(productionRuns.id)),
    db.select({ id: recipes.id, name: recipes.name }).from(recipes),
    db
      .select({
        id: items.id,
        name: items.name,
        displayUnit: items.displayUnit,
        unitScaleToBase: items.unitScaleToBase,
        packetsPerCarton: items.packetsPerCarton,
      })
      .from(items),
    db.select().from(productionMaterials),
    getAllStockSnapshots(),
  ]);

  const recipeMap = new Map(allRecipes.map((r) => [r.id, r]));
  const itemMap = new Map(allItems.map((it) => [it.id, it]));
  const snapMap = new Map(snapshots.map((s) => [s.itemId, s]));

  type MaterialView = {
    id: number;
    runId: number;
    itemId: number;
    itemName: string;
    displayUnit: string;
    unitScaleToBase: number;
    plannedQtyMilli: number;
    issuedQtyMilli: number;
    extraIssuedQtyMilli: number;
    returnedQtyMilli: number;
    netConsumedQtyMilli: number;
    ratePaisaAtIssue: number;
    costPaisa: number;
    varianceBps: number;
    varianceFlagged: boolean;
    varianceReason: string;
    plannedDisplay: string;
    issuedDisplay: string;
    netConsumedDisplay: string;
  };

  const matByRun = new Map<number, MaterialView[]>();
  for (const m of allMats) {
    const it = itemMap.get(m.itemId);
    if (!it) continue;
    const arr = matByRun.get(m.runId) ?? [];
    arr.push({
      id: m.id,
      runId: m.runId,
      itemId: m.itemId,
      itemName: it.name,
      displayUnit: it.displayUnit,
      unitScaleToBase: it.unitScaleToBase,
      plannedQtyMilli: m.plannedQtyMilli,
      issuedQtyMilli: m.issuedQtyMilli,
      extraIssuedQtyMilli: m.extraIssuedQtyMilli,
      returnedQtyMilli: m.returnedQtyMilli,
      netConsumedQtyMilli: m.netConsumedQtyMilli,
      ratePaisaAtIssue: m.ratePaisaAtIssue,
      costPaisa: m.costPaisa,
      varianceBps: m.varianceBps,
      varianceFlagged: m.varianceFlagged,
      varianceReason: m.varianceReason,
      plannedDisplay: milliToDisplayNumberString(m.plannedQtyMilli, it.unitScaleToBase),
      issuedDisplay: milliToDisplayNumberString(m.issuedQtyMilli, it.unitScaleToBase),
      netConsumedDisplay: milliToDisplayNumberString(m.netConsumedQtyMilli, it.unitScaleToBase),
    });
    matByRun.set(m.runId, arr);
  }

  return runs
    .map((r) => {
      const rec = recipeMap.get(r.recipeId);
      const fg = itemMap.get(r.finishedItemId);
      if (!rec || !fg) return null;
      const mats = matByRun.get(r.id) ?? [];
      const fgSnap = snapMap.get(r.finishedItemId);
      const pouchSnap = fgSnap?.pouchItemId ? snapMap.get(fgSnap.pouchItemId) : undefined;
      const pouchCostPaisa = pouchSnap?.weightedAvgRatePaisa ?? 0;
      const damagedPouchCostPaisa = r.damagedPouches * pouchCostPaisa;
      let excessMaterialCostPaisa = 0;
      for (const m of mats) {
        if (m.netConsumedQtyMilli > m.plannedQtyMilli) {
          const excessMilli = m.netConsumedQtyMilli - m.plannedQtyMilli;
          excessMaterialCostPaisa += computeLineCostFromMilli(excessMilli, m.unitScaleToBase, m.ratePaisaAtIssue);
        }
      }
      return {
        id: r.id,
        runNo: r.runNo,
        recipeId: r.recipeId,
        recipeName: rec.name,
        finishedItemId: r.finishedItemId,
        productName: fg.name,
        packetsPerCarton: fg.packetsPerCarton,
        batchCountMilli: r.batchCountMilli,
        expectedPackets: r.expectedPackets,
        actualGoodPackets: r.actualGoodPackets,
        damagedPouches: r.damagedPouches,
        cartonsUsed: r.cartonsUsed,
        loosePackets: r.loosePackets,
        labourCostPaisa: r.labourCostPaisa,
        gasPowerCostPaisa: r.gasPowerCostPaisa,
        otherOverheadPaisa: r.otherOverheadPaisa,
        rawMaterialCostPaisa: r.rawMaterialCostPaisa,
        packagingCostPaisa: r.packagingCostPaisa,
        totalCostPaisa: r.totalCostPaisa,
        costPerPacketPaisa: r.costPerPacketPaisa,
        status: r.status,
        yieldVarianceBps: r.yieldVarianceBps,
        varianceFlagged: r.varianceFlagged,
        varianceSummary: r.varianceSummary,
        varianceReason: r.varianceReason,
        overheadsAfterDispatch: r.overheadsAfterDispatch,
        batchCode: r.batchCode,
        expiryDate: r.expiryDate,
        startedAt: r.startedAt,
        completedAt: r.completedAt,
        closedAt: r.closedAt,
        version: r.version,
        materials: mats,
        wastageBreakdown: {
          damagedPouchesCostPaisa: damagedPouchCostPaisa,
          excessMaterialCostPaisa,
          totalIdentifiedWastagePaisa: damagedPouchCostPaisa + excessMaterialCostPaisa,
        },
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);
}
