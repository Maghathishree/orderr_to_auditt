import { desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auditLogs,
  creditNotes,
  customers,
  dispatches,
  invoiceItems,
  invoices,
  items,
  orderItems,
  orders,
  payments,
  productionRuns,
  users,
} from '../db/schema.ts';
import type { AuthenticatedUser } from '../middleware/auth.ts';
import { getAllStockSnapshots, getProductsCatalog } from './inventory.ts';
import { getProductionPlan, getProductionRunsList, getPurchasesList } from './production.ts';
import { getInvoicesList } from './sales.ts';
import type { SalesKpiSummary, SalesPeriodBucket, SalesmanComparisonRow } from '../types/app.ts';

function toDateKey(isoOrDateStr: string | Date): string {
  if (isoOrDateStr instanceof Date) {
    return isoOrDateStr.toISOString().slice(0, 10);
  }
  const str = String(isoOrDateStr);
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? str.slice(0, 10) : parsed.toISOString().slice(0, 10);
}

function getIsoWeekStartKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map((n) => Number(n));
  if (!y || !m || !d) return dateKey;
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMonday);
  return dt.toISOString().slice(0, 10);
}

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map((n) => Number(n));
  if (!y || !m) return monthKey;
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function isWithinDateRange(isoOrDateStr: string | Date, fromDate?: string, toDate?: string): boolean {
  const datePart = toDateKey(isoOrDateStr);
  if (fromDate && datePart < fromDate) return false;
  if (toDate && datePart > toDate) return false;
  return true;
}

function isExcludedOrderStatus(status: string): boolean {
  return status === 'cancelled' || status === 'rejected';
}

export async function getDashboardPollSummary(authUser: AuthenticatedUser) {
  const [allOrders, allInvoices, allDispatches, allRuns, plan, latestAudit] = await Promise.all([
    authUser.role === 'salesman'
      ? db
          .select({ id: orders.id, status: orders.status })
          .from(orders)
          .where(eq(orders.salesmanId, authUser.id))
      : db.select({ id: orders.id, status: orders.status }).from(orders),
    db.select({ id: invoices.id, status: invoices.status }).from(invoices),
    db.select({ invoiceId: dispatches.invoiceId }).from(dispatches),
    db
      .select({
        id: productionRuns.id,
        status: productionRuns.status,
        varianceFlagged: productionRuns.varianceFlagged,
      })
      .from(productionRuns),
    getProductionPlan(),
    db.select({ id: auditLogs.id }).from(auditLogs).orderBy(desc(auditLogs.id)).limit(1),
  ]);

  const dispatchedInvSet = new Set(allDispatches.map((d) => d.invoiceId));
  const newOrders = allOrders.filter((o) => o.status === 'submitted' || o.status === 'on_hold').length;
  const toInvoice = allOrders.filter((o) => o.status === 'approved').length;
  const toDispatch = allInvoices.filter(
    (i) => i.status === 'posted' && !dispatchedInvSet.has(i.id)
  ).length;
  const runsInProgress = allRuns.filter((r) => r.status === 'in_progress').length;
  const runsToClose = allRuns.filter((r) => r.status === 'completed_pending_review').length;
  const varianceAlerts = allRuns.filter((r) => r.varianceFlagged).length;
  const fgShortages = plan.planRows.filter((p) => p.shortagePackets > 0).length;
  const materialShortages = plan.lowMaterials.length;

  return {
    role: authUser.role,
    badges: {
      newOrders,
      toInvoice,
      toDispatch,
      runsInProgress,
      runsToClose,
      varianceAlerts,
      fgShortages,
      materialShortages,
    },
    latestAuditId: Number(latestAudit[0]?.id ?? 0),
    serverTime: new Date().toISOString(),
  };
}

export async function getSalesReport(fromDate?: string, toDate?: string, salesmanId?: number) {
  const [allInvs, orderRows, custRows, allUsers, salesmanUsers, itemRows] = await Promise.all([
    getInvoicesList(),
    salesmanId !== undefined
      ? db
          .select()
          .from(orders)
          .where(eq(orders.salesmanId, Number(salesmanId)))
          .orderBy(desc(orders.id))
      : db.select().from(orders).orderBy(desc(orders.id)),
    db.select({ id: customers.id, name: customers.name, stateName: customers.stateName }).from(customers),
    db.select({ id: users.id, fullName: users.fullName }).from(users),
    salesmanId !== undefined
      ? db
          .select({
            id: users.id,
            username: users.username,
            fullName: users.fullName,
            assignedRegion: users.assignedRegion,
          })
          .from(users)
          .where(eq(users.id, Number(salesmanId)))
      : db
          .select({
            id: users.id,
            username: users.username,
            fullName: users.fullName,
            assignedRegion: users.assignedRegion,
          })
          .from(users)
          .where(eq(users.role, 'salesman')),
    db.select({ id: items.id, name: items.name, hsnCode: items.hsnCode }).from(items),
  ]);

  const custMap = new Map(custRows.map((cu) => [cu.id, cu]));
  const userMap = new Map(allUsers.map((u) => [u.id, u]));
  const itemMap = new Map(itemRows.map((it) => [it.id, it]));

  const rawOrders = orderRows
    .map((o) => {
      const cu = custMap.get(o.customerId);
      const u = userMap.get(o.salesmanId);
      if (!cu || !u) return null;
      return {
        id: o.id,
        orderNo: o.orderNo,
        customerId: o.customerId,
        customerName: cu.name,
        customerState: cu.stateName,
        salesmanId: o.salesmanId,
        salesmanName: u.fullName,
        status: o.status,
        totalTaxablePaisa: o.totalTaxablePaisa,
        totalGstPaisa: o.totalGstPaisa,
        totalAmountPaisa: o.totalAmountPaisa,
        createdAt: o.createdAt,
        invoicedAt: o.invoicedAt,
        dispatchedAt: o.dispatchedAt,
      };
    })
    .filter((o): o is NonNullable<typeof o> => o !== null);

  const orderIds = rawOrders.map((o) => o.id);
  const orderLineRows =
    orderIds.length > 0
      ? await db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds))
      : [];

  const rawOrderLines = orderLineRows
    .map((ol) => {
      const it = itemMap.get(ol.itemId);
      if (!it) return null;
      return {
        orderId: ol.orderId,
        itemId: ol.itemId,
        itemName: it.name,
        hsnCode: it.hsnCode,
        orderedPackets: ol.orderedPackets,
        approvedPackets: ol.approvedPackets,
        lineTaxablePaisa: ol.lineTaxablePaisa,
        gstRateBps: ol.gstRateBps,
      };
    })
    .filter((l): l is NonNullable<typeof l> => l !== null);

  const linesByOrderId = new Map<number, typeof rawOrderLines>();
  for (const line of rawOrderLines) {
    const arr = linesByOrderId.get(line.orderId) ?? [];
    arr.push(line);
    linesByOrderId.set(line.orderId, arr);
  }

  const uniqueOrdersMap = new Map<number, (typeof rawOrders)[number]>();
  for (const ord of rawOrders) {
    if (!uniqueOrdersMap.has(ord.id)) {
      uniqueOrdersMap.set(ord.id, ord);
    }
  }
  const scopedOrders = Array.from(uniqueOrdersMap.values());
  const scopedOrderIdsSet = new Set(scopedOrders.map((o) => o.id));

  const postedInvByOrderId = new Map<number, (typeof allInvs)[number]>();
  for (const inv of allInvs) {
    if (inv.status === 'posted' && !postedInvByOrderId.has(inv.orderId)) {
      postedInvByOrderId.set(inv.orderId, inv);
    }
  }

  const scopedAllInvs = allInvs.filter((inv) => {
    if (salesmanId !== undefined && !scopedOrderIdsSet.has(inv.orderId)) return false;
    return true;
  });

  const register = scopedAllInvs.filter((inv) => isWithinDateRange(inv.issuedAt, fromDate, toDate));
  const postedInvs = register.filter((i) => i.status === 'posted');
  const cancelledInvs = register.filter((i) => i.status === 'cancelled');

  const computeKpis = (
    ordList: typeof scopedOrders,
    invList: typeof scopedAllInvs
  ): SalesKpiSummary => {
    const activeOrders = ordList.filter((o) => !isExcludedOrderStatus(o.status));
    const pendingOrds = ordList.filter((o) => o.status === 'submitted' || o.status === 'on_hold');
    const approvedOrds = ordList.filter((o) => o.status === 'approved');
    const invoicedOrds = ordList.filter((o) => o.status === 'invoiced');
    const dispatchedOrds = ordList.filter((o) => o.status === 'dispatched');
    const rejectedOrds = ordList.filter((o) => o.status === 'rejected');
    const cancelledOrds = ordList.filter((o) => o.status === 'cancelled');

    const totalPacketsOrdered = activeOrders.reduce((sum, o) => {
      const lines = linesByOrderId.get(o.id) ?? [];
      const pkts = lines.reduce(
        (ls, l) => ls + (l.approvedPackets > 0 ? l.approvedPackets : l.orderedPackets),
        0
      );
      return sum + pkts;
    }, 0);

    const submittedOrderValuePaisa = activeOrders.reduce((s, o) => s + o.totalAmountPaisa, 0);
    const pendingOrderValuePaisa = pendingOrds.reduce((s, o) => s + o.totalAmountPaisa, 0);
    const approvedOrderValuePaisa = approvedOrds.reduce((s, o) => s + o.totalAmountPaisa, 0);

    const postedOnly = invList.filter((i) => i.status === 'posted');
    const invoicedSalesPaisa = postedOnly.reduce((s, i) => s + i.totalAmountPaisa, 0);
    const totalCollectionsPaisa = postedOnly.reduce((s, i) => s + i.paidAmountPaisa, 0);
    const outstandingDuesPaisa = postedOnly.reduce((s, i) => s + i.outstandingPaisa, 0);

    const dispatchedSalesPaisa = dispatchedOrds.reduce((s, o) => {
      const inv = postedInvByOrderId.get(o.id);
      return s + (inv ? inv.totalAmountPaisa : o.totalAmountPaisa);
    }, 0);

    return {
      totalOrdersSubmitted: ordList.length,
      activeOrdersCount: activeOrders.length,
      pendingOrders: pendingOrds.length,
      approvedOrders: approvedOrds.length,
      invoicedOrders: invoicedOrds.length,
      dispatchedOrders: dispatchedOrds.length,
      rejectedOrders: rejectedOrds.length,
      cancelledOrders: cancelledOrds.length,
      totalPacketsOrdered,
      totalSalesValuePaisa: submittedOrderValuePaisa,
      submittedOrderValuePaisa,
      pendingOrderValuePaisa,
      approvedOrderValuePaisa,
      invoicedSalesPaisa,
      dispatchedSalesPaisa,
      totalCollectionsPaisa,
      outstandingDuesPaisa,
    };
  };

  const kpis = computeKpis(scopedOrders, scopedAllInvs);
  const filteredOrders = scopedOrders.filter((o) => isWithinDateRange(o.createdAt, fromDate, toDate));
  const filteredActiveOrders = filteredOrders.filter((o) => !isExcludedOrderStatus(o.status));
  const periodKpis = computeKpis(filteredOrders, register);

  const custSalesMap = new Map<
    number,
    {
      customerId: number;
      customerName: string;
      stateName: string;
      orderCount: number;
      packetsOrdered: number;
      orderedValuePaisa: number;
      dispatchedValuePaisa: number;
      invoiceCount: number;
      taxablePaisa: number;
      gstPaisa: number;
      totalPaisa: number;
      paidPaisa: number;
      outstandingPaisa: number;
    }
  >();

  for (const ord of filteredActiveOrders) {
    const lines = linesByOrderId.get(ord.id) ?? [];
    const pkts = lines.reduce(
      (ls, l) => ls + (l.approvedPackets > 0 ? l.approvedPackets : l.orderedPackets),
      0
    );
    const cu = custSalesMap.get(ord.customerId) ?? {
      customerId: ord.customerId,
      customerName: ord.customerName,
      stateName: ord.customerState,
      orderCount: 0,
      packetsOrdered: 0,
      orderedValuePaisa: 0,
      dispatchedValuePaisa: 0,
      invoiceCount: 0,
      taxablePaisa: 0,
      gstPaisa: 0,
      totalPaisa: 0,
      paidPaisa: 0,
      outstandingPaisa: 0,
    };
    cu.orderCount += 1;
    cu.packetsOrdered += pkts;
    cu.orderedValuePaisa += ord.totalAmountPaisa;
    if (ord.status === 'dispatched') {
      const inv = postedInvByOrderId.get(ord.id);
      cu.dispatchedValuePaisa += inv ? inv.totalAmountPaisa : ord.totalAmountPaisa;
    }
    custSalesMap.set(ord.customerId, cu);
  }

  for (const inv of postedInvs) {
    const invGst = inv.cgstPaisa + inv.sgstPaisa + inv.igstPaisa;
    const cu = custSalesMap.get(inv.customerId) ?? {
      customerId: inv.customerId,
      customerName: inv.customerName,
      stateName: inv.placeOfSupplyState,
      orderCount: 0,
      packetsOrdered: 0,
      orderedValuePaisa: 0,
      dispatchedValuePaisa: 0,
      invoiceCount: 0,
      taxablePaisa: 0,
      gstPaisa: 0,
      totalPaisa: 0,
      paidPaisa: 0,
      outstandingPaisa: 0,
    };
    cu.invoiceCount += 1;
    cu.taxablePaisa += inv.taxableValuePaisa;
    cu.gstPaisa += invGst;
    cu.totalPaisa += inv.totalAmountPaisa;
    cu.paidPaisa += inv.paidAmountPaisa;
    cu.outstandingPaisa += inv.outstandingPaisa;
    custSalesMap.set(inv.customerId, cu);
  }

  const prodMap = new Map<
    number,
    {
      itemId: number;
      itemName: string;
      hsnCode: string;
      orderCount: number;
      orderedPackets: number;
      orderedValuePaisa: number;
      dispatchedPackets: number;
      dispatchedValuePaisa: number;
      qtyPackets: number;
      taxablePaisa: number;
      gstPaisa: number;
      totalPaisa: number;
    }
  >();

  for (const ord of filteredActiveOrders) {
    const lines = linesByOrderId.get(ord.id) ?? [];
    const seenItemsInOrder = new Set<number>();
    for (const line of lines) {
      const pkts = line.approvedPackets > 0 ? line.approvedPackets : line.orderedPackets;
      const lineGst = Math.round((line.lineTaxablePaisa * line.gstRateBps) / 10000);
      const lineTotal = line.lineTaxablePaisa + lineGst;
      const p = prodMap.get(line.itemId) ?? {
        itemId: line.itemId,
        itemName: line.itemName,
        hsnCode: line.hsnCode,
        orderCount: 0,
        orderedPackets: 0,
        orderedValuePaisa: 0,
        dispatchedPackets: 0,
        dispatchedValuePaisa: 0,
        qtyPackets: 0,
        taxablePaisa: 0,
        gstPaisa: 0,
        totalPaisa: 0,
      };
      if (!seenItemsInOrder.has(line.itemId)) {
        p.orderCount += 1;
        seenItemsInOrder.add(line.itemId);
      }
      p.orderedPackets += pkts;
      p.orderedValuePaisa += lineTotal;
      if (ord.status === 'dispatched') {
        p.dispatchedPackets += pkts;
        p.dispatchedValuePaisa += lineTotal;
      }
      prodMap.set(line.itemId, p);
    }
  }

  for (const inv of postedInvs) {
    for (const line of inv.lines) {
      const p = prodMap.get(line.itemId) ?? {
        itemId: line.itemId,
        itemName: line.itemName,
        hsnCode: line.hsnCode,
        orderCount: 0,
        orderedPackets: 0,
        orderedValuePaisa: 0,
        dispatchedPackets: 0,
        dispatchedValuePaisa: 0,
        qtyPackets: 0,
        taxablePaisa: 0,
        gstPaisa: 0,
        totalPaisa: 0,
      };
      p.qtyPackets += line.qtyPackets;
      p.taxablePaisa += line.taxableValuePaisa;
      p.gstPaisa += line.cgstPaisa + line.sgstPaisa + line.igstPaisa;
      p.totalPaisa += line.totalPaisa;
      prodMap.set(line.itemId, p);
    }
  }

  const dayBuckets = new Map<string, SalesPeriodBucket>();
  const weekBuckets = new Map<string, SalesPeriodBucket>();
  const monthBuckets = new Map<string, SalesPeriodBucket>();

  const ensureBucket = (
    map: Map<string, SalesPeriodBucket>,
    periodKey: string,
    label: string
  ): SalesPeriodBucket => {
    const existing = map.get(periodKey);
    if (existing) return existing;
    const created: SalesPeriodBucket = {
      periodKey,
      label,
      orderCount: 0,
      packets: 0,
      submittedValuePaisa: 0,
      invoicedValuePaisa: 0,
      dispatchedValuePaisa: 0,
    };
    map.set(periodKey, created);
    return created;
  };

  for (const ord of filteredActiveOrders) {
    const dayKey = toDateKey(ord.createdAt);
    const weekKey = getIsoWeekStartKey(dayKey);
    const monthKey = dayKey.slice(0, 7);
    const lines = linesByOrderId.get(ord.id) ?? [];
    const pkts = lines.reduce(
      (ls, l) => ls + (l.approvedPackets > 0 ? l.approvedPackets : l.orderedPackets),
      0
    );
    const dispVal =
      ord.status === 'dispatched'
        ? (postedInvByOrderId.get(ord.id)?.totalAmountPaisa ?? ord.totalAmountPaisa)
        : 0;

    const dB = ensureBucket(dayBuckets, dayKey, dayKey);
    dB.orderCount += 1;
    dB.packets += pkts;
    dB.submittedValuePaisa += ord.totalAmountPaisa;
    dB.dispatchedValuePaisa += dispVal;

    const wB = ensureBucket(weekBuckets, weekKey, `Week of ${weekKey}`);
    wB.orderCount += 1;
    wB.packets += pkts;
    wB.submittedValuePaisa += ord.totalAmountPaisa;
    wB.dispatchedValuePaisa += dispVal;

    const mB = ensureBucket(monthBuckets, monthKey, formatMonthLabel(monthKey));
    mB.orderCount += 1;
    mB.packets += pkts;
    mB.submittedValuePaisa += ord.totalAmountPaisa;
    mB.dispatchedValuePaisa += dispVal;
  }

  for (const inv of postedInvs) {
    const dayKey = toDateKey(inv.issuedAt);
    const weekKey = getIsoWeekStartKey(dayKey);
    const monthKey = dayKey.slice(0, 7);

    const dB = ensureBucket(dayBuckets, dayKey, dayKey);
    dB.invoicedValuePaisa += inv.totalAmountPaisa;

    const wB = ensureBucket(weekBuckets, weekKey, `Week of ${weekKey}`);
    wB.invoicedValuePaisa += inv.totalAmountPaisa;

    const mB = ensureBucket(monthBuckets, monthKey, formatMonthLabel(monthKey));
    mB.invoicedValuePaisa += inv.totalAmountPaisa;
  }

  const todayKey = new Date().toISOString().slice(0, 10);
  const currentWeekKey = getIsoWeekStartKey(todayKey);
  const currentMonthKey = todayKey.slice(0, 7);

  const daysDesc = Array.from(dayBuckets.values()).sort((a, b) => b.periodKey.localeCompare(a.periodKey));
  const weeksDesc = Array.from(weekBuckets.values()).sort((a, b) => b.periodKey.localeCompare(a.periodKey));
  const monthsDesc = Array.from(monthBuckets.values()).sort((a, b) => b.periodKey.localeCompare(a.periodKey));
  const timeSeries = [...daysDesc].sort((a, b) => a.periodKey.localeCompare(b.periodKey));

  const salesmanComparison: SalesmanComparisonRow[] = salesmanUsers.map((su) => {
    const myOrds = filteredOrders.filter((o) => o.salesmanId === su.id);
    const myOrderIdSet = new Set(myOrds.map((o) => o.id));
    const myInvs = register.filter((i) => myOrderIdSet.has(i.orderId));
    const myKpis = computeKpis(myOrds, myInvs);
    return {
      salesmanId: su.id,
      username: su.username,
      fullName: su.fullName,
      assignedRegion: su.assignedRegion ?? '',
      totalOrdersSubmitted: myKpis.totalOrdersSubmitted,
      activeOrdersCount: myKpis.activeOrdersCount,
      pendingOrders: myKpis.pendingOrders,
      approvedOrders: myKpis.approvedOrders,
      invoicedOrders: myKpis.invoicedOrders,
      dispatchedOrders: myKpis.dispatchedOrders,
      excludedOrders: myKpis.rejectedOrders + myKpis.cancelledOrders,
      totalPacketsOrdered: myKpis.totalPacketsOrdered,
      submittedValuePaisa: myKpis.submittedOrderValuePaisa,
      invoicedSalesPaisa: myKpis.invoicedSalesPaisa,
      dispatchedSalesPaisa: myKpis.dispatchedSalesPaisa,
      collectedPaisa: myKpis.totalCollectionsPaisa,
      outstandingPaisa: myKpis.outstandingDuesPaisa,
    };
  });

  const summary = {
    postedCount: postedInvs.length,
    cancelledCount: cancelledInvs.length,
    taxablePaisa: postedInvs.reduce((s, i) => s + i.taxableValuePaisa, 0),
    cgstPaisa: postedInvs.reduce((s, i) => s + i.cgstPaisa, 0),
    sgstPaisa: postedInvs.reduce((s, i) => s + i.sgstPaisa, 0),
    igstPaisa: postedInvs.reduce((s, i) => s + i.igstPaisa, 0),
    totalPaisa: postedInvs.reduce((s, i) => s + i.totalAmountPaisa, 0),
    collectedPaisa: postedInvs.reduce((s, i) => s + i.paidAmountPaisa, 0),
    outstandingPaisa: postedInvs.reduce((s, i) => s + i.outstandingPaisa, 0),
  };

  return {
    register,
    customerWise: Array.from(custSalesMap.values()).sort(
      (a, b) => (b.orderedValuePaisa || b.totalPaisa) - (a.orderedValuePaisa || a.totalPaisa)
    ),
    productWise: Array.from(prodMap.values()).sort(
      (a, b) => (b.orderedValuePaisa || b.totalPaisa) - (a.orderedValuePaisa || a.totalPaisa)
    ),
    summary,
    kpis,
    periodKpis,
    dailySummary: {
      today: dayBuckets.get(todayKey) ?? {
        periodKey: todayKey,
        label: todayKey,
        orderCount: 0,
        packets: 0,
        submittedValuePaisa: 0,
        invoicedValuePaisa: 0,
        dispatchedValuePaisa: 0,
      },
      days: daysDesc,
    },
    weeklySummary: {
      currentWeek: weekBuckets.get(currentWeekKey) ?? {
        periodKey: currentWeekKey,
        label: `Week of ${currentWeekKey}`,
        orderCount: 0,
        packets: 0,
        submittedValuePaisa: 0,
        invoicedValuePaisa: 0,
        dispatchedValuePaisa: 0,
      },
      weeks: weeksDesc,
    },
    monthlySummary: {
      currentMonth: monthBuckets.get(currentMonthKey) ?? {
        periodKey: currentMonthKey,
        label: formatMonthLabel(currentMonthKey),
        orderCount: 0,
        packets: 0,
        submittedValuePaisa: 0,
        invoicedValuePaisa: 0,
        dispatchedValuePaisa: 0,
      },
      months: monthsDesc,
    },
    timeSeries,
    salesmanComparison,
  };
}

export async function getGstReport(fromDate?: string, toDate?: string) {
  const [allInvs, cnRowsRawList, custRows] = await Promise.all([
    getInvoicesList(),
    db.select().from(creditNotes).orderBy(desc(creditNotes.id)),
    db.select({ id: customers.id, name: customers.name }).from(customers),
  ]);

  const custMap = new Map(custRows.map((cu) => [cu.id, cu]));

  const filteredInvs = allInvs.filter((inv) => isWithinDateRange(inv.issuedAt, fromDate, toDate));
  const postedInvs = filteredInvs.filter((i) => i.status === 'posted');

  const b2bSupplies = postedInvs.filter((i) => Boolean(i.customerGstin && i.customerGstin.trim()));
  const b2cSupplies = postedInvs.filter((i) => !i.customerGstin || !i.customerGstin.trim());

  const hsnMap = new Map<
    string,
    {
      hsnCode: string;
      gstRateBps: number;
      qtyPackets: number;
      taxablePaisa: number;
      cgstPaisa: number;
      sgstPaisa: number;
      igstPaisa: number;
      totalPaisa: number;
    }
  >();

  for (const inv of postedInvs) {
    for (const line of inv.lines) {
      const key = `${line.hsnCode}:${line.gstRateBps}`;
      const row = hsnMap.get(key) ?? {
        hsnCode: line.hsnCode,
        gstRateBps: line.gstRateBps,
        qtyPackets: 0,
        taxablePaisa: 0,
        cgstPaisa: 0,
        sgstPaisa: 0,
        igstPaisa: 0,
        totalPaisa: 0,
      };
      row.qtyPackets += line.qtyPackets;
      row.taxablePaisa += line.taxableValuePaisa;
      row.cgstPaisa += line.cgstPaisa;
      row.sgstPaisa += line.sgstPaisa;
      row.igstPaisa += line.igstPaisa;
      row.totalPaisa += line.totalPaisa;
      hsnMap.set(key, row);
    }
  }

  const cnRowsRaw = cnRowsRawList
    .map((cn) => {
      const cu = custMap.get(cn.customerId);
      if (!cu) return null;
      return {
        id: cn.id,
        creditNoteNo: cn.creditNoteNo,
        customerName: cu.name,
        reason: cn.reason,
        taxableValuePaisa: cn.taxableValuePaisa,
        cgstPaisa: cn.cgstPaisa,
        sgstPaisa: cn.sgstPaisa,
        igstPaisa: cn.igstPaisa,
        totalAmountPaisa: cn.totalAmountPaisa,
        goodsReturnedToStock: cn.goodsReturnedToStock,
        issuedAt: cn.issuedAt,
      };
    })
    .filter((cn): cn is NonNullable<typeof cn> => cn !== null);

  const cnRows = cnRowsRaw.filter((cn) => isWithinDateRange(cn.issuedAt, fromDate, toDate));

  const outTaxable = postedInvs.reduce((s, i) => s + i.taxableValuePaisa, 0);
  const outIgst = postedInvs.reduce((s, i) => s + i.igstPaisa, 0);
  const outCgst = postedInvs.reduce((s, i) => s + i.cgstPaisa, 0);
  const outSgst = postedInvs.reduce((s, i) => s + i.sgstPaisa, 0);

  return {
    gstr1: {
      b2bSupplies,
      b2cSupplies,
      creditNotes: cnRows,
      hsnSummary: Array.from(hsnMap.values()),
    },
    gstr3b: {
      outwardTaxableSupplies: {
        taxablePaisa: outTaxable,
        igstPaisa: outIgst,
        cgstPaisa: outCgst,
        sgstPaisa: outSgst,
        totalTaxPaisa: outIgst + outCgst + outSgst,
      },
      creditNotesIssued: {
        count: cnRows.length,
        taxablePaisa: cnRows.reduce((s, c) => s + c.taxableValuePaisa, 0),
        totalTaxPaisa: cnRows.reduce((s, c) => s + c.cgstPaisa + c.sgstPaisa + c.igstPaisa, 0),
      },
    },
  };
}

export async function getPurchaseReport(fromDate?: string, toDate?: string) {
  const allPurchases = await getPurchasesList();
  const filtered = allPurchases.filter((p) => isWithinDateRange(p.billDate, fromDate, toDate));
  return {
    purchases: filtered,
    summary: {
      count: filtered.length,
      taxablePaisa: filtered.reduce((s, p) => s + p.totalTaxablePaisa, 0),
      gstPaisa: filtered.reduce((s, p) => s + p.totalGstPaisa, 0),
      totalPaisa: filtered.reduce((s, p) => s + p.totalAmountPaisa, 0),
    },
  };
}

export async function getReceivablesReport() {
  const [allInvs, payDocs, custDocs, invDocs] = await Promise.all([
    getInvoicesList(),
    db.select().from(payments).orderBy(desc(payments.id)),
    db.select({ id: customers.id, name: customers.name }).from(customers),
    db.select({ id: invoices.id, invoiceNo: invoices.invoiceNo }).from(invoices),
  ]);

  const custMapById = new Map(custDocs.map((cu) => [cu.id, cu]));
  const invNoMap = new Map(invDocs.map((i) => [i.id, i]));

  const payRows = payDocs
    .map((p) => {
      const cu = custMapById.get(p.customerId);
      const inv = invNoMap.get(p.invoiceId);
      if (!cu || !inv) return null;
      return {
        id: p.id,
        receiptNo: p.receiptNo,
        customerId: p.customerId,
        customerName: cu.name,
        invoiceId: p.invoiceId,
        invoiceNo: inv.invoiceNo,
        amountPaisa: p.amountPaisa,
        paymentMode: p.paymentMode,
        referenceNo: p.referenceNo,
        status: p.status,
        reversalReason: p.reversalReason,
        paymentDate: p.paymentDate,
        createdAt: p.createdAt,
      };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  const postedInvs = allInvs.filter((i) => i.status === 'posted');
  const nowMs = Date.now();
  const todayIso = new Date().toISOString().slice(0, 10);

  const custMap = new Map<
    number,
    {
      customerId: number;
      customerName: string;
      totalBilledPaisa: number;
      totalPaidPaisa: number;
      outstandingPaisa: number;
      overduePaisa: number;
      bucket0_15Paisa: number;
      bucket16_30Paisa: number;
      bucket31_60Paisa: number;
      bucket60PlusPaisa: number;
    }
  >();

  for (const inv of postedInvs) {
    const bal = inv.outstandingPaisa;
    const entry = custMap.get(inv.customerId) ?? {
      customerId: inv.customerId,
      customerName: inv.customerName,
      totalBilledPaisa: 0,
      totalPaidPaisa: 0,
      outstandingPaisa: 0,
      overduePaisa: 0,
      bucket0_15Paisa: 0,
      bucket16_30Paisa: 0,
      bucket31_60Paisa: 0,
      bucket60PlusPaisa: 0,
    };
    entry.totalBilledPaisa += inv.totalAmountPaisa;
    entry.totalPaidPaisa += inv.paidAmountPaisa;
    entry.outstandingPaisa += bal;

    if (bal > 0) {
      if (inv.dueDate && inv.dueDate < todayIso) {
        entry.overduePaisa += bal;
      }
      const issuedMs = new Date(inv.issuedAt).getTime();
      const ageDays = Math.max(0, Math.floor((nowMs - issuedMs) / (1000 * 60 * 60 * 24)));
      if (ageDays <= 15) entry.bucket0_15Paisa += bal;
      else if (ageDays <= 30) entry.bucket16_30Paisa += bal;
      else if (ageDays <= 60) entry.bucket31_60Paisa += bal;
      else entry.bucket60PlusPaisa += bal;
    }
    custMap.set(inv.customerId, entry);
  }

  const openInvoices = postedInvs
    .filter((i) => i.outstandingPaisa > 0)
    .map((inv) => ({
      id: inv.id,
      invoiceNo: inv.invoiceNo,
      customerId: inv.customerId,
      customerName: inv.customerName,
      totalAmountPaisa: inv.totalAmountPaisa,
      paidAmountPaisa: inv.paidAmountPaisa,
      outstandingPaisa: inv.outstandingPaisa,
      issuedAt: inv.issuedAt,
      dueDate: inv.dueDate,
    }));

  const totalOutstandingPaisa = postedInvs.reduce((s, i) => s + i.outstandingPaisa, 0);
  const totalCollectedPaisa = postedInvs.reduce((s, i) => s + i.paidAmountPaisa, 0);

  return {
    payments: payRows,
    customerBalances: Array.from(custMap.values()).sort(
      (a, b) => b.outstandingPaisa - a.outstandingPaisa
    ),
    openInvoices,
    totalOutstandingPaisa,
    totalCollectedPaisa,
  };
}

export async function getCostingAndMargins() {
  const [products, runs, rawItems] = await Promise.all([
    getProductsCatalog({ activeOnly: false }),
    getProductionRunsList(),
    getAllStockSnapshots(undefined, { includeInactive: true }),
  ]);

  const itemMap = new Map(rawItems.map((i) => [i.itemId, i]));

  const productMargins = products.map((prod) => {
    const matchingRuns = runs.filter(
      (r) => r.finishedItemId === prod.itemId && r.actualGoodPackets > 0
    );
    const closedRun = matchingRuns.find((r) => r.status === 'closed');
    const latestRun = closedRun ?? matchingRuns[0] ?? null;

    let latestRunNo = 'Opening / Std';
    let isFinalCost = false;
    let rawCostPerPacketPaisa = 0;
    let pkgCostPerPacketPaisa = 0;
    let overheadPerPacketPaisa = 0;
    let estimatedCostPerPacketPaisa = 0;
    let note = 'Estimated from opening/standard unit cost';

    if (latestRun) {
      latestRunNo = latestRun.runNo;
      isFinalCost = latestRun.status === 'closed';
      rawCostPerPacketPaisa = Math.round(
        latestRun.rawMaterialCostPaisa / latestRun.actualGoodPackets
      );
      pkgCostPerPacketPaisa = Math.round(
        latestRun.packagingCostPaisa / latestRun.actualGoodPackets
      );
      const ovTotal =
        latestRun.labourCostPaisa + latestRun.gasPowerCostPaisa + latestRun.otherOverheadPaisa;
      overheadPerPacketPaisa = Math.round(ovTotal / latestRun.actualGoodPackets);
      estimatedCostPerPacketPaisa =
        latestRun.costPerPacketPaisa ||
        rawCostPerPacketPaisa + pkgCostPerPacketPaisa + overheadPerPacketPaisa;
      note = isFinalCost
        ? `Finalized cost from closed run ${latestRun.runNo}`
        : `Provisional cost from ${latestRun.runNo} (pending close)`;
    } else {
      const snap = itemMap.get(prod.itemId);
      estimatedCostPerPacketPaisa = snap?.weightedAvgRatePaisa ?? 0;
      rawCostPerPacketPaisa = estimatedCostPerPacketPaisa;
    }

    const sellingPriceBeforeTaxPaisa = prod.sellingPricePaisa;
    const estimatedGrossMarginPaisa = sellingPriceBeforeTaxPaisa - estimatedCostPerPacketPaisa;
    const estimatedMarginBps =
      sellingPriceBeforeTaxPaisa > 0
        ? Math.round((estimatedGrossMarginPaisa * 10000) / sellingPriceBeforeTaxPaisa)
        : 0;

    return {
      itemId: prod.itemId,
      sku: prod.sku,
      productName: prod.name,
      latestRunNo,
      isFinalCost,
      rawCostPerPacketPaisa,
      pkgCostPerPacketPaisa,
      overheadPerPacketPaisa,
      estimatedCostPerPacketPaisa,
      sellingPriceBeforeTaxPaisa,
      estimatedGrossMarginPaisa,
      estimatedMarginBps,
      note,
    };
  });

  return {
    productMargins,
    assumptions: [
      'Raw material and packaging costs use actual weighted-average stock ledger issue costs.',
      'Closed production runs lock final direct labour, gas/power, and factory overhead per good packet.',
      'Products without completed production runs fall back to weighted-average opening/standard inventory valuation.',
      'Gross margin compares ex-GST selling price against estimated packet manufacturing cost (excludes SG&A and finance costs).',
    ],
  };
}

export async function runAuditChecks() {
  const [snapshots, allInvoices, allInvItems, allPayments, allOrders] = await Promise.all([
    getAllStockSnapshots(undefined, { includeInactive: true }),
    db.select().from(invoices),
    db.select().from(invoiceItems),
    db.select().from(payments),
    db.select().from(orders),
  ]);

  const negStockFails = snapshots
    .filter((s) => s.onHandMilli < 0 || s.availableMilli < 0)
    .map((s) => ({
      entityType: 'item',
      entityId: s.itemId,
      ref: s.sku,
      detail: `Negative stock balance detected (On-hand: ${s.onHandDisplay}, Avail: ${s.availableDisplay} ${s.displayUnit})`,
    }));

  const linesByInv = new Map<number, typeof allInvItems>();
  for (const l of allInvItems) {
    const arr = linesByInv.get(l.invoiceId) ?? [];
    arr.push(l);
    linesByInv.set(l.invoiceId, arr);
  }
  const invTaxFails: Array<{ entityType: string; entityId: number; ref: string; detail: string }> = [];
  for (const inv of allInvoices) {
    const lines = linesByInv.get(inv.id) ?? [];
    const sumTaxable = lines.reduce((s, l) => s + l.taxableValuePaisa, 0);
    const sumCgst = lines.reduce((s, l) => s + l.cgstPaisa, 0);
    const sumSgst = lines.reduce((s, l) => s + l.sgstPaisa, 0);
    const sumIgst = lines.reduce((s, l) => s + l.igstPaisa, 0);
    const sumTotal = lines.reduce((s, l) => s + l.totalPaisa, 0);
    if (
      sumTaxable !== inv.taxableValuePaisa ||
      sumCgst !== inv.cgstPaisa ||
      sumSgst !== inv.sgstPaisa ||
      sumIgst !== inv.igstPaisa ||
      sumTotal !== inv.totalAmountPaisa
    ) {
      invTaxFails.push({
        entityType: 'invoice',
        entityId: inv.id,
        ref: inv.invoiceNo,
        detail: `Invoice header totals do not match invoice line items sum.`,
      });
    }
  }

  const postedPaidByInv = new Map<number, number>();
  for (const p of allPayments) {
    if (p.status === 'posted') {
      postedPaidByInv.set(p.invoiceId, (postedPaidByInv.get(p.invoiceId) ?? 0) + p.amountPaisa);
    }
  }
  const payFails: Array<{ entityType: string; entityId: number; ref: string; detail: string }> = [];
  for (const inv of allInvoices) {
    const postedSum = postedPaidByInv.get(inv.id) ?? 0;
    if (postedSum !== inv.paidAmountPaisa || inv.paidAmountPaisa > inv.totalAmountPaisa) {
      payFails.push({
        entityType: 'invoice',
        entityId: inv.id,
        ref: inv.invoiceNo,
        detail: `Invoice paid amount (${inv.paidAmountPaisa}) mismatches posted receipts (${postedSum}).`,
      });
    }
  }

  const postedInvByOrder = new Set(
    allInvoices.filter((i) => i.status === 'posted').map((i) => i.orderId)
  );
  const orderInvFails: Array<{ entityType: string; entityId: number; ref: string; detail: string }> = [];
  for (const o of allOrders) {
    if ((o.status === 'invoiced' || o.status === 'dispatched') && !postedInvByOrder.has(o.id)) {
      orderInvFails.push({
        entityType: 'order',
        entityId: o.id,
        ref: o.orderNo,
        detail: `Order is in '${o.status}' status without a posted GST invoice.`,
      });
    }
  }

  const checks = [
    {
      id: 'stock_non_negative',
      title: 'Non-Negative Stock & Reservation Integrity',
      status: (negStockFails.length === 0 ? 'pass' : 'fail') as 'pass' | 'fail',
      summary:
        negStockFails.length === 0
          ? `All ${snapshots.length} SKU balances and active reservations are non-negative.`
          : `${negStockFails.length} SKU(s) have negative stock or over-reserved balances.`,
      failingRecords: negStockFails,
    },
    {
      id: 'invoice_tax_match',
      title: 'GST Invoice Header & Line Tax Reconciliation',
      status: (invTaxFails.length === 0 ? 'pass' : 'fail') as 'pass' | 'fail',
      summary:
        invTaxFails.length === 0
          ? `All ${allInvoices.length} GST invoice headers match line taxable and tax sums.`
          : `${invTaxFails.length} invoice(s) have tax or line sum mismatches.`,
      failingRecords: invTaxFails,
    },
    {
      id: 'payment_reconciliation',
      title: 'Receivables & Payment Receipt Reconciliation',
      status: (payFails.length === 0 ? 'pass' : 'fail') as 'pass' | 'fail',
      summary:
        payFails.length === 0
          ? `All ${allPayments.length} payment receipts reconcile cleanly with invoice balances.`
          : `${payFails.length} invoice(s) have receipt reconciliation discrepancies.`,
      failingRecords: payFails,
    },
    {
      id: 'order_invoice_consistency',
      title: 'Order-to-Invoice Lifecycle Consistency',
      status: (orderInvFails.length === 0 ? 'pass' : 'fail') as 'pass' | 'fail',
      summary:
        orderInvFails.length === 0
          ? `All ${allOrders.length} orders match their downstream GST invoice records.`
          : `${orderInvFails.length} order(s) have inconsistent invoice status.`,
      failingRecords: orderInvFails,
    },
  ];

  const discrepanciesCount = checks.reduce((s, c) => s + c.failingRecords.length, 0);
  const anyFail = checks.some((c) => c.status === 'fail');

  return {
    checkedAt: new Date().toISOString(),
    overallStatus: (anyFail ? 'fail' : 'pass') as 'pass' | 'fail',
    checks,
    discrepanciesCount,
    checksPassed: !anyFail,
    message: anyFail
      ? `${discrepanciesCount} discrepancy(ies) detected across monthly reconciliation checks.`
      : 'All ledger balance checks and inventory constraints passed successfully.',
  };
}
