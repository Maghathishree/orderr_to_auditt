import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ClipboardList,
  Clock,
  Factory,
  LayoutDashboard,
  Package,
  Truck,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { formatBps, formatDate, formatDateTime, formatINR } from '../lib/format.ts';
import { DesktopSidebarShell, MetricCard, NavItem, StatusLabel, TimelineModal } from '../components/SharedUI.tsx';
import type { BootstrapData, ItemSnapshot, PollSummary, ProductionRun, UserProfile } from '../types/app.ts';

type ProdTab =
  | 'dashboard'
  | 'receive'
  | 'plan'
  | 'runs'
  | 'wastage'
  | 'stock'
  | 'recipes';

interface ProductionPlanData {
  planRows: Array<{
    finishedItemId: number;
    productName: string;
    sku: string;
    recipeName: string;
    expectedPacketsPerBatch: number;
    onHandPackets: number;
    reservedPackets: number;
    availablePackets: number;
    pendingDemandPackets: number;
    shortagePackets: number;
    batchesNeeded: number;
    hasMaterialShortage: boolean;
    materialChecks: Array<{
      itemId: number;
      itemName: string;
      role: string;
      displayUnit: string;
      requiredDisplay: string;
      availableDisplay: string;
      shortageDisplay: string;
      isShort: boolean;
    }>;
  }>;
  lowMaterials: ItemSnapshot[];
  pendingOrdersCount: number;
}

interface PurchaseRecord {
  id: number;
  purchaseNo: string;
  supplierName: string;
  billNo: string;
  billDate: string;
  totalAmountPaisa: number;
  lines: Array<{
    itemName: string;
    displayUnit: string;
    inputQty: string;
    ratePaisaPerDisplayUnit: number;
    lineTotalPaisa: number;
    batchNo: string;
  }>;
}

export const ProductionView: React.FC<{
  user: UserProfile;
  onLogout: () => void;
}> = ({ user, onLogout }) => {
  const [tab, setTab] = useState<ProdTab>('dashboard');
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [plan, setPlan] = useState<ProductionPlanData | null>(null);
  const [runs, setRuns] = useState<ProductionRun[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [poll, setPoll] = useState<PollSummary | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [timelineRun, setTimelineRun] = useState<ProductionRun | null>(null);

  // Receive Material Form
  const [supId, setSupId] = useState<number>(1);
  const [billNo, setBillNo] = useState('');
  const [billDate, setBillDate] = useState(new Date().toISOString().slice(0, 10));
  const [purItemId, setPurItemId] = useState<number>(1);
  const [purQty, setPurQty] = useState('60');
  const [purRate, setPurRate] = useState('45');
  const [purBatch, setPurBatch] = useState('');

  // Start Run Form
  const [startFgId, setStartFgId] = useState<number>(0);
  const [batchCount, setBatchCount] = useState('1');
  const [issueQtys, setIssueQtys] = useState<Record<number, string>>({});

  // Output / Overheads / Extra Issue modals
  const [outputRun, setOutputRun] = useState<ProductionRun | null>(null);
  const [goodPackets, setGoodPackets] = useState('188');
  const [damagedPouches, setDamagedPouches] = useState('6');
  const [cartonsUsed, setCartonsUsed] = useState('9');

  const [overheadRun, setOverheadRun] = useState<ProductionRun | null>(null);
  const [labourRs, setLabourRs] = useState('1200');
  const [gasRs, setGasRs] = useState('600');

  const [reasonDrafts, setReasonDrafts] = useState<Record<number, string>>({});
  const [extraMat, setExtraMat] = useState<{
    runId: number;
    itemId: number;
    actionType: 'extra_issue' | 'return_unused';
    qty: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    const [boot, pl, rList, purList, pSum] = await Promise.all([
      apiRequest<BootstrapData>('/api/bootstrap'),
      apiRequest<ProductionPlanData>('/api/production/plan'),
      apiRequest<ProductionRun[]>('/api/production/runs'),
      apiRequest<PurchaseRecord[]>('/api/purchases'),
      apiRequest<PollSummary>('/api/poll/summary'),
    ]);
    setBootstrap(boot);
    setPlan(pl);
    setRuns(rList);
    setPurchases(purList);
    setPoll(pSum);
    if (boot.suppliers.length > 0 && supId === 1) setSupId(boot.suppliers[0].id);
    const rawMats = boot.items.filter((i) => i.category !== 'finished_good');
    if (rawMats.length > 0 && purItemId === 1) setPurItemId(rawMats[0].itemId);
    const fgs = boot.items.filter((i) => i.category === 'finished_good' && i.recipeId);
    if (fgs.length > 0 && (startFgId === 0 || !fgs.some((f) => f.itemId === startFgId))) {
      setStartFgId(fgs[0].itemId);
    }
  }, [supId, purItemId, startFgId]);

  useEffect(() => {
    loadData().catch((err) => setFeedback({ type: 'err', text: err.message }));
  }, [loadData]);

  // Live 12s poll
  useEffect(() => {
    const t = setInterval(() => {
      loadData().catch(() => {});
    }, 12000);
    return () => clearInterval(t);
  }, [loadData]);

  // Populate default planned issue quantities when product/batch changes
  useEffect(() => {
    if (!bootstrap || !startFgId) return;
    const fg = bootstrap.items.find((i) => i.itemId === startFgId);
    const rec = fg?.recipeId ? bootstrap.recipes.find((r) => r.id === fg.recipeId) : null;
    if (!rec) return;
    const mult = Number(batchCount || '1') || 1;
    const next: Record<number, string> = {};
    for (const ing of rec.ingredients) {
      const baseQty = ing.qtyMilliPerBatch / (1000 * ing.unitScaleToBase);
      next[ing.itemId] = String(Number((baseQty * mult).toFixed(3)));
    }
    setIssueQtys(next);
  }, [bootstrap, startFgId, batchCount]);

  const handleReceiveMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/purchases', {
        method: 'POST',
        body: {
          supplierId: supId,
          billNo: billNo || `BILL-${Date.now().toString().slice(-4)}`,
          billDate,
          lines: [
            {
              itemId: purItemId,
              qty: purQty,
              rateRupees: purRate,
              batchNo: purBatch,
            },
          ],
        },
      });
      setBillNo('');
      await loadData();
      setFeedback({ type: 'ok', text: 'Material receipt recorded and stock ledger updated.' });
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Receipt failed.' });
    }
  };

  const handleStartRun = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      const fg = bootstrap?.items.find((i) => i.itemId === startFgId);
      const rec = fg?.recipeId ? bootstrap?.recipes.find((r) => r.id === fg.recipeId) : null;
      if (!rec) throw new Error('Select a product with a recipe.');
      const issues = rec.ingredients.map((ing) => ({
        itemId: ing.itemId,
        issuedQty: issueQtys[ing.itemId] || '0',
      }));
      const created = await apiRequest<ProductionRun>('/api/production/runs', {
        method: 'POST',
        body: { finishedItemId: startFgId, batchCount, issues },
      });
      await loadData();
      setFeedback({ type: 'ok', text: `Started production run ${created.runNo}. Raw material stock deducted.` });
      setTab('runs');
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Failed to start run.' });
    }
  };

  const handleRecordOutput = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!outputRun) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/production/runs/${outputRun.id}/output`, {
        method: 'POST',
        body: {
          actualGoodPackets: parseInt(goodPackets, 10),
          damagedPouches: parseInt(damagedPouches, 10),
          cartonsUsed: parseInt(cartonsUsed, 10),
          expectedVersion: outputRun.version,
        },
      });
      setOutputRun(null);
      await loadData();
      setFeedback({
        type: 'ok',
        text: 'Output recorded! Packaging deducted, finished stock increased, and Admin notified for review.',
      });
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Output update failed.' });
    }
  };

  const handleSaveOverheads = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overheadRun) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/production/runs/${overheadRun.id}/overheads`, {
        method: 'POST',
        body: {
          labourRupees: labourRs,
          gasPowerRupees: gasRs,
          expectedVersion: overheadRun.version,
        },
      });
      setOverheadRun(null);
      await loadData();
      setFeedback({ type: 'ok', text: 'Overheads saved and sent to Admin "Runs to Close".' });
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Overheads failed.' });
    }
  };

  const handleExtraMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extraMat) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/production/runs/${extraMat.runId}/material`, {
        method: 'POST',
        body: extraMat,
      });
      setExtraMat(null);
      await loadData();
      setFeedback({ type: 'ok', text: 'Material adjustment posted to run and stock ledger.' });
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Adjustment failed.' });
    }
  };

  const handleSaveVarianceReason = async (runId: number) => {
    const reason = reasonDrafts[runId] ?? '';
    if (!reason.trim()) return;
    try {
      await apiRequest(`/api/production/runs/${runId}/variance-reason`, {
        method: 'POST',
        body: { reason },
      });
      await loadData();
      setFeedback({ type: 'ok', text: 'Variance explanation saved (visible to Owner & Admin).' });
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Save failed.' });
    }
  };

  const navItems: NavItem[] = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'receive', label: 'Receive Materials', icon: <Truck className="w-4 h-4" /> },
    {
      id: 'plan',
      label: 'Production Plan',
      badge: (poll?.badges?.fgShortages ?? 0) + (poll?.badges?.materialShortages ?? 0),
      icon: <ClipboardList className="w-4 h-4" />,
    },
    {
      id: 'runs',
      label: 'Production Runs',
      badge: poll?.badges?.runsInProgress ?? 0,
      icon: <Factory className="w-4 h-4" />,
    },
    {
      id: 'wastage',
      label: 'Wastage & Variance',
      badge: poll?.badges?.varianceAlerts ?? 0,
      icon: <AlertTriangle className="w-4 h-4" />,
    },
    { id: 'stock', label: 'Stock', icon: <Package className="w-4 h-4" /> },
    { id: 'recipes', label: 'Recipes (BOM)', icon: <BookOpen className="w-4 h-4" /> },
  ];

  const selectedFg = bootstrap?.items.find((i) => i.itemId === startFgId);
  const selectedRecipe = selectedFg?.recipeId
    ? bootstrap?.recipes.find((r) => r.id === selectedFg.recipeId)
    : null;
  const flaggedRuns = runs.filter((r) => r.varianceFlagged || r.damagedPouches > 0);

  return (
    <DesktopSidebarShell
      user={user}
      roleTitle="Production Supervisor"
      navItems={navItems}
      activeTab={tab}
      onSelectTab={(id) => setTab(id as ProdTab)}
      onLogout={onLogout}
    >
      {feedback && (
        <div
          className={`mb-4 rounded-xl border px-4 py-3 text-xs flex items-center justify-between ${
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
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard
              label="Batches Needed"
              value={plan?.planRows.reduce((s, r) => s + r.batchesNeeded, 0) ?? 0}
              subtext="From pending order shortages"
              tone={(plan?.planRows.some((r) => r.batchesNeeded > 0) ?? false) ? 'warn' : 'ok'}
              onClick={() => setTab('plan')}
            />
            <MetricCard
              label="Runs In Progress"
              value={runs.filter((r) => r.status === 'in_progress').length}
              subtext="Active on floor"
              onClick={() => setTab('runs')}
            />
            <MetricCard
              label="Low Materials"
              value={plan?.lowMaterials.length ?? 0}
              subtext="Below reorder level"
              tone={(plan?.lowMaterials.length ?? 0) > 0 ? 'danger' : 'ok'}
              onClick={() => setTab('stock')}
            />
            <MetricCard
              label="Variance Alerts"
              value={flaggedRuns.length}
              subtext={`Tolerance ±${((bootstrap?.settings.varianceToleranceBps ?? 300) / 100).toFixed(1)}%`}
              tone={flaggedRuns.length > 0 ? 'warn' : 'ok'}
              onClick={() => setTab('wastage')}
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-slate-900">Production Needed from Pending Orders</h2>
              <button
                type="button"
                onClick={() => setTab('plan')}
                className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
              >
                Open Production Plan
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">Product</th>
                    <th className="text-right px-3 py-2 font-medium">Available</th>
                    <th className="text-right px-3 py-2 font-medium">Pending Demand</th>
                    <th className="text-right px-3 py-2 font-medium">Shortage</th>
                    <th className="text-right px-3 py-2 font-medium">Batches Needed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(plan?.planRows ?? []).map((p) => (
                    <tr key={p.finishedItemId}>
                      <td className="px-3 py-2.5 font-medium text-slate-900">{p.productName}</td>
                      <td className="px-3 py-2.5 text-right font-mono-num">{p.availablePackets} pkts</td>
                      <td className="px-3 py-2.5 text-right font-mono-num">{p.pendingDemandPackets} pkts</td>
                      <td className="px-3 py-2.5 text-right font-mono-num text-rose-700">
                        {p.shortagePackets > 0 ? `${p.shortagePackets} pkts` : '0'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num font-semibold">{p.batchesNeeded}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 2. RECEIVE MATERIALS */}
      {tab === 'receive' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleReceiveMaterial}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <h2 className="text-base font-semibold text-slate-900">Record Material Receipt</h2>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Supplier</label>
              <select
                value={supId}
                onChange={(e) => setSupId(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                {(bootstrap?.suppliers ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Supplier Bill #</label>
                <input
                  type="text"
                  value={billNo}
                  onChange={(e) => setBillNo(e.target.value)}
                  placeholder="INV-204"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Bill Date</label>
                <input
                  type="date"
                  value={billDate}
                  onChange={(e) => setBillDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  required
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Raw / Packaging Item</label>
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
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Qty</label>
                <input
                  type="text"
                  value={purQty}
                  onChange={(e) => setPurQty(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Rate (₹)</label>
                <input
                  type="text"
                  value={purRate}
                  onChange={(e) => setPurRate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Batch #</label>
                <input
                  type="text"
                  value={purBatch}
                  onChange={(e) => setPurBatch(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <button
              type="submit"
              className="w-full rounded-lg bg-slate-900 py-2.5 text-sm font-medium text-white hover:bg-slate-800 cursor-pointer"
            >
              Post Material Receipt
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold text-slate-900">
              Recent Supplier Receipts
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2.5">Receipt #</th>
                    <th className="text-left px-4 py-2.5">Supplier</th>
                    <th className="text-left px-4 py-2.5">Items</th>
                    <th className="text-right px-4 py-2.5">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {purchases.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-2.5 font-mono-num">
                        <div className="font-medium text-slate-900">{p.purchaseNo}</div>
                        <div className="text-[11px] text-slate-500">{p.billDate}</div>
                      </td>
                      <td className="px-4 py-2.5">{p.supplierName}</td>
                      <td className="px-4 py-2.5">
                        {p.lines.map((l, idx) => (
                          <div key={idx}>
                            {l.itemName}: {l.inputQty} {l.displayUnit} @ {formatINR(l.ratePaisaPerDisplayUnit)}
                          </div>
                        ))}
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
        </div>
      )}

      {/* 3. PRODUCTION PLAN */}
      {tab === 'plan' && (
        <div className="space-y-4">
          {(plan?.planRows ?? []).map((row) => (
            <div key={row.finishedItemId} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">{row.productName}</h3>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Recipe: {row.recipeName} · 1 batch = {row.expectedPacketsPerBatch} packets
                  </div>
                </div>
                <div className="flex items-center gap-4 text-xs font-mono-num">
                  <span>Available: {row.availablePackets} pkts</span>
                  <span>Demand: {row.pendingDemandPackets} pkts</span>
                  <span className={row.shortagePackets > 0 ? 'text-rose-700 font-semibold' : 'text-emerald-700'}>
                    Shortage: {row.shortagePackets} pkts ({row.batchesNeeded} batch needed)
                  </span>
                </div>
              </div>

              {row.materialChecks.length > 0 ? (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="text-left px-3 py-2">Material / Packaging</th>
                        <th className="text-left px-3 py-2">Type</th>
                        <th className="text-right px-3 py-2">Required</th>
                        <th className="text-right px-3 py-2">Available</th>
                        <th className="text-right px-3 py-2">Shortage</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {row.materialChecks.map((m) => (
                        <tr key={m.itemId}>
                          <td className="px-3 py-2 font-medium text-slate-900">{m.itemName}</td>
                          <td className="px-3 py-2 text-slate-500">{m.role === 'raw_material' ? 'Raw Material' : 'Packaging'}</td>
                          <td className="px-3 py-2 text-right font-mono-num">
                            {m.requiredDisplay} {m.displayUnit}
                          </td>
                          <td className="px-3 py-2 text-right font-mono-num">
                            {m.availableDisplay} {m.displayUnit}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-mono-num font-semibold ${
                              m.isShort ? 'text-rose-700' : 'text-emerald-700'
                            }`}
                          >
                            {m.isShort ? `${m.shortageDisplay} ${m.displayUnit}` : 'Ready'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  Current finished stock covers all pending orders for this SKU.
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* 4. PRODUCTION RUNS */}
      {tab === 'runs' && (
        <div className="space-y-6">
          <form onSubmit={handleStartRun} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">Start New Production Run</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Finished Product</label>
                <select
                  value={startFgId}
                  onChange={(e) => setStartFgId(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {(bootstrap?.items ?? [])
                    .filter((i) => i.category === 'finished_good' && i.recipeId)
                    .map((fg) => (
                      <option key={fg.itemId} value={fg.itemId}>
                        {fg.name} ({fg.packWeightGrams}g pack)
                      </option>
                    ))}
                </select>
                {(bootstrap?.items ?? []).some((i) => i.category === 'finished_good' && !i.recipeId) && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Note: Products without a linked BOM in Product Management appear here once Admin assigns a recipe.
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Batches</label>
                <input
                  type="text"
                  value={batchCount}
                  onChange={(e) => setBatchCount(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  required
                />
              </div>
            </div>

            {selectedRecipe && (
              <div className="border border-slate-200 rounded-lg p-3 space-y-2">
                <div className="text-xs font-semibold text-slate-800">
                  Issue Raw Materials ({selectedRecipe.name})
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {selectedRecipe.ingredients.map((ing) => (
                    <div key={ing.id}>
                      <label className="block text-xs text-slate-600 mb-1">
                        {ing.itemName} ({ing.displayUnit})
                      </label>
                      <input
                        type="text"
                        value={issueQtys[ing.itemId] ?? ''}
                        onChange={(e) =>
                          setIssueQtys((prev) => ({ ...prev, [ing.itemId]: e.target.value }))
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                        required
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            <button
              type="submit"
              className="px-5 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 cursor-pointer"
            >
              Start Run & Deduct Ingredients
            </button>
          </form>

          <div className="space-y-4">
            {runs.map((r) => (
              <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {r.runNo} · {r.productName}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Started {formatDateTime(r.startedAt)} · Expected: {r.expectedPackets} pkts · Actual Good:{' '}
                      <span className="font-mono-num font-semibold text-slate-800">{r.actualGoodPackets} pkts</span>
                      {r.actualGoodPackets > 0 && (
                        <> ({r.cartonsUsed} full cartons + {r.loosePackets} loose)</>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusLabel status={r.status} />
                    <button
                      type="button"
                      onClick={() => setTimelineRun(r)}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer inline-flex items-center gap-1"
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
                        <th className="text-left px-3 py-2">Ingredient</th>
                        <th className="text-right px-3 py-2">Planned</th>
                        <th className="text-right px-3 py-2">Net Consumed</th>
                        <th className="text-right px-3 py-2">Variance</th>
                        <th className="text-right px-3 py-2">Cost</th>
                        {r.status !== 'closed' && <th className="text-right px-3 py-2">Adjust</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {r.materials.map((m) => (
                        <tr key={m.id}>
                          <td className="px-3 py-2 font-medium text-slate-900">{m.itemName}</td>
                          <td className="px-3 py-2 text-right font-mono-num">
                            {m.plannedDisplay} {m.displayUnit}
                          </td>
                          <td className="px-3 py-2 text-right font-mono-num">
                            {m.netConsumedDisplay} {m.displayUnit}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-mono-num ${
                              m.varianceFlagged ? 'text-rose-700 font-semibold' : 'text-slate-600'
                            }`}
                          >
                            {formatBps(m.varianceBps)} {m.varianceFlagged ? '(Flagged)' : ''}
                          </td>
                          <td className="px-3 py-2 text-right font-mono-num">{formatINR(m.costPaisa)}</td>
                          {r.status !== 'closed' && (
                            <td className="px-3 py-2 text-right space-x-2 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() =>
                                  setExtraMat({ runId: r.id, itemId: m.itemId, actionType: 'extra_issue', qty: '1' })
                                }
                                className="text-teal-700 hover:underline cursor-pointer"
                              >
                                +Extra
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setExtraMat({ runId: r.id, itemId: m.itemId, actionType: 'return_unused', qty: '1' })
                                }
                                className="text-slate-700 hover:underline cursor-pointer"
                              >
                                Return
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
                  <div className="font-mono-num text-slate-600">
                    Raw {formatINR(r.rawMaterialCostPaisa)} + Pkg {formatINR(r.packagingCostPaisa)} + Overheads{' '}
                    {formatINR(r.labourCostPaisa + r.gasPowerCostPaisa + r.otherOverheadPaisa)} ={' '}
                    <span className="font-semibold text-slate-900">{formatINR(r.totalCostPaisa)}</span>
                    {r.costPerPacketPaisa > 0 && ` (${formatINR(r.costPerPacketPaisa)}/pkt)`}
                  </div>
                  <div className="flex items-center gap-2">
                    {r.status === 'in_progress' && (
                      <button
                        type="button"
                        onClick={() => setOutputRun(r)}
                        className="px-3 py-1.5 rounded-lg bg-teal-600 text-white font-medium hover:bg-teal-700 cursor-pointer"
                      >
                        Record Output
                      </button>
                    )}
                    {r.status !== 'closed' && (
                      <button
                        type="button"
                        onClick={() => {
                          setOverheadRun(r);
                          setLabourRs(String((r.labourCostPaisa || 120000) / 100));
                          setGasRs(String((r.gasPowerCostPaisa || 60000) / 100));
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-800 font-medium hover:bg-slate-50 cursor-pointer"
                      >
                        Enter Overheads
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. WASTAGE & VARIANCE */}
      {tab === 'wastage' && (
        <div className="space-y-4">
          {flaggedRuns.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              No variance alerts or damaged packaging recorded yet.
            </div>
          ) : (
            flaggedRuns.map((r) => (
              <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {r.runNo} · {r.productName}
                    </div>
                    <div className="text-xs text-rose-700 mt-0.5">{r.varianceSummary || 'Damaged pouches logged'}</div>
                  </div>
                  <div className="text-right font-mono-num text-xs">
                    <div>Yield Variance: {formatBps(r.yieldVarianceBps)}</div>
                    <div>Damaged Pouches: {r.damagedPouches} pcs</div>
                    <div className="font-semibold text-slate-900">
                      Wastage Cost: {formatINR(r.wastageBreakdown.totalIdentifiedWastagePaisa)}
                    </div>
                  </div>
                </div>

                <div className="text-xs text-slate-500">
                  Breakdown: Damaged pouches {formatINR(r.wastageBreakdown.damagedPouchesCostPaisa)} + Excess material variance{' '}
                  {formatINR(r.wastageBreakdown.excessMaterialCostPaisa)} (no lost sales value or double counting).
                </div>

                <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-100">
                  <input
                    type="text"
                    value={reasonDrafts[r.id] ?? r.varianceReason}
                    onChange={(e) => setReasonDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))}
                    placeholder="Enter floor reason for variance (e.g. high moisture in flour / fryer temperature)..."
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => handleSaveVarianceReason(r.id)}
                    className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
                  >
                    Save Reason
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* 6. STOCK */}
      {tab === 'stock' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold text-slate-900">
            Raw, Packaging & Finished Stock Balances (Ledger-Derived)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2.5">Item</th>
                  <th className="text-left px-4 py-2.5">Category</th>
                  <th className="text-right px-4 py-2.5">On Hand</th>
                  <th className="text-right px-4 py-2.5">Available</th>
                  <th className="text-right px-4 py-2.5">Reorder Level</th>
                  <th className="text-left px-4 py-2.5">Packing</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(bootstrap?.items ?? []).map((it) => (
                  <tr key={it.itemId}>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{it.name}</td>
                    <td className="px-4 py-2.5 text-slate-500">{it.category.replace('_', ' ')}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">
                      {it.onHandDisplay} {it.displayUnit}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-mono-num font-semibold ${
                        it.isLowStock ? 'text-rose-700' : 'text-slate-900'
                      }`}
                    >
                      {it.availableDisplay} {it.displayUnit}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-slate-500">
                      {it.reorderLevelDisplay} {it.displayUnit}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">
                      {it.category === 'finished_good' && it.packetsPerCarton
                        ? `${it.fullCartons} ctns + ${it.loosePackets} loose`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 7. RECIPES (VIEW ONLY) */}
      {tab === 'recipes' && (
        <div className="space-y-4">
          {(bootstrap?.recipes ?? []).map((rec) => {
            const packSizes = (bootstrap?.items ?? []).filter((i) => i.recipeId === rec.id);
            return (
              <div key={rec.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">{rec.name}</h3>
                    <div className="text-xs text-slate-500">
                      {rec.code} · Batch Yield Weight: {rec.expectedBatchWeightGrams / 1000} kg
                    </div>
                  </div>
                  <div className="text-xs text-slate-600">
                    Pack Sizes:{' '}
                    {packSizes
                      .map(
                        (ps) =>
                          `${ps.name} (${Math.floor(
                            rec.expectedBatchWeightGrams / (ps.packWeightGrams || 200)
                          )} pkts/batch)`
                      )
                      .join(', ')}
                  </div>
                </div>
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="text-left px-3 py-2">Ingredient</th>
                        <th className="text-right px-3 py-2">Qty per Batch</th>
                        <th className="text-left px-3 py-2">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rec.ingredients.map((ing) => (
                        <tr key={ing.id}>
                          <td className="px-3 py-2 font-medium text-slate-900">{ing.itemName}</td>
                          <td className="px-3 py-2 text-right font-mono-num">
                            {ing.qtyMilliPerBatch / (1000 * ing.unitScaleToBase)} {ing.displayUnit}
                          </td>
                          <td className="px-3 py-2 text-slate-500">{ing.notes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Output Modal */}
      {outputRun && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleRecordOutput}
            className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-base font-semibold text-slate-900">Record Output · {outputRun.runNo}</h3>
            <p className="text-xs text-slate-500">
              Expected {outputRun.expectedPackets} packets of {outputRun.productName}.
            </p>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Good Packets</label>
                <input
                  type="number"
                  value={goodPackets}
                  onChange={(e) => setGoodPackets(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Damaged Pouches</label>
                <input
                  type="number"
                  value={damagedPouches}
                  onChange={(e) => setDamagedPouches(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Cartons Used</label>
                <input
                  type="number"
                  value={cartonsUsed}
                  onChange={(e) => setCartonsUsed(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  required
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setOutputRun(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white cursor-pointer"
              >
                Save Output
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Overheads Modal */}
      {overheadRun && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleSaveOverheads}
            className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-base font-semibold text-slate-900">Enter Overheads · {overheadRun.runNo}</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Labour (₹)</label>
                <input
                  type="text"
                  value={labourRs}
                  onChange={(e) => setLabourRs(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Gas & Power (₹)</label>
                <input
                  type="text"
                  value={gasRs}
                  onChange={(e) => setGasRs(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  required
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setOverheadRun(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white cursor-pointer"
              >
                Save Overheads
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Extra Issue / Return Modal */}
      {extraMat && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleExtraMaterial}
            className="w-full max-w-sm rounded-xl bg-white border border-slate-200 p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-base font-semibold text-slate-900">
              {extraMat.actionType === 'extra_issue' ? 'Extra Material Issue' : 'Return Unused Material'}
            </h3>
            <input
              type="text"
              value={extraMat.qty}
              onChange={(e) => setExtraMat({ ...extraMat, qty: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-num"
              required
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setExtraMat(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white cursor-pointer"
              >
                Confirm
              </button>
            </div>
          </form>
        </div>
      )}

      {timelineRun && (
        <TimelineModal
          entityType="production_run"
          entityId={timelineRun.id}
          title={timelineRun.runNo}
          onClose={() => setTimelineRun(null)}
        />
      )}
    </DesktopSidebarShell>
  );
};
