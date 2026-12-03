import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  Factory,
  FileText,
  IndianRupee,
  LayoutDashboard,
  Package,
  ShoppingCart,
  TrendingUp,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { downloadCsv, downloadTablePdf } from '../lib/exports.ts';
import { formatBps, formatDate, formatDateTime, formatINR } from '../lib/format.ts';
import { DesktopSidebarShell, MetricCard, NavItem, StatusLabel } from '../components/SharedUI.tsx';
import type { BootstrapData, Invoice, Order, ProductionRun, SalesReportData, UserProfile } from '../types/app.ts';

type OwnerTab = 'dashboard' | 'sales' | 'production' | 'inventory' | 'margins' | 'dues' | 'reports';

interface PurchaseRecord {
  id: number;
  purchaseNo: string;
  supplierName: string;
  billNo: string;
  billDate: string;
  totalAmountPaisa: number;
}

interface PaymentRecord {
  id: number;
  receiptNo: string;
  customerName: string;
  amountPaisa: number;
  paymentMode: string;
  paymentDate: string;
}

export const OwnerView: React.FC<{
  user: UserProfile;
  onLogout: () => void;
}> = ({ user, onLogout }) => {
  const [tab, setTab] = useState<OwnerTab>('dashboard');
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [runs, setRuns] = useState<ProductionRun[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [salesRep, setSalesRep] = useState<SalesReportData | null>(null);
  const [costing, setCosting] = useState<{
    productMargins: Array<{
      itemId: number;
      productName: string;
      latestRunNo: string;
      isFinalCost: boolean;
      rawCostPerPacketPaisa: number;
      pkgCostPerPacketPaisa: number;
      overheadPerPacketPaisa: number;
      estimatedCostPerPacketPaisa: number;
      sellingPriceBeforeTaxPaisa: number;
      estimatedGrossMarginPaisa: number;
      estimatedMarginBps: number;
      note: string;
    }>;
    assumptions: string[];
  } | null>(null);
  const [receivables, setReceivables] = useState<{
    customerBalances: Array<{
      customerId: number;
      customerName: string;
      outstandingPaisa: number;
      overduePaisa: number;
      bucket0_15Paisa: number;
      bucket16_30Paisa: number;
      bucket31_60Paisa: number;
      bucket60PlusPaisa: number;
    }>;
    totalOutstandingPaisa: number;
  } | null>(null);

  const loadData = useCallback(async () => {
    const [boot, ords, rList, invList, purList, payList, sRep, cost, rec] = await Promise.all([
      apiRequest<BootstrapData>('/api/bootstrap'),
      apiRequest<Order[]>('/api/orders'),
      apiRequest<ProductionRun[]>('/api/production/runs'),
      apiRequest<Invoice[]>('/api/invoices'),
      apiRequest<PurchaseRecord[]>('/api/purchases'),
      apiRequest<PaymentRecord[]>('/api/reports/receivables').then((d: any) => d?.payments ?? []),
      apiRequest<typeof salesRep>('/api/reports/sales'),
      apiRequest<typeof costing>('/api/reports/costing'),
      apiRequest<typeof receivables>('/api/reports/receivables'),
    ]);
    setBootstrap(boot);
    setOrders(ords);
    setRuns(rList);
    setInvoices(invList);
    setPurchases(purList);
    setPayments(payList);
    setSalesRep(sRep);
    setCosting(cost);
    setReceivables(rec);
  }, []);

  useEffect(() => {
    loadData().catch(() => {});
    const t = setInterval(() => loadData().catch(() => {}), 12000);
    return () => clearInterval(t);
  }, [loadData]);

  const flaggedRuns = runs.filter((r) => r.varianceFlagged);
  const todayIso = new Date().toISOString().slice(0, 10);
  const todaysOrders = orders.filter((o) => o.createdAt.slice(0, 10) === todayIso);
  const pendingOrders = orders.filter((o) => ['submitted', 'on_hold'].includes(o.status));
  const approvedOrders = orders.filter((o) => o.status === 'approved');
  const invoicedOrders = orders.filter((o) => o.status === 'invoiced');
  const dispatchedOrders = orders.filter((o) => o.status === 'dispatched');

  const lowItems = (bootstrap?.items ?? []).filter((i) => i.isLowStock);
  const rawAndPkgItems = (bootstrap?.items ?? []).filter((i) => i.category !== 'finished_good');
  const fgItems = (bootstrap?.items ?? []).filter((i) => i.category === 'finished_good');
  const totalStockValue = (bootstrap?.items ?? []).reduce((s, i) => s + i.stockValuePaisa, 0);

  const navItems: NavItem[] = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'sales', label: 'Sales', icon: <TrendingUp className="w-4 h-4" /> },
    { id: 'production', label: 'Production', badge: flaggedRuns.length, icon: <Factory className="w-4 h-4" /> },
    { id: 'inventory', label: 'Inventory', badge: lowItems.length, icon: <Package className="w-4 h-4" /> },
    { id: 'margins', label: 'Margins (Est.)', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'dues', label: 'Dues', icon: <IndianRupee className="w-4 h-4" /> },
    { id: 'reports', label: 'Reports', icon: <FileText className="w-4 h-4" /> },
  ];

  return (
    <DesktopSidebarShell
      user={user}
      roleTitle="Owner · View-Only"
      navItems={navItems}
      activeTab={tab}
      onSelectTab={(id) => setTab(id as OwnerTab)}
      onLogout={onLogout}
    >
      {tab === 'dashboard' && (
        <div className="space-y-6">
          {/* Top 5 KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <MetricCard label="Today's Orders" value={todaysOrders.length} subtext={`${orders.length} total orders`} />
            <MetricCard label="Stock Value" value={formatINR(totalStockValue)} subtext={`${lowItems.length} low-stock alerts`} tone={lowItems.length > 0 ? 'warn' : 'ok'} onClick={() => setTab('inventory')} />
            <MetricCard label="Variance Alerts" value={flaggedRuns.length} subtext="Runs exceeding tolerance" tone={flaggedRuns.length > 0 ? 'danger' : 'ok'} onClick={() => setTab('production')} />
            <MetricCard
              label="Est. Cost / Packet"
              value={formatINR(costing?.productMargins[0]?.estimatedCostPerPacketPaisa ?? 0)}
              subtext={costing?.productMargins[0]?.isFinalCost ? 'Final closed run' : 'Provisional estimate'}
              onClick={() => setTab('margins')}
            />
            <MetricCard
              label="Outstanding Dues"
              value={formatINR(receivables?.totalOutstandingPaisa ?? 0)}
              tone={(receivables?.totalOutstandingPaisa ?? 0) > 0 ? 'warn' : 'ok'}
              onClick={() => setTab('dues')}
            />
          </div>

          {/* Balanced Two-Column Layout Below KPI Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            
            {/* COLUMN 1 */}
            <div className="space-y-6">
              
              {/* 1. SALES & ORDER OVERVIEW */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <ShoppingCart className="w-4 h-4 text-teal-600" />
                    <span>Sales & Order Overview</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => setTab('sales')}
                    className="text-xs font-medium text-teal-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>View Sales</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-2 text-center bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div>
                    <div className="text-[11px] text-slate-500">Pending</div>
                    <div className="text-sm font-bold font-mono-num text-amber-700">{pendingOrders.length}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Approved</div>
                    <div className="text-sm font-bold font-mono-num text-teal-700">{approvedOrders.length}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Invoiced</div>
                    <div className="text-sm font-bold font-mono-num text-slate-800">{invoicedOrders.length}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Dispatched</div>
                    <div className="text-sm font-bold font-mono-num text-emerald-700">{dispatchedOrders.length}</div>
                  </div>
                </div>

                <div className="text-xs text-slate-600 space-y-2">
                  <div className="flex justify-between font-medium">
                    <span>Today's Sales Value:</span>
                    <span className="font-mono-num text-slate-900">
                      {formatINR(todaysOrders.reduce((s, o) => s + o.totalAmountPaisa, 0))}
                    </span>
                  </div>
                  <div className="flex justify-between font-medium">
                    <span>Month Total Collections:</span>
                    <span className="font-mono-num text-emerald-700">
                      {formatINR(salesRep?.summary?.collectedPaisa ?? 0)}
                    </span>
                  </div>
                </div>

                <div>
                  <div className="text-xs font-semibold text-slate-700 mb-2">Recent Customer Orders</div>
                  {orders.length === 0 ? (
                    <div className="text-xs text-slate-500 py-3 text-center">No orders recorded yet.</div>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                      {orders.slice(0, 4).map((o) => (
                        <div key={o.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                          <div>
                            <div className="font-semibold text-slate-900">{o.orderNo} · {o.customerName}</div>
                            <div className="text-slate-500">{formatDateTime(o.createdAt)} · {formatINR(o.totalAmountPaisa)}</div>
                          </div>
                          <StatusLabel status={o.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* 3. INVENTORY ALERTS */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <Package className="w-4 h-4 text-teal-600" />
                    <span>Inventory & Stock Alerts</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => setTab('inventory')}
                    className="text-xs font-medium text-teal-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Full Stock Ledger</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>

                {lowItems.length > 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                      <span>{lowItems.length} Material(s) Require Replenishment</span>
                    </div>
                    <div>{lowItems.map((i) => `${i.name} (On-hand: ${i.onHandDisplay} ${i.displayUnit})`).join(', ')}</div>
                  </div>
                )}

                <div className="space-y-3">
                  <div className="text-xs font-semibold text-slate-700">Finished Goods Availability</div>
                  <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                    {fgItems.map((fg) => (
                      <div key={fg.itemId} className="py-2 flex items-center justify-between text-xs">
                        <div>
                          <div className="font-medium text-slate-900">{fg.name}</div>
                          <div className="text-slate-500">Reorder Level: {fg.reorderLevelDisplay} {fg.displayUnit}</div>
                        </div>
                        <div className="text-right font-mono-num">
                          <div className="font-semibold text-slate-900">{fg.availableDisplay} avail</div>
                          <div className="text-slate-500">{fg.onHandDisplay} on-hand</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <div className="text-xs font-semibold text-slate-700">Raw & Packaging Materials</div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {rawAndPkgItems.slice(0, 4).map((rm) => (
                      <div key={rm.itemId} className={`p-2 rounded-lg border ${rm.isLowStock ? 'bg-rose-50 border-rose-200 text-rose-900' : 'bg-slate-50 border-slate-200 text-slate-800'}`}>
                        <div className="font-medium truncate">{rm.name}</div>
                        <div className="font-mono-num font-semibold mt-0.5">{rm.onHandDisplay} {rm.displayUnit}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* 5. BUSINESS ALERTS */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 shadow-xs">
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600" />
                  <span>Business Alerts & Action Items</span>
                </h2>
                <div className="space-y-2 text-xs">
                  {pendingOrders.length > 0 && (
                    <div
                      onClick={() => setTab('sales')}
                      className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 flex items-center justify-between cursor-pointer hover:bg-amber-100 transition-colors"
                    >
                      <span>{pendingOrders.length} order(s) awaiting factory admin approval or holding.</span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                    </div>
                  )}
                  {lowItems.length > 0 && (
                    <div
                      onClick={() => setTab('inventory')}
                      className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-900 flex items-center justify-between cursor-pointer hover:bg-rose-100 transition-colors"
                    >
                      <span>{lowItems.length} raw/packaging material(s) have fallen below reorder levels.</span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                    </div>
                  )}
                  {flaggedRuns.length > 0 && (
                    <div
                      onClick={() => setTab('production')}
                      className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-900 flex items-center justify-between cursor-pointer hover:bg-rose-100 transition-colors"
                    >
                      <span>{flaggedRuns.length} production run(s) flagged for yield or material variance.</span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                    </div>
                  )}
                  {(receivables?.totalOutstandingPaisa ?? 0) > 0 && (
                    <div
                      onClick={() => setTab('dues')}
                      className="p-3 rounded-lg border border-sky-200 bg-sky-50 text-sky-900 flex items-center justify-between cursor-pointer hover:bg-sky-100 transition-colors"
                    >
                      <span>Total outstanding customer dues of {formatINR(receivables?.totalOutstandingPaisa ?? 0)}.</span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                    </div>
                  )}
                  {pendingOrders.length === 0 && lowItems.length === 0 && flaggedRuns.length === 0 && (
                    <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg p-3 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>All operations nominal. No urgent business alerts requiring intervention.</span>
                    </div>
                  )}
                </div>
              </div>

            </div>

            {/* COLUMN 2 */}
            <div className="space-y-6">

              {/* 2. PRODUCTION SNAPSHOT */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <Factory className="w-4 h-4 text-teal-600" />
                    <span>Production Snapshot</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => setTab('production')}
                    className="text-xs font-medium text-teal-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>View Production</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Active Runs Recorded</div>
                    <div className="text-lg font-bold font-mono-num text-slate-900 mt-0.5">{runs.length}</div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Variance Flagged Runs</div>
                    <div className={`text-lg font-bold font-mono-num mt-0.5 ${flaggedRuns.length > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                      {flaggedRuns.length}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="text-xs font-semibold text-slate-700 mb-2">Recent Production Runs</div>
                  {runs.length === 0 ? (
                    <div className="text-xs text-slate-500 py-3 text-center">No production runs recorded.</div>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-52 overflow-y-auto">
                      {runs.slice(0, 4).map((r) => (
                        <div key={r.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                          <div>
                            <div className="font-semibold text-slate-900">{r.runNo} · {r.productName}</div>
                            <div className="text-slate-500">
                              Yield: {r.actualGoodPackets}/{r.expectedPackets} pkts ({formatBps(r.yieldVarianceBps)})
                            </div>
                          </div>
                          <StatusLabel status={r.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* 4. RECENT BUSINESS ACTIVITIES */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-xs">
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-teal-600" />
                  <span>Recent Business Activities</span>
                </h2>
                
                <div className="space-y-3 text-xs">
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">Latest Invoices & Sales</div>
                    {invoices.length === 0 ? (
                      <div className="text-slate-500">No invoices generated yet.</div>
                    ) : (
                      <div className="divide-y divide-slate-100 max-h-32 overflow-y-auto">
                        {invoices.slice(0, 3).map((inv) => (
                          <div key={inv.id} className="py-2 flex items-center justify-between gap-2">
                            <div>
                              <span className="font-medium text-slate-900">{inv.invoiceNo}</span> · {inv.customerName}
                            </div>
                            <div className="font-mono-num font-semibold text-slate-900">{formatINR(inv.totalAmountPaisa)}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-100">
                    <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">Latest Purchases</div>
                    {purchases.length === 0 ? (
                      <div className="text-slate-500">No purchases recorded yet.</div>
                    ) : (
                      <div className="divide-y divide-slate-100 max-h-32 overflow-y-auto">
                        {purchases.slice(0, 3).map((p) => (
                          <div key={p.id} className="py-2 flex items-center justify-between gap-2">
                            <div>
                              <span className="font-medium text-slate-900">{p.purchaseNo}</span> ({p.supplierName})
                            </div>
                            <div className="font-mono-num font-semibold text-slate-900">{formatINR(p.totalAmountPaisa)}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-100">
                    <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">Latest Payments Received</div>
                    {payments.length === 0 ? (
                      <div className="text-slate-500">No payments recorded yet.</div>
                    ) : (
                      <div className="divide-y divide-slate-100 max-h-32 overflow-y-auto">
                        {payments.slice(0, 3).map((pay) => (
                          <div key={pay.id} className="py-2 flex items-center justify-between gap-2">
                            <div>
                              <span className="font-medium text-slate-900">{pay.receiptNo}</span> · {pay.customerName}
                            </div>
                            <div className="font-mono-num font-semibold text-emerald-700">{formatINR(pay.amountPaisa)}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* 6. QUICK ACTIONS */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 shadow-xs">
                <h2 className="text-sm font-semibold text-slate-900">Quick Actions</h2>
                <div className="grid grid-cols-2 gap-2 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setTab('sales')}
                    className="p-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-left transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>View Sales</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('inventory')}
                    className="p-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-left transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>View Inventory</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('production')}
                    className="p-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-left transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>View Production</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('reports')}
                    className="p-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-left transition-colors cursor-pointer flex items-center justify-between"
                  >
                    <span>View Reports</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                  </button>
                </div>
              </div>

            </div>

          </div>
        </div>
      )}

      {tab === 'sales' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard
              label="Total Active Orders"
              value={salesRep?.kpis?.activeOrdersCount ?? orders.filter((o) => o.status !== 'cancelled' && o.status !== 'rejected').length}
              subtext={`${orders.length} total · ${salesRep?.kpis?.totalPacketsOrdered ?? 0} pkts`}
            />
            <MetricCard
              label="Submitted Order Value"
              value={formatINR(salesRep?.kpis?.submittedOrderValuePaisa ?? 0)}
              subtext={`${pendingOrders.length} pending · ${approvedOrders.length} approved`}
            />
            <MetricCard
              label="Invoiced Sales"
              value={formatINR(salesRep?.kpis?.invoicedSalesPaisa ?? salesRep?.summary?.totalPaisa ?? 0)}
              subtext={`${invoicedOrders.length + dispatchedOrders.length} billed order(s)`}
            />
            <MetricCard
              label="Dispatched / Collected"
              value={formatINR(salesRep?.kpis?.dispatchedSalesPaisa ?? 0)}
              subtext={`Collected: ${formatINR(salesRep?.kpis?.totalCollectionsPaisa ?? 0)}`}
              tone="ok"
            />
          </div>

          {/* Salesman 1 vs Salesman 2 Performance Comparison */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <div>
                <span className="text-sm font-semibold text-slate-900">
                  Salesman Performance Comparison (Combined & Individual)
                </span>
                <p className="text-xs text-slate-500">
                  Side-by-side comparison excluding cancelled & rejected orders from sales totals
                </p>
              </div>
              <span className="text-xs text-slate-500">
                {(salesRep?.salesmanComparison ?? []).length} salesman account(s)
              </span>
            </div>
            {(salesRep?.salesmanComparison ?? []).length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No salesman performance data available yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-4 py-2.5 font-medium">Salesman</th>
                      <th className="text-left px-4 py-2.5 font-medium">Region</th>
                      <th className="text-right px-4 py-2.5 font-medium">Orders</th>
                      <th className="text-right px-4 py-2.5 font-medium">Pending / Appr</th>
                      <th className="text-right px-4 py-2.5 font-medium">Inv / Disp</th>
                      <th className="text-right px-4 py-2.5 font-medium">Packets</th>
                      <th className="text-right px-4 py-2.5 font-medium">Submitted Value</th>
                      <th className="text-right px-4 py-2.5 font-medium">Invoiced Sales</th>
                      <th className="text-right px-4 py-2.5 font-medium">Dispatched Sales</th>
                      <th className="text-right px-4 py-2.5 font-medium">Collected</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(salesRep?.salesmanComparison ?? []).map((sm) => (
                      <tr key={sm.salesmanId} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{sm.fullName}</td>
                        <td className="px-4 py-2.5 text-slate-600">{sm.assignedRegion}</td>
                        <td className="px-4 py-2.5 text-right font-mono-num">
                          {sm.activeOrdersCount}
                          {sm.excludedOrders > 0 ? (
                            <span className="text-slate-400"> / {sm.totalOrdersSubmitted}</span>
                          ) : null}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-amber-700">
                          {sm.pendingOrders} / {sm.approvedOrders}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-teal-700">
                          {sm.invoicedOrders} / {sm.dispatchedOrders}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num">
                          {sm.totalPacketsOrdered.toLocaleString('en-IN')}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num font-medium">
                          {formatINR(sm.submittedValuePaisa)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-teal-700">
                          {formatINR(sm.invoicedSalesPaisa)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-emerald-700">
                          {formatINR(sm.dispatchedSalesPaisa)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-emerald-700">
                          {formatINR(sm.collectedPaisa)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <span className="text-sm font-semibold">Business-Wide Order History</span>
              <span className="text-xs text-slate-500">{orders.length} order(s)</span>
            </div>
            {orders.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No customer orders recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-4 py-2.5">Order #</th>
                      <th className="text-left px-4 py-2.5">Date</th>
                      <th className="text-left px-4 py-2.5">Customer</th>
                      <th className="text-left px-4 py-2.5">Salesman</th>
                      <th className="text-left px-4 py-2.5">Products & Quantities</th>
                      <th className="text-right px-4 py-2.5">Total</th>
                      <th className="text-left px-4 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {orders.map((o) => (
                      <tr key={o.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900">{o.orderNo}</td>
                        <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{formatDateTime(o.createdAt)}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{o.customerName}</td>
                        <td className="px-4 py-2.5 text-slate-700">{o.salesmanName}</td>
                        <td className="px-4 py-2.5 text-slate-700">
                          {o.lines.map((l) => `${l.itemName} (${l.approvedPackets} pkts)`).join(', ')}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-slate-900">
                          {formatINR(o.totalAmountPaisa)}
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusLabel status={o.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">Top Customers</div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2">Customer</th>
                    <th className="text-right px-4 py-2">Order Value</th>
                    <th className="text-right px-4 py-2">Invoiced</th>
                    <th className="text-right px-4 py-2">Dues</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(salesRep?.customerWise ?? []).map((c) => (
                    <tr key={c.customerId}>
                      <td className="px-4 py-2.5 font-medium">{c.customerName}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(c.orderedValuePaisa)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(c.totalPaisa)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-amber-700">{formatINR(c.outstandingPaisa)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">Top Products</div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2">Product</th>
                    <th className="text-right px-4 py-2">Ordered Pkts</th>
                    <th className="text-right px-4 py-2">Order Value</th>
                    <th className="text-right px-4 py-2">Invoiced</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(salesRep?.productWise ?? []).map((p) => (
                    <tr key={p.itemId}>
                      <td className="px-4 py-2.5 font-medium">{p.itemName}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{p.orderedPackets}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(p.orderedValuePaisa)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-teal-700">{formatINR(p.totalPaisa)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'production' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">
            Production Output, Yield & Wastage Reasons
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2.5">Run</th>
                  <th className="text-right px-4 py-2.5">Expected</th>
                  <th className="text-right px-4 py-2.5">Good Output</th>
                  <th className="text-right px-4 py-2.5">Yield Var</th>
                  <th className="text-right px-4 py-2.5">Wastage (₹)</th>
                  <th className="text-left px-4 py-2.5">Supervisor Reason</th>
                  <th className="text-left px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-medium">
                      {r.runNo} · {r.productName}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{r.expectedPackets}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{r.actualGoodPackets}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatBps(r.yieldVarianceBps)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">
                      {formatINR(r.wastageBreakdown.totalIdentifiedWastagePaisa)}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{r.varianceReason || '—'}</td>
                    <td className="px-4 py-2.5">
                      <StatusLabel status={r.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'inventory' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">
            Stock & Valuation (Weighted Average)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2.5">Item</th>
                  <th className="text-right px-4 py-2.5">On Hand</th>
                  <th className="text-right px-4 py-2.5">Avg Rate</th>
                  <th className="text-right px-4 py-2.5">Stock Value</th>
                  <th className="text-left px-4 py-2.5">Alert</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(bootstrap?.items ?? []).map((it) => (
                  <tr key={it.itemId}>
                    <td className="px-4 py-2.5 font-medium">{it.name}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">
                      {it.onHandDisplay} {it.displayUnit}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(it.weightedAvgRatePaisa)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(it.stockValuePaisa)}</td>
                    <td className="px-4 py-2.5">
                      {it.isLowStock ? <StatusLabel status="failed" /> : <span className="text-emerald-700">Nominal</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'margins' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            Note: Figures below show <strong>estimated gross product cost and margin per packet</strong> (raw materials + packaging + run overheads vs selling price before GST), not net business profit.
          </div>
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2.5">Product</th>
                  <th className="text-left px-4 py-2.5">Source Run</th>
                  <th className="text-right px-4 py-2.5">Raw / Pkt</th>
                  <th className="text-right px-4 py-2.5">Pkg / Pkt</th>
                  <th className="text-right px-4 py-2.5">Overhead / Pkt</th>
                  <th className="text-right px-4 py-2.5">Est. Cost / Pkt</th>
                  <th className="text-right px-4 py-2.5">Selling Price</th>
                  <th className="text-right px-4 py-2.5">Est. Margin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(costing?.productMargins ?? []).map((m) => (
                  <tr key={m.itemId}>
                    <td className="px-4 py-2.5 font-medium">{m.productName}</td>
                    <td className="px-4 py-2.5">
                      {m.latestRunNo} ({m.isFinalCost ? 'Final' : 'Provisional'})
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(m.rawCostPerPacketPaisa)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(m.pkgCostPerPacketPaisa)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(m.overheadPerPacketPaisa)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-semibold">
                      {formatINR(m.estimatedCostPerPacketPaisa)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(m.sellingPriceBeforeTaxPaisa)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-emerald-700 font-semibold">
                      {formatINR(m.estimatedGrossMarginPaisa)} ({formatBps(m.estimatedMarginBps)})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4 text-xs text-slate-600 space-y-1">
            <div className="font-semibold text-slate-900">Costing Method & Assumptions</div>
            {(costing?.assumptions ?? []).map((a, idx) => (
              <div key={idx}>• {a}</div>
            ))}
          </div>
        </div>
      )}

      {tab === 'dues' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">Customer Dues & Ageing</div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2.5">Customer</th>
                  <th className="text-right px-4 py-2.5">Outstanding</th>
                  <th className="text-right px-4 py-2.5">Overdue</th>
                  <th className="text-right px-4 py-2.5">0-15d</th>
                  <th className="text-right px-4 py-2.5">16-30d</th>
                  <th className="text-right px-4 py-2.5">31-60d</th>
                  <th className="text-right px-4 py-2.5">60d+</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(receivables?.customerBalances ?? []).map((c) => (
                  <tr key={c.customerId}>
                    <td className="px-4 py-2.5 font-medium">{c.customerName}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{formatINR(c.outstandingPaisa)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-rose-700">{formatINR(c.overduePaisa)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(c.bucket0_15Paisa)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(c.bucket16_30Paisa)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(c.bucket31_60Paisa)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(c.bucket60PlusPaisa)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'reports' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900">Owner Export Shortcuts (View-Only)</h2>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  'stock-summary.csv',
                  ['SKU', 'Item', 'Category', 'On Hand', 'Unit', 'Avg Rate (INR)', 'Value (INR)'],
                  (bootstrap?.items ?? []).map((i) => [
                    i.sku,
                    i.name,
                    i.category,
                    i.onHandDisplay,
                    i.displayUnit,
                    (i.weightedAvgRatePaisa / 100).toFixed(2),
                    (i.stockValuePaisa / 100).toFixed(2),
                  ])
                )
              }
              className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Stock Summary (CSV)</span>
            </button>
            <button
              type="button"
              onClick={() =>
                downloadTablePdf(
                  'production-variance-summary.pdf',
                  'Production Output & Variance Summary',
                  `Generated ${formatDate(new Date())}`,
                  ['Run', 'Product', 'Expected', 'Good', 'Yield Var', 'Cost/Pkt'],
                  runs.map((r) => [
                    r.runNo,
                    r.productName,
                    r.expectedPackets,
                    r.actualGoodPackets,
                    formatBps(r.yieldVarianceBps),
                    formatINR(r.costPerPacketPaisa),
                  ])
                )
              }
              className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Production Summary (PDF)</span>
            </button>
          </div>
        </div>
      )}
    </DesktopSidebarShell>
  );
};
