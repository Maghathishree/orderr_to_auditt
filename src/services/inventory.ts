import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { db, type DbExecutor } from '../db/index.ts';
import { items, priceListItems, priceLists, recipes, stockLedger, stockReservations } from '../db/schema.ts';
import {
  computeWeightedAvgRatePerDisplay,
  divideRoundHalfUp,
  milliToDisplayNumberString,
  splitFullCartonsAndLoose,
} from '../lib/math.ts';

export interface ItemStockSnapshot {
  itemId: number;
  sku: string;
  name: string;
  category: string;
  productCategory: string;
  baseUnit: string;
  displayUnit: string;
  unitScaleToBase: number;
  hsnCode: string;
  gstRateBps: number;
  standardRatePaisa: number;
  packWeightGrams: number | null;
  packetsPerCarton: number | null;
  recipeId: number | null;
  pouchItemId: number | null;
  cartonItemId: number | null;
  isBenchmarkItem: boolean;
  isActive: boolean;
  onHandMilli: number;
  onHandDisplay: string;
  reservedMilli: number;
  reservedDisplay: string;
  availableMilli: number;
  availableDisplay: string;
  stockValuePaisa: number;
  weightedAvgRatePaisa: number;
  reorderLevelMilli: number;
  reorderLevelDisplay: string;
  isLowStock: boolean;
  fullCartons: number;
  loosePackets: number;
}

export interface ProductCatalogRecord {
  itemId: number;
  sku: string;
  name: string;
  productCategory: string;
  hsnCode: string;
  gstRateBps: number;
  packWeightGrams: number | null;
  packetsPerCarton: number | null;
  sellingPricePaisa: number;
  reorderLevelMilli: number;
  reorderLevelDisplay: string;
  recipeId: number | null;
  recipeCode: string | null;
  recipeName: string | null;
  expectedPacketsPerBatch: number | null;
  pouchItemId: number | null;
  cartonItemId: number | null;
  isBenchmarkItem: boolean;
  isActive: boolean;
  onHandPackets: number;
  reservedPackets: number;
  availablePackets: number;
}

export async function lockAndGetItemBalance(executor: DbExecutor, itemId: number) {
  const [row] = await executor
    .select()
    .from(items)
    .where(eq(items.id, Number(itemId)))
    .for('update');

  if (!row) {
    throw new Error(`Item #${itemId} not found.`);
  }

  const [[ledgerAgg], [resAgg]] = await Promise.all([
    executor
      .select({
        totalQty: sql<string>`COALESCE(SUM(${stockLedger.qtyDeltaMilli}), 0)`,
        totalValue: sql<string>`COALESCE(SUM(${stockLedger.valueDeltaPaisa}), 0)`,
      })
      .from(stockLedger)
      .where(eq(stockLedger.itemId, Number(itemId))),
    executor
      .select({
        totalReserved: sql<string>`COALESCE(SUM(${stockReservations.reservedQtyMilli}), 0)`,
      })
      .from(stockReservations)
      .where(and(eq(stockReservations.itemId, Number(itemId)), eq(stockReservations.status, 'active'))),
  ]);

  const onHandMilli = Number(ledgerAgg?.totalQty ?? 0);
  const stockValuePaisa = Number(ledgerAgg?.totalValue ?? 0);
  const reservedMilli = Number(resAgg?.totalReserved ?? 0);
  const unitScaleToBase = Number(row.unitScaleToBase ?? 1);
  const standardRatePaisa = Number(row.standardRatePaisa ?? 0);

  const weightedAvgRatePaisa =
    onHandMilli > 0
      ? computeWeightedAvgRatePerDisplay(stockValuePaisa, onHandMilli, unitScaleToBase)
      : standardRatePaisa;

  return {
    itemId: Number(itemId),
    sku: String(row.sku),
    name: String(row.name),
    category: String(row.category),
    displayUnit: String(row.displayUnit),
    unitScaleToBase,
    onHandMilli,
    reservedMilli,
    availableMilli: onHandMilli - reservedMilli,
    stockValuePaisa,
    weightedAvgRatePaisa,
  };
}

export async function postStockOutward(
  executor: DbExecutor,
  params: {
    itemId: number;
    qtyOutMilli: number;
    movementType: string;
    sourceType: string;
    sourceId: number;
    sourceRef: string;
    batchNo?: string;
    expiryDate?: string;
    notes?: string;
    createdById: number | null;
    allowReservedFulfillment?: boolean;
    reservedToFulfillMilli?: number;
  }
) {
  if (params.qtyOutMilli <= 0) {
    throw new Error('Outward stock quantity must be positive.');
  }

  const bal = await lockAndGetItemBalance(executor, params.itemId);
  const effectiveAvailable = params.allowReservedFulfillment
    ? bal.onHandMilli - Math.max(0, bal.reservedMilli - (params.reservedToFulfillMilli ?? params.qtyOutMilli))
    : bal.availableMilli;

  if (bal.onHandMilli < params.qtyOutMilli) {
    const availDisp = milliToDisplayNumberString(bal.onHandMilli, bal.unitScaleToBase);
    const reqDisp = milliToDisplayNumberString(params.qtyOutMilli, bal.unitScaleToBase);
    throw new Error(
      `Insufficient stock for ${bal.name}: on-hand is ${availDisp} ${bal.displayUnit}, required ${reqDisp} ${bal.displayUnit}. Negative stock is blocked.`
    );
  }
  if (!params.allowReservedFulfillment && effectiveAvailable < params.qtyOutMilli && bal.category === 'finished_good') {
    const availDisp = milliToDisplayNumberString(effectiveAvailable, bal.unitScaleToBase);
    const reqDisp = milliToDisplayNumberString(params.qtyOutMilli, bal.unitScaleToBase);
    throw new Error(
      `Insufficient unreserved stock for ${bal.name}: available is ${availDisp} ${bal.displayUnit}, required ${reqDisp} ${bal.displayUnit}.`
    );
  }

  const valueOutPaisa =
    bal.onHandMilli > 0 && bal.stockValuePaisa > 0
      ? divideRoundHalfUp(params.qtyOutMilli * bal.stockValuePaisa, bal.onHandMilli)
      : 0;

  await executor.insert(stockLedger).values({
    itemId: params.itemId,
    movementType: params.movementType,
    qtyDeltaMilli: -params.qtyOutMilli,
    unitCostPaisaPerDisplay: bal.weightedAvgRatePaisa,
    valueDeltaPaisa: -valueOutPaisa,
    sourceType: params.sourceType,
    sourceId: params.sourceId,
    sourceRef: params.sourceRef,
    batchNo: params.batchNo ?? '',
    expiryDate: params.expiryDate ?? '',
    notes: params.notes ?? '',
    createdById: params.createdById,
    createdAt: new Date(),
  });

  return {
    qtyOutMilli: params.qtyOutMilli,
    unitCostPaisaPerDisplay: bal.weightedAvgRatePaisa,
    valueOutPaisa,
  };
}

export async function postStockInward(
  executor: DbExecutor,
  params: {
    itemId: number;
    qtyInMilli: number;
    unitCostPaisaPerDisplay: number;
    totalValuePaisa: number;
    movementType: string;
    sourceType: string;
    sourceId: number;
    sourceRef: string;
    batchNo?: string;
    expiryDate?: string;
    notes?: string;
    createdById: number | null;
  }
) {
  if (params.qtyInMilli <= 0) {
    throw new Error('Inward stock quantity must be positive.');
  }
  await lockAndGetItemBalance(executor, params.itemId);

  await executor.insert(stockLedger).values({
    itemId: params.itemId,
    movementType: params.movementType,
    qtyDeltaMilli: params.qtyInMilli,
    unitCostPaisaPerDisplay: params.unitCostPaisaPerDisplay,
    valueDeltaPaisa: params.totalValuePaisa,
    sourceType: params.sourceType,
    sourceId: params.sourceId,
    sourceRef: params.sourceRef,
    batchNo: params.batchNo ?? '',
    expiryDate: params.expiryDate ?? '',
    notes: params.notes ?? '',
    createdById: params.createdById,
    createdAt: new Date(),
  });
}

export async function getAllStockSnapshots(
  categoryFilter?: string,
  options?: { includeInactive?: boolean }
): Promise<ItemStockSnapshot[]> {
  const includeInactive = options?.includeInactive ?? false;
  const conditions = [];
  if (categoryFilter) conditions.push(eq(items.category, String(categoryFilter)));
  if (!includeInactive) conditions.push(eq(items.isActive, true));

  const [allItems, ledgerRows, resRows] = await Promise.all([
    conditions.length > 0
      ? db.select().from(items).where(and(...conditions)).orderBy(asc(items.id))
      : db.select().from(items).orderBy(asc(items.id)),
    db
      .select({
        itemId: stockLedger.itemId,
        totalQty: sql<string>`COALESCE(SUM(${stockLedger.qtyDeltaMilli}), 0)`,
        totalValue: sql<string>`COALESCE(SUM(${stockLedger.valueDeltaPaisa}), 0)`,
      })
      .from(stockLedger)
      .groupBy(stockLedger.itemId),
    db
      .select({
        itemId: stockReservations.itemId,
        totalReserved: sql<string>`COALESCE(SUM(${stockReservations.reservedQtyMilli}), 0)`,
      })
      .from(stockReservations)
      .where(eq(stockReservations.status, 'active'))
      .groupBy(stockReservations.itemId),
  ]);

  const ledgerMap = new Map<number, { qty: number; value: number }>();
  for (const r of ledgerRows) {
    ledgerMap.set(r.itemId, { qty: Number(r.totalQty), value: Number(r.totalValue) });
  }

  const resMap = new Map<number, number>();
  for (const r of resRows) {
    resMap.set(r.itemId, Number(r.totalReserved));
  }

  return allItems.map((it) => {
    const l = ledgerMap.get(it.id) ?? { qty: 0, value: 0 };
    const reservedMilli = resMap.get(it.id) ?? 0;
    const availableMilli = l.qty - reservedMilli;
    const weightedAvgRatePaisa =
      l.qty > 0
        ? computeWeightedAvgRatePerDisplay(l.value, l.qty, it.unitScaleToBase)
        : it.standardRatePaisa;

    const packetsCount = it.category === 'finished_good' ? Math.floor(l.qty / (1000 * it.unitScaleToBase)) : 0;
    const { fullCartons, loosePackets } =
      it.category === 'finished_good'
        ? splitFullCartonsAndLoose(packetsCount, it.packetsPerCarton)
        : { fullCartons: 0, loosePackets: 0 };

    return {
      itemId: it.id,
      sku: it.sku,
      name: it.name,
      category: it.category,
      productCategory: it.productCategory,
      baseUnit: it.baseUnit,
      displayUnit: it.displayUnit,
      unitScaleToBase: it.unitScaleToBase,
      hsnCode: it.hsnCode,
      gstRateBps: it.gstRateBps,
      standardRatePaisa: it.standardRatePaisa,
      packWeightGrams: it.packWeightGrams,
      packetsPerCarton: it.packetsPerCarton,
      recipeId: it.recipeId,
      pouchItemId: it.pouchItemId,
      cartonItemId: it.cartonItemId,
      isBenchmarkItem: it.isBenchmarkItem,
      isActive: it.isActive,
      onHandMilli: l.qty,
      onHandDisplay: milliToDisplayNumberString(l.qty, it.unitScaleToBase),
      reservedMilli,
      reservedDisplay: milliToDisplayNumberString(reservedMilli, it.unitScaleToBase),
      availableMilli,
      availableDisplay: milliToDisplayNumberString(availableMilli, it.unitScaleToBase),
      stockValuePaisa: l.value,
      weightedAvgRatePaisa,
      reorderLevelMilli: it.reorderLevelMilli,
      reorderLevelDisplay: milliToDisplayNumberString(it.reorderLevelMilli, it.unitScaleToBase),
      isLowStock: it.reorderLevelMilli > 0 && availableMilli <= it.reorderLevelMilli,
      fullCartons,
      loosePackets,
    };
  });
}

export async function getProductsCatalog(options?: { activeOnly?: boolean }): Promise<ProductCatalogRecord[]> {
  const activeOnly = options?.activeOnly ?? true;

  const [snapshots, allRecipes, [defList]] = await Promise.all([
    getAllStockSnapshots('finished_good', { includeInactive: !activeOnly }),
    db.select().from(recipes),
    db
      .select()
      .from(priceLists)
      .where(and(eq(priceLists.isDefault, true), eq(priceLists.isActive, true)))
      .limit(1),
  ]);

  const recipeMap = new Map(allRecipes.map((r) => [r.id, r]));

  const defPrices = defList
    ? await db
        .select()
        .from(priceListItems)
        .where(and(eq(priceListItems.priceListId, defList.id), isNull(priceListItems.customerId)))
    : [];
  const priceMap = new Map(defPrices.map((p) => [p.itemId, p.pricePaisaPerPacket]));

  return snapshots.map((fg) => {
    const rec = fg.recipeId ? recipeMap.get(fg.recipeId) : undefined;
    const expectedPacketsPerBatch =
      rec && fg.packWeightGrams && fg.packWeightGrams > 0
        ? Math.floor(rec.expectedBatchWeightGrams / fg.packWeightGrams)
        : null;
    const scale = 1000 * fg.unitScaleToBase;
    return {
      itemId: fg.itemId,
      sku: fg.sku,
      name: fg.name,
      productCategory: fg.productCategory,
      hsnCode: fg.hsnCode,
      gstRateBps: fg.gstRateBps,
      packWeightGrams: fg.packWeightGrams,
      packetsPerCarton: fg.packetsPerCarton,
      sellingPricePaisa: priceMap.get(fg.itemId) ?? fg.standardRatePaisa,
      reorderLevelMilli: fg.reorderLevelMilli,
      reorderLevelDisplay: fg.reorderLevelDisplay,
      recipeId: fg.recipeId,
      recipeCode: rec?.code ?? null,
      recipeName: rec?.name ?? null,
      expectedPacketsPerBatch,
      pouchItemId: fg.pouchItemId,
      cartonItemId: fg.cartonItemId,
      isBenchmarkItem: fg.isBenchmarkItem,
      isActive: fg.isActive,
      onHandPackets: Math.floor(fg.onHandMilli / scale),
      reservedPackets: Math.floor(fg.reservedMilli / scale),
      availablePackets: Math.floor(fg.availableMilli / scale),
    };
  });
}

export async function getStockLedgerList(params?: { itemId?: number; category?: string; limit?: number }) {
  const [ledgerRows, allItems] = await Promise.all([
    db
      .select()
      .from(stockLedger)
      .orderBy(desc(stockLedger.id))
      .limit(params?.limit ?? 300),
    db
      .select({
        id: items.id,
        name: items.name,
        sku: items.sku,
        category: items.category,
        displayUnit: items.displayUnit,
        unitScaleToBase: items.unitScaleToBase,
      })
      .from(items),
  ]);

  const itemMap = new Map(allItems.map((it) => [it.id, it]));

  return ledgerRows
    .map((r) => {
      const it = itemMap.get(r.itemId);
      if (!it) return null;
      return {
        id: r.id,
        itemId: r.itemId,
        itemName: it.name,
        sku: it.sku,
        category: it.category,
        displayUnit: it.displayUnit,
        unitScaleToBase: it.unitScaleToBase,
        movementType: r.movementType,
        qtyDeltaMilli: r.qtyDeltaMilli,
        unitCostPaisaPerDisplay: r.unitCostPaisaPerDisplay,
        valueDeltaPaisa: r.valueDeltaPaisa,
        sourceType: r.sourceType,
        sourceId: r.sourceId,
        sourceRef: r.sourceRef,
        batchNo: r.batchNo,
        expiryDate: r.expiryDate,
        notes: r.notes,
        createdAt: r.createdAt,
        qtyDeltaDisplay: milliToDisplayNumberString(r.qtyDeltaMilli, it.unitScaleToBase),
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .filter((r) => (!params?.itemId || r.itemId === params.itemId) && (!params?.category || r.category === params.category));
}
