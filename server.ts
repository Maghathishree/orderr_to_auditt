import 'dotenv/config';
import { and, asc, eq, isNull } from 'drizzle-orm';
import express, { Request, Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { db } from './src/db/index.ts';
import {
  companySettings,
  customers,
  items,
  orders,
  priceListItems,
  priceLists,
  recipeIngredients,
  recipes,
  suppliers,
  users,
} from './src/db/schema.ts';
import { DEMO_USERS, ensureSeeded } from './src/db/seed.ts';
import { computeLineCostFromMilli, displayQtyToMilli, rupeesInputToPaisa } from './src/lib/math.ts';
import {
  AuthRequest,
  hashPassword,
  requireAuth,
  requireRole,
  signSessionToken,
  verifyPassword,
} from './src/middleware/auth.ts';
import { getEntityTimeline, getRecentAuditLogs, recordAudit } from './src/services/audit.ts';
import {
  getAllStockSnapshots,
  getProductsCatalog,
  getStockLedgerList,
  postStockInward,
  postStockOutward,
} from './src/services/inventory.ts';
import {
  adjustRunMaterial,
  closeProductionRun,
  enterRunOverheads,
  getProductionPlan,
  getProductionRunsList,
  getPurchasesList,
  recordProductionOutput,
  recordPurchase,
  recordVarianceReason,
  startProductionRun,
} from './src/services/production.ts';
import {
  getCostingAndMargins,
  getDashboardPollSummary,
  getGstReport,
  getPurchaseReport,
  getReceivablesReport,
  getSalesReport,
  runAuditChecks,
} from './src/services/reports.ts';
import {
  approveOrder,
  cancelInvoiceWithCreditNote,
  createGstInvoice,
  createOrder,
  editOrderByAdmin,
  getInvoicesList,
  getOrdersList,
  holdOrder,
  recordDispatch,
  recordPayment,
  rejectOrder,
  reversePayment,
} from './src/services/sales.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function isPostgresConfigured(): boolean {
  return Boolean(process.env.SQL_HOST && process.env.SQL_DB_NAME && process.env.SQL_USER);
}

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Public health check
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'order-to-audit',
      database: isPostgresConfigured() ? 'postgresql' : 'unconfigured',
    });
  });

  // Public demo account metadata (no secrets/passwords)
  app.get('/api/auth/demo-accounts', (_req, res) => {
    res.json(
      DEMO_USERS.map((u) => ({
        username: u.username,
        fullName: u.fullName,
        role: u.role,
        assignedRegion: u.assignedRegion,
      }))
    );
  });

  // Staff username/password login (server-verified scrypt hash -> HMAC Bearer token)
  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      await ensureSeeded(false);
      const { username, password } = req.body ?? {};
      if (!username || !password) {
        return res.status(400).json({ error: 'Username and password are required.' });
      }
      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.username, String(username).trim()))
        .limit(1);
      if (!user) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }
      if (!user.isActive) {
        return res.status(403).json({ error: 'Account is disabled.' });
      }
      if (!verifyPassword(String(password), user.passwordHash)) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }
      const token = signSessionToken({ id: user.id, uid: user.uid, role: user.role });
      return res.json({
        token,
        user: {
          id: user.id,
          uid: user.uid,
          username: user.username,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
          phone: user.phone,
          assignedRegion: user.assignedRegion,
        },
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Login failed.';
      return res.status(500).json({ error: msg });
    }
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const [u] = await db.select().from(users).where(eq(users.id, req.authUser!.id)).limit(1);
      if (!u) return res.status(404).json({ error: 'User not found.' });
      return res.json({
        id: u.id,
        uid: u.uid,
        username: u.username,
        email: u.email,
        fullName: u.fullName,
        role: u.role,
        phone: u.phone,
        assignedRegion: u.assignedRegion,
      });
    } catch (err: unknown) {
      return res.status(503).json({ error: err instanceof Error ? err.message : 'Failed to load profile.' });
    }
  });

  app.post('/api/auth/change-password', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const { currentPassword, newPassword } = req.body ?? {};
      if (!currentPassword || !newPassword || String(newPassword).length < 6) {
        return res.status(400).json({ error: 'Current password and new password (min 6 chars) are required.' });
      }
      const [u] = await db.select().from(users).where(eq(users.id, req.authUser!.id)).limit(1);
      if (!u || !verifyPassword(String(currentPassword), u.passwordHash)) {
        return res.status(400).json({ error: 'Current password is incorrect.' });
      }
      await db
        .update(users)
        .set({ passwordHash: hashPassword(String(newPassword)), updatedAt: new Date() })
        .where(eq(users.id, u.id));

      await recordAudit(db, {
        entityType: 'user',
        entityId: u.id,
        entityRef: u.username,
        action: 'password_changed',
        actorId: u.id,
        actorName: u.fullName,
        actorRole: u.role,
        note: 'User updated account password',
      });
      return res.json({ ok: true });
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to change password.' });
    }
  });

  // Live polling summary
  app.get('/api/poll/summary', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const summary = await getDashboardPollSummary(req.authUser!);
      return res.json(summary);
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Poll failed.' });
    }
  });

  // Bootstrap master data (role-scoped)
  app.get('/api/bootstrap', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const actor = req.authUser!;

      const [
        settingsRows,
        custQuery,
        supList,
        snapshots,
        recipeList,
        rawIngList,
        allItems,
        plItems,
        pLists,
        products,
      ] = await Promise.all([
        db.select().from(companySettings).limit(1),
        actor.role === 'salesman'
          ? db
              .select()
              .from(customers)
              .where(eq(customers.assignedSalesmanId, actor.id))
              .orderBy(asc(customers.id))
          : db.select().from(customers).orderBy(asc(customers.id)),
        db.select().from(suppliers).orderBy(asc(suppliers.id)),
        getAllStockSnapshots(),
        db.select().from(recipes).orderBy(asc(recipes.id)),
        db.select().from(recipeIngredients),
        db
          .select({
            id: items.id,
            name: items.name,
            displayUnit: items.displayUnit,
            unitScaleToBase: items.unitScaleToBase,
          })
          .from(items),
        db.select().from(priceListItems),
        db.select().from(priceLists),
        getProductsCatalog({ activeOnly: actor.role === 'salesman' }),
      ]);

      const settings = settingsRows[0] ?? null;
      const itemMap = new Map(allItems.map((it) => [it.id, it]));
      const ingList = rawIngList
        .map((ri) => {
          const it = itemMap.get(ri.itemId);
          if (!it) return null;
          return {
            id: ri.id,
            recipeId: ri.recipeId,
            itemId: ri.itemId,
            itemName: it.name,
            displayUnit: it.displayUnit,
            unitScaleToBase: it.unitScaleToBase,
            qtyMilliPerBatch: ri.qtyMilliPerBatch,
            unitLabel: ri.unitLabel,
            notes: ri.notes,
          };
        })
        .filter((i): i is NonNullable<typeof i> => i !== null);

      return res.json({
        settings,
        customers: custQuery,
        suppliers: supList,
        items: snapshots,
        products,
        recipes: recipeList.map((r) => ({
          ...r,
          ingredients: ingList.filter((i) => i.recipeId === r.id),
        })),
        priceLists: pLists,
        priceListItems: plItems,
      });
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Bootstrap failed.' });
    }
  });

  // Timeline for orders, invoices, runs
  app.get('/api/timeline/:entityType/:entityId', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const entityType = String(req.params.entityType);
      const entityId = Number(req.params.entityId);
      const logs = await getEntityTimeline(entityType, entityId);
      return res.json(logs);
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Timeline failed.' });
    }
  });

  // ==================== ORDERS & BILLING ====================
  app.get('/api/orders', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      if (!['salesman', 'admin', 'owner', 'accountant'].includes(req.authUser!.role)) {
        return res.status(403).json({ error: 'Access denied.' });
      }
      const list = await getOrdersList(req.authUser!);
      return res.json(list);
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load orders.' });
    }
  });

  app.post('/api/orders', requireRole('salesman', 'admin'), async (req: AuthRequest, res: Response) => {
    try {
      const result = await createOrder(req.authUser!, req.body);
      return res.status(result.duplicate ? 200 : 201).json(result);
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Order creation failed.' });
    }
  });

  app.patch('/api/orders/:id', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const updated = await editOrderByAdmin(req.authUser!, Number(req.params.id), req.body);
      return res.json(updated);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Order edit failed.';
      return res.status(msg.startsWith('CONFLICT') ? 409 : 400).json({ error: msg });
    }
  });

  app.post('/api/orders/:id/approve', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const result = await approveOrder(req.authUser!, Number(req.params.id), req.body);
      return res.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Approval failed.';
      const code = msg.startsWith('CONFLICT') ? 409 : 400;
      return res.status(code).json({ error: msg });
    }
  });

  app.post('/api/orders/:id/hold', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const updated = await holdOrder(
        req.authUser!,
        Number(req.params.id),
        String(req.body?.reason ?? ''),
        Number(req.body?.expectedVersion ?? 1)
      );
      return res.json(updated);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Hold failed.';
      return res.status(msg.startsWith('CONFLICT') ? 409 : 400).json({ error: msg });
    }
  });

  app.post('/api/orders/:id/reject', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const updated = await rejectOrder(
        req.authUser!,
        Number(req.params.id),
        String(req.body?.reason ?? ''),
        Number(req.body?.expectedVersion ?? 1)
      );
      return res.json(updated);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Rejection failed.';
      return res.status(msg.startsWith('CONFLICT') ? 409 : 400).json({ error: msg });
    }
  });

  app.get('/api/invoices', requireRole('admin', 'accountant', 'owner', 'salesman'), async (req: AuthRequest, res: Response) => {
    try {
      const all = await getInvoicesList();
      if (req.authUser!.role === 'salesman') {
        const myOrders = await db
          .select({ id: orders.id })
          .from(orders)
          .where(eq(orders.salesmanId, req.authUser!.id));
        const set = new Set(myOrders.map((o) => o.id));
        return res.json(all.filter((i) => set.has(i.orderId)));
      }
      return res.json(all);
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load invoices.' });
    }
  });

  app.post('/api/orders/:id/invoice', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const inv = await createGstInvoice(
        req.authUser!,
        Number(req.params.id),
        Number(req.body?.expectedVersion ?? 1)
      );
      return res.status(201).json(inv);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Invoice creation failed.';
      return res.status(msg.startsWith('CONFLICT') ? 409 : 400).json({ error: msg });
    }
  });

  app.post('/api/invoices/:id/dispatch', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const disp = await recordDispatch(req.authUser!, Number(req.params.id), req.body);
      return res.status(201).json(disp);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Dispatch failed.';
      return res.status(msg.startsWith('CONFLICT') ? 409 : 400).json({ error: msg });
    }
  });

  app.post('/api/invoices/:id/cancel', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const cn = await cancelInvoiceWithCreditNote(
        req.authUser!,
        Number(req.params.id),
        String(req.body?.reason ?? ''),
        Number(req.body?.expectedVersion ?? 1)
      );
      return res.status(201).json(cn);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Invoice cancellation failed.';
      return res.status(msg.startsWith('CONFLICT') ? 409 : 400).json({ error: msg });
    }
  });

  app.post('/api/payments', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const pay = await recordPayment(req.authUser!, req.body);
      return res.status(201).json(pay);
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Payment failed.' });
    }
  });

  app.post('/api/payments/:id/reverse', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const rev = await reversePayment(req.authUser!, Number(req.params.id), String(req.body?.reason ?? ''));
      return res.json(rev);
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Reversal failed.' });
    }
  });

  // ==================== PURCHASES & INVENTORY ====================
  app.get('/api/purchases', requireRole('admin', 'production', 'accountant', 'owner'), async (_req, res) => {
    try {
      return res.json(await getPurchasesList());
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load purchases.' });
    }
  });

  app.post('/api/purchases', requireRole('admin', 'production'), async (req: AuthRequest, res: Response) => {
    try {
      const pur = await recordPurchase(req.authUser!, req.body);
      return res.status(201).json(pur);
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Purchase failed.' });
    }
  });

  app.get('/api/inventory', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const category = req.query.category ? String(req.query.category) : undefined;
      const itemId = req.query.itemId ? Number(req.query.itemId) : undefined;
      const snapshots = await getAllStockSnapshots(category);
      const ledger = await getStockLedgerList({ category, itemId });
      return res.json({ snapshots, ledger });
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Inventory query failed.' });
    }
  });

  app.post('/api/inventory/adjust', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const { itemId, direction, qty, reason } = req.body ?? {};
      if (!reason || !String(reason).trim()) {
        return res.status(400).json({ error: 'Adjustment reason is required.' });
      }
      const result = await db.transaction(async (tx) => {
        const [it] = await tx.select().from(items).where(eq(items.id, Number(itemId))).limit(1);
        if (!it) throw new Error('Item not found.');
        const qtyMilli = displayQtyToMilli(String(qty), it.unitScaleToBase);
        if (qtyMilli <= 0) throw new Error('Adjustment quantity must be positive.');
        const ref = `ADJ-${Date.now()}`;
        if (direction === 'in') {
          await postStockInward(tx, {
            itemId: it.id,
            qtyInMilli: qtyMilli,
            unitCostPaisaPerDisplay: it.standardRatePaisa,
            totalValuePaisa: computeLineCostFromMilli(qtyMilli, it.unitScaleToBase, it.standardRatePaisa),
            movementType: 'adjustment',
            sourceType: 'adjustment',
            sourceId: 0,
            sourceRef: ref,
            notes: String(reason).trim(),
            createdById: req.authUser!.id,
          });
        } else {
          await postStockOutward(tx, {
            itemId: it.id,
            qtyOutMilli: qtyMilli,
            movementType: 'adjustment',
            sourceType: 'adjustment',
            sourceId: 0,
            sourceRef: ref,
            notes: String(reason).trim(),
            createdById: req.authUser!.id,
          });
        }
        await recordAudit(tx, {
          entityType: 'inventory',
          entityId: it.id,
          entityRef: it.sku,
          action: 'stock_adjusted',
          actorId: req.authUser!.id,
          actorName: req.authUser!.fullName,
          actorRole: req.authUser!.role,
          afterJson: { direction, qty, reason: String(reason).trim() },
          note: `Stock adjustment (${direction === 'in' ? '+' : '-'}${qty} ${it.displayUnit}): ${reason}`,
        });
        return { ok: true, ref };
      });
      return res.json(result);
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Adjustment failed.' });
    }
  });

  // ==================== PRODUCTION & BOM ====================
  app.get('/api/production/plan', requireRole('admin', 'production', 'owner'), async (_req, res) => {
    try {
      return res.json(await getProductionPlan());
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to compute production plan.' });
    }
  });

  app.get('/api/production/runs', requireRole('admin', 'production', 'accountant', 'owner'), async (_req, res) => {
    try {
      return res.json(await getProductionRunsList());
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load runs.' });
    }
  });

  app.post('/api/production/runs', requireRole('production'), async (req: AuthRequest, res: Response) => {
    try {
      const run = await startProductionRun(req.authUser!, req.body);
      return res.status(201).json(run);
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to start run.' });
    }
  });

  app.post('/api/production/runs/:id/material', requireRole('production'), async (req: AuthRequest, res: Response) => {
    try {
      const r = await adjustRunMaterial(req.authUser!, Number(req.params.id), req.body);
      return res.json(r);
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Material adjustment failed.' });
    }
  });

  app.post('/api/production/runs/:id/output', requireRole('production'), async (req: AuthRequest, res: Response) => {
    try {
      const run = await recordProductionOutput(req.authUser!, Number(req.params.id), req.body);
      return res.json(run);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Output failed.';
      return res.status(msg.startsWith('CONFLICT') ? 409 : 400).json({ error: msg });
    }
  });

  app.post('/api/production/runs/:id/overheads', requireRole('production', 'admin'), async (req: AuthRequest, res: Response) => {
    try {
      const run = await enterRunOverheads(req.authUser!, Number(req.params.id), req.body);
      return res.json(run);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Overheads failed.';
      return res.status(msg.startsWith('CONFLICT') ? 409 : 400).json({ error: msg });
    }
  });

  app.post('/api/production/runs/:id/variance-reason', requireRole('production'), async (req: AuthRequest, res: Response) => {
    try {
      const run = await recordVarianceReason(
        req.authUser!,
        Number(req.params.id),
        String(req.body?.reason ?? ''),
        req.body?.materialReasons
      );
      return res.json(run);
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save reason.' });
    }
  });

  app.post('/api/production/runs/:id/close', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const run = await closeProductionRun(
        req.authUser!,
        Number(req.params.id),
        Number(req.body?.expectedVersion ?? 1)
      );
      return res.json(run);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Close run failed.';
      return res.status(msg.startsWith('CONFLICT') ? 409 : 400).json({ error: msg });
    }
  });

  // ==================== REPORTS & AUDIT ====================
  app.get('/api/reports/sales', requireRole('admin', 'accountant', 'owner', 'salesman'), async (req: AuthRequest, res: Response) => {
    try {
      const fromDate = req.query.from ? String(req.query.from) : undefined;
      const toDate = req.query.to ? String(req.query.to) : undefined;
      const reqSalesmanId = req.query.salesmanId ? Number(req.query.salesmanId) : undefined;
      const salesmanId =
        req.authUser!.role === 'salesman'
          ? req.authUser!.id
          : Number.isFinite(reqSalesmanId) && (reqSalesmanId ?? 0) > 0
            ? reqSalesmanId
            : undefined;
      return res.json(await getSalesReport(fromDate, toDate, salesmanId));
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Sales report failed.' });
    }
  });

  app.get('/api/reports/gst', requireRole('admin', 'accountant', 'owner'), async (req: AuthRequest, res: Response) => {
    try {
      const fromDate = req.query.from ? String(req.query.from) : undefined;
      const toDate = req.query.to ? String(req.query.to) : undefined;
      return res.json(await getGstReport(fromDate, toDate));
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'GST report failed.' });
    }
  });

  app.get('/api/reports/purchases', requireRole('admin', 'accountant', 'owner'), async (req: AuthRequest, res: Response) => {
    try {
      const fromDate = req.query.from ? String(req.query.from) : undefined;
      const toDate = req.query.to ? String(req.query.to) : undefined;
      return res.json(await getPurchaseReport(fromDate, toDate));
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Purchase report failed.' });
    }
  });

  app.get('/api/reports/receivables', requireRole('admin', 'accountant', 'owner'), async (_req, res) => {
    try {
      return res.json(await getReceivablesReport());
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Receivables report failed.' });
    }
  });

  app.get('/api/reports/costing', requireRole('admin', 'accountant', 'owner'), async (_req, res) => {
    try {
      return res.json(await getCostingAndMargins());
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Costing report failed.' });
    }
  });

  app.get('/api/reports/tally-xml', requireRole('admin', 'accountant', 'owner'), async (_req, res) => {
    try {
      const invs = await getInvoicesList();
      const vouchers = invs
        .filter((i) => i.status === 'posted')
        .map(
          (i) => `  <TALLYMESSAGE>
    <VOUCHER VCHTYPE="Sales" ACTION="Create">
      <DATE>${new Date(i.issuedAt).toISOString().slice(0, 10).replace(/-/g, '')}</DATE>
      <VOUCHERNUMBER>${i.invoiceNo}</VOUCHERNUMBER>
      <PARTYLEDGERNAME>${i.customerName.replace(/&/g, '&amp;')}</PARTYLEDGERNAME>
      <AMOUNT>${(i.totalAmountPaisa / 100).toFixed(2)}</AMOUNT>
      <TAXABLEVALUE>${(i.taxableValuePaisa / 100).toFixed(2)}</TAXABLEVALUE>
      <CGST>${(i.cgstPaisa / 100).toFixed(2)}</CGST>
      <SGST>${(i.sgstPaisa / 100).toFixed(2)}</SGST>
      <IGST>${(i.igstPaisa / 100).toFixed(2)}</IGST>
    </VOUCHER>
  </TALLYMESSAGE>`
        )
        .join('\n');
      const xml = `<ENVELOPE>\n <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>\n <BODY>\n  <IMPORTDATA><REQUESTDATA>\n${vouchers}\n  </REQUESTDATA></IMPORTDATA>\n </BODY>\n</ENVELOPE>`;
      res.setHeader('Content-Type', 'application/xml');
      res.setHeader('Content-Disposition', 'attachment; filename="tally-sales-vouchers.xml"');
      return res.send(xml);
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Tally export failed.' });
    }
  });

  app.get('/api/audit/checks', requireRole('accountant', 'admin', 'owner'), async (_req, res) => {
    try {
      return res.json(await runAuditChecks());
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Audit check failed.' });
    }
  });

  app.get('/api/audit/logs', requireRole('accountant', 'admin', 'owner'), async (_req, res) => {
    try {
      return res.json(await getRecentAuditLogs(300));
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Audit log fetch failed.' });
    }
  });

  // ==================== MASTERS & SETTINGS (ADMIN ONLY) ====================
  app.post('/api/masters/customers', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const { code, name, customerType, gstin, stateName, stateCode, address, phone, assignedSalesmanId } = req.body ?? {};
      const [cust] = await db
        .insert(customers)
        .values({
          code: String(code).trim(),
          name: String(name).trim(),
          customerType: customerType === 'distributor' ? 'distributor' : 'retailer',
          gstin: String(gstin || '').trim(),
          stateName: String(stateName).trim(),
          stateCode: String(stateCode).trim(),
          address: String(address || '').trim(),
          phone: String(phone || '').trim(),
          assignedSalesmanId: assignedSalesmanId ? Number(assignedSalesmanId) : null,
          creditLimitPaisa: 5000000,
          isActive: true,
          createdAt: new Date(),
        })
        .returning();

      await recordAudit(db, {
        entityType: 'master',
        entityId: cust.id,
        entityRef: cust.code,
        action: 'customer_created',
        actorId: req.authUser!.id,
        actorName: req.authUser!.fullName,
        actorRole: req.authUser!.role,
        note: `Added customer ${cust.name}`,
      });
      return res.status(201).json(cust);
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add customer.' });
    }
  });

  app.post('/api/masters/suppliers', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const { code, name, gstin, stateName, stateCode, address, phone } = req.body ?? {};
      const [sup] = await db
        .insert(suppliers)
        .values({
          code: String(code).trim(),
          name: String(name).trim(),
          gstin: String(gstin || '').trim(),
          stateName: String(stateName).trim(),
          stateCode: String(stateCode).trim(),
          address: String(address || '').trim(),
          phone: String(phone || '').trim(),
          isActive: true,
          createdAt: new Date(),
        })
        .returning();
      return res.status(201).json(sup);
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add supplier.' });
    }
  });

  // Dynamic Product Management (finished goods catalog + pricing + BOM linkage)
  app.get('/api/products', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const actor = req.authUser!;
      const activeOnly = actor.role === 'salesman' || req.query.activeOnly === 'true';
      const catalog = await getProductsCatalog({ activeOnly });
      return res.json(catalog);
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch products.' });
    }
  });

  app.post('/api/products', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const {
        sku,
        name,
        productCategory,
        packWeightGrams,
        standardRateRupees,
        gstRateBps,
        packetsPerCarton,
        hsnCode,
        reorderLevel,
        recipeId,
        newBom,
        pouchItemId,
        cartonItemId,
        isActive,
      } = req.body ?? {};

      const cleanName = String(name ?? '').trim();
      const cleanCategory = String(productCategory ?? 'Snacks').trim() || 'Snacks';
      const weightG = Number(packWeightGrams);
      const pktsPerCarton = Number(packetsPerCarton);
      const gstBps = Number(gstRateBps ?? 500);
      const ratePaisa = rupeesInputToPaisa(String(standardRateRupees ?? '0'));
      const reorderMilli = displayQtyToMilli(String(reorderLevel ?? '0'), 1);

      if (!cleanName) return res.status(400).json({ error: 'Product name is required.' });
      if (!Number.isInteger(weightG) || weightG <= 0) {
        return res.status(400).json({ error: 'Pack size (grams) must be a positive integer.' });
      }
      if (!Number.isInteger(pktsPerCarton) || pktsPerCarton <= 0) {
        return res.status(400).json({ error: 'Units per carton must be a positive integer.' });
      }
      if (ratePaisa <= 0) {
        return res.status(400).json({ error: 'Selling price must be greater than zero.' });
      }
      if (!Number.isInteger(gstBps) || gstBps < 0 || gstBps > 2800) {
        return res.status(400).json({ error: 'GST rate (bps) must be between 0 and 2800.' });
      }

      const slugPart =
        cleanName
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 8) || 'PROD';
      const generatedSku = `FG-${slugPart}-${weightG}G-${Date.now().toString().slice(-4)}`;
      const cleanSku = String(sku ?? '').trim() || generatedSku;

      const createdId = await db.transaction(async (tx) => {
        let resolvedRecipeId: number | null = recipeId ? Number(recipeId) : null;

        if (newBom && typeof newBom === 'object' && String(newBom.name ?? '').trim()) {
          const batchGrams = Number(newBom.expectedBatchWeightGrams || 40000);
          if (!Number.isInteger(batchGrams) || batchGrams <= 0) {
            throw new Error('BOM expected batch weight (grams) must be positive.');
          }
          const bomSlug = String(newBom.name)
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 10);
          const bomCode =
            String(newBom.code ?? '').trim() || `BOM-${bomSlug}-${Date.now().toString().slice(-3)}`;

          const [rec] = await tx
            .insert(recipes)
            .values({
              code: bomCode,
              name: String(newBom.name).trim(),
              productFamily: cleanCategory,
              expectedBatchWeightGrams: batchGrams,
              notes: String(newBom.notes ?? '').trim(),
              isActive: true,
              createdAt: new Date(),
            })
            .returning();

          const bomIngs = Array.isArray(newBom.ingredients) ? newBom.ingredients : [];
          for (const ing of bomIngs) {
            const rawId = Number(ing.itemId);
            if (!rawId) continue;
            const [rawItem] = await tx.select().from(items).where(eq(items.id, rawId)).limit(1);
            if (!rawItem) throw new Error(`Ingredient item #${rawId} not found.`);
            const qtyMilli = displayQtyToMilli(String(ing.qty ?? '0'), rawItem.unitScaleToBase);
            if (qtyMilli <= 0) continue;
            await tx.insert(recipeIngredients).values({
              recipeId: rec.id,
              itemId: rawItem.id,
              qtyMilliPerBatch: qtyMilli,
              unitLabel: rawItem.displayUnit,
              notes: String(ing.notes ?? ''),
            });
          }
          resolvedRecipeId = rec.id;
        }

        const [it] = await tx
          .insert(items)
          .values({
            sku: cleanSku,
            name: cleanName,
            category: 'finished_good',
            productCategory: cleanCategory,
            baseUnit: 'piece',
            displayUnit: 'packet',
            unitScaleToBase: 1,
            hsnCode: String(hsnCode ?? '21069099').trim() || '21069099',
            gstRateBps: gstBps,
            reorderLevelMilli: Math.max(0, reorderMilli),
            standardRatePaisa: ratePaisa,
            packWeightGrams: weightG,
            packetsPerCarton: pktsPerCarton,
            recipeId: resolvedRecipeId,
            pouchItemId: pouchItemId ? Number(pouchItemId) : null,
            cartonItemId: cartonItemId ? Number(cartonItemId) : null,
            openingCostPaisa: 0,
            isBenchmarkItem: false,
            isActive: isActive !== false,
            createdAt: new Date(),
          })
          .returning();

        const [defList] = await tx
          .select()
          .from(priceLists)
          .where(and(eq(priceLists.isDefault, true), eq(priceLists.isActive, true)))
          .limit(1);
        if (defList) {
          await tx.insert(priceListItems).values({
            priceListId: defList.id,
            itemId: it.id,
            customerId: null,
            pricePaisaPerPacket: ratePaisa,
            minQtyPackets: 1,
          });
        }

        await recordAudit(tx, {
          entityType: 'product',
          entityId: it.id,
          entityRef: it.sku,
          action: 'product_created',
          actorId: req.authUser!.id,
          actorName: req.authUser!.fullName,
          actorRole: req.authUser!.role,
          note: `Added product ${it.name} (${cleanCategory}, ${weightG}g, ₹${(ratePaisa / 100).toFixed(2)}/pkt)`,
        });

        return it.id;
      });

      const catalog = await getProductsCatalog({ activeOnly: false });
      const created = catalog.find((p) => p.itemId === createdId);
      return res.status(201).json(created);
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add product.' });
    }
  });

  app.patch('/api/products/:id', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const productId = Number(req.params.id);
      if (!Number.isInteger(productId) || productId <= 0) {
        return res.status(400).json({ error: 'Invalid product ID.' });
      }

      const [existing] = await db.select().from(items).where(eq(items.id, productId)).limit(1);
      if (!existing || existing.category !== 'finished_good') {
        return res.status(404).json({ error: 'Finished product not found.' });
      }

      const body = req.body ?? {};
      const nextName = body.name !== undefined ? String(body.name).trim() : existing.name;
      const nextSku = body.sku !== undefined ? String(body.sku).trim() : existing.sku;
      const nextCat =
        body.productCategory !== undefined ? String(body.productCategory).trim() : existing.productCategory;
      const nextWeightG =
        body.packWeightGrams !== undefined ? Number(body.packWeightGrams) : existing.packWeightGrams;
      const nextPktsCtn =
        body.packetsPerCarton !== undefined ? Number(body.packetsPerCarton) : existing.packetsPerCarton;
      const nextGstBps = body.gstRateBps !== undefined ? Number(body.gstRateBps) : existing.gstRateBps;
      const nextHsn = body.hsnCode !== undefined ? String(body.hsnCode).trim() : existing.hsnCode;
      const nextRatePaisa =
        body.standardRateRupees !== undefined
          ? rupeesInputToPaisa(String(body.standardRateRupees))
          : existing.standardRatePaisa;
      const nextReorderMilli =
        body.reorderLevel !== undefined
          ? displayQtyToMilli(String(body.reorderLevel), existing.unitScaleToBase)
          : existing.reorderLevelMilli;
      const nextRecipeId =
        body.recipeId !== undefined ? (body.recipeId ? Number(body.recipeId) : null) : existing.recipeId;
      const nextPouchId =
        body.pouchItemId !== undefined
          ? body.pouchItemId
            ? Number(body.pouchItemId)
            : null
          : existing.pouchItemId;
      const nextCartonId =
        body.cartonItemId !== undefined
          ? body.cartonItemId
            ? Number(body.cartonItemId)
            : null
          : existing.cartonItemId;
      const nextActive = body.isActive !== undefined ? Boolean(body.isActive) : existing.isActive;

      if (!nextName || !nextSku || !nextCat) {
        return res.status(400).json({ error: 'Name, SKU, and category are required.' });
      }
      if (!nextWeightG || !Number.isInteger(nextWeightG) || nextWeightG <= 0) {
        return res.status(400).json({ error: 'Pack size (grams) must be positive.' });
      }
      if (!nextPktsCtn || !Number.isInteger(nextPktsCtn) || nextPktsCtn <= 0) {
        return res.status(400).json({ error: 'Units per carton must be positive.' });
      }
      if (nextRatePaisa <= 0) {
        return res.status(400).json({ error: 'Selling price must be greater than zero.' });
      }
      if (!Number.isInteger(nextGstBps) || nextGstBps < 0 || nextGstBps > 2800) {
        return res.status(400).json({ error: 'Invalid GST rate.' });
      }

      await db.transaction(async (tx) => {
        await tx
          .update(items)
          .set({
            name: nextName,
            sku: nextSku,
            productCategory: nextCat,
            packWeightGrams: nextWeightG,
            packetsPerCarton: nextPktsCtn,
            gstRateBps: nextGstBps,
            hsnCode: nextHsn || existing.hsnCode,
            standardRatePaisa: nextRatePaisa,
            reorderLevelMilli: Math.max(0, nextReorderMilli),
            recipeId: nextRecipeId,
            pouchItemId: nextPouchId,
            cartonItemId: nextCartonId,
            isActive: nextActive,
          })
          .where(eq(items.id, productId));

        if (body.standardRateRupees !== undefined) {
          const [defList] = await tx
            .select()
            .from(priceLists)
            .where(and(eq(priceLists.isDefault, true), eq(priceLists.isActive, true)))
            .limit(1);
          if (defList) {
            const [existingPli] = await tx
              .select()
              .from(priceListItems)
              .where(
                and(
                  eq(priceListItems.priceListId, defList.id),
                  eq(priceListItems.itemId, productId),
                  isNull(priceListItems.customerId)
                )
              )
              .limit(1);
            if (existingPli) {
              await tx
                .update(priceListItems)
                .set({ pricePaisaPerPacket: nextRatePaisa })
                .where(eq(priceListItems.id, existingPli.id));
            } else {
              await tx.insert(priceListItems).values({
                priceListId: defList.id,
                itemId: productId,
                customerId: null,
                pricePaisaPerPacket: nextRatePaisa,
                minQtyPackets: 1,
              });
            }
          }
        }

        await recordAudit(tx, {
          entityType: 'product',
          entityId: productId,
          entityRef: nextSku,
          action: 'product_updated',
          actorId: req.authUser!.id,
          actorName: req.authUser!.fullName,
          actorRole: req.authUser!.role,
          note: `Updated product ${nextName} (Price ₹${(nextRatePaisa / 100).toFixed(2)}, GST ${(nextGstBps / 100).toFixed(1)}%, Active=${nextActive})`,
        });
      });

      const catalog = await getProductsCatalog({ activeOnly: false });
      return res.json(catalog.find((p) => p.itemId === productId));
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update product.' });
    }
  });

  app.patch('/api/products/:id/status', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const productId = Number(req.params.id);
      const { isActive } = req.body ?? {};
      if (typeof isActive !== 'boolean') {
        return res.status(400).json({ error: 'isActive boolean is required.' });
      }
      const [existing] = await db.select().from(items).where(eq(items.id, productId)).limit(1);
      if (!existing || existing.category !== 'finished_good') {
        return res.status(404).json({ error: 'Product not found.' });
      }

      await db.update(items).set({ isActive }).where(eq(items.id, productId));
      await recordAudit(db, {
        entityType: 'product',
        entityId: productId,
        entityRef: existing.sku,
        action: isActive ? 'product_activated' : 'product_deactivated',
        actorId: req.authUser!.id,
        actorName: req.authUser!.fullName,
        actorRole: req.authUser!.role,
        note: `${isActive ? 'Activated' : 'Deactivated'} product ${existing.name}`,
      });

      const catalog = await getProductsCatalog({ activeOnly: false });
      return res.json(catalog.find((p) => p.itemId === productId));
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Status update failed.' });
    }
  });

  app.post('/api/recipes', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const { code, name, productFamily, expectedBatchWeightGrams, notes, ingredients } = req.body ?? {};
      const cleanName = String(name ?? '').trim();
      const batchGrams = Number(expectedBatchWeightGrams);
      if (!cleanName) return res.status(400).json({ error: 'Recipe / BOM name is required.' });
      if (!Number.isInteger(batchGrams) || batchGrams <= 0) {
        return res.status(400).json({ error: 'Expected batch weight (grams) must be positive.' });
      }

      const bomCode =
        String(code ?? '').trim() ||
        `BOM-${cleanName
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 10)}-${Date.now().toString().slice(-3)}`;

      const created = await db.transaction(async (tx) => {
        const [rec] = await tx
          .insert(recipes)
          .values({
            code: bomCode,
            name: cleanName,
            productFamily: String(productFamily ?? cleanName).trim(),
            expectedBatchWeightGrams: batchGrams,
            notes: String(notes ?? '').trim(),
            isActive: true,
            createdAt: new Date(),
          })
          .returning();

        const ingInputs = Array.isArray(ingredients) ? ingredients : [];
        const insertedIngs = [];
        for (const ing of ingInputs) {
          const itemId = Number(ing.itemId);
          if (!itemId) continue;
          const [rawItem] = await tx.select().from(items).where(eq(items.id, itemId)).limit(1);
          if (!rawItem) throw new Error(`Ingredient item #${itemId} not found.`);
          const qtyMilli = displayQtyToMilli(String(ing.qty ?? '0'), rawItem.unitScaleToBase);
          if (qtyMilli <= 0) continue;
          const [row] = await tx
            .insert(recipeIngredients)
            .values({
              recipeId: rec.id,
              itemId: rawItem.id,
              qtyMilliPerBatch: qtyMilli,
              unitLabel: rawItem.displayUnit,
              notes: String(ing.notes ?? ''),
            })
            .returning();
          insertedIngs.push(row);
        }

        await recordAudit(tx, {
          entityType: 'recipe',
          entityId: rec.id,
          entityRef: rec.code,
          action: 'recipe_created',
          actorId: req.authUser!.id,
          actorName: req.authUser!.fullName,
          actorRole: req.authUser!.role,
          note: `Created BOM ${rec.code} (${rec.name}) with ${insertedIngs.length} ingredient(s)`,
        });

        return { ...rec, ingredients: insertedIngs };
      });

      return res.status(201).json(created);
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create BOM.' });
    }
  });

  app.post('/api/masters/items', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const {
        sku,
        name,
        category,
        productCategory,
        baseUnit,
        displayUnit,
        unitScaleToBase,
        hsnCode,
        gstRateBps,
        reorderLevel,
        standardRateRupees,
        packWeightGrams,
        packetsPerCarton,
        recipeId,
        pouchItemId,
        cartonItemId,
        isActive,
      } = req.body ?? {};

      const scale = Number(unitScaleToBase || 1);
      const ratePaisa = rupeesInputToPaisa(standardRateRupees || '0');
      const reorderMilli = displayQtyToMilli(reorderLevel || '0', scale);

      const [it] = await db
        .insert(items)
        .values({
          sku: String(sku).trim(),
          name: String(name).trim(),
          category: String(category),
          productCategory: String(
            productCategory || (category === 'finished_good' ? 'Snacks' : category === 'packaging' ? 'Packaging' : 'Raw Material')
          ).trim(),
          baseUnit: String(baseUnit),
          displayUnit: String(displayUnit),
          unitScaleToBase: scale,
          hsnCode: String(hsnCode || '21069099'),
          gstRateBps: Number(gstRateBps ?? 500),
          reorderLevelMilli: reorderMilli,
          standardRatePaisa: ratePaisa,
          packWeightGrams: packWeightGrams ? Number(packWeightGrams) : null,
          packetsPerCarton: packetsPerCarton ? Number(packetsPerCarton) : null,
          recipeId: recipeId ? Number(recipeId) : null,
          pouchItemId: pouchItemId ? Number(pouchItemId) : null,
          cartonItemId: cartonItemId ? Number(cartonItemId) : null,
          openingCostPaisa: 0,
          isBenchmarkItem: false,
          isActive: isActive !== false,
          createdAt: new Date(),
        })
        .returning();

      if (it.category === 'finished_good' && ratePaisa > 0) {
        const [defList] = await db
          .select()
          .from(priceLists)
          .where(eq(priceLists.isDefault, true))
          .limit(1);
        if (defList) {
          await db.insert(priceListItems).values({
            priceListId: defList.id,
            itemId: it.id,
            customerId: null,
            pricePaisaPerPacket: ratePaisa,
            minQtyPackets: 1,
          });
        }
      }

      await recordAudit(db, {
        entityType: 'master',
        entityId: it.id,
        entityRef: it.sku,
        action: 'item_created',
        actorId: req.authUser!.id,
        actorName: req.authUser!.fullName,
        actorRole: req.authUser!.role,
        note: `Created item ${it.name} (${it.category})`,
      });
      return res.status(201).json(it);
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create item.' });
    }
  });

  app.get('/api/users', requireRole('admin'), async (_req, res) => {
    try {
      const list = await db
        .select({
          id: users.id,
          username: users.username,
          email: users.email,
          fullName: users.fullName,
          role: users.role,
          phone: users.phone,
          assignedRegion: users.assignedRegion,
          isActive: users.isActive,
        })
        .from(users)
        .orderBy(asc(users.id));
      return res.json(list);
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load users.' });
    }
  });

  app.patch('/api/settings', requireRole('admin'), async (req: AuthRequest, res: Response) => {
    try {
      const { companyName, gstin, stateName, stateCode, address, phone, email, varianceToleranceBps } = req.body ?? {};
      const [existing] = await db.select().from(companySettings).limit(1);
      if (!existing) return res.status(404).json({ error: 'Settings not found.' });

      const [updated] = await db
        .update(companySettings)
        .set({
          companyName: companyName ?? existing.companyName,
          gstin: gstin ?? existing.gstin,
          stateName: stateName ?? existing.stateName,
          stateCode: stateCode ?? existing.stateCode,
          address: address ?? existing.address,
          phone: phone ?? existing.phone,
          email: email ?? existing.email,
          varianceToleranceBps:
            varianceToleranceBps !== undefined ? Number(varianceToleranceBps) : existing.varianceToleranceBps,
          updatedAt: new Date(),
        })
        .where(eq(companySettings.id, existing.id))
        .returning();

      if (!updated) return res.status(404).json({ error: 'Settings not found.' });

      await recordAudit(db, {
        entityType: 'settings',
        entityId: updated.id,
        entityRef: updated.gstin,
        action: 'settings_updated',
        actorId: req.authUser!.id,
        actorName: req.authUser!.fullName,
        actorRole: req.authUser!.role,
        note: 'Updated company GST & variance settings',
      });
      return res.json(updated);
    } catch (err: unknown) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Settings update failed.' });
    }
  });

  // Never fall through to SPA HTML for unmatched API routes
  app.all('/api/*', (_req, res) => {
    return res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}

async function ensureSeededWithRetry(maxAttempts = 3) {
  if (!isPostgresConfigured()) {
    console.warn('SQL_HOST/SQL_DB_NAME/SQL_USER not set; skipping automatic PostgreSQL seed until configured.');
    return;
  }
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await ensureSeeded(false);
      return;
    } catch (err) {
      console.warn(`Seed check attempt ${attempt}/${maxAttempts} deferred:`, err instanceof Error ? err.message : err);
      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(3000, attempt * 1000)));
      }
    }
  }
}

async function startServer() {
  const app = createApp();
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Order-to-Audit server running on http://0.0.0.0:${port}`);
    ensureSeededWithRetry().catch((err) => console.error('Background seed check failed:', err));
  });
}

const isEntrypoint = process.argv[1] && process.argv[1].endsWith('server.ts');
if (isEntrypoint) {
  startServer().catch((err) => {
    console.error('Server startup error:', err);
    process.exit(1);
  });
}
