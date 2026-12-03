import React, { useCallback, useEffect, useState } from 'react';
import {
  Clock,
  CreditCard,
  Database,
  Download,
  Edit3,
  Factory,
  FileText,
  IndianRupee,
  LayoutDashboard,
  Mail,
  MessageCircle,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Tags,
  Truck,
} from 'lucide-react';
import { apiRequest, getAuthToken } from '../lib/api.ts';
import { downloadCsv, downloadGstInvoicePdf, downloadTablePdf } from '../lib/exports.ts';
import {
  formatBps,
  formatDate,
  formatDateTime,
  formatGstRate,
  formatINR,
  getRoleBadge,
  getRoleDisplayName,
} from '../lib/format.ts';
import { rupeesInputToPaisa } from '../lib/math.ts';
import { DesktopSidebarShell, MetricCard, NavItem, StatusLabel, TimelineModal } from '../components/SharedUI.tsx';
import type {
  BootstrapData,
  Invoice,
  Order,
  PollSummary,
  ProductCatalogItem,
  ProductionRun,
  UserProfile,
} from '../types/app.ts';

type AdminTab =
  | 'dashboard'
  | 'orders'
  | 'invoices'
  | 'dispatch'
  | 'payments'
  | 'purchases'
  | 'inventory'
  | 'production_review'
  | 'products'
  | 'masters'
  | 'reports'
  | 'settings';

export const AdminView: React.FC<{
  user: UserProfile;
  onLogout: () => void;
}> = ({ user, onLogout }) => {
  const [tab, setTab] = useState<AdminTab>('dashboard');
  const [orderSubTab, setOrderSubTab] = useState<'all' | 'new' | 'to_invoice' | 'to_dispatch' | 'history'>('new');
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [runs, setRuns] = useState<ProductionRun[]>([]);
  const [poll, setPoll] = useState<PollSummary | null>(null);
  const [purchases, setPurchases] = useState<
    Array<{ id: number; purchaseNo: string; supplierName: string; billNo: string; billDate: string; totalAmountPaisa: number }>
  >([]);
  const [ledger, setLedger] = useState<
    Array<{ id: number; itemName: string; movementType: string; qtyDeltaDisplay: string; displayUnit: string; valueDeltaPaisa: number; sourceRef: string; createdAt: string }>
  >([]);
  const [receivables, setReceivables] = useState<{
    payments: Array<{ id: number; receiptNo: string; customerName: string; invoiceNo: string; amountPaisa: number; paymentMode: string; status: string; reversalReason: string; paymentDate: string }>;
    customerBalances: Array<{ customerId: number; customerName: string; totalBilledPaisa: number; totalPaidPaisa: number; outstandingPaisa: number }>;
    totalOutstandingPaisa: number;
  } | null>(null);
  const [planShortages, setPlanShortages] = useState<
    Array<{ finishedItemId: number; productName: string; shortagePackets: number; batchesNeeded: number; hasMaterialShortage: boolean }>
  >([]);
  const [usersList, setUsersList] = useState<
    Array<{ id: number; username: string; fullName: string; role: string; email: string; assignedRegion: string }>
  >([]);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [timelineTarget, setTimelineTarget] = useState<{ type: string; id: number; title: string } | null>(null);

  // Edit Order Modal
  const [editOrder, setEditOrder] = useState<Order | null>(null);
  const [editLines, setEditLines] = useState<Array<{ orderItemId: number; itemName: string; approvedPackets: number; unitPriceRupees: string }>>([]);

  // Reject / Hold / Credit Note / Reversal / Dispatch / Payment / Adjustment forms
  const [rejectTarget, setRejectTarget] = useState<Order | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [dispatchTarget, setDispatchTarget] = useState<Invoice | null>(null);
  const [vehicleNo, setVehicleNo] = useState('TN-45-AK-4821');
  const [driverName, setDriverName] = useState('Transport Desk');
  const [cancelInvTarget, setCancelInvTarget] = useState<Invoice | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // Payment form
  const [payInvId, setPayInvId] = useState<number>(0);
  const [payAmount, setPayAmount] = useState('4000');
  const [payMode, setPayMode] = useState<'upi' | 'cash' | 'neft' | 'cheque'>('upi');
  const [payRef, setPayRef] = useState('');
  const [revPayId, setRevPayId] = useState<number | null>(null);
  const [revReason, setRevReason] = useState('');

  // Purchase form
  const [purSupId, setPurSupId] = useState<number>(0);
  const [purBillNo, setPurBillNo] = useState('');
  const [purItemId, setPurItemId] = useState<number>(0);
  const [purQty, setPurQty] = useState('60');
  const [purRate, setPurRate] = useState('45');

  // Stock Adjustment form
  const [adjItemId, setAdjItemId] = useState<number>(0);
  const [adjDir, setAdjDir] = useState<'in' | 'out'>('in');
  const [adjQty, setAdjQty] = useState('1');
  const [adjReason, setAdjReason] = useState('');

  // Product Management state
  const [products, setProducts] = useState<ProductCatalogItem[]>([]);
  const [prodSearch, setProdSearch] = useState('');
  const [prodCatFilter, setProdCatFilter] = useState('ALL');
  const [prodStatusFilter, setProdStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [prodModalOpen, setProdModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductCatalogItem | null>(null);
  const [prodNameInput, setProdNameInput] = useState('');
  const [prodSkuInput, setProdSkuInput] = useState('');
  const [prodCategoryInput, setProdCategoryInput] = useState('Traditional Snacks');
  const [prodPackGramsInput, setProdPackGramsInput] = useState('200');
  const [prodPriceInput, setProdPriceInput] = useState('50');
  const [prodGstInput, setProdGstInput] = useState('500');
  const [prodUnitsCartonInput, setProdUnitsCartonInput] = useState('20');
  const [prodHsnInput, setProdHsnInput] = useState('21069099');
  const [prodReorderInput, setProdReorderInput] = useState('20');
  const [prodRecipeIdInput, setProdRecipeIdInput] = useState<string>('');
  const [prodPouchIdInput, setProdPouchIdInput] = useState<string>('');
  const [prodCartonIdInput, setProdCartonIdInput] = useState<string>('');
  const [prodSaving, setProdSaving] = useState(false);

  // New BOM modal state
  const [bomModalOpen, setBomModalOpen] = useState(false);
  const [bomCodeInput, setBomCodeInput] = useState('');
  const [bomNameInput, setBomNameInput] = useState('');
  const [bomFamilyInput, setBomFamilyInput] = useState('');
  const [bomBatchGramsInput, setBomBatchGramsInput] = useState('40000');
  const [bomIngsInput, setBomIngsInput] = useState<Array<{ itemId: number; qty: string }>>([]);
  const [bomSaving, setBomSaving] = useState(false);

  // Masters: Add 500 g Pack / Product sharing BOM
  const [newSku, setNewSku] = useState('FG-MUR-500G');
  const [newProdName, setNewProdName] = useState('Murukku 500 g');
  const [newWeightG, setNewWeightG] = useState('500');
  const [newPktsCtn, setNewPktsCtn] = useState('10');
  const [newRateRs, setNewRateRs] = useState('120');
  const [newRecipeId, setNewRecipeId] = useState<number>(0);

  // Settings form
  const [setCompanyName, setSetCompanyName] = useState('');
  const [setGstin, setSetGstin] = useState('');
  const [setTolerancePct, setSetTolerancePct] = useState('3');

  const loadData = useCallback(async () => {
    const [boot, prodList, ordList, invList, rList, pSum, purList, invData, rec, pl, uList] = await Promise.all([
      apiRequest<BootstrapData>('/api/bootstrap'),
      apiRequest<ProductCatalogItem[]>('/api/products'),
      apiRequest<Order[]>('/api/orders'),
      apiRequest<Invoice[]>('/api/invoices'),
      apiRequest<ProductionRun[]>('/api/production/runs'),
      apiRequest<PollSummary>('/api/poll/summary'),
      apiRequest<typeof purchases>('/api/purchases'),
      apiRequest<{ ledger: typeof ledger }>('/api/inventory'),
      apiRequest<typeof receivables>('/api/reports/receivables'),
      apiRequest<{ planRows: typeof planShortages }>('/api/production/plan'),
      apiRequest<typeof usersList>('/api/users'),
    ]);
    setBootstrap(boot);
    setProducts(prodList);
    setOrders(ordList);
    setInvoices(invList);
    setRuns(rList);
    setPoll(pSum);
    setPurchases(purList);
    setLedger(invData.ledger);
    setReceivables(rec);
    setPlanShortages(pl.planRows);
    setUsersList(uList);

    if (boot.suppliers.length > 0 && purSupId === 0) setPurSupId(boot.suppliers[0].id);
    const nonFg = boot.items.filter((i) => i.category !== 'finished_good');
    if (nonFg.length > 0 && purItemId === 0) setPurItemId(nonFg[0].itemId);
    if (boot.items.length > 0 && adjItemId === 0) setAdjItemId(boot.items[0].itemId);
    if (boot.recipes.length > 0 && newRecipeId === 0) setNewRecipeId(boot.recipes[0].id);
    if (!setCompanyName && boot.settings) {
      setSetCompanyName(boot.settings.companyName);
      setSetGstin(boot.settings.gstin);
      setSetTolerancePct(String(boot.settings.varianceToleranceBps / 100));
    }
  }, [purSupId, purItemId, adjItemId, newRecipeId, setCompanyName]);

  useEffect(() => {
    loadData().catch((err) => setFeedback({ type: 'err', text: err.message }));
  }, [loadData]);

  // Background 12s poll
  useEffect(() => {
    const t = setInterval(() => {
      loadData().catch(() => {});
    }, 12000);
    return () => clearInterval(t);
  }, [loadData]);

  const handleApproveOrder = async (
    order: Order,
    mode: 'full' | 'split_backorder' | 'awaiting_stock' = 'full'
  ) => {
    setFeedback(null);
    try {
      const res = await apiRequest<{ order: Order; backorder: Order | null }>(`/api/orders/${order.id}/approve`, {
        method: 'POST',
        body: { expectedVersion: order.version, mode },
      });
      await loadData();
      setFeedback({
        type: 'ok',
        text: res.backorder
          ? `Approved available stock on ${order.orderNo} and created linked backorder ${res.backorder.orderNo}.`
          : mode === 'awaiting_stock'
            ? `Approved ${order.orderNo} (awaiting production stock before dispatch).`
            : `Approved ${order.orderNo} and reserved stock.`,
      });
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Approval failed.' });
    }
  };

  const handleHoldOrder = async (order: Order) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/orders/${order.id}/hold`, {
        method: 'POST',
        body: { expectedVersion: order.version, reason: 'Held awaiting finished goods production' },
      });
      await loadData();
      setFeedback({ type: 'ok', text: `Order ${order.orderNo} placed on hold.` });
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Hold failed.' });
    }
  };

  const handleCreateInvoice = async (order: Order) => {
    setFeedback(null);
    try {
      const inv = await apiRequest<Invoice>(`/api/orders/${order.id}/invoice`, {
        method: 'POST',
        body: { expectedVersion: order.version },
      });
      await loadData();
      setFeedback({ type: 'ok', text: `Created GST Invoice ${inv.invoiceNo}. Ready to dispatch.` });
      setOrderSubTab('to_dispatch');
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Invoice creation failed.' });
    }
  };

  const handleDispatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatchTarget) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/invoices/${dispatchTarget.id}/dispatch`, {
        method: 'POST',
        body: {
          vehicleNo,
          driverName,
          expectedOrderVersion: dispatchTarget.orderVersion,
        },
      });
      setDispatchTarget(null);
      await loadData();
      setFeedback({ type: 'ok', text: `Dispatched ${dispatchTarget.invoiceNo}. Finished stock deducted.` });
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Dispatch failed.' });
    }
  };

  const handleCloseRun = async (run: ProductionRun) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/production/runs/${run.id}/close`, {
        method: 'POST',
        body: { expectedVersion: run.version },
      });
      await loadData();
      setFeedback({ type: 'ok', text: `Closed ${run.runNo}. Cost per packet finalized.` });
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Close failed.' });
    }
  };

  const getAvailablePacketsFor = (itemId: number): number => {
    const it = bootstrap?.items.find((i) => i.itemId === itemId);
    if (!it) return 0;
    return Math.max(0, Math.floor(it.availableMilli / (1000 * it.unitScaleToBase)));
  };

  const newOrders = orders.filter((o) => o.status === 'submitted' || o.status === 'on_hold');
  const toInvoice = orders.filter((o) => o.status === 'approved');
  const toDispatch = orders.filter((o) => o.status === 'invoiced');
  const historyOrders = orders.filter((o) => ['dispatched', 'rejected', 'cancelled'].includes(o.status));
  const pendingInvoicesToDispatch = invoices.filter((i) => i.status === 'posted' && !i.dispatch);
  const openInvoices = invoices.filter((i) => i.status === 'posted' && i.outstandingPaisa > 0);
  const runsToClose = runs.filter((r) => r.status === 'completed_pending_review');

  const openCreateProductModal = () => {
    const pouch = bootstrap?.items.find((i) => i.category === 'packaging' && i.name.toLowerCase().includes('pouch'));
    const carton = bootstrap?.items.find((i) => i.category === 'packaging' && i.name.toLowerCase().includes('carton'));
    setEditingProduct(null);
    setProdNameInput('');
    setProdSkuInput('');
    setProdCategoryInput('Traditional Snacks');
    setProdPackGramsInput('200');
    setProdPriceInput('50');
    setProdGstInput('500');
    setProdUnitsCartonInput('20');
    setProdHsnInput('21069099');
    setProdReorderInput('20');
    setProdRecipeIdInput('');
    setProdPouchIdInput(pouch ? String(pouch.itemId) : '');
    setProdCartonIdInput(carton ? String(carton.itemId) : '');
    setProdModalOpen(true);
  };

  const openEditProductModal = (prod: ProductCatalogItem) => {
    setEditingProduct(prod);
    setProdNameInput(prod.name);
    setProdSkuInput(prod.sku);
    setProdCategoryInput(prod.productCategory);
    setProdPackGramsInput(String(prod.packWeightGrams ?? 200));
    setProdPriceInput((prod.sellingPricePaisa / 100).toFixed(prod.sellingPricePaisa % 100 === 0 ? 0 : 2));
    setProdGstInput(String(prod.gstRateBps));
    setProdUnitsCartonInput(String(prod.packetsPerCarton ?? 20));
    setProdHsnInput(prod.hsnCode || '21069099');
    setProdReorderInput(prod.reorderLevelDisplay || '0');
    setProdRecipeIdInput(prod.recipeId ? String(prod.recipeId) : '');
    setProdPouchIdInput(prod.pouchItemId ? String(prod.pouchItemId) : '');
    setProdCartonIdInput(prod.cartonItemId ? String(prod.cartonItemId) : '');
    setProdModalOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setProdSaving(true);
    try {
      const payload = {
        name: prodNameInput.trim(),
        sku: prodSkuInput.trim() || undefined,
        productCategory: prodCategoryInput.trim(),
        packWeightGrams: parseInt(prodPackGramsInput, 10),
        standardRateRupees: prodPriceInput.trim(),
        gstRateBps: parseInt(prodGstInput, 10),
        packetsPerCarton: parseInt(prodUnitsCartonInput, 10),
        hsnCode: prodHsnInput.trim() || '21069099',
        reorderLevel: prodReorderInput.trim() || '0',
        recipeId: prodRecipeIdInput ? parseInt(prodRecipeIdInput, 10) : null,
        pouchItemId: prodPouchIdInput ? parseInt(prodPouchIdInput, 10) : null,
        cartonItemId: prodCartonIdInput ? parseInt(prodCartonIdInput, 10) : null,
      };
      if (editingProduct) {
        await apiRequest(`/api/products/${editingProduct.itemId}`, {
          method: 'PATCH',
          body: payload,
        });
        setFeedback({ type: 'ok', text: `Updated product "${payload.name}" and synced selling price to catalog.` });
      } else {
        const created = await apiRequest<ProductCatalogItem>('/api/products', {
          method: 'POST',
          body: payload,
        });
        setFeedback({
          type: 'ok',
          text: `Added "${created.name}" (${created.sku}) — now automatically active for Salesman orders.`,
        });
      }
      setProdModalOpen(false);
      await loadData();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save product.' });
    } finally {
      setProdSaving(false);
    }
  };

  const handleToggleProductStatus = async (prod: ProductCatalogItem) => {
    setFeedback(null);
    try {
      const nextActive = !prod.isActive;
      await apiRequest(`/api/products/${prod.itemId}/status`, {
        method: 'PATCH',
        body: { isActive: nextActive },
      });
      await loadData();
      setFeedback({
        type: 'ok',
        text: `${prod.name} is now ${nextActive ? 'Active (visible to Salesmen)' : 'Inactive (hidden from new orders)'}.`,
      });
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Status update failed.' });
    }
  };

  const openNewBomModal = () => {
    const rawMats = (bootstrap?.items ?? []).filter((i) => i.category === 'raw_material');
    setBomCodeInput('');
    setBomNameInput('');
    setBomFamilyInput('');
    setBomBatchGramsInput('40000');
    setBomIngsInput(rawMats.length > 0 ? [{ itemId: rawMats[0].itemId, qty: '25' }] : []);
    setBomModalOpen(true);
  };

  const handleCreateBom = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setBomSaving(true);
    try {
      const created = await apiRequest<{ id: number; code: string; name: string }>('/api/recipes', {
        method: 'POST',
        body: {
          code: bomCodeInput.trim() || undefined,
          name: bomNameInput.trim(),
          productFamily: bomFamilyInput.trim() || bomNameInput.trim(),
          expectedBatchWeightGrams: parseInt(bomBatchGramsInput, 10),
          ingredients: bomIngsInput.filter((x) => x.itemId > 0 && Number(x.qty) > 0),
        },
      });
      setBomModalOpen(false);
      await loadData();
      if (prodModalOpen) {
        setProdRecipeIdInput(String(created.id));
      }
      setFeedback({ type: 'ok', text: `Created BOM ${created.code} (${created.name}). You can assign it to any product.` });
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to create BOM.' });
    } finally {
      setBomSaving(false);
    }
  };

  const navItems: NavItem[] = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'orders', label: 'Orders', badge: newOrders.length, icon: <ShoppingCart className="w-4 h-4" /> },
    { id: 'invoices', label: 'Invoices', badge: toInvoice.length, icon: <Receipt className="w-4 h-4" /> },
    { id: 'dispatch', label: 'Dispatch', badge: pendingInvoicesToDispatch.length, icon: <Truck className="w-4 h-4" /> },
    { id: 'payments', label: 'Payments', icon: <CreditCard className="w-4 h-4" /> },
    { id: 'purchases', label: 'Purchases', icon: <ShoppingBag className="w-4 h-4" /> },
    { id: 'inventory', label: 'Inventory', icon: <Package className="w-4 h-4" /> },
    { id: 'production_review', label: 'Production Review', badge: runsToClose.length + (poll?.badges?.fgShortages ?? 0), icon: <Factory className="w-4 h-4" /> },
    { id: 'products', label: 'Product Management', badge: products.filter((p) => p.isActive).length, icon: <Tags className="w-4 h-4" /> },
    { id: 'masters', label: 'Masters', icon: <Database className="w-4 h-4" /> },
    { id: 'reports', label: 'Reports', icon: <FileText className="w-4 h-4" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
  ];

  const displayedOrders =
    orderSubTab === 'all'
      ? orders
      : orderSubTab === 'new'
        ? newOrders
        : orderSubTab === 'to_invoice'
          ? toInvoice
          : orderSubTab === 'to_dispatch'
            ? toDispatch
            : historyOrders;

  return (
    <DesktopSidebarShell
      user={user}
      roleTitle="Factory Admin · Billing & Operations"
      navItems={navItems}
      activeTab={tab}
      onSelectTab={(id) => setTab(id as AdminTab)}
      onLogout={onLogout}
    >
      {feedback && (
        <div
          className={`mb-4 rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="underline font-medium cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* 1. DASHBOARD */}
      {tab === 'dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
            <MetricCard
              label="New Orders"
              value={newOrders.length}
              tone={newOrders.length > 0 ? 'warn' : 'default'}
              onClick={() => {
                setOrderSubTab('new');
                setTab('orders');
              }}
            />
            <MetricCard
              label="To Invoice"
              value={toInvoice.length}
              tone={toInvoice.length > 0 ? 'warn' : 'default'}
              onClick={() => {
                setOrderSubTab('to_invoice');
                setTab('orders');
              }}
            />
            <MetricCard
              label="To Dispatch"
              value={pendingInvoicesToDispatch.length}
              onClick={() => setTab('dispatch')}
            />
            <MetricCard
              label="Shortages"
              value={poll?.badges?.fgShortages ?? 0}
              tone={(poll?.badges?.fgShortages ?? 0) > 0 ? 'danger' : 'ok'}
              onClick={() => setTab('production_review')}
            />
            <MetricCard
              label="Runs to Close"
              value={runsToClose.length}
              tone={runsToClose.length > 0 ? 'warn' : 'ok'}
              onClick={() => setTab('production_review')}
            />
            <MetricCard
              label="Receivable Dues"
              value={formatINR(receivables?.totalOutstandingPaisa ?? 0)}
              onClick={() => setTab('payments')}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold">Incoming Salesman Orders</h2>
                <button
                  type="button"
                  onClick={() => setTab('orders')}
                  className="text-xs text-teal-700 hover:underline cursor-pointer"
                >
                  Open Orders
                </button>
              </div>
              {newOrders.length === 0 ? (
                <div className="text-xs text-slate-500 py-4">No pending orders waiting for approval.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {newOrders.map((o) => {
                    const hasShort = o.lines.some((l) => l.approvedPackets > getAvailablePacketsFor(l.itemId));
                    return (
                      <div key={o.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <div className="font-semibold text-slate-900">
                            {o.orderNo} · {o.customerName}
                          </div>
                          <div className="text-slate-500">
                            By {o.salesmanName} · {formatINR(o.totalAmountPaisa)}
                            {hasShort && <span className="ml-1.5 text-rose-700 font-medium">· Short Stock</span>}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusLabel status={o.status} />
                          {!hasShort ? (
                            <button
                              type="button"
                              onClick={() => handleApproveOrder(o, 'full')}
                              className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-medium hover:bg-slate-800 cursor-pointer"
                            >
                              Approve
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setOrderSubTab('new');
                                setTab('orders');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[11px] font-medium hover:bg-amber-700 cursor-pointer"
                            >
                              Review & Approve
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold">Finished Goods Stock Snapshot</h2>
                <button
                  type="button"
                  onClick={() => setTab('inventory')}
                  className="text-xs text-teal-700 hover:underline cursor-pointer"
                >
                  Open Ledger
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {(bootstrap?.items ?? [])
                  .filter((i) => i.category === 'finished_good')
                  .map((fg) => (
                    <div key={fg.itemId} className="py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <div className="font-semibold text-slate-900">{fg.name}</div>
                        <div className="text-slate-500">
                          {fg.fullCartons} full cartons + {fg.loosePackets} loose pkts
                        </div>
                      </div>
                      <div className="text-right font-mono-num">
                        <div className="font-semibold text-slate-900">{fg.availableDisplay} avail</div>
                        <div className="text-slate-500">{fg.onHandDisplay} on-hand · {fg.reservedDisplay} resv</div>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. ORDERS */}
      {tab === 'orders' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl p-2">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['all', `All Orders (${orders.length})`],
                  ['new', `New / Held (${newOrders.length})`],
                  ['to_invoice', `To Invoice (${toInvoice.length})`],
                  ['to_dispatch', `To Dispatch (${toDispatch.length})`],
                  ['history', `Completed (${historyOrders.length})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setOrderSubTab(id)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    orderSubTab === id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                loadData().catch((err) => setFeedback({ type: 'err', text: err.message }));
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>

          {displayedOrders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              No orders in this tab.
            </div>
          ) : (
            displayedOrders.map((o) => {
              const shortageItems = o.lines
                .map((l) => {
                  const avail = getAvailablePacketsFor(l.itemId);
                  return {
                    ...l,
                    avail,
                    shortage: Math.max(0, l.approvedPackets - avail),
                  };
                })
                .filter((x) => x.shortage > 0);
              const canSplit = o.lines.some((l) => getAvailablePacketsFor(l.itemId) > 0);

              return (
                <div key={o.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">
                        {o.orderNo} · {o.customerName} ({o.customerState})
                        {o.parentOrderId ? ' · Linked Backorder' : ''}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        Salesman: {o.salesmanName} · {formatDateTime(o.createdAt)} ·{' '}
                        {o.customerStateCode === bootstrap?.settings.stateCode
                          ? 'Intra-state (CGST + SGST)'
                          : 'Inter-state (IGST)'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusLabel status={o.status} />
                      <button
                        type="button"
                        onClick={() => setTimelineTarget({ type: 'order', id: o.id, title: o.orderNo })}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>Timeline</span>
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="text-left px-3 py-2">Product</th>
                          <th className="text-right px-3 py-2">Ordered</th>
                          <th className="text-right px-3 py-2">Approved</th>
                          <th className="text-right px-3 py-2">Avail Stock</th>
                          <th className="text-right px-3 py-2">Price / Pkt</th>
                          <th className="text-right px-3 py-2">Taxable</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {o.lines.map((l) => {
                          const avail = getAvailablePacketsFor(l.itemId);
                          const short = Math.max(0, l.approvedPackets - avail);
                          return (
                            <tr key={l.id}>
                              <td className="px-3 py-2 font-medium">{l.itemName}</td>
                              <td className="px-3 py-2 text-right font-mono-num">{l.orderedPackets} pkts</td>
                              <td className="px-3 py-2 text-right font-mono-num">{l.approvedPackets} pkts</td>
                              <td
                                className={`px-3 py-2 text-right font-mono-num ${
                                  short > 0 && ['submitted', 'on_hold'].includes(o.status)
                                    ? 'text-rose-700 font-semibold'
                                    : 'text-emerald-700'
                                }`}
                              >
                                {avail} pkts {short > 0 && ['submitted', 'on_hold'].includes(o.status) ? `(Short ${short})` : ''}
                              </td>
                              <td className="px-3 py-2 text-right font-mono-num">{formatINR(l.unitPricePaisa)}</td>
                              <td className="px-3 py-2 text-right font-mono-num">{formatINR(l.lineTaxablePaisa)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {['submitted', 'on_hold'].includes(o.status) && shortageItems.length > 0 && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Stock shortage flagged:{' '}
                        {shortageItems
                          .map((s) => `${s.itemName} short by ${s.shortage} packets`)
                          .join(', ')}
                        . You can approve awaiting production, split available stock, or place on Hold.
                      </span>
                      <button
                        type="button"
                        onClick={() => setTab('production_review')}
                        className="font-semibold underline text-rose-900 cursor-pointer shrink-0"
                      >
                        View Production Plan
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="text-sm font-bold font-mono-num">Total {formatINR(o.totalAmountPaisa)}</div>
                    <div className="flex flex-wrap items-center gap-2">
                      {['submitted', 'on_hold'].includes(o.status) && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditOrder(o);
                              setEditLines(
                                o.lines.map((l) => ({
                                  orderItemId: l.id,
                                  itemName: l.itemName,
                                  approvedPackets: l.approvedPackets,
                                  unitPriceRupees: (l.unitPricePaisa / 100).toFixed(2),
                                }))
                              );
                            }}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit Qty/Price</span>
                          </button>
                          {shortageItems.length === 0 ? (
                            <button
                              type="button"
                              onClick={() => handleApproveOrder(o, 'full')}
                              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
                            >
                              Approve & Reserve Stock
                            </button>
                          ) : (
                            <>
                              {canSplit && (
                                <button
                                  type="button"
                                  onClick={() => handleApproveOrder(o, 'split_backorder')}
                                  className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 cursor-pointer"
                                >
                                  Approve Avail + Backorder
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleApproveOrder(o, 'awaiting_stock')}
                                className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
                              >
                                Approve (Awaiting Stock)
                              </button>
                              {o.status === 'submitted' && (
                                <button
                                  type="button"
                                  onClick={() => handleHoldOrder(o)}
                                  className="px-3 py-1.5 rounded-lg border border-sky-300 bg-sky-50 text-sky-800 text-xs font-medium hover:bg-sky-100 cursor-pointer"
                                >
                                  Put on Hold
                                </button>
                              )}
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setRejectTarget(o);
                              setRejectReason('');
                            }}
                            className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 text-xs font-medium hover:bg-rose-50 cursor-pointer"
                          >
                            Reject
                          </button>
                        </>
                      )}

                      {o.status === 'approved' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleCreateInvoice(o)}
                            className="px-4 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-medium hover:bg-teal-700 cursor-pointer"
                          >
                            Create GST Invoice
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectTarget(o);
                              setRejectReason('');
                            }}
                            className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 text-xs font-medium hover:bg-rose-50 cursor-pointer"
                          >
                            Reject
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* 3. INVOICES */}
      {tab === 'invoices' && (
        <div className="space-y-4">
          {toInvoice.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-center justify-between text-xs text-amber-900">
              <span>{toInvoice.length} approved order(s) ready to be invoiced.</span>
              <button
                type="button"
                onClick={() => {
                  setOrderSubTab('to_invoice');
                  setTab('orders');
                }}
                className="font-semibold underline cursor-pointer"
              >
                Go to To Invoice
              </button>
            </div>
          )}

          {invoices.map((inv) => {
            const shareText = encodeURIComponent(
              `Invoice ${inv.invoiceNo} from ${bootstrap?.settings.companyName ?? 'Kaveri Heritage Foods'}: Total ${formatINR(
                inv.totalAmountPaisa
              )}, Due ${inv.dueDate}.`
            );
            return (
              <div key={inv.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {inv.invoiceNo} · {inv.customerName}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Order {inv.orderNo} · Place of Supply: {inv.placeOfSupplyState} ({inv.placeOfSupplyCode}) ·{' '}
                      {inv.isInterState ? 'IGST' : 'CGST + SGST'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusLabel status={inv.status} />
                    <button
                      type="button"
                      onClick={() => setTimelineTarget({ type: 'invoice', id: inv.id, title: inv.invoiceNo })}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>Timeline</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono-num bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div>
                    <div className="text-slate-500">Taxable</div>
                    <div className="font-semibold">{formatINR(inv.taxableValuePaisa)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">{inv.isInterState ? 'IGST' : 'CGST + SGST'}</div>
                    <div className="font-semibold">
                      {inv.isInterState
                        ? formatINR(inv.igstPaisa)
                        : `${formatINR(inv.cgstPaisa)} + ${formatINR(inv.sgstPaisa)}`}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Grand Total</div>
                    <div className="font-bold text-slate-900">{formatINR(inv.totalAmountPaisa)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Paid</div>
                    <div className="text-emerald-700 font-semibold">{formatINR(inv.paidAmountPaisa)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Balance</div>
                    <div className="text-amber-700 font-semibold">{formatINR(inv.outstandingPaisa)}</div>
                  </div>
                </div>

                {inv.creditNote && (
                  <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                    Cancelled via Credit Note <strong>{inv.creditNote.creditNoteNo}</strong>: {inv.creditNote.reason}
                    {inv.creditNote.goodsReturnedToStock ? ' · Dispatched goods returned to stock' : ''}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {bootstrap?.settings && (
                    <button
                      type="button"
                      onClick={() => downloadGstInvoicePdf(inv, bootstrap.settings)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>PDF</span>
                    </button>
                  )}
                  <a
                    href={`https://wa.me/?text=${shareText}`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium hover:bg-slate-50 inline-flex items-center gap-1"
                  >
                    <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                    <span>WhatsApp</span>
                  </a>
                  <a
                    href={`mailto:?subject=${encodeURIComponent(`GST Invoice ${inv.invoiceNo}`)}&body=${shareText}`}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium hover:bg-slate-50 inline-flex items-center gap-1"
                  >
                    <Mail className="w-3.5 h-3.5 text-slate-600" />
                    <span>Email</span>
                  </a>
                  {inv.status === 'posted' && !inv.dispatch && (
                    <button
                      type="button"
                      onClick={() => setDispatchTarget(inv)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
                    >
                      Dispatch Goods
                    </button>
                  )}
                  {inv.status === 'posted' && (
                    <button
                      type="button"
                      onClick={() => {
                        setCancelInvTarget(inv);
                        setCancelReason('');
                      }}
                      className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 text-xs font-medium hover:bg-rose-50 cursor-pointer"
                    >
                      Credit Note / Cancel
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 4. DISPATCH */}
      {tab === 'dispatch' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">Pending Dispatch</div>
            {pendingInvoicesToDispatch.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">No invoiced orders waiting for dispatch.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {pendingInvoicesToDispatch.map((inv) => (
                  <div key={inv.id} className="p-4 flex items-center justify-between gap-4 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">
                        {inv.invoiceNo} · {inv.customerName}
                      </div>
                      <div className="text-slate-500">
                        {inv.lines.map((l) => `${l.itemName}: ${l.qtyPackets} pkts`).join(', ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDispatchTarget(inv)}
                      className="px-4 py-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800 cursor-pointer"
                    >
                      Record Dispatch
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">Dispatch History</div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2">Dispatch #</th>
                  <th className="text-left px-4 py-2">Invoice #</th>
                  <th className="text-left px-4 py-2">Customer</th>
                  <th className="text-left px-4 py-2">Vehicle</th>
                  <th className="text-left px-4 py-2">Dispatched At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoices
                  .filter((i) => i.dispatch)
                  .map((i) => (
                    <tr key={i.id}>
                      <td className="px-4 py-2 font-mono-num font-medium">{i.dispatch!.dispatchNo}</td>
                      <td className="px-4 py-2 font-mono-num">{i.invoiceNo}</td>
                      <td className="px-4 py-2">{i.customerName}</td>
                      <td className="px-4 py-2 font-mono-num">{i.dispatch!.vehicleNo}</td>
                      <td className="px-4 py-2 font-mono-num text-slate-500">
                        {formatDateTime(i.dispatch!.dispatchedAt)}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5. PAYMENTS */}
      {tab === 'payments' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setFeedback(null);
                try {
                  const targetInvId = payInvId || openInvoices[0]?.id;
                  if (!targetInvId) throw new Error('No open invoice selected.');
                  await apiRequest('/api/payments', {
                    method: 'POST',
                    body: {
                      invoiceId: targetInvId,
                      amountRupees: payAmount,
                      paymentMode: payMode,
                      referenceNo: payRef,
                    },
                  });
                  await loadData();
                  setFeedback({ type: 'ok', text: 'Payment recorded and customer balance updated.' });
                } catch (err: unknown) {
                  setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Payment failed.' });
                }
              }}
              className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3"
            >
              <h2 className="text-base font-semibold">Record Payment</h2>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Open Invoice</label>
                <select
                  value={payInvId || openInvoices[0]?.id || ''}
                  onChange={(e) => setPayInvId(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {openInvoices.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.invoiceNo} · {i.customerName} (Due {formatINR(i.outstandingPaisa)})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Amount (₹)</label>
                  <input
                    type="text"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Mode</label>
                  <select
                    value={payMode}
                    onChange={(e) => setPayMode(e.target.value as 'upi' | 'cash' | 'neft' | 'cheque')}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value="upi">UPI</option>
                    <option value="neft">NEFT / RTGS</option>
                    <option value="cash">Cash</option>
                    <option value="cheque">Cheque</option>
                  </select>
                </div>
              </div>
              <input
                type="text"
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder="UTR / Reference # (optional)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={openInvoices.length === 0}
                className="w-full rounded-lg bg-slate-900 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                Post Receipt
              </button>
            </form>

            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">Customer Balances</div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2">Customer</th>
                    <th className="text-right px-4 py-2">Billed</th>
                    <th className="text-right px-4 py-2">Paid</th>
                    <th className="text-right px-4 py-2">Outstanding</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(receivables?.customerBalances ?? []).map((c) => (
                    <tr key={c.customerId}>
                      <td className="px-4 py-2.5 font-medium">{c.customerName}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(c.totalBilledPaisa)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-emerald-700">
                        {formatINR(c.totalPaidPaisa)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-amber-700">
                        {formatINR(c.outstandingPaisa)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">Payment Receipts & Reversals</div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2">Receipt #</th>
                  <th className="text-left px-4 py-2">Customer / Invoice</th>
                  <th className="text-right px-4 py-2">Amount</th>
                  <th className="text-left px-4 py-2">Status</th>
                  <th className="text-right px-4 py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(receivables?.payments ?? []).map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-2.5 font-mono-num font-medium">{p.receiptNo}</td>
                    <td className="px-4 py-2.5">
                      {p.customerName} · {p.invoiceNo}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(p.amountPaisa)}</td>
                    <td className="px-4 py-2.5">
                      <StatusLabel status={p.status} />
                      {p.reversalReason && <span className="ml-2 text-rose-700">{p.reversalReason}</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {p.status === 'posted' && (
                        <button
                          type="button"
                          onClick={() => {
                            setRevPayId(p.id);
                            setRevReason('');
                          }}
                          className="text-rose-700 hover:underline cursor-pointer"
                        >
                          Reverse
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 6. PURCHASES */}
      {tab === 'purchases' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setFeedback(null);
              try {
                await apiRequest('/api/purchases', {
                  method: 'POST',
                  body: {
                    supplierId: purSupId,
                    billNo: purBillNo || `BILL-${Date.now().toString().slice(-4)}`,
                    billDate: new Date().toISOString().slice(0, 10),
                    lines: [{ itemId: purItemId, qty: purQty, rateRupees: purRate }],
                  },
                });
                setPurBillNo('');
                await loadData();
                setFeedback({ type: 'ok', text: 'Purchase recorded and stock updated.' });
              } catch (err: unknown) {
                setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Purchase failed.' });
              }
            }}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <h2 className="text-base font-semibold">Record Purchase & Supplier Bill</h2>
            <select
              value={purSupId}
              onChange={(e) => setPurSupId(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              {(bootstrap?.suppliers ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={purBillNo}
              onChange={(e) => setPurBillNo(e.target.value)}
              placeholder="Supplier Bill Number"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
            <select
              value={purItemId}
              onChange={(e) => setPurItemId(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              {(bootstrap?.items ?? [])
                .filter((i) => i.category !== 'finished_good')
                .map((i) => (
                  <option key={i.itemId} value={i.itemId}>
                    {i.name} ({i.displayUnit})
                  </option>
                ))}
            </select>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-600 mb-1">Quantity</label>
                <input
                  type="text"
                  value={purQty}
                  onChange={(e) => setPurQty(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Rate (₹ / unit)</label>
                <input
                  type="text"
                  value={purRate}
                  onChange={(e) => setPurRate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  required
                />
              </div>
            </div>
            <button
              type="submit"
              className="w-full rounded-lg bg-slate-900 py-2.5 text-sm font-medium text-white hover:bg-slate-800 cursor-pointer"
            >
              Post Purchase
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">Purchase History</div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2">Purchase #</th>
                  <th className="text-left px-4 py-2">Supplier / Bill</th>
                  <th className="text-right px-4 py-2">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {purchases.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-2.5 font-mono-num font-medium">{p.purchaseNo}</td>
                    <td className="px-4 py-2.5">
                      {p.supplierName} · {p.billNo} ({p.billDate})
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-semibold">
                      {formatINR(p.totalAmountPaisa)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 7. INVENTORY */}
      {tab === 'inventory' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">
              Current Stock Balances (Derived from Append-Only Ledger)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2">Item</th>
                    <th className="text-right px-4 py-2">On Hand</th>
                    <th className="text-right px-4 py-2">Reserved</th>
                    <th className="text-right px-4 py-2">Available</th>
                    <th className="text-right px-4 py-2">Weighted Avg</th>
                    <th className="text-right px-4 py-2">Value</th>
                    <th className="text-left px-4 py-2">Cartons / Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(bootstrap?.items ?? []).map((it) => (
                    <tr key={it.itemId}>
                      <td className="px-4 py-2.5 font-medium">{it.name}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">
                        {it.onHandDisplay} {it.displayUnit}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{it.reservedDisplay}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{it.availableDisplay}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(it.weightedAvgRatePaisa)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(it.stockValuePaisa)}</td>
                      <td className="px-4 py-2.5">
                        {it.category === 'finished_good'
                          ? `${it.fullCartons} ctns + ${it.loosePackets} loose`
                          : it.isLowStock
                            ? 'Low Stock Alert'
                            : 'OK'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setFeedback(null);
              try {
                await apiRequest('/api/inventory/adjust', {
                  method: 'POST',
                  body: { itemId: adjItemId, direction: adjDir, qty: adjQty, reason: adjReason },
                });
                setAdjReason('');
                await loadData();
                setFeedback({ type: 'ok', text: 'Stock adjustment posted to ledger.' });
              } catch (err: unknown) {
                setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Adjustment failed.' });
              }
            }}
            className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
          >
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-600 mb-1">Stock Adjustment Item</label>
              <select
                value={adjItemId}
                onChange={(e) => setAdjItemId(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
              >
                {(bootstrap?.items ?? []).map((i) => (
                  <option key={i.itemId} value={i.itemId}>
                    {i.name} ({i.displayUnit})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Direction / Qty</label>
              <div className="flex gap-1">
                <select
                  value={adjDir}
                  onChange={(e) => setAdjDir(e.target.value as 'in' | 'out')}
                  className="rounded-lg border border-slate-300 px-2 py-2 text-xs bg-white"
                >
                  <option value="in">+In</option>
                  <option value="out">-Out</option>
                </select>
                <input
                  type="text"
                  value={adjQty}
                  onChange={(e) => setAdjQty(e.target.value)}
                  className="w-20 rounded-lg border border-slate-300 px-2 py-2 text-xs font-mono-num"
                  required
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Reason (Required)</label>
              <input
                type="text"
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
                placeholder="Physical count / damage"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                required
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
            >
              Post Adjustment
            </button>
          </form>
        </div>
      )}

      {/* 8. PRODUCTION REVIEW */}
      {tab === 'production_review' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-sm font-semibold mb-3">Material & Finished Goods Shortages</h2>
            {planShortages.every((p) => p.shortagePackets === 0 && !p.hasMaterialShortage) ? (
              <div className="text-xs text-emerald-700">No shortages currently detected.</div>
            ) : (
              <div className="space-y-2 text-xs">
                {planShortages
                  .filter((p) => p.shortagePackets > 0 || p.hasMaterialShortage)
                  .map((p) => (
                    <div key={p.finishedItemId} className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
                      <strong>{p.productName}</strong>: Shortage of {p.shortagePackets} packets ({p.batchesNeeded} batch needed)
                      {p.hasMaterialShortage ? ' · Raw/packaging material shortage detected' : ''}
                    </div>
                  ))}
              </div>
            )}
          </div>

          <div className="space-y-3">
            {runs.map((r) => (
              <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold">
                    {r.runNo} · {r.productName}
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5 font-mono-num">
                    Good: {r.actualGoodPackets} / {r.expectedPackets} ({formatBps(r.yieldVarianceBps)}) · Raw{' '}
                    {formatINR(r.rawMaterialCostPaisa)} + Pkg {formatINR(r.packagingCostPaisa)} + Overhead{' '}
                    {formatINR(r.labourCostPaisa + r.gasPowerCostPaisa + r.otherOverheadPaisa)} ={' '}
                    <strong>{formatINR(r.totalCostPaisa)}</strong> ({formatINR(r.costPerPacketPaisa)}/pkt)
                  </div>
                  {r.overheadsAfterDispatch && (
                    <div className="text-xs text-amber-700 mt-1">
                      Note: Overheads entered after finished goods were dispatched.
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <StatusLabel status={r.status} />
                  {r.status === 'completed_pending_review' && (
                    <button
                      type="button"
                      onClick={() => handleCloseRun(r)}
                      className="px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
                    >
                      Review & Close Run
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 8B. PRODUCT MANAGEMENT */}
      {tab === 'products' && (() => {
        const categories = Array.from(new Set(products.map((p) => p.productCategory))).sort();
        const filteredProducts = products.filter((p) => {
          if (prodCatFilter !== 'ALL' && p.productCategory !== prodCatFilter) return false;
          if (prodStatusFilter === 'active' && !p.isActive) return false;
          if (prodStatusFilter === 'inactive' && p.isActive) return false;
          if (prodSearch.trim()) {
            const q = prodSearch.toLowerCase();
            return (
              p.name.toLowerCase().includes(q) ||
              p.sku.toLowerCase().includes(q) ||
              p.productCategory.toLowerCase().includes(q)
            );
          }
          return true;
        });

        return (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Product Management</h2>
                <p className="text-xs text-slate-500">
                  Create, edit, activate/deactivate finished products, pricing, GST slabs, carton units, and production BOM links.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={openNewBomModal}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New BOM / Recipe</span>
                </button>
                <button
                  type="button"
                  onClick={openCreateProductModal}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Product</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <MetricCard label="Total Products" value={products.length} subtext="Finished goods SKUs" />
              <MetricCard
                label="Active for Salesmen"
                value={products.filter((p) => p.isActive).length}
                subtext="Synced to mobile order catalog"
                tone="ok"
              />
              <MetricCard
                label="Inactive / Hidden"
                value={products.filter((p) => !p.isActive).length}
                subtext="Blocked from new orders"
                tone={products.some((p) => !p.isActive) ? 'warn' : 'default'}
              />
              <MetricCard
                label="BOM Configured"
                value={`${products.filter((p) => p.recipeId).length} / ${products.length}`}
                subtext="Ready for production runs"
              />
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={prodSearch}
                  onChange={(e) => setProdSearch(e.target.value)}
                  placeholder="Search by product name, SKU, or category..."
                  className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
              <select
                value={prodCatFilter}
                onChange={(e) => setProdCatFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
              >
                <option value="ALL">All Categories</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              <select
                value={prodStatusFilter}
                onChange={(e) => setProdStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active Only</option>
                <option value="inactive">Inactive Only</option>
              </select>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-4 py-2.5 font-medium">Product / SKU</th>
                      <th className="text-left px-4 py-2.5 font-medium">Category</th>
                      <th className="text-right px-4 py-2.5 font-medium">Pack Size</th>
                      <th className="text-right px-4 py-2.5 font-medium">Selling Price</th>
                      <th className="text-right px-4 py-2.5 font-medium">GST / HSN</th>
                      <th className="text-right px-4 py-2.5 font-medium">Units / Ctn</th>
                      <th className="text-left px-4 py-2.5 font-medium">BOM / Production</th>
                      <th className="text-right px-4 py-2.5 font-medium">FG Stock</th>
                      <th className="text-left px-4 py-2.5 font-medium">Status</th>
                      <th className="text-right px-4 py-2.5 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredProducts.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                          No products match your search criteria.
                        </td>
                      </tr>
                    ) : (
                      filteredProducts.map((p) => (
                        <tr key={p.itemId} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-900">{p.name}</div>
                            <div className="text-[11px] text-slate-500 font-mono-num">
                              {p.sku} ·{' '}
                              <span className={p.isBenchmarkItem ? 'text-teal-700 font-medium font-sans' : 'text-slate-500 font-sans'}>
                                {p.isBenchmarkItem ? 'Assignment Benchmark' : 'Catalog / Sample SKU'}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-slate-700">{p.productCategory}</td>
                          <td className="px-4 py-3 text-right font-mono-num">
                            {p.packWeightGrams ? `${p.packWeightGrams} g` : '—'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono-num font-semibold text-slate-900">
                            {formatINR(p.sellingPricePaisa)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono-num">
                            <div>{formatGstRate(p.gstRateBps)}</div>
                            <div className="text-[11px] text-slate-500">{p.hsnCode}</div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono-num">
                            {p.packetsPerCarton ?? '—'} pkts
                          </td>
                          <td className="px-4 py-3">
                            {p.recipeCode ? (
                              <div>
                                <div className="font-medium text-slate-800">{p.recipeName}</div>
                                <div className="text-[11px] text-slate-500 font-mono-num">
                                  {p.recipeCode}
                                  {p.expectedPacketsPerBatch ? ` · ${p.expectedPacketsPerBatch} pkts/batch` : ''}
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400">No BOM linked yet</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono-num">
                            <div className="font-medium text-slate-900">{p.onHandPackets} pkts</div>
                            <div className="text-[11px] text-slate-500">{p.availablePackets} avail</div>
                          </td>
                          <td className="px-4 py-3">
                            <StatusLabel status={p.isActive ? 'active' : 'inactive'} />
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openEditProductModal(p)}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleProductStatus(p)}
                                className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                                  p.isActive
                                    ? 'border-rose-200 text-rose-700 hover:bg-rose-50'
                                    : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                                }`}
                              >
                                {p.isActive ? 'Deactivate' : 'Activate'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 9. MASTERS (Including Adding 500g Pack Size Sharing BOM) */}
      {tab === 'masters' && (
        <div className="space-y-6">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setFeedback(null);
              try {
                const pouch = bootstrap?.items.find((i) => i.category === 'packaging' && i.name.toLowerCase().includes('pouch'));
                const carton = bootstrap?.items.find((i) => i.category === 'packaging' && i.name.toLowerCase().includes('carton'));
                await apiRequest('/api/masters/items', {
                  method: 'POST',
                  body: {
                    sku: newSku,
                    name: newProdName,
                    category: 'finished_good',
                    baseUnit: 'piece',
                    displayUnit: 'packet',
                    unitScaleToBase: 1,
                    hsnCode: '21069099',
                    gstRateBps: 500,
                    reorderLevel: '20',
                    standardRateRupees: newRateRs,
                    packWeightGrams: parseInt(newWeightG, 10),
                    packetsPerCarton: parseInt(newPktsCtn, 10),
                    recipeId: newRecipeId,
                    pouchItemId: pouch?.itemId ?? null,
                    cartonItemId: carton?.itemId ?? null,
                  },
                });
                await loadData();
                setFeedback({ type: 'ok', text: `Added pack size ${newProdName} sharing recipe #${newRecipeId}.` });
              } catch (err: unknown) {
                setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to add product.' });
              }
            }}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Add Product Pack Size (Shares Existing Recipe / BOM)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Recipes are stored separately from pack sizes, so a 500 g pack automatically computes expected packets per batch (40,000 g / 500 g = 80 pkts/batch).
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
              <input
                type="text"
                value={newSku}
                onChange={(e) => setNewSku(e.target.value)}
                placeholder="SKU"
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-num"
                required
              />
              <input
                type="text"
                value={newProdName}
                onChange={(e) => setNewProdName(e.target.value)}
                placeholder="Product Name"
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                required
              />
              <input
                type="number"
                value={newWeightG}
                onChange={(e) => setNewWeightG(e.target.value)}
                placeholder="Weight (g)"
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-num"
                required
              />
              <input
                type="number"
                value={newPktsCtn}
                onChange={(e) => setNewPktsCtn(e.target.value)}
                placeholder="Pkts/Carton"
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-num"
                required
              />
              <input
                type="text"
                value={newRateRs}
                onChange={(e) => setNewRateRs(e.target.value)}
                placeholder="Price (₹)"
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-num"
                required
              />
              <select
                value={newRecipeId}
                onChange={(e) => setNewRecipeId(Number(e.target.value))}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
              >
                {(bootstrap?.recipes ?? []).map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
            >
              Add Pack Size
            </button>
          </form>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">Customers</div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2">Code</th>
                    <th className="text-left px-4 py-2">Name</th>
                    <th className="text-left px-4 py-2">State</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(bootstrap?.customers ?? []).map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-2 font-mono-num">{c.code}</td>
                      <td className="px-4 py-2 font-medium">{c.name}</td>
                      <td className="px-4 py-2">
                        {c.stateName} ({c.stateCode})
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">Suppliers</div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2">Code</th>
                    <th className="text-left px-4 py-2">Name</th>
                    <th className="text-left px-4 py-2">GSTIN</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(bootstrap?.suppliers ?? []).map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-2 font-mono-num">{s.code}</td>
                      <td className="px-4 py-2 font-medium">{s.name}</td>
                      <td className="px-4 py-2 font-mono-num">{s.gstin}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 10. REPORTS */}
      {tab === 'reports' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-base font-semibold">Admin Reports & Exports</h2>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  'admin-sales-register.csv',
                  ['Invoice', 'Customer', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total', 'Paid', 'Balance'],
                  invoices.map((i) => [
                    i.invoiceNo,
                    i.customerName,
                    (i.taxableValuePaisa / 100).toFixed(2),
                    (i.cgstPaisa / 100).toFixed(2),
                    (i.sgstPaisa / 100).toFixed(2),
                    (i.igstPaisa / 100).toFixed(2),
                    (i.totalAmountPaisa / 100).toFixed(2),
                    (i.paidAmountPaisa / 100).toFixed(2),
                    (i.outstandingPaisa / 100).toFixed(2),
                  ])
                )
              }
              className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium hover:bg-slate-50 cursor-pointer"
            >
              Sales Register (CSV)
            </button>
            <button
              type="button"
              onClick={() =>
                downloadTablePdf(
                  'admin-stock-summary.pdf',
                  'Factory Stock Summary',
                  `Generated ${formatDate(new Date())}`,
                  ['SKU', 'Item', 'On Hand', 'Reserved', 'Available', 'Value'],
                  (bootstrap?.items ?? []).map((i) => [
                    i.sku,
                    i.name,
                    `${i.onHandDisplay} ${i.displayUnit}`,
                    i.reservedDisplay,
                    i.availableDisplay,
                    formatINR(i.stockValuePaisa),
                  ])
                )
              }
              className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium hover:bg-slate-50 cursor-pointer"
            >
              Stock Summary (PDF)
            </button>
            <button
              type="button"
              onClick={async () => {
                const token = getAuthToken();
                const res = await fetch('/api/reports/tally-xml', {
                  headers: token ? { Authorization: `Bearer ${token}` } : {},
                });
                const xml = await res.text();
                const blob = new Blob([xml], { type: 'application/xml' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'tally-sales-vouchers.xml';
                a.click();
                URL.revokeObjectURL(url);
              }}
              className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium hover:bg-slate-50 cursor-pointer"
            >
              Tally XML Export
            </button>
          </div>
        </div>
      )}

      {/* 11. SETTINGS */}
      {tab === 'settings' && (
        <div className="space-y-6">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setFeedback(null);
              try {
                await apiRequest('/api/settings', {
                  method: 'PATCH',
                  body: {
                    companyName: setCompanyName,
                    gstin: setGstin,
                    varianceToleranceBps: Math.round(Number(setTolerancePct) * 100),
                  },
                });
                await loadData();
                setFeedback({ type: 'ok', text: 'Factory GST & tolerance settings saved.' });
              } catch (err: unknown) {
                setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Save failed.' });
              }
            }}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 max-w-2xl"
          >
            <h2 className="text-base font-semibold">Company GST & Variance Settings</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-600 mb-1">Company Name</label>
                <input
                  type="text"
                  value={setCompanyName}
                  onChange={(e) => setSetCompanyName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Variance Limit (%)</label>
                <input
                  type="text"
                  value={setTolerancePct}
                  onChange={(e) => setSetTolerancePct(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">GSTIN</label>
              <input
                type="text"
                value={setGstin}
                onChange={(e) => setSetGstin(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
            >
              Save Settings
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">Users & Roles</div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2">Username</th>
                  <th className="text-left px-4 py-2">Account</th>
                  <th className="text-left px-4 py-2">Role</th>
                  <th className="text-left px-4 py-2">Region</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {usersList.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-2 font-mono-num">{u.username}</td>
                    <td className="px-4 py-2 font-medium">{getRoleDisplayName({ role: u.role, username: u.username })}</td>
                    <td className="px-4 py-2">
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-semibold tracking-wider text-slate-700">
                        {getRoleBadge(u.role)}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-slate-500">{u.assignedRegion}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modals */}
      {editOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/api/orders/${editOrder.id}`, {
                  method: 'PATCH',
                  body: {
                    expectedVersion: editOrder.version,
                    lines: editLines.map((l) => ({
                      orderItemId: l.orderItemId,
                      approvedPackets: Number(l.approvedPackets),
                      unitPricePaisa: rupeesInputToPaisa(l.unitPriceRupees),
                    })),
                  },
                });
                setEditOrder(null);
                await loadData();
                setFeedback({ type: 'ok', text: `Updated ${editOrder.orderNo}. Salesman sees original vs new values.` });
              } catch (err: unknown) {
                setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Update failed.' });
              }
            }}
            className="w-full max-w-lg rounded-xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-base font-semibold">Edit Order · {editOrder.orderNo}</h3>
            {editLines.map((el, idx) => (
              <div key={el.orderItemId} className="grid grid-cols-3 gap-3 items-center text-xs">
                <span className="font-medium">{el.itemName}</span>
                <div>
                  <label className="block text-[11px] text-slate-500">Packets</label>
                  <input
                    type="number"
                    min={1}
                    value={el.approvedPackets}
                    onChange={(e) => {
                      const val = parseInt(e.target.value || '1', 10);
                      setEditLines((prev) => prev.map((x, i) => (i === idx ? { ...x, approvedPackets: val } : x)));
                    }}
                    className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500">Price (₹)</label>
                  <input
                    type="text"
                    value={el.unitPriceRupees}
                    onChange={(e) =>
                      setEditLines((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, unitPriceRupees: e.target.value } : x))
                      )
                    }
                    className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono-num"
                  />
                </div>
              </div>
            ))}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditOrder(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {rejectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/api/orders/${rejectTarget.id}/reject`, {
                  method: 'POST',
                  body: { expectedVersion: rejectTarget.version, reason: rejectReason },
                });
                setRejectTarget(null);
                await loadData();
                setFeedback({ type: 'ok', text: `Rejected ${rejectTarget.orderNo}.` });
              } catch (err: unknown) {
                setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Reject failed.' });
              }
            }}
            className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-base font-semibold">Reject {rejectTarget.orderNo}</h3>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Enter rejection reason (required)..."
              rows={3}
              className="w-full rounded-lg border border-slate-300 p-3 text-sm"
              required
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-rose-700 text-xs font-medium text-white cursor-pointer"
              >
                Confirm Reject
              </button>
            </div>
          </form>
        </div>
      )}

      {dispatchTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleDispatchSubmit}
            className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-base font-semibold">Dispatch {dispatchTarget.invoiceNo}</h3>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Vehicle Number</label>
              <input
                type="text"
                value={vehicleNo}
                onChange={(e) => setVehicleNo(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                required
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Driver Name</label>
              <input
                type="text"
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDispatchTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white cursor-pointer"
              >
                Confirm Dispatch
              </button>
            </div>
          </form>
        </div>
      )}

      {cancelInvTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/api/invoices/${cancelInvTarget.id}/cancel`, {
                  method: 'POST',
                  body: { expectedVersion: cancelInvTarget.version, reason: cancelReason },
                });
                setCancelInvTarget(null);
                await loadData();
                setFeedback({ type: 'ok', text: `Credit note issued and ${cancelInvTarget.invoiceNo} cancelled.` });
              } catch (err: unknown) {
                setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Cancellation failed.' });
              }
            }}
            className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-base font-semibold">Cancel {cancelInvTarget.invoiceNo} via Credit Note</h3>
            <p className="text-xs text-slate-600">
              Any posted payments must be reversed first. Dispatched goods will automatically return to finished stock.
            </p>
            <textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Reason for credit note..."
              rows={3}
              className="w-full rounded-lg border border-slate-300 p-3 text-sm"
              required
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelInvTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-rose-700 text-xs font-medium text-white cursor-pointer"
              >
                Issue Credit Note
              </button>
            </div>
          </form>
        </div>
      )}

      {revPayId !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiRequest(`/api/payments/${revPayId}/reverse`, {
                  method: 'POST',
                  body: { reason: revReason },
                });
                setRevPayId(null);
                await loadData();
                setFeedback({ type: 'ok', text: 'Payment reversed and dues restored.' });
              } catch (err: unknown) {
                setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Reversal failed.' });
              }
            }}
            className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-base font-semibold">Reverse Payment</h3>
            <input
              type="text"
              value={revReason}
              onChange={(e) => setRevReason(e.target.value)}
              placeholder="Reason for reversal (e.g. cheque bounce)..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevPayId(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-rose-700 text-xs font-medium text-white cursor-pointer"
              >
                Confirm Reversal
              </button>
            </div>
          </form>
        </div>
      )}

      {prodModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveProduct}
            className="w-full max-w-2xl rounded-xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl my-8"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {editingProduct ? `Edit Product · ${editingProduct.name}` : 'Add New Product'}
                </h3>
                <p className="text-xs text-slate-500">
                  {editingProduct?.isBenchmarkItem
                    ? 'Benchmark item — keep defaults intact unless intentionally testing edits.'
                    : 'Active products immediately appear in the Salesman mobile order catalog.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProdModalOpen(false)}
                className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Product Name *</label>
                <input
                  type="text"
                  value={prodNameInput}
                  onChange={(e) => setProdNameInput(e.target.value)}
                  placeholder="e.g. Kara Sev 200 g"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  required
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Category *</label>
                <input
                  type="text"
                  list="product-categories-list"
                  value={prodCategoryInput}
                  onChange={(e) => setProdCategoryInput(e.target.value)}
                  placeholder="Traditional Snacks / Namkeen & Mixtures"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  required
                />
                <datalist id="product-categories-list">
                  <option value="Traditional Snacks" />
                  <option value="Namkeen & Mixtures" />
                  <option value="Chips & Crisps" />
                  <option value="Sweets & Savouries" />
                  <option value="Dry Snacks" />
                </datalist>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">SKU (auto-generated if blank)</label>
                <input
                  type="text"
                  value={prodSkuInput}
                  onChange={(e) => setProdSkuInput(e.target.value)}
                  placeholder="e.g. FG-KARASEV-200G"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Pack Size (grams) *</label>
                <input
                  type="number"
                  min={1}
                  value={prodPackGramsInput}
                  onChange={(e) => setProdPackGramsInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  required
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Selling Price (₹ per packet) *</label>
                <input
                  type="text"
                  value={prodPriceInput}
                  onChange={(e) => setProdPriceInput(e.target.value)}
                  placeholder="50.00"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  required
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">GST Rate *</label>
                <select
                  value={prodGstInput}
                  onChange={(e) => setProdGstInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="0">0% (Exempt)</option>
                  <option value="500">5% GST</option>
                  <option value="1200">12% GST</option>
                  <option value="1800">18% GST</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Units per Carton *</label>
                <input
                  type="number"
                  min={1}
                  value={prodUnitsCartonInput}
                  onChange={(e) => setProdUnitsCartonInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  required
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">HSN Code & Reorder Level (pkts)</label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={prodHsnInput}
                    onChange={(e) => setProdHsnInput(e.target.value)}
                    placeholder="21069099"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  />
                  <input
                    type="number"
                    min={0}
                    value={prodReorderInput}
                    onChange={(e) => setProdReorderInput(e.target.value)}
                    placeholder="20"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  />
                </div>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-3 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800">Production & Packaging Configuration (Optional)</span>
                <button
                  type="button"
                  onClick={openNewBomModal}
                  className="text-teal-700 hover:underline font-medium cursor-pointer"
                >
                  + Create New BOM
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">Recipe / BOM</label>
                  <select
                    value={prodRecipeIdInput}
                    onChange={(e) => setProdRecipeIdInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs bg-white"
                  >
                    <option value="">No BOM assigned yet</option>
                    {(bootstrap?.recipes ?? []).map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code} · {r.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Pouch Material</label>
                  <select
                    value={prodPouchIdInput}
                    onChange={(e) => setProdPouchIdInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs bg-white"
                  >
                    <option value="">None</option>
                    {(bootstrap?.items ?? [])
                      .filter((i) => i.category === 'packaging')
                      .map((p) => (
                        <option key={p.itemId} value={p.itemId}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Master Carton Material</label>
                  <select
                    value={prodCartonIdInput}
                    onChange={(e) => setProdCartonIdInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs bg-white"
                  >
                    <option value="">None</option>
                    {(bootstrap?.items ?? [])
                      .filter((i) => i.category === 'packaging')
                      .map((p) => (
                        <option key={p.itemId} value={p.itemId}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setProdModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={prodSaving}
                className="px-4 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                {prodSaving ? 'Saving...' : editingProduct ? 'Save Changes' : 'Create Product'}
              </button>
            </div>
          </form>
        </div>
      )}

      {bomModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <form
            onSubmit={handleCreateBom}
            className="w-full max-w-lg rounded-xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl my-8"
          >
            <h3 className="text-base font-semibold text-slate-900">Create New BOM / Production Recipe</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Recipe Name *</label>
                <input
                  type="text"
                  value={bomNameInput}
                  onChange={(e) => setBomNameInput(e.target.value)}
                  placeholder="e.g. Spicy Kara Sev Batch"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  required
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">BOM Code (optional)</label>
                <input
                  type="text"
                  value={bomCodeInput}
                  onChange={(e) => setBomCodeInput(e.target.value)}
                  placeholder="BOM-KARASEV-01"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Product Family</label>
                <input
                  type="text"
                  value={bomFamilyInput}
                  onChange={(e) => setBomFamilyInput(e.target.value)}
                  placeholder="e.g. Kara Sev"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Expected Output / Batch (g) *</label>
                <input
                  type="number"
                  min={1}
                  value={bomBatchGramsInput}
                  onChange={(e) => setBomBatchGramsInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  required
                />
              </div>
            </div>

            <div className="space-y-2 border-t border-slate-200 pt-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800">Ingredients per Batch</span>
                <button
                  type="button"
                  onClick={() => {
                    const firstRaw = (bootstrap?.items ?? []).find((i) => i.category === 'raw_material');
                    if (firstRaw) {
                      setBomIngsInput((prev) => [...prev, { itemId: firstRaw.itemId, qty: '1' }]);
                    }
                  }}
                  className="text-teal-700 hover:underline font-medium cursor-pointer"
                >
                  + Add Ingredient
                </button>
              </div>
              {bomIngsInput.map((ing, idx) => (
                <div key={idx} className="flex items-center gap-2 text-xs">
                  <select
                    value={ing.itemId}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setBomIngsInput((prev) => prev.map((x, i) => (i === idx ? { ...x, itemId: val } : x)));
                    }}
                    className="flex-1 rounded-lg border border-slate-300 px-2.5 py-2 bg-white"
                  >
                    {(bootstrap?.items ?? [])
                      .filter((i) => i.category === 'raw_material')
                      .map((rm) => (
                        <option key={rm.itemId} value={rm.itemId}>
                          {rm.name} ({rm.displayUnit})
                        </option>
                      ))}
                  </select>
                  <input
                    type="text"
                    value={ing.qty}
                    onChange={(e) =>
                      setBomIngsInput((prev) => prev.map((x, i) => (i === idx ? { ...x, qty: e.target.value } : x)))
                    }
                    className="w-24 rounded-lg border border-slate-300 px-2.5 py-2 font-mono-num"
                    placeholder="Qty"
                  />
                  <button
                    type="button"
                    onClick={() => setBomIngsInput((prev) => prev.filter((_, i) => i !== idx))}
                    className="px-2 py-2 text-rose-700 hover:underline cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBomModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={bomSaving}
                className="px-4 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white cursor-pointer"
              >
                {bomSaving ? 'Creating...' : 'Save BOM'}
              </button>
            </div>
          </form>
        </div>
      )}

      {timelineTarget && (
        <TimelineModal
          entityType={timelineTarget.type}
          entityId={timelineTarget.id}
          title={timelineTarget.title}
          onClose={() => setTimelineTarget(null)}
        />
      )}
    </DesktopSidebarShell>
  );
};
