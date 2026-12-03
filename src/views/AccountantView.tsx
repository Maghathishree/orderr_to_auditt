import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Download,
  Factory,
  FileSpreadsheet,
  FileText,
  History,
  IndianRupee,
  LayoutDashboard,
  Package,
  Receipt,
  ShoppingBag,
  XCircle,
} from 'lucide-react';
import { apiRequest, getAuthToken } from '../lib/api.ts';
import {
  downloadAllReportsBundleZip,
  downloadCsv,
  downloadExcelSheet,
  downloadGstInvoicePdf,
  downloadTablePdf,
} from '../lib/exports.ts';
import {
  formatBps,
  formatDate,
  formatDateTime,
  formatINR,
  getRoleBadge,
  getRoleDisplayName,
  humanizeStatus,
} from '../lib/format.ts';
import { DesktopSidebarShell, MetricCard, NavItem, StatusLabel, TimelineModal } from '../components/SharedUI.tsx';
import type { BootstrapData, Invoice, Order, ProductionRun, SalesReportData, UserProfile } from '../types/app.ts';

type AccTab =
  | 'overview'
  | 'sales'
  | 'gst'
  | 'purchases'
  | 'inventory'
  | 'production'
  | 'receivables'
  | 'check_month'
  | 'audit_trail'
  | 'export_centre';

export const AccountantView: React.FC<{
  user: UserProfile;
  onLogout: () => void;
}> = ({ user, onLogout }) => {
  const [tab, setTab] = useState<AccTab>('overview');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [salesRep, setSalesRep] = useState<SalesReportData | null>(null);
  const [gstRep, setGstRep] = useState<{
    gstr1: {
      b2bSupplies: Invoice[];
      b2cSupplies: Invoice[];
      creditNotes: Array<{ id: number; creditNoteNo: string; customerName: string; reason: string; taxableValuePaisa: number; cgstPaisa: number; sgstPaisa: number; igstPaisa: number; totalAmountPaisa: number; goodsReturnedToStock: boolean; issuedAt: string }>;
      hsnSummary: Array<{ hsnCode: string; gstRateBps: number; qtyPackets: number; taxablePaisa: number; cgstPaisa: number; sgstPaisa: number; igstPaisa: number; totalPaisa: number }>;
    };
    gstr3b: {
      outwardTaxableSupplies: { taxablePaisa: number; igstPaisa: number; cgstPaisa: number; sgstPaisa: number; totalTaxPaisa: number };
      creditNotesIssued: { count: number; taxablePaisa: number; totalTaxPaisa: number };
    };
  } | null>(null);
  const [purRep, setPurRep] = useState<{
    purchases: Array<{ id: number; purchaseNo: string; supplierName: string; billNo: string; billDate: string; totalTaxablePaisa: number; totalGstPaisa: number; totalAmountPaisa: number }>;
    summary: { count: number; taxablePaisa: number; gstPaisa: number; totalPaisa: number };
  } | null>(null);
  const [invData, setInvData] = useState<{
    snapshots: BootstrapData['items'];
    ledger: Array<{ id: number; itemName: string; sku: string; movementType: string; qtyDeltaDisplay: string; displayUnit: string; unitCostPaisaPerDisplay: number; valueDeltaPaisa: number; sourceRef: string; batchNo: string; createdAt: string }>;
  } | null>(null);
  const [runs, setRuns] = useState<ProductionRun[]>([]);
  const [receivables, setReceivables] = useState<{
    payments: Array<{ id: number; receiptNo: string; customerName: string; invoiceNo: string; amountPaisa: number; paymentMode: string; status: string; reversalReason: string; paymentDate: string }>;
    customerBalances: Array<{ customerId: number; customerName: string; totalBilledPaisa: number; totalPaidPaisa: number; outstandingPaisa: number; bucket0_15Paisa: number; bucket16_30Paisa: number; bucket31_60Paisa: number; bucket60PlusPaisa: number }>;
    totalOutstandingPaisa: number;
    totalCollectedPaisa: number;
  } | null>(null);
  const [checks, setChecks] = useState<{
    checkedAt: string;
    overallStatus: 'pass' | 'fail';
    checks: Array<{
      id: string;
      title: string;
      status: 'pass' | 'fail';
      summary: string;
      failingRecords: Array<{ entityType: string; entityId: number; ref: string; detail: string }>;
    }>;
  } | null>(null);
  const [auditLogs, setAuditLogs] = useState<
    Array<{ id: number; entityType: string; entityId: number; entityRef: string; action: string; actorName: string; actorRole: string; note: string; createdAt: string }>
  >([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [timelineTarget, setTimelineTarget] = useState<{ type: string; id: number; title: string } | null>(null);

  const loadData = useCallback(async () => {
    const qs = `?from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}`;
    const [boot, sRep, gRep, pRep, iData, rList, ordList, rec, chk, logs] = await Promise.all([
      apiRequest<BootstrapData>('/api/bootstrap'),
      apiRequest<typeof salesRep>(`/api/reports/sales${qs}`),
      apiRequest<typeof gstRep>(`/api/reports/gst${qs}`),
      apiRequest<typeof purRep>(`/api/reports/purchases${qs}`),
      apiRequest<typeof invData>('/api/inventory'),
      apiRequest<ProductionRun[]>('/api/production/runs'),
      apiRequest<Order[]>('/api/orders'),
      apiRequest<typeof receivables>('/api/reports/receivables'),
      apiRequest<typeof checks>('/api/audit/checks'),
      apiRequest<typeof auditLogs>('/api/audit/logs'),
    ]);
    setBootstrap(boot);
    setSalesRep(sRep);
    setGstRep(gRep);
    setPurRep(pRep);
    setInvData(iData);
    setRuns(rList);
    setOrders(ordList);
    setReceivables(rec);
    setChecks(chk);
    setAuditLogs(logs);
  }, [fromDate, toDate]);

  useEffect(() => {
    loadData().catch(() => {});
    const t = setInterval(() => loadData().catch(() => {}), 15000);
    return () => clearInterval(t);
  }, [loadData]);

  const handleDownloadAllZip = async () => {
    await downloadAllReportsBundleZip([
      {
        name: 'Sales_Register',
        headers: ['Invoice #', 'Date', 'Customer', 'State', 'Taxable (INR)', 'CGST', 'SGST', 'IGST', 'Total (INR)', 'Status'],
        rows: (salesRep?.register ?? []).map((i) => [
          i.invoiceNo,
          formatDate(i.issuedAt),
          i.customerName,
          i.placeOfSupplyState,
          (i.taxableValuePaisa / 100).toFixed(2),
          (i.cgstPaisa / 100).toFixed(2),
          (i.sgstPaisa / 100).toFixed(2),
          (i.igstPaisa / 100).toFixed(2),
          (i.totalAmountPaisa / 100).toFixed(2),
          i.status,
        ]),
      },
      {
        name: 'HSN_GST_Summary',
        headers: ['HSN', 'Rate %', 'Packets', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
        rows: (gstRep?.gstr1.hsnSummary ?? []).map((h) => [
          h.hsnCode,
          (h.gstRateBps / 100).toFixed(2),
          h.qtyPackets,
          (h.taxablePaisa / 100).toFixed(2),
          (h.cgstPaisa / 100).toFixed(2),
          (h.sgstPaisa / 100).toFixed(2),
          (h.igstPaisa / 100).toFixed(2),
          (h.totalPaisa / 100).toFixed(2),
        ]),
      },
      {
        name: 'Purchase_Register',
        headers: ['Purchase #', 'Date', 'Supplier', 'Bill #', 'Taxable', 'GST', 'Total'],
        rows: (purRep?.purchases ?? []).map((p) => [
          p.purchaseNo,
          p.billDate,
          p.supplierName,
          p.billNo,
          (p.totalTaxablePaisa / 100).toFixed(2),
          (p.totalGstPaisa / 100).toFixed(2),
          (p.totalAmountPaisa / 100).toFixed(2),
        ]),
      },
      {
        name: 'Stock_Summary',
        headers: ['SKU', 'Item', 'Category', 'On Hand', 'Unit', 'Weighted Avg Rate', 'Stock Value'],
        rows: (invData?.snapshots ?? []).map((s) => [
          s.sku,
          s.name,
          s.category,
          s.onHandDisplay,
          s.displayUnit,
          (s.weightedAvgRatePaisa / 100).toFixed(2),
          (s.stockValuePaisa / 100).toFixed(2),
        ]),
      },
      {
        name: 'Stock_Ledger',
        headers: ['Date', 'Item', 'Movement', 'Qty Delta', 'Value Delta', 'Source Ref'],
        rows: (invData?.ledger ?? []).map((l) => [
          formatDateTime(l.createdAt),
          l.itemName,
          l.movementType,
          `${l.qtyDeltaDisplay} ${l.displayUnit}`,
          (l.valueDeltaPaisa / 100).toFixed(2),
          l.sourceRef,
        ]),
      },
      {
        name: 'Production_Runs',
        headers: ['Run #', 'Product', 'Expected', 'Good', 'Yield Var %', 'Total Cost', 'Cost/Pkt', 'Status'],
        rows: runs.map((r) => [
          r.runNo,
          r.productName,
          r.expectedPackets,
          r.actualGoodPackets,
          (r.yieldVarianceBps / 100).toFixed(2),
          (r.totalCostPaisa / 100).toFixed(2),
          (r.costPerPacketPaisa / 100).toFixed(2),
          r.status,
        ]),
      },
      {
        name: 'Receivables_Ageing',
        headers: ['Customer', 'Billed', 'Paid', 'Outstanding', '0-15d', '16-30d', '31-60d', '60d+'],
        rows: (receivables?.customerBalances ?? []).map((c) => [
          c.customerName,
          (c.totalBilledPaisa / 100).toFixed(2),
          (c.totalPaidPaisa / 100).toFixed(2),
          (c.outstandingPaisa / 100).toFixed(2),
          (c.bucket0_15Paisa / 100).toFixed(2),
          (c.bucket16_30Paisa / 100).toFixed(2),
          (c.bucket31_60Paisa / 100).toFixed(2),
          (c.bucket60PlusPaisa / 100).toFixed(2),
        ]),
      },
    ]);
  };

  const handleTallyExport = async () => {
    const token = getAuthToken();
    const res = await fetch('/api/reports/tally-xml', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tally-sales-vouchers.xml';
    a.click();
    URL.revokeObjectURL(url);
  };

  const failingCheckCount = (checks?.checks ?? []).filter((c) => c.status === 'fail').length;

  const navItems: NavItem[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'sales', label: 'Sales Reports', icon: <FileText className="w-4 h-4" /> },
    { id: 'gst', label: 'GST (GSTR-1 / 3B)', icon: <Receipt className="w-4 h-4" /> },
    { id: 'purchases', label: 'Purchases', icon: <ShoppingBag className="w-4 h-4" /> },
    { id: 'inventory', label: 'Inventory Reports', icon: <Package className="w-4 h-4" /> },
    { id: 'production', label: 'Production Reports', icon: <Factory className="w-4 h-4" /> },
    { id: 'receivables', label: 'Receivables', icon: <IndianRupee className="w-4 h-4" /> },
    { id: 'check_month', label: 'Check This Month', badge: failingCheckCount, icon: <CheckCircle2 className="w-4 h-4" /> },
    { id: 'audit_trail', label: 'Audit Trail', icon: <History className="w-4 h-4" /> },
    { id: 'export_centre', label: 'Export Centre', icon: <Archive className="w-4 h-4" /> },
  ];

  return (
    <DesktopSidebarShell
      user={user}
      roleTitle="Accountant / Auditor · Read-Only"
      navItems={navItems}
      activeTab={tab}
      onSelectTab={(id) => setTab(id as AccTab)}
      onLogout={onLogout}
    >
      {/* Period Date Filter */}
      <div className="mb-5 bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">From Date</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">To Date</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>
          {(fromDate || toDate) && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Reset Dates
            </button>
          )}
        </div>
        <div className="text-xs text-slate-500">
          Read-Only Audit Mode · Viewing & exporting never alters business records.
        </div>
      </div>

      {/* 1. OVERVIEW */}
      {tab === 'overview' && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <MetricCard
            label="Outward Sales (Taxable)"
            value={formatINR(salesRep?.summary.taxablePaisa ?? 0)}
            subtext={`${salesRep?.summary.postedCount ?? 0} posted invoice(s)`}
          />
          <MetricCard
            label="Output GST"
            value={formatINR(
              (salesRep?.summary.cgstPaisa ?? 0) +
                (salesRep?.summary.sgstPaisa ?? 0) +
                (salesRep?.summary.igstPaisa ?? 0)
            )}
            subtext="CGST + SGST + IGST"
          />
          <MetricCard
            label="Purchases"
            value={formatINR(purRep?.summary.totalPaisa ?? 0)}
            subtext={`${purRep?.summary.count ?? 0} supplier bill(s)`}
          />
          <MetricCard
            label="Collections"
            value={formatINR(receivables?.totalCollectedPaisa ?? 0)}
            tone="ok"
          />
          <MetricCard
            label="Receivables Due"
            value={formatINR(receivables?.totalOutstandingPaisa ?? 0)}
            tone={(receivables?.totalOutstandingPaisa ?? 0) > 0 ? 'warn' : 'ok'}
          />
        </div>
      )}

      {/* 2. SALES REPORTS */}
      {tab === 'sales' && (() => {
        const filteredOrders = orders.filter((o) => {
          const d = o.createdAt.slice(0, 10);
          if (fromDate && d < fromDate) return false;
          if (toDate && d > toDate) return false;
          return true;
        });
        return (
        <div className="space-y-6">
          {/* Read-Only Salesman-Wise Sales Summary */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <span className="text-sm font-semibold">Salesman-Wise Sales Summary (Read-Only)</span>
              <span className="text-xs text-slate-500">
                {(salesRep?.salesmanComparison ?? []).length} salesman account(s)
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2.5">Salesman</th>
                    <th className="text-left px-4 py-2.5">Territory</th>
                    <th className="text-right px-4 py-2.5">Active Orders</th>
                    <th className="text-right px-4 py-2.5">Packets</th>
                    <th className="text-right px-4 py-2.5">Submitted Value</th>
                    <th className="text-right px-4 py-2.5">Invoiced Sales</th>
                    <th className="text-right px-4 py-2.5">Dispatched Sales</th>
                    <th className="text-right px-4 py-2.5">Collections</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(salesRep?.salesmanComparison ?? []).map((sm) => (
                    <tr key={sm.salesmanId}>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{sm.fullName}</td>
                      <td className="px-4 py-2.5 text-slate-600">{sm.assignedRegion}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{sm.activeOrdersCount}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{sm.totalPacketsOrdered}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(sm.submittedValuePaisa)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(sm.invoicedSalesPaisa)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-emerald-700">{formatINR(sm.dispatchedSalesPaisa)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-emerald-700">{formatINR(sm.collectedPaisa)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <span className="text-sm font-semibold">Customer Sales Orders (Read-Only Order History)</span>
              <span className="text-xs text-slate-500">{filteredOrders.length} order(s)</span>
            </div>
            {filteredOrders.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No customer orders found in this period.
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
                    {filteredOrders.map((o) => (
                      <tr key={o.id}>
                        <td className="px-4 py-2.5 font-mono-num font-medium">{o.orderNo}</td>
                        <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{formatDateTime(o.createdAt)}</td>
                        <td className="px-4 py-2.5 font-medium">{o.customerName}</td>
                        <td className="px-4 py-2.5">{o.salesmanName}</td>
                        <td className="px-4 py-2.5 text-slate-600">
                          {o.lines.map((l) => `${l.itemName} (${l.approvedPackets} pkts)`).join(', ')}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{formatINR(o.totalAmountPaisa)}</td>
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

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <span className="text-sm font-semibold">Sales Register</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(
                      'sales-register.csv',
                      ['Invoice #', 'Date', 'Customer', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total', 'Status'],
                      (salesRep?.register ?? []).map((i) => [
                        i.invoiceNo,
                        formatDate(i.issuedAt),
                        i.customerName,
                        (i.taxableValuePaisa / 100).toFixed(2),
                        (i.cgstPaisa / 100).toFixed(2),
                        (i.sgstPaisa / 100).toFixed(2),
                        (i.igstPaisa / 100).toFixed(2),
                        (i.totalAmountPaisa / 100).toFixed(2),
                        i.status,
                      ])
                    )
                  }
                  className="px-3 py-1 rounded border border-slate-300 text-xs hover:bg-slate-50 cursor-pointer"
                >
                  CSV
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadExcelSheet(
                      'sales-register.xlsx',
                      'Sales Register',
                      ['Invoice #', 'Date', 'Customer', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total', 'Status'],
                      (salesRep?.register ?? []).map((i) => [
                        i.invoiceNo,
                        formatDate(i.issuedAt),
                        i.customerName,
                        (i.taxableValuePaisa / 100).toFixed(2),
                        (i.cgstPaisa / 100).toFixed(2),
                        (i.sgstPaisa / 100).toFixed(2),
                        (i.igstPaisa / 100).toFixed(2),
                        (i.totalAmountPaisa / 100).toFixed(2),
                        i.status,
                      ])
                    )
                  }
                  className="px-3 py-1 rounded border border-slate-300 text-xs hover:bg-slate-50 cursor-pointer"
                >
                  Excel
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2.5">Invoice #</th>
                    <th className="text-left px-4 py-2.5">Customer</th>
                    <th className="text-left px-4 py-2.5">Place of Supply</th>
                    <th className="text-right px-4 py-2.5">Taxable</th>
                    <th className="text-right px-4 py-2.5">CGST+SGST / IGST</th>
                    <th className="text-right px-4 py-2.5">Total</th>
                    <th className="text-left px-4 py-2.5">Status</th>
                    <th className="text-right px-4 py-2.5">PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(salesRep?.register ?? []).map((inv) => (
                    <tr key={inv.id}>
                      <td className="px-4 py-2.5 font-mono-num font-medium">{inv.invoiceNo}</td>
                      <td className="px-4 py-2.5">{inv.customerName}</td>
                      <td className="px-4 py-2.5">{inv.placeOfSupplyState}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(inv.taxableValuePaisa)}</td>
                      <td className="px-4 py-2.5 text-right font-mono-num">
                        {inv.isInterState
                          ? `IGST ${formatINR(inv.igstPaisa)}`
                          : `${formatINR(inv.cgstPaisa)} + ${formatINR(inv.sgstPaisa)}`}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{formatINR(inv.totalAmountPaisa)}</td>
                      <td className="px-4 py-2.5">
                        <StatusLabel status={inv.status} />
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {bootstrap?.settings && (
                          <button
                            type="button"
                            onClick={() => downloadGstInvoicePdf(inv, bootstrap.settings)}
                            className="text-teal-700 hover:underline cursor-pointer"
                          >
                            PDF
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">Customer-Wise Sales</div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2">Customer</th>
                    <th className="text-right px-4 py-2">Invoices</th>
                    <th className="text-right px-4 py-2">Total</th>
                    <th className="text-right px-4 py-2">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(salesRep?.customerWise ?? []).map((c) => (
                    <tr key={c.customerId}>
                      <td className="px-4 py-2 font-medium">{c.customerName}</td>
                      <td className="px-4 py-2 text-right font-mono-num">{c.invoiceCount}</td>
                      <td className="px-4 py-2 text-right font-mono-num">{formatINR(c.totalPaisa)}</td>
                      <td className="px-4 py-2 text-right font-mono-num">{formatINR(c.outstandingPaisa)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">Product-Wise Sales</div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2">Product</th>
                    <th className="text-left px-4 py-2">HSN</th>
                    <th className="text-right px-4 py-2">Packets</th>
                    <th className="text-right px-4 py-2">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(salesRep?.productWise ?? []).map((p) => (
                    <tr key={p.itemId}>
                      <td className="px-4 py-2 font-medium">{p.itemName}</td>
                      <td className="px-4 py-2 font-mono-num">{p.hsnCode}</td>
                      <td className="px-4 py-2 text-right font-mono-num">{p.qtyPackets}</td>
                      <td className="px-4 py-2 text-right font-mono-num">{formatINR(p.totalPaisa)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        );
      })()}

      {/* 3. GST (GSTR-1 / GSTR-3B) */}
      {tab === 'gst' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">
              GSTR-3B Table 3.1 · Summary of Outward Supplies
            </h2>
            <table className="w-full text-xs border border-slate-200">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2">Nature of Supplies</th>
                  <th className="text-right px-4 py-2">Taxable Value</th>
                  <th className="text-right px-4 py-2">IGST</th>
                  <th className="text-right px-4 py-2">CGST</th>
                  <th className="text-right px-4 py-2">SGST</th>
                  <th className="text-right px-4 py-2">Total Tax</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="px-4 py-2.5 font-medium">(a) Outward taxable supplies (posted invoices)</td>
                  <td className="px-4 py-2.5 text-right font-mono-num">
                    {formatINR(gstRep?.gstr3b.outwardTaxableSupplies.taxablePaisa ?? 0)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-num">
                    {formatINR(gstRep?.gstr3b.outwardTaxableSupplies.igstPaisa ?? 0)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-num">
                    {formatINR(gstRep?.gstr3b.outwardTaxableSupplies.cgstPaisa ?? 0)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-num">
                    {formatINR(gstRep?.gstr3b.outwardTaxableSupplies.sgstPaisa ?? 0)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-num font-semibold">
                    {formatINR(gstRep?.gstr3b.outwardTaxableSupplies.totalTaxPaisa ?? 0)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">
              GSTR-1 Table 12 · HSN-Wise Summary
            </div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2">HSN</th>
                  <th className="text-right px-4 py-2">Rate</th>
                  <th className="text-right px-4 py-2">Qty (Pkts)</th>
                  <th className="text-right px-4 py-2">Taxable</th>
                  <th className="text-right px-4 py-2">CGST</th>
                  <th className="text-right px-4 py-2">SGST</th>
                  <th className="text-right px-4 py-2">IGST</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(gstRep?.gstr1.hsnSummary ?? []).map((h, i) => (
                  <tr key={i}>
                    <td className="px-4 py-2 font-mono-num font-medium">{h.hsnCode}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{(h.gstRateBps / 100).toFixed(1)}%</td>
                    <td className="px-4 py-2 text-right font-mono-num">{h.qtyPackets}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{formatINR(h.taxablePaisa)}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{formatINR(h.cgstPaisa)}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{formatINR(h.sgstPaisa)}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{formatINR(h.igstPaisa)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {(gstRep?.gstr1.creditNotes.length ?? 0) > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">
                GSTR-1 Table 9B · Credit Notes Issued
              </div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2">Credit Note #</th>
                    <th className="text-left px-4 py-2">Customer</th>
                    <th className="text-left px-4 py-2">Reason</th>
                    <th className="text-right px-4 py-2">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {gstRep!.gstr1.creditNotes.map((cn) => (
                    <tr key={cn.id}>
                      <td className="px-4 py-2 font-mono-num font-medium">{cn.creditNoteNo}</td>
                      <td className="px-4 py-2">{cn.customerName}</td>
                      <td className="px-4 py-2">{cn.reason}</td>
                      <td className="px-4 py-2 text-right font-mono-num">{formatINR(cn.totalAmountPaisa)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 4. PURCHASES */}
      {tab === 'purchases' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">Purchase Register</div>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-left px-4 py-2.5">Purchase #</th>
                <th className="text-left px-4 py-2.5">Bill # / Date</th>
                <th className="text-left px-4 py-2.5">Supplier</th>
                <th className="text-right px-4 py-2.5">Taxable</th>
                <th className="text-right px-4 py-2.5">GST</th>
                <th className="text-right px-4 py-2.5">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(purRep?.purchases ?? []).map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-2.5 font-mono-num font-medium">{p.purchaseNo}</td>
                  <td className="px-4 py-2.5 font-mono-num">
                    {p.billNo} · {p.billDate}
                  </td>
                  <td className="px-4 py-2.5">{p.supplierName}</td>
                  <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(p.totalTaxablePaisa)}</td>
                  <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(p.totalGstPaisa)}</td>
                  <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{formatINR(p.totalAmountPaisa)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 5. INVENTORY REPORTS */}
      {tab === 'inventory' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">
              Stock Valuation Summary (Weighted Average)
            </div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2">SKU / Item</th>
                  <th className="text-left px-4 py-2">Category</th>
                  <th className="text-right px-4 py-2">On Hand</th>
                  <th className="text-right px-4 py-2">Reserved</th>
                  <th className="text-right px-4 py-2">Available</th>
                  <th className="text-right px-4 py-2">Weighted Avg Rate</th>
                  <th className="text-right px-4 py-2">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(invData?.snapshots ?? []).map((s) => (
                  <tr key={s.itemId}>
                    <td className="px-4 py-2 font-medium">
                      {s.name} <span className="text-slate-400 font-mono-num">{s.sku}</span>
                    </td>
                    <td className="px-4 py-2">{s.category.replace('_', ' ')}</td>
                    <td className="px-4 py-2 text-right font-mono-num">
                      {s.onHandDisplay} {s.displayUnit}
                    </td>
                    <td className="px-4 py-2 text-right font-mono-num">{s.reservedDisplay}</td>
                    <td className="px-4 py-2 text-right font-mono-num font-semibold">{s.availableDisplay}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{formatINR(s.weightedAvgRatePaisa)}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{formatINR(s.stockValuePaisa)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">
              Append-Only Stock Ledger Movements
            </div>
            <div className="overflow-x-auto max-h-96">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 sticky top-0">
                  <tr>
                    <th className="text-left px-4 py-2">Time</th>
                    <th className="text-left px-4 py-2">Item</th>
                    <th className="text-left px-4 py-2">Movement</th>
                    <th className="text-right px-4 py-2">Qty Delta</th>
                    <th className="text-right px-4 py-2">Value Delta</th>
                    <th className="text-left px-4 py-2">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(invData?.ledger ?? []).map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2 font-mono-num text-slate-500">{formatDateTime(l.createdAt)}</td>
                      <td className="px-4 py-2 font-medium">{l.itemName}</td>
                      <td className="px-4 py-2">{humanizeStatus(l.movementType)}</td>
                      <td className="px-4 py-2 text-right font-mono-num">
                        {l.qtyDeltaDisplay} {l.displayUnit}
                      </td>
                      <td className="px-4 py-2 text-right font-mono-num">{formatINR(l.valueDeltaPaisa)}</td>
                      <td className="px-4 py-2 font-mono-num text-slate-600">{l.sourceRef}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 6. PRODUCTION REPORTS */}
      {tab === 'production' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">
            Production Consumption, Yield, Wastage & Cost per Packet
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2.5">Run #</th>
                  <th className="text-left px-4 py-2.5">Product</th>
                  <th className="text-right px-4 py-2.5">Expected</th>
                  <th className="text-right px-4 py-2.5">Good</th>
                  <th className="text-right px-4 py-2.5">Yield Var</th>
                  <th className="text-right px-4 py-2.5">Wastage (₹)</th>
                  <th className="text-right px-4 py-2.5">Total Cost</th>
                  <th className="text-right px-4 py-2.5">Cost / Pkt</th>
                  <th className="text-left px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-mono-num font-medium">{r.runNo}</td>
                    <td className="px-4 py-2.5">{r.productName}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{r.expectedPackets}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{r.actualGoodPackets}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatBps(r.yieldVarianceBps)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">
                      {formatINR(r.wastageBreakdown.totalIdentifiedWastagePaisa)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{formatINR(r.totalCostPaisa)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-semibold">
                      {formatINR(r.costPerPacketPaisa)}
                      {r.overheadsAfterDispatch ? ' *' : ''}
                    </td>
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

      {/* 7. RECEIVABLES */}
      {tab === 'receivables' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">
              Customer Receivables & Ageing
            </div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2">Customer</th>
                  <th className="text-right px-4 py-2">Billed</th>
                  <th className="text-right px-4 py-2">Paid</th>
                  <th className="text-right px-4 py-2">Outstanding</th>
                  <th className="text-right px-4 py-2">0-15d</th>
                  <th className="text-right px-4 py-2">16-30d</th>
                  <th className="text-right px-4 py-2">31-60d</th>
                  <th className="text-right px-4 py-2">60d+</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(receivables?.customerBalances ?? []).map((c) => (
                  <tr key={c.customerId}>
                    <td className="px-4 py-2 font-medium">{c.customerName}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{formatINR(c.totalBilledPaisa)}</td>
                    <td className="px-4 py-2 text-right font-mono-num text-emerald-700">{formatINR(c.totalPaidPaisa)}</td>
                    <td className="px-4 py-2 text-right font-mono-num font-semibold">{formatINR(c.outstandingPaisa)}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{formatINR(c.bucket0_15Paisa)}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{formatINR(c.bucket16_30Paisa)}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{formatINR(c.bucket31_60Paisa)}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{formatINR(c.bucket60PlusPaisa)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">Payments & Reversals History</div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2">Receipt #</th>
                  <th className="text-left px-4 py-2">Date</th>
                  <th className="text-left px-4 py-2">Customer / Invoice</th>
                  <th className="text-left px-4 py-2">Mode</th>
                  <th className="text-right px-4 py-2">Amount</th>
                  <th className="text-left px-4 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(receivables?.payments ?? []).map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-2 font-mono-num font-medium">{p.receiptNo}</td>
                    <td className="px-4 py-2 font-mono-num">{p.paymentDate}</td>
                    <td className="px-4 py-2">
                      {p.customerName} · {p.invoiceNo}
                    </td>
                    <td className="px-4 py-2 uppercase">{p.paymentMode}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{formatINR(p.amountPaisa)}</td>
                    <td className="px-4 py-2">
                      <StatusLabel status={p.status} />
                      {p.reversalReason && <span className="ml-2 text-rose-700">{p.reversalReason}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 8. CHECK THIS MONTH */}
      {tab === 'check_month' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Automated Monthly Reconciliation Checks</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Last checked: {checks ? formatDateTime(checks.checkedAt) : '—'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => loadData()}
              className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
            >
              Re-run Checks
            </button>
          </div>

          {(checks?.checks ?? []).map((chk) => (
            <div key={chk.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {chk.status === 'pass' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-600" />
                  )}
                  <span className="text-sm font-semibold text-slate-900">{chk.title}</span>
                </div>
                <StatusLabel status={chk.status} />
              </div>
              <p className="text-xs text-slate-600">{chk.summary}</p>
              {chk.failingRecords.length > 0 && (
                <div className="pt-2 space-y-1">
                  {chk.failingRecords.map((fr, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        if (fr.entityType === 'invoice') {
                          setTimelineTarget({ type: 'invoice', id: fr.entityId, title: fr.ref });
                        } else if (fr.entityType === 'item') {
                          setTab('inventory');
                        }
                      }}
                      className="block w-full text-left rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 hover:bg-rose-100 cursor-pointer"
                    >
                      <strong>{fr.ref}</strong>: {fr.detail} (Click to inspect)
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* 9. AUDIT TRAIL */}
      {tab === 'audit_trail' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold">
            Immutable Audit Trail (Who Changed What & When)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2.5">Timestamp</th>
                  <th className="text-left px-4 py-2.5">Actor</th>
                  <th className="text-left px-4 py-2.5">Entity</th>
                  <th className="text-left px-4 py-2.5">Action</th>
                  <th className="text-left px-4 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2.5 font-mono-num text-slate-500 whitespace-nowrap">
                      {formatDateTime(a.createdAt)}
                    </td>
                    <td className="px-4 py-2.5">
                      {getRoleDisplayName({ role: a.actorRole })} ({getRoleBadge(a.actorRole)})
                    </td>
                    <td className="px-4 py-2.5 font-mono-num">{a.entityRef}</td>
                    <td className="px-4 py-2.5 font-medium">{humanizeStatus(a.action)}</td>
                    <td className="px-4 py-2.5 text-slate-600">{a.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 10. EXPORT CENTRE */}
      {tab === 'export_centre' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Complete Monthly Audit Bundle</h3>
            <p className="text-xs text-slate-600">
              Downloads a single ZIP containing CSV files for every register plus a multi-sheet Excel workbook.
            </p>
            <button
              type="button"
              onClick={handleDownloadAllZip}
              className="px-4 py-2.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 inline-flex items-center gap-2 cursor-pointer"
            >
              <Archive className="w-4 h-4" />
              <span>Download All Reports (.zip)</span>
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Individual Formats (CSV / Excel / PDF)</h3>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadExcelSheet(
                    'gst-hsn-gstr1.xlsx',
                    'HSN Summary',
                    ['HSN', 'Rate %', 'Packets', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
                    (gstRep?.gstr1.hsnSummary ?? []).map((h) => [
                      h.hsnCode,
                      (h.gstRateBps / 100).toFixed(2),
                      h.qtyPackets,
                      (h.taxablePaisa / 100).toFixed(2),
                      (h.cgstPaisa / 100).toFixed(2),
                      (h.sgstPaisa / 100).toFixed(2),
                      (h.igstPaisa / 100).toFixed(2),
                      (h.totalPaisa / 100).toFixed(2),
                    ])
                  )
                }
                className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-medium hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>GST HSN (Excel)</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadTablePdf(
                    'stock-ledger.pdf',
                    'Stock Ledger Report',
                    `Generated ${formatDate(new Date())}`,
                    ['Item', 'Movement', 'Qty Delta', 'Value Delta', 'Source Ref'],
                    (invData?.ledger ?? []).slice(0, 60).map((l) => [
                      l.itemName,
                      l.movementType,
                      `${l.qtyDeltaDisplay} ${l.displayUnit}`,
                      formatINR(l.valueDeltaPaisa),
                      l.sourceRef,
                    ])
                  )
                }
                className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-medium hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Stock Ledger (PDF)</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadTablePdf(
                    'receivables-ageing.pdf',
                    'Customer Receivables & Ageing',
                    `Generated ${formatDate(new Date())}`,
                    ['Customer', 'Billed', 'Paid', 'Outstanding', '0-15d', '16-30d', '31-60d', '60d+'],
                    (receivables?.customerBalances ?? []).map((c) => [
                      c.customerName,
                      formatINR(c.totalBilledPaisa),
                      formatINR(c.totalPaidPaisa),
                      formatINR(c.outstandingPaisa),
                      formatINR(c.bucket0_15Paisa),
                      formatINR(c.bucket16_30Paisa),
                      formatINR(c.bucket31_60Paisa),
                      formatINR(c.bucket60PlusPaisa),
                    ])
                  )
                }
                className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-medium hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Receivables (PDF)</span>
              </button>
              <button
                type="button"
                onClick={handleTallyExport}
                className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-medium hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Tally XML Vouchers</span>
              </button>
            </div>
          </div>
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
