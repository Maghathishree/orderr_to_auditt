import type { BootstrapData, OfflineOrderDraft } from '../types/app.ts';

const STORAGE_KEY = 'order_to_audit_offline_orders_v1';
const CATALOG_CACHE_PREFIX = 'order_to_audit_catalog_cache_v1_';

function readAllOfflineOrders(): OfflineOrderDraft[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAllOfflineOrders(items: OfflineOrderDraft[]) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export async function listOfflineOrders(salesmanUsername?: string): Promise<OfflineOrderDraft[]> {
  const all = readAllOfflineOrders();
  if (!salesmanUsername) return all;
  return all.filter((o) => o.salesmanUsername === salesmanUsername);
}

export async function queueOfflineOrder(draft: OfflineOrderDraft): Promise<OfflineOrderDraft> {
  const current = readAllOfflineOrders();
  if (current.some((o) => o.clientOrderId === draft.clientOrderId)) {
    return draft;
  }
  const newItem: OfflineOrderDraft = {
    ...draft,
    clientOrderId:
      draft.clientOrderId || `OFFLINE-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: draft.createdAt || new Date().toISOString(),
    status: draft.status || 'waiting',
    attempts: draft.attempts ?? 0,
    errorReason: draft.errorReason ?? '',
  };
  current.push(newItem);
  writeAllOfflineOrders(current);
  return newItem;
}

export async function removeOfflineOrder(clientOrderId: string): Promise<void> {
  const current = readAllOfflineOrders().filter((o) => o.clientOrderId !== clientOrderId);
  writeAllOfflineOrders(current);
}

export async function markOfflineOrderFailed(clientOrderId: string, errorReason: string): Promise<void> {
  const current = readAllOfflineOrders().map((o) =>
    o.clientOrderId === clientOrderId
      ? { ...o, status: 'failed' as const, errorReason, attempts: (o.attempts ?? 0) + 1 }
      : o
  );
  writeAllOfflineOrders(current);
}

export async function saveCatalogCache(username: string, catalog: BootstrapData): Promise<void> {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(
        `${CATALOG_CACHE_PREFIX}${username}`,
        JSON.stringify({ catalog, updatedAt: Date.now() })
      );
    }
  } catch {
    // Ignore storage errors
  }
}

export async function loadCatalogCache(username: string): Promise<BootstrapData | null> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(`${CATALOG_CACHE_PREFIX}${username}`);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return (data?.catalog as BootstrapData) ?? null;
  } catch {
    return null;
  }
}
