import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Clock,
  CloudOff,
  Home,
  ListOrdered,
  LogOut,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  User as UserIcon,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { formatDate, formatDateTime, formatGstRate, formatINR, getRoleDisplayName } from '../lib/format.ts';
import { computeBps } from '../lib/math.ts';
import {
  listOfflineOrders,
  loadCatalogCache,
  markOfflineOrderFailed,
  queueOfflineOrder,
  removeOfflineOrder,
  saveCatalogCache,
} from '../lib/offlineQueue.ts';
import { PWAInstallButton } from '../components/PWAInstallButton.tsx';
import { MetricCard, ProfileModal, StatusLabel, TimelineModal } from '../components/SharedUI.tsx';
import type {
  BootstrapData,
  OfflineOrderDraft,
  Order,
  ProductCatalogItem,
  SalesReportData,
  UserProfile,
} from '../types/app.ts';

type SalesmanTab = 'home' | 'new_order' | 'my_orders' | 'pending_sync' | 'my_sales';
type PerformancePeriodTab = 'daily' | 'weekly' | 'monthly';

export const SalesmanView: React.FC<{
  user: UserProfile;
  onLogout: () => void;
}> = ({ user, onLogout }) => {
  const [tab, setTab] = useState<SalesmanTab>('home');
  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [simulateOffline, setSimulateOffline] = useState(false);
  const isOnline = browserOnline && !simulateOffline;

  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [activeProducts, setActiveProducts] = useState<ProductCatalogItem[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [orders, setOrders] = useState<Order[]>([]);
  const [offlineDrafts, setOfflineDrafts] = useState<OfflineOrderDraft[]>([]);
  const [salesReport, setSalesReport] = useState<SalesReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const [timelineOrder, setTimelineOrder] = useState<Order | null>(null);

  // New Order form state (never overwritten by background polling!)
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);
  const [cartLines, setCartLines] = useState<
    Array<{ itemId: number; qty: number; unit: 'packet' | 'carton' }>
  >([]);
  const [submitting, setSubmitting] = useState(false);

  // Order history filters
  const [orderSearch, setOrderSearch] = useState('');
  const [historyFromDate, setHistoryFromDate] = useState('');
  const [historyToDate, setHistoryToDate] = useState('');
  const [historyStatus, setHistoryStatus] = useState<string>('all');

  // Sales performance filters
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [perfPeriodTab, setPerfPeriodTab] = useState<PerformancePeriodTab>('daily');

  const refreshOfflineQueue = useCallback(async () => {
    const drafts = await listOfflineOrders(user.username);
    setOfflineDrafts(drafts);
  }, [user.username]);

  const loadData = useCallback(async () => {
    const deriveFallbackProducts = (bootData: BootstrapData): ProductCatalogItem[] => {
      if (Array.isArray(bootData.products)) {
        return bootData.products.filter((p) => p && p.isActive);
      }
      const rawItems = Array.isArray(bootData.items) ? bootData.items : [];
      return rawItems
        .filter((i) => i && i.category === 'finished_good' && i.isActive !== false)
        .map((i) => ({
          itemId: i.itemId,
          sku: i.sku,
          name: i.name,
          productCategory: i.productCategory || 'Snacks',
          hsnCode: i.hsnCode || '21069099',
          gstRateBps: i.gstRateBps ?? 500,
          packWeightGrams: i.packWeightGrams ?? null,
          packetsPerCarton: i.packetsPerCarton ?? 20,
          sellingPricePaisa: i.standardRatePaisa ?? 0,
          reorderLevelMilli: i.reorderLevelMilli ?? 0,
          reorderLevelDisplay: i.reorderLevelDisplay ?? '0',
          recipeId: i.recipeId ?? null,
          recipeCode: null,
          recipeName: null,
          expectedPacketsPerBatch: null,
          pouchItemId: i.pouchItemId ?? null,
          cartonItemId: i.cartonItemId ?? null,
          isBenchmarkItem: Boolean(i.isBenchmarkItem),
          isActive: i.isActive !== false,
          onHandPackets: 0,
          reservedPackets: 0,
          availablePackets: 0,
        }));
    };

    try {
      if (isOnline) {
        const [boot, prodCatalog, ordList, rep] = await Promise.all([
          apiRequest<BootstrapData>('/api/bootstrap'),
          apiRequest<ProductCatalogItem[]>('/api/products?activeOnly=true'),
          apiRequest<Order[]>('/api/orders'),
          apiRequest<SalesReportData>(
            `/api/reports/sales?from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}`
          ),
        ]);
        const safeProdList = Array.isArray(prodCatalog) ? prodCatalog : deriveFallbackProducts(boot);
        const mergedBoot: BootstrapData = {
          ...boot,
          customers: Array.isArray(boot?.customers) ? boot.customers : [],
          suppliers: Array.isArray(boot?.suppliers) ? boot.suppliers : [],
          items: Array.isArray(boot?.items) ? boot.items : [],
          recipes: Array.isArray(boot?.recipes) ? boot.recipes : [],
          priceListItems: Array.isArray(boot?.priceListItems) ? boot.priceListItems : [],
          products: safeProdList,
        };
        setBootstrap(mergedBoot);
        setActiveProducts(safeProdList);
        setOrders(Array.isArray(ordList) ? ordList : []);
        setSalesReport(rep);
        await saveCatalogCache(user.username, mergedBoot);
      } else {
        const cached = await loadCatalogCache(user.username);
        if (cached) {
          const safeProducts = deriveFallbackProducts(cached);
          setBootstrap({
            ...cached,
            customers: Array.isArray(cached.customers) ? cached.customers : [],
            items: Array.isArray(cached.items) ? cached.items : [],
            priceListItems: Array.isArray(cached.priceListItems) ? cached.priceListItems : [],
            products: safeProducts,
          });
          setActiveProducts(safeProducts);
        }
      }
    } catch {
      const cached = await loadCatalogCache(user.username);
      if (cached) {
        const safeProducts = deriveFallbackProducts(cached);
        setBootstrap({
          ...cached,
          customers: Array.isArray(cached.customers) ? cached.customers : [],
          items: Array.isArray(cached.items) ? cached.items : [],
          priceListItems: Array.isArray(cached.priceListItems) ? cached.priceListItems : [],
          products: safeProducts,
        });
        setActiveProducts(safeProducts);
      }
    } finally {
      setLoading(false);
    }
  }, [isOnline, user.username, fromDate, toDate]);

  const syncOfflineQueue = useCallback(async () => {
    if (!isOnline) return;
    const drafts = await listOfflineOrders(user.username);
    if (drafts.length === 0) return;

    let syncedCount = 0;
    let dupCount = 0;
    for (const draft of drafts) {
      try {
        const res = await apiRequest<{ duplicate: boolean; order: Order }>('/api/orders', {
          method: 'POST',
          body: {
            customerId: draft.customerId,
            clientOrderId: draft.clientOrderId,
            createdOffline: true,
            lines: draft.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unit: l.unit })),
          },
        });
        await removeOfflineOrder(draft.clientOrderId);
        if (res.duplicate) dupCount += 1;
        else syncedCount += 1;
      } catch (err: unknown) {
        await markOfflineOrderFailed(
          draft.clientOrderId,
          err instanceof Error ? err.message : 'Sync failed'
        );
      }
    }
    await refreshOfflineQueue();
    await loadData();
    if (syncedCount > 0 || dupCount > 0) {
      setFeedback({
        type: 'ok',
        text: `Synced ${syncedCount} offline order(s)${dupCount > 0 ? ` (${dupCount} duplicate retry skipped)` : ''}.`,
      });
    }
  }, [isOnline, user.username, refreshOfflineQueue, loadData]);

  useEffect(() => {
    const onOn = () => setBrowserOnline(true);
    const onOff = () => setBrowserOnline(false);
    window.addEventListener('online', onOn);
    window.addEventListener('offline', onOff);
    return () => {
      window.removeEventListener('online', onOn);
      window.removeEventListener('offline', onOff);
    };
  }, []);

  useEffect(() => {
    refreshOfflineQueue();
    loadData();
  }, [refreshOfflineQueue, loadData]);

  // Auto-sync when returning online
  useEffect(() => {
    if (isOnline) {
      syncOfflineQueue();
    }
  }, [isOnline, syncOfflineQueue]);

  // Background 12-second poll (only updates orders & catalog, never touches New Order form state)
  useEffect(() => {
    if (!isOnline) return;
    const timer = setInterval(() => {
      loadData();
    }, 12000);
    return () => clearInterval(timer);
  }, [isOnline, loadData]);

  const allActiveProducts = useMemo(() => {
    if (Array.isArray(activeProducts) && activeProducts.length > 0) return activeProducts;
    if (Array.isArray(bootstrap?.products)) return bootstrap.products.filter((p) => p && p.isActive);
    return [];
  }, [activeProducts, bootstrap]);

  const finishedProducts = useMemo(() => {
    if (!productSearch.trim()) return allActiveProducts;
    const q = productSearch.toLowerCase();
    return allActiveProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.productCategory.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q)
    );
  }, [allActiveProducts, productSearch]);

  const permittedCustomers = useMemo(() => {
    const list = Array.isArray(bootstrap?.customers) ? bootstrap.customers : [];
    if (!customerSearch.trim()) return list;
    const q = customerSearch.toLowerCase();
    return list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.stateName.toLowerCase().includes(q)
    );
  }, [bootstrap, customerSearch]);

  const getPriceForLine = useCallback(
    (itemId: number, custId: number | null) => {
      if (!bootstrap) return 0;
      const plItems = Array.isArray(bootstrap.priceListItems) ? bootstrap.priceListItems : [];
      if (custId) {
        const custPli = plItems.find((p) => p.customerId === custId && p.itemId === itemId);
        if (custPli) return custPli.pricePaisaPerPacket;
      }
      const defPli = plItems.find((p) => p.customerId === null && p.itemId === itemId);
      if (defPli) return defPli.pricePaisaPerPacket;
      const prod = allActiveProducts.find((p) => p.itemId === itemId);
      if (prod) return prod.sellingPricePaisa;
      const bootItems = Array.isArray(bootstrap.items) ? bootstrap.items : [];
      const item = bootItems.find((i) => i.itemId === itemId);
      return item?.standardRatePaisa ?? 0;
    },
    [bootstrap, allActiveProducts]
  );

  const selectedCustomer = useMemo(() => {
    const list = Array.isArray(bootstrap?.customers) ? bootstrap.customers : [];
    return list.find((c) => c.id === selectedCustomerId) ?? null;
  }, [bootstrap, selectedCustomerId]);

  const cartSummary = useMemo(() => {
    let taxable = 0;
    let gst = 0;
    const rows = cartLines.map((cl) => {
      const prod = allActiveProducts.find((p) => p.itemId === cl.itemId);
      const pktsPerCarton = prod?.packetsPerCarton ?? 1;
      const packets = cl.unit === 'carton' ? cl.qty * pktsPerCarton : cl.qty;
      const price = getPriceForLine(cl.itemId, selectedCustomerId);
      const lineTaxable = packets * price;
      const gstRateBps = prod?.gstRateBps ?? 500;
      const lineGst = computeBps(lineTaxable, gstRateBps);
      taxable += lineTaxable;
      gst += lineGst;
      return {
        ...cl,
        itemName: prod?.name ?? 'Product',
        packetsPerCarton: pktsPerCarton,
        packets,
        unitPricePaisa: price,
        gstRateBps,
        lineTaxable,
      };
    });
    return { rows, taxable, gst, total: taxable + gst };
  }, [cartLines, allActiveProducts, getPriceForLine, selectedCustomerId]);

  const addOrIncrementProduct = (itemId: number) => {
    setCartLines((prev) => {
      const existing = prev.find((l) => l.itemId === itemId);
      if (existing) {
        return prev.map((l) => (l.itemId === itemId ? { ...l, qty: l.qty + 1 } : l));
      }
      return [...prev, { itemId, qty: 1, unit: 'packet' }];
    });
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!selectedCustomerId) {
      setFeedback({ type: 'err', text: 'Please select a customer first.' });
      return;
    }
    if (cartLines.length === 0) {
      setFeedback({ type: 'err', text: 'Add at least one product to submit.' });
      return;
    }

    const clientOrderId =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `ord-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    setSubmitting(true);
    try {
      if (!isOnline) {
        await queueOfflineOrder({
          clientOrderId,
          salesmanUsername: user.username,
          customerId: selectedCustomerId,
          customerName: selectedCustomer?.name ?? 'Customer',
          lines: cartSummary.rows.map((r) => ({
            itemId: r.itemId,
            itemName: r.itemName,
            qty: r.qty,
            unit: r.unit,
            unitPricePaisa: r.unitPricePaisa,
            packetsPerCarton: r.packetsPerCarton,
            gstRateBps: r.gstRateBps,
          })),
          estimatedTotalPaisa: cartSummary.total,
          status: 'waiting',
          errorReason: '',
          createdAt: new Date().toISOString(),
          attempts: 0,
        });
        await refreshOfflineQueue();
        setCartLines([]);
        setSelectedCustomerId(null);
        setFeedback({
          type: 'ok',
          text: 'Offline mode: Order saved locally in Pending Sync. It will reach Factory Admin once synced.',
        });
        setTab('pending_sync');
        return;
      }

      const res = await apiRequest<{ duplicate: boolean; order: Order }>('/api/orders', {
        method: 'POST',
        body: {
          customerId: selectedCustomerId,
          clientOrderId,
          createdOffline: false,
          lines: cartLines,
        },
      });
      setCartLines([]);
      setSelectedCustomerId(null);
      await loadData();
      setFeedback({
        type: 'ok',
        text: `Order ${res.order.orderNo} submitted to Factory Admin.`,
      });
      setTab('my_orders');
    } catch (err: unknown) {
      // Network failure fallback -> save offline cleanly
      const msg = err instanceof Error ? err.message : 'Submit failed.';
      if (msg.includes('Failed to fetch') || !navigator.onLine) {
        await queueOfflineOrder({
          clientOrderId,
          salesmanUsername: user.username,
          customerId: selectedCustomerId,
          customerName: selectedCustomer?.name ?? 'Customer',
          lines: cartSummary.rows.map((r) => ({
            itemId: r.itemId,
            itemName: r.itemName,
            qty: r.qty,
            unit: r.unit,
            unitPricePaisa: r.unitPricePaisa,
            packetsPerCarton: r.packetsPerCarton,
            gstRateBps: r.gstRateBps,
          })),
          estimatedTotalPaisa: cartSummary.total,
          status: 'waiting',
          errorReason: 'Network unavailable during submit',
          createdAt: new Date().toISOString(),
          attempts: 1,
        });
        await refreshOfflineQueue();
        setCartLines([]);
        setSelectedCustomerId(null);
        setFeedback({ type: 'ok', text: 'Connection lost — saved safely to Pending Sync queue.' });
        setTab('pending_sync');
      } else {
        setFeedback({ type: 'err', text: msg });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRepeatOrder = (order: Order) => {
    setSelectedCustomerId(order.customerId);
    setCartLines(
      order.lines.map((l) => ({
        itemId: l.itemId,
        qty: l.inputQty,
        unit: l.orderUnit,
      }))
    );
    setTab('new_order');
    setFeedback({ type: 'ok', text: `Loaded items from ${order.orderNo}. Review and tap Submit.` });
  };

  // Deduplicate orders by id cleanly and apply My Sales History filters
  const uniqueOrders = useMemo(() => {
    const map = new Map<number, Order>();
    for (const o of orders) {
      if (!map.has(o.id)) map.set(o.id, o);
    }
    return Array.from(map.values());
  }, [orders]);

  const filteredOrders = useMemo(() => {
    return uniqueOrders.filter((o) => {
      const ordDate = o.createdAt.slice(0, 10);
      if (historyFromDate && ordDate < historyFromDate) return false;
      if (historyToDate && ordDate > historyToDate) return false;
      if (historyStatus !== 'all') {
        if (historyStatus === 'pending') {
          if (o.status !== 'submitted' && o.status !== 'on_hold') return false;
        } else if (o.status !== historyStatus) {
          return false;
        }
      }
      if (orderSearch.trim()) {
        const q = orderSearch.toLowerCase();
        const matchesProduct = o.lines.some((l) => l.itemName.toLowerCase().includes(q));
        if (
          !o.orderNo.toLowerCase().includes(q) &&
          !o.customerName.toLowerCase().includes(q) &&
          !matchesProduct
        ) {
          return false;
        }
      }
      return true;
    });
  }, [uniqueOrders, historyFromDate, historyToDate, historyStatus, orderSearch]);

  // Fallback KPI computation if salesReport hasn't returned yet (strictly excludes cancelled/rejected)
  const kpis = useMemo(() => {
    if (salesReport?.kpis) return salesReport.kpis;
    const active = uniqueOrders.filter((o) => o.status !== 'cancelled' && o.status !== 'rejected');
    const pendingOrds = uniqueOrders.filter((o) => o.status === 'submitted' || o.status === 'on_hold');
    const approvedOrds = uniqueOrders.filter((o) => o.status === 'approved');
    const invoicedOrds = uniqueOrders.filter((o) => o.status === 'invoiced');
    const dispatchedOrds = uniqueOrders.filter((o) => o.status === 'dispatched');
    const totalPacketsOrdered = active.reduce(
      (s, o) => s + o.lines.reduce((ls, l) => ls + (l.approvedPackets > 0 ? l.approvedPackets : l.orderedPackets), 0),
      0
    );
    const totalSalesValuePaisa = active.reduce((s, o) => s + o.totalAmountPaisa, 0);
    return {
      totalOrdersSubmitted: uniqueOrders.length,
      activeOrdersCount: active.length,
      pendingOrders: pendingOrds.length,
      approvedOrders: approvedOrds.length,
      invoicedOrders: invoicedOrds.length,
      dispatchedOrders: dispatchedOrds.length,
      rejectedOrders: uniqueOrders.filter((o) => o.status === 'rejected').length,
      cancelledOrders: uniqueOrders.filter((o) => o.status === 'cancelled').length,
      totalPacketsOrdered,
      totalSalesValuePaisa,
      submittedOrderValuePaisa: totalSalesValuePaisa,
      pendingOrderValuePaisa: pendingOrds.reduce((s, o) => s + o.totalAmountPaisa, 0),
      approvedOrderValuePaisa: approvedOrds.reduce((s, o) => s + o.totalAmountPaisa, 0),
      invoicedSalesPaisa: salesReport?.summary.totalPaisa ?? 0,
      dispatchedSalesPaisa: dispatchedOrds.reduce((s, o) => s + o.totalAmountPaisa, 0),
      totalCollectionsPaisa: salesReport?.summary.collectedPaisa ?? 0,
      outstandingDuesPaisa: salesReport?.summary.outstandingPaisa ?? 0,
    };
  }, [salesReport, uniqueOrders]);

  return (
    <div className="min-h-screen bg-slate-50 pb-24 lg:pb-8">
      {/* Compact Sticky Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200 px-4 h-14 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-bold text-slate-900 truncate">Order-to-Audit</div>
          <div className="text-[11px] text-slate-500 truncate">
            {getRoleDisplayName(user)} · {user.assignedRegion}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSimulateOffline((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              isOnline
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-amber-300 bg-amber-50 text-amber-800'
            }`}
            title="Toggle offline mode to test offline order capture and sync"
          >
            {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>{isOnline ? 'Online' : 'Offline'}</span>
          </button>
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={() => setShowProfile(true)}
            className="p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
            aria-label="Profile"
          >
            <UserIcon className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="p-2 rounded-lg border border-slate-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
            aria-label="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Desktop horizontal tab strip (expands cleanly on desktop) */}
      <div className="hidden lg:block bg-white border-b border-slate-200 px-6">
        <div className="max-w-5xl mx-auto flex items-center gap-6">
          {(
            [
              ['home', 'Home', 0],
              ['new_order', 'New Order', 0],
              ['my_orders', 'My Orders', orders.length],
              ['pending_sync', 'Pending Sync', offlineDrafts.length],
              ['my_sales', 'My Sales', 0],
            ] as const
          ).map(([id, label, badge]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`py-3 text-sm font-medium border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
                tab === id
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <span>{label}</span>
              {badge > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 text-[11px] font-mono-num">
                  {badge}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Main Content */}
      <main className="max-w-5xl mx-auto px-4 py-4 sm:px-6 space-y-4">
        {!isOnline && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CloudOff className="w-4 h-4 shrink-0" />
              <span>
                Offline Mode active. Cached customers & price list loaded; orders save to Pending Sync until online.
              </span>
            </div>
          </div>
        )}

        {feedback && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-2 ${
              feedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            <span>{feedback.text}</span>
            <button type="button" onClick={() => setFeedback(null)} className="font-semibold underline cursor-pointer">
              Dismiss
            </button>
          </div>
        )}

        {loading && !bootstrap ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
            Loading territory catalog...
          </div>
        ) : (
          <>
            {/* 1. HOME */}
            {tab === 'home' && (
              <div className="space-y-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      {getRoleDisplayName(user)} Dashboard · {user.assignedRegion}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {bootstrap?.customers.length ?? 0} assigned customer(s) · {isOnline ? 'Online & synced' : 'Offline mode'} · {offlineDrafts.length} pending offline sync
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('new_order')}
                    className="min-h-[44px] px-5 rounded-xl bg-teal-700 text-white text-sm font-medium hover:bg-teal-800 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    + New Order
                  </button>
                </div>

                {/* 8 Salesman Dashboard KPI Cards */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <MetricCard
                    label="Total Orders Submitted"
                    value={kpis.totalOrdersSubmitted}
                    subtext={
                      kpis.rejectedOrders + kpis.cancelledOrders > 0
                        ? `${kpis.activeOrdersCount} active · ${kpis.rejectedOrders + kpis.cancelledOrders} excluded`
                        : `${kpis.activeOrdersCount} active order(s)`
                    }
                    onClick={() => setTab('my_orders')}
                  />
                  <MetricCard
                    label="Total Sales Value"
                    value={formatINR(kpis.totalSalesValuePaisa)}
                    subtext="Valid submitted orders"
                    tone="ok"
                    onClick={() => setTab('my_sales')}
                  />
                  <MetricCard
                    label="Total Packets Ordered"
                    value={kpis.totalPacketsOrdered.toLocaleString('en-IN')}
                    subtext="Excl. cancelled & rejected"
                    onClick={() => setTab('my_orders')}
                  />
                  <MetricCard
                    label="Pending Orders"
                    value={kpis.pendingOrders}
                    subtext="Submitted or on hold"
                    tone={kpis.pendingOrders > 0 ? 'warn' : 'ok'}
                    onClick={() => {
                      setHistoryStatus('pending');
                      setTab('my_orders');
                    }}
                  />
                  <MetricCard
                    label="Approved Orders"
                    value={kpis.approvedOrders}
                    subtext="Ready for billing"
                    onClick={() => {
                      setHistoryStatus('approved');
                      setTab('my_orders');
                    }}
                  />
                  <MetricCard
                    label="Invoiced Orders"
                    value={kpis.invoicedOrders}
                    subtext={formatINR(kpis.invoicedSalesPaisa)}
                    onClick={() => {
                      setHistoryStatus('invoiced');
                      setTab('my_orders');
                    }}
                  />
                  <MetricCard
                    label="Dispatched Orders"
                    value={kpis.dispatchedOrders}
                    subtext={formatINR(kpis.dispatchedSalesPaisa)}
                    tone="ok"
                    onClick={() => {
                      setHistoryStatus('dispatched');
                      setTab('my_orders');
                    }}
                  />
                  <MetricCard
                    label="Total Collections"
                    value={formatINR(kpis.totalCollectionsPaisa)}
                    subtext={`Outstanding: ${formatINR(kpis.outstandingDuesPaisa)}`}
                    tone="ok"
                    onClick={() => setTab('my_sales')}
                  />
                </div>

                {/* Stage Comparison Strip */}
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h3 className="text-sm font-semibold text-slate-900">Order-to-Collection Breakdown</h3>
                    <button
                      type="button"
                      onClick={() => setTab('my_sales')}
                      className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                    >
                      View full sales performance
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <div className="text-slate-500">Submitted Order Value</div>
                      <div className="text-base font-bold font-mono-num text-slate-900 mt-1">
                        {formatINR(kpis.submittedOrderValuePaisa)}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {kpis.activeOrdersCount} active order(s)
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <div className="text-slate-500">Invoiced Sales</div>
                      <div className="text-base font-bold font-mono-num text-teal-800 mt-1">
                        {formatINR(kpis.invoicedSalesPaisa)}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {kpis.invoicedOrders + kpis.dispatchedOrders} billed order(s)
                      </div>
                    </div>
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
                      <div className="text-emerald-800">Dispatched Sales</div>
                      <div className="text-base font-bold font-mono-num text-emerald-900 mt-1">
                        {formatINR(kpis.dispatchedSalesPaisa)}
                      </div>
                      <div className="text-[11px] text-emerald-700 mt-0.5">
                        {kpis.dispatchedOrders} order(s) delivered
                      </div>
                    </div>
                  </div>
                </div>

                {/* Recent Order Updates */}
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900">Recent Order Updates</h3>
                    <button
                      type="button"
                      onClick={() => {
                        setHistoryStatus('all');
                        setTab('my_orders');
                      }}
                      className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                    >
                      View all
                    </button>
                  </div>
                  {uniqueOrders.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      No orders placed yet. Tap &ldquo;+ New Order&rdquo; to create your first order.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {uniqueOrders.slice(0, 5).map((o) => {
                        const pkts = o.lines.reduce(
                          (s, l) => s + (l.approvedPackets > 0 ? l.approvedPackets : l.orderedPackets),
                          0
                        );
                        return (
                          <div key={o.id} className="px-4 py-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-slate-900 truncate">
                                {o.orderNo} · {o.customerName}
                              </div>
                              <div className="text-xs text-slate-500 mt-0.5">
                                {formatDateTime(o.createdAt)} ·{' '}
                                <span className="font-mono-num">{pkts} pkts</span> ·{' '}
                                <span className="font-mono-num">{formatINR(o.totalAmountPaisa)}</span>
                                {o.rejectionReason ? ` · Reason: ${o.rejectionReason}` : ''}
                              </div>
                            </div>
                            <StatusLabel status={o.status} />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 2. NEW ORDER */}
            {tab === 'new_order' && (
              <form onSubmit={handleSubmitOrder} className="space-y-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-sm font-semibold text-slate-900">1. Select Customer</label>
                    <span className="text-xs text-slate-500">{permittedCustomers.length} available</span>
                  </div>
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={customerSearch}
                      onChange={(e) => setCustomerSearch(e.target.value)}
                      placeholder="Search retailer or distributor..."
                      className="w-full min-h-[44px] rounded-lg border border-slate-300 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {permittedCustomers.map((c) => {
                      const active = selectedCustomerId === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setSelectedCustomerId(c.id)}
                          className={`min-h-[48px] text-left rounded-lg border p-3 transition-colors cursor-pointer ${
                            active
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-900'
                          }`}
                        >
                          <div className="text-sm font-medium truncate">{c.name}</div>
                          <div className={`text-xs mt-0.5 ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                            {c.customerType === 'distributor' ? 'Distributor' : 'Retailer'} · {c.stateName}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-slate-900">2. Tap Products to Add</div>
                    <span className="text-xs text-slate-500">{allActiveProducts.length} active</span>
                  </div>
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                      placeholder="Filter active products by name or category..."
                      className="w-full min-h-[40px] rounded-lg border border-slate-300 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  {finishedProducts.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                      No active products match your filter. Ask Factory Admin to activate or add products.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {finishedProducts.map((p) => {
                        const price = getPriceForLine(p.itemId, selectedCustomerId);
                        const inCart = cartLines.find((c) => c.itemId === p.itemId);
                        return (
                          <div
                            key={p.itemId}
                            className="rounded-lg border border-slate-200 p-3 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-slate-900 truncate">{p.name}</div>
                              <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                                {p.productCategory}
                                {p.packWeightGrams ? ` · ${p.packWeightGrams} g` : ''}
                                {` · GST ${formatGstRate(p.gstRateBps)}`}
                              </div>
                              <div className="text-xs text-slate-700 mt-0.5 font-mono-num font-medium">
                                {formatINR(price)} / pkt · 1 ctn = {p.packetsPerCarton ?? 1} pkts
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => addOrIncrementProduct(p.itemId)}
                              className="min-h-[44px] min-w-[72px] px-3 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 cursor-pointer shrink-0"
                            >
                              {inCart ? `Added (${inCart.qty})` : '+ Add'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {cartLines.length > 0 && (
                  <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="text-sm font-semibold text-slate-900">3. Quantities & Total</div>
                    <div className="divide-y divide-slate-100">
                      {cartSummary.rows.map((row) => (
                        <div key={row.itemId} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div>
                            <div className="text-sm font-medium text-slate-900">{row.itemName}</div>
                            <div className="text-xs text-slate-500 font-mono-num">
                              {row.packets} packets @ {formatINR(row.unitPricePaisa)} = {formatINR(row.lineTaxable)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              min={1}
                              value={row.qty}
                              onChange={(e) => {
                                const val = Math.max(1, parseInt(e.target.value || '1', 10));
                                setCartLines((prev) =>
                                  prev.map((l) => (l.itemId === row.itemId ? { ...l, qty: val } : l))
                                );
                              }}
                              className="w-24 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm font-mono-num text-center"
                            />
                            <select
                              value={row.unit}
                              onChange={(e) => {
                                const unit = e.target.value === 'carton' ? 'carton' : 'packet';
                                setCartLines((prev) =>
                                  prev.map((l) => (l.itemId === row.itemId ? { ...l, unit } : l))
                                );
                              }}
                              className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm bg-white"
                            >
                              <option value="packet">Packets</option>
                              <option value="carton">Cartons ({row.packetsPerCarton} pkts)</option>
                            </select>
                            <button
                              type="button"
                              onClick={() => setCartLines((prev) => prev.filter((l) => l.itemId !== row.itemId))}
                              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-slate-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                              aria-label="Remove line"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="border-t border-slate-200 pt-3 space-y-1 text-sm">
                      <div className="flex justify-between text-slate-600">
                        <span>Taxable Subtotal</span>
                        <span className="font-mono-num">{formatINR(cartSummary.taxable)}</span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>Estimated GST</span>
                        <span className="font-mono-num">{formatINR(cartSummary.gst)}</span>
                      </div>
                      <div className="flex justify-between text-base font-bold text-slate-900 pt-1">
                        <span>Order Total</span>
                        <span className="font-mono-num">{formatINR(cartSummary.total)}</span>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                    >
                      {submitting
                        ? 'Submitting...'
                        : isOnline
                          ? 'Submit Order to Factory'
                          : 'Save Offline Order'}
                    </button>
                  </div>
                )}
              </form>
            )}

            {/* 3. MY ORDERS (MY SALES HISTORY) */}
            {tab === 'my_orders' && (
              <div className="space-y-4">
                {/* Search & Date Filters */}
                <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-end gap-3">
                  <div className="flex-1 min-w-[200px]">
                    <label className="block text-xs text-slate-500 mb-1">Search Orders</label>
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={orderSearch}
                        onChange={(e) => setOrderSearch(e.target.value)}
                        placeholder="Search Order ID, customer, or product..."
                        className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">From Date</label>
                    <input
                      type="date"
                      value={historyFromDate}
                      onChange={(e) => setHistoryFromDate(e.target.value)}
                      className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">To Date</label>
                    <input
                      type="date"
                      value={historyToDate}
                      onChange={(e) => setHistoryToDate(e.target.value)}
                      className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Status</label>
                    <select
                      value={historyStatus}
                      onChange={(e) => setHistoryStatus(e.target.value)}
                      className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs bg-white"
                    >
                      <option value="all">All Statuses</option>
                      <option value="pending">Pending (Submitted / Hold)</option>
                      <option value="approved">Approved</option>
                      <option value="invoiced">Invoiced</option>
                      <option value="dispatched">Dispatched</option>
                      <option value="rejected">Rejected</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </div>
                  {(orderSearch || historyFromDate || historyToDate || historyStatus !== 'all') && (
                    <button
                      type="button"
                      onClick={() => {
                        setOrderSearch('');
                        setHistoryFromDate('');
                        setHistoryToDate('');
                        setHistoryStatus('all');
                      }}
                      className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {/* Persistent My Sales History Table */}
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900">My Sales History</h2>
                      <p className="text-xs text-slate-500">
                        Showing {filteredOrders.length} of {uniqueOrders.length} submitted order(s) for {getRoleDisplayName(user)}
                      </p>
                    </div>
                  </div>
                  {filteredOrders.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      No matching orders found. Adjust filters or submit a new order.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                          <tr>
                            <th className="text-left px-4 py-2.5 font-medium">Order ID</th>
                            <th className="text-left px-4 py-2.5 font-medium">Order Date</th>
                            <th className="text-left px-4 py-2.5 font-medium">Customer Name</th>
                            <th className="text-left px-4 py-2.5 font-medium">Products Ordered</th>
                            <th className="text-right px-4 py-2.5 font-medium">Total Quantity</th>
                            <th className="text-right px-4 py-2.5 font-medium">Order Amount</th>
                            <th className="text-left px-4 py-2.5 font-medium">Order Status</th>
                            <th className="text-right px-4 py-2.5 font-medium">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredOrders.map((o) => {
                            const totalQty = o.lines.reduce(
                              (s, l) => s + (l.approvedPackets > 0 ? l.approvedPackets : l.orderedPackets),
                              0
                            );
                            const hasAdminChanges = o.lines.some(
                              (l) =>
                                l.approvedPackets !== l.originalPackets ||
                                l.unitPricePaisa !== l.originalUnitPricePaisa
                            );
                            return (
                              <tr key={o.id} className="hover:bg-slate-50 align-top">
                                <td className="px-4 py-3 font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                                  <div>{o.orderNo}</div>
                                  {(o.parentOrderId || o.createdOffline) && (
                                    <div className="text-[11px] font-normal text-slate-500 mt-0.5">
                                      {o.parentOrderId ? 'Backorder' : ''}
                                      {o.parentOrderId && o.createdOffline ? ' · ' : ''}
                                      {o.createdOffline ? 'Offline Synced' : ''}
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-slate-600 whitespace-nowrap font-mono-num">
                                  {formatDateTime(o.createdAt)}
                                </td>
                                <td className="px-4 py-3 font-medium text-slate-900">
                                  {o.customerName}
                                </td>
                                <td className="px-4 py-3 text-slate-700 min-w-[200px]">
                                  <div className="space-y-0.5">
                                    {o.lines.map((l) => (
                                      <div key={l.id}>
                                        {l.itemName} ·{' '}
                                        <span className="font-mono-num">
                                          {l.approvedPackets > 0 ? l.approvedPackets : l.orderedPackets} pkts
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                  {hasAdminChanges && (
                                    <div className="text-[11px] text-amber-700 mt-1">
                                      Adjusted by Factory Admin
                                    </div>
                                  )}
                                  {o.rejectionReason && (
                                    <div className="text-[11px] text-rose-700 mt-1">
                                      Rejected: {o.rejectionReason}
                                    </div>
                                  )}
                                  {o.holdReason && o.status === 'on_hold' && (
                                    <div className="text-[11px] text-sky-700 mt-1">
                                      On Hold: {o.holdReason}
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-right font-mono-num font-medium text-slate-900 whitespace-nowrap">
                                  {totalQty.toLocaleString('en-IN')} pkts
                                </td>
                                <td className="px-4 py-3 text-right font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                                  {formatINR(o.totalAmountPaisa)}
                                </td>
                                <td className="px-4 py-3 whitespace-nowrap">
                                  <StatusLabel status={o.status} />
                                </td>
                                <td className="px-4 py-3 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setTimelineOrder(o)}
                                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer inline-flex items-center gap-1"
                                    >
                                      <Clock className="w-3.5 h-3.5" />
                                      <span>Timeline</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleRepeatOrder(o)}
                                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-800 hover:bg-slate-100 cursor-pointer inline-flex items-center gap-1"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                      <span>Repeat</span>
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 4. PENDING SYNC */}
            {tab === 'pending_sync' && (
              <div className="space-y-3">
                <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Offline Sync Queue</h2>
                    <p className="text-xs text-slate-500">
                      Queued orders use idempotent keys so retries never create duplicates.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!isOnline || offlineDrafts.length === 0}
                    onClick={syncOfflineQueue}
                    className="min-h-[44px] px-4 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Sync Now</span>
                  </button>
                </div>

                {offlineDrafts.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                    No waiting or failed offline orders.
                  </div>
                ) : (
                  offlineDrafts.map((d) => (
                    <div key={d.clientOrderId} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-slate-900">{d.customerName}</div>
                          <div className="text-xs text-slate-500 font-mono-num">
                            {formatDateTime(d.createdAt)} · Est. {formatINR(d.estimatedTotalPaisa)}
                          </div>
                        </div>
                        <StatusLabel status={d.status} />
                      </div>
                      <div className="text-xs text-slate-600">
                        {d.lines.map((l) => `${l.itemName} (${l.qty} ${l.unit})`).join(', ')}
                      </div>
                      {d.errorReason && (
                        <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                          Error: {d.errorReason}
                        </div>
                      )}
                      <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={async () => {
                            await removeOfflineOrder(d.clientOrderId);
                            await refreshOfflineQueue();
                          }}
                          className="min-h-[40px] px-3 rounded-lg border border-rose-200 text-xs font-medium text-rose-700 hover:bg-rose-50 cursor-pointer"
                        >
                          Discard
                        </button>
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={syncOfflineQueue}
                          className="min-h-[40px] px-3 rounded-lg bg-teal-600 text-white text-xs font-medium hover:bg-teal-700 disabled:opacity-50 cursor-pointer"
                        >
                          Retry Sync
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* 5. MY SALES PERFORMANCE */}
            {tab === 'my_sales' && (() => {
              const pKpis = salesReport?.periodKpis ?? kpis;
              const dailyToday = salesReport?.dailySummary.today;
              const weeklyCurr = salesReport?.weeklySummary.currentWeek;
              const monthlyCurr = salesReport?.monthlySummary.currentMonth;
              const series = salesReport?.timeSeries ?? [];
              const maxSeriesVal = Math.max(
                1,
                ...series.map((s) =>
                  Math.max(s.submittedValuePaisa, s.invoicedValuePaisa, s.dispatchedValuePaisa)
                )
              );
              const periodRows =
                perfPeriodTab === 'daily'
                  ? (salesReport?.dailySummary.days ?? [])
                  : perfPeriodTab === 'weekly'
                    ? (salesReport?.weeklySummary.weeks ?? [])
                    : (salesReport?.monthlySummary.months ?? []);

              return (
                <div className="space-y-4">
                  {/* Date Filters */}
                  <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-end justify-between gap-3">
                    <div className="flex flex-wrap items-end gap-3">
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">From Date</label>
                        <input
                          type="date"
                          value={fromDate}
                          onChange={(e) => setFromDate(e.target.value)}
                          className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-500 mb-1">To Date</label>
                        <input
                          type="date"
                          value={toDate}
                          onChange={(e) => setToDate(e.target.value)}
                          className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs"
                        />
                      </div>
                      {(fromDate || toDate) && (
                        <button
                          type="button"
                          onClick={() => {
                            setFromDate('');
                            setToDate('');
                          }}
                          className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div className="text-xs text-slate-500">
                      Excludes cancelled & rejected orders from sales totals
                    </div>
                  </div>

                  {/* Submitted vs Invoiced vs Dispatched Sales */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <MetricCard
                      label="Submitted Order Value"
                      value={formatINR(pKpis.submittedOrderValuePaisa)}
                      subtext={`${pKpis.activeOrdersCount} active · ${pKpis.totalPacketsOrdered} pkts`}
                    />
                    <MetricCard
                      label="Invoiced Sales"
                      value={formatINR(pKpis.invoicedSalesPaisa)}
                      subtext={`${salesReport?.summary.postedCount ?? 0} posted invoice(s)`}
                    />
                    <MetricCard
                      label="Dispatched Sales"
                      value={formatINR(pKpis.dispatchedSalesPaisa)}
                      subtext={`${pKpis.dispatchedOrders} dispatched order(s)`}
                      tone="ok"
                    />
                    <MetricCard
                      label="Collected / Dues"
                      value={formatINR(pKpis.totalCollectionsPaisa)}
                      subtext={`Due: ${formatINR(pKpis.outstandingDuesPaisa)}`}
                      tone={pKpis.outstandingDuesPaisa > 0 ? 'warn' : 'ok'}
                    />
                  </div>

                  {/* Daily / Weekly / Monthly Snapshots */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-white border border-slate-200 rounded-xl p-4">
                      <div className="text-xs text-slate-500 font-medium">Daily Sales (Today)</div>
                      <div className="mt-1 flex items-baseline justify-between">
                        <span className="text-lg font-bold font-mono-num text-slate-900">
                          {dailyToday?.orderCount ?? 0} order(s)
                        </span>
                        <span className="text-sm font-semibold font-mono-num text-teal-700">
                          {formatINR(dailyToday?.submittedValuePaisa ?? 0)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1 font-mono-num">
                        {dailyToday?.packets ?? 0} pkts · Invoiced {formatINR(dailyToday?.invoicedValuePaisa ?? 0)}
                      </div>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-4">
                      <div className="text-xs text-slate-500 font-medium">Weekly Sales Summary</div>
                      <div className="mt-1 flex items-baseline justify-between">
                        <span className="text-lg font-bold font-mono-num text-slate-900">
                          {weeklyCurr?.orderCount ?? 0} order(s)
                        </span>
                        <span className="text-sm font-semibold font-mono-num text-teal-700">
                          {formatINR(weeklyCurr?.submittedValuePaisa ?? 0)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1 font-mono-num">
                        {weeklyCurr?.packets ?? 0} pkts · Invoiced {formatINR(weeklyCurr?.invoicedValuePaisa ?? 0)}
                      </div>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-4">
                      <div className="text-xs text-slate-500 font-medium">Monthly Sales Summary</div>
                      <div className="mt-1 flex items-baseline justify-between">
                        <span className="text-lg font-bold font-mono-num text-slate-900">
                          {monthlyCurr?.orderCount ?? 0} order(s)
                        </span>
                        <span className="text-sm font-semibold font-mono-num text-teal-700">
                          {formatINR(monthlyCurr?.submittedValuePaisa ?? 0)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1 font-mono-num">
                        {monthlyCurr?.packets ?? 0} pkts · Invoiced {formatINR(monthlyCurr?.invoicedValuePaisa ?? 0)}
                      </div>
                    </div>
                  </div>

                  {/* Sales Value Over Time */}
                  <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">Sales Value Over Time</h3>
                        <p className="text-xs text-slate-500">
                          Daily submitted order value vs invoiced and dispatched sales
                        </p>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-slate-600">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-xs bg-slate-800 inline-block" />
                          Submitted
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-xs bg-teal-600 inline-block" />
                          Invoiced
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" />
                          Dispatched
                        </span>
                      </div>
                    </div>
                    {series.length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-500">
                        No active sales orders in this period.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {series.map((pt) => {
                          const subPct = Math.round((pt.submittedValuePaisa / maxSeriesVal) * 100);
                          const invPct = Math.round((pt.invoicedValuePaisa / maxSeriesVal) * 100);
                          const dispPct = Math.round((pt.dispatchedValuePaisa / maxSeriesVal) * 100);
                          return (
                            <div key={pt.periodKey} className="space-y-1 text-xs">
                              <div className="flex items-center justify-between text-slate-700">
                                <span className="font-mono-num font-medium">
                                  {formatDate(pt.periodKey)} · {pt.orderCount} order(s) · {pt.packets} pkts
                                </span>
                                <span className="font-mono-num text-slate-900 font-semibold">
                                  {formatINR(pt.submittedValuePaisa)}
                                </span>
                              </div>
                              <div className="space-y-1 bg-slate-50 rounded-md p-1.5 border border-slate-100">
                                <div className="h-2 rounded bg-slate-200 overflow-hidden">
                                  <div
                                    className="h-full bg-slate-800 rounded"
                                    style={{ width: `${Math.max(pt.submittedValuePaisa > 0 ? 2 : 0, subPct)}%` }}
                                    title={`Submitted: ${formatINR(pt.submittedValuePaisa)}`}
                                  />
                                </div>
                                {pt.invoicedValuePaisa > 0 && (
                                  <div className="h-2 rounded bg-slate-200 overflow-hidden">
                                    <div
                                      className="h-full bg-teal-600 rounded"
                                      style={{ width: `${Math.max(2, invPct)}%` }}
                                      title={`Invoiced: ${formatINR(pt.invoicedValuePaisa)}`}
                                    />
                                  </div>
                                )}
                                {pt.dispatchedValuePaisa > 0 && (
                                  <div className="h-2 rounded bg-slate-200 overflow-hidden">
                                    <div
                                      className="h-full bg-emerald-500 rounded"
                                      style={{ width: `${Math.max(2, dispPct)}%` }}
                                      title={`Dispatched: ${formatINR(pt.dispatchedValuePaisa)}`}
                                    />
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Period Breakdown Table (Daily / Weekly / Monthly) */}
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">Period Sales Breakdown</span>
                      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                        {(
                          [
                            ['daily', 'Daily'],
                            ['weekly', 'Weekly'],
                            ['monthly', 'Monthly'],
                          ] as const
                        ).map(([pid, plabel]) => (
                          <button
                            key={pid}
                            type="button"
                            onClick={() => setPerfPeriodTab(pid)}
                            className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                              perfPeriodTab === pid
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {plabel}
                          </button>
                        ))}
                      </div>
                    </div>
                    {periodRows.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        No sales recorded for this period.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                            <tr>
                              <th className="text-left px-4 py-2.5 font-medium">Period</th>
                              <th className="text-right px-4 py-2.5 font-medium">Orders</th>
                              <th className="text-right px-4 py-2.5 font-medium">Packets</th>
                              <th className="text-right px-4 py-2.5 font-medium">Submitted Value</th>
                              <th className="text-right px-4 py-2.5 font-medium">Invoiced Sales</th>
                              <th className="text-right px-4 py-2.5 font-medium">Dispatched Sales</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {periodRows.map((r) => (
                              <tr key={r.periodKey} className="hover:bg-slate-50">
                                <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                                  {perfPeriodTab === 'daily' ? formatDate(r.periodKey) : r.label}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono-num">{r.orderCount}</td>
                                <td className="px-4 py-2.5 text-right font-mono-num">{r.packets}</td>
                                <td className="px-4 py-2.5 text-right font-mono-num font-medium">
                                  {formatINR(r.submittedValuePaisa)}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono-num text-teal-700">
                                  {formatINR(r.invoicedValuePaisa)}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono-num text-emerald-700">
                                  {formatINR(r.dispatchedValuePaisa)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Customer-Wise Sales */}
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold text-slate-900">
                      Customer-Wise Sales
                    </div>
                    {!salesReport || salesReport.customerWise.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        No customer sales recorded in this date range yet.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                            <tr>
                              <th className="text-left px-4 py-2.5 font-medium">Customer</th>
                              <th className="text-right px-4 py-2.5 font-medium">Orders</th>
                              <th className="text-right px-4 py-2.5 font-medium">Packets</th>
                              <th className="text-right px-4 py-2.5 font-medium">Order Value</th>
                              <th className="text-right px-4 py-2.5 font-medium">Invoiced</th>
                              <th className="text-right px-4 py-2.5 font-medium">Collected</th>
                              <th className="text-right px-4 py-2.5 font-medium">Balance</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {salesReport.customerWise.map((c) => (
                              <tr key={c.customerId} className="hover:bg-slate-50">
                                <td className="px-4 py-2.5 font-medium text-slate-900">{c.customerName}</td>
                                <td className="px-4 py-2.5 text-right font-mono-num">{c.orderCount}</td>
                                <td className="px-4 py-2.5 text-right font-mono-num">{c.packetsOrdered}</td>
                                <td className="px-4 py-2.5 text-right font-mono-num font-medium">
                                  {formatINR(c.orderedValuePaisa)}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono-num">
                                  {formatINR(c.totalPaisa)}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono-num text-emerald-700">
                                  {formatINR(c.paidPaisa)}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono-num text-amber-700">
                                  {formatINR(c.outstandingPaisa)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Product-Wise Sales */}
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold text-slate-900">
                      Product-Wise Sales
                    </div>
                    {!salesReport || salesReport.productWise.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        No product sales recorded in this date range yet.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                            <tr>
                              <th className="text-left px-4 py-2.5 font-medium">Product</th>
                              <th className="text-left px-4 py-2.5 font-medium">HSN</th>
                              <th className="text-right px-4 py-2.5 font-medium">Orders</th>
                              <th className="text-right px-4 py-2.5 font-medium">Ordered Pkts</th>
                              <th className="text-right px-4 py-2.5 font-medium">Order Value</th>
                              <th className="text-right px-4 py-2.5 font-medium">Invoiced Pkts</th>
                              <th className="text-right px-4 py-2.5 font-medium">Invoiced Value</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {salesReport.productWise.map((p) => (
                              <tr key={p.itemId} className="hover:bg-slate-50">
                                <td className="px-4 py-2.5 font-medium text-slate-900">{p.itemName}</td>
                                <td className="px-4 py-2.5 font-mono-num text-slate-500">{p.hsnCode}</td>
                                <td className="px-4 py-2.5 text-right font-mono-num">{p.orderCount}</td>
                                <td className="px-4 py-2.5 text-right font-mono-num">{p.orderedPackets}</td>
                                <td className="px-4 py-2.5 text-right font-mono-num font-medium">
                                  {formatINR(p.orderedValuePaisa)}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono-num">{p.qtyPackets}</td>
                                <td className="px-4 py-2.5 text-right font-mono-num text-teal-700">
                                  {formatINR(p.totalPaisa)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}
          </>
        )}
      </main>

      {/* Mobile Bottom Tab Bar (5 tabs, <= 15% mobile height) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-5 h-16 pb-safe">
        {(
          [
            ['home', 'Home', Home, 0],
            ['new_order', 'Order', PlusCircle, 0],
            ['my_orders', 'Orders', ListOrdered, orders.filter((o) => o.status === 'submitted').length],
            ['pending_sync', 'Sync', RefreshCw, offlineDrafts.length],
            ['my_sales', 'Sales', BarChart3, 0],
          ] as const
        ).map(([id, label, Icon, badge]) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`relative flex flex-col items-center justify-center min-h-[44px] cursor-pointer ${
                active ? 'text-slate-900 font-semibold' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] mt-0.5 tracking-tight">{label}</span>
              {badge > 0 && (
                <span className="absolute top-1.5 right-3 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-white text-[10px] font-mono-num flex items-center justify-center">
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {showProfile && <ProfileModal user={user} onClose={() => setShowProfile(false)} />}
      {timelineOrder && (
        <TimelineModal
          entityType="order"
          entityId={timelineOrder.id}
          title={timelineOrder.orderNo}
          onClose={() => setTimelineOrder(null)}
        />
      )}
    </div>
  );
};
