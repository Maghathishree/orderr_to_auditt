export function formatINR(paisa: number | null | undefined): string {
  const val = Number(paisa ?? 0);
  const neg = val < 0;
  const abs = Math.abs(Math.trunc(val));
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${neg ? '-' : ''}₹${rupees.toLocaleString('en-IN')}.${String(rem).padStart(2, '0')}`;
}

export function formatBps(bps: number | null | undefined): string {
  const val = Number(bps ?? 0);
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(val));
  const whole = Math.floor(abs / 100);
  const rem = abs % 100;
  return rem === 0 ? `${sign}${whole}%` : `${sign}${whole}.${String(rem).padStart(2, '0').replace(/0+$/, '')}%`;
}

export function formatGstRate(bps: number | null | undefined): string {
  const val = Number(bps ?? 0);
  const whole = Math.floor(val / 100);
  const rem = val % 100;
  return rem === 0 ? `${whole}%` : `${whole}.${String(rem).padStart(2, '0').replace(/0+$/, '')}%`;
}

export function formatDate(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function statusColorClass(status: string): string {
  switch (status) {
    case 'approved':
    case 'invoiced':
    case 'completed_pending_review':
      return 'text-amber-700 bg-amber-50 border-amber-200';
    case 'dispatched':
    case 'closed':
    case 'posted':
    case 'pass':
    case 'active':
      return 'text-emerald-700 bg-emerald-50 border-emerald-200';
    case 'rejected':
    case 'cancelled':
    case 'reversed':
    case 'fail':
    case 'failed':
      return 'text-rose-700 bg-rose-50 border-rose-200';
    case 'on_hold':
    case 'in_progress':
    case 'waiting':
      return 'text-sky-700 bg-sky-50 border-sky-200';
    case 'inactive':
    default:
      return 'text-slate-700 bg-slate-100 border-slate-200';
  }
}

export function humanizeStatus(status: string): string {
  return status
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function getRoleDisplayName(user: { role: string; username?: string }): string {
  switch (user.role) {
    case 'owner':
      return 'Owner';
    case 'admin':
      return 'Admin';
    case 'production':
      return 'Production';
    case 'accountant':
      return 'Auditor';
    case 'salesman':
      return user.username === 'salesman_b' ? 'Salesman2' : 'Salesman1';
    default:
      return humanizeStatus(user.role);
  }
}

export function getRoleBadge(role: string): string {
  switch (role) {
    case 'owner':
      return 'OWNER';
    case 'admin':
      return 'ADMIN';
    case 'production':
      return 'PRODUCTION';
    case 'accountant':
      return 'AUDITOR';
    case 'salesman':
      return 'SALESMAN';
    default:
      return role.toUpperCase();
  }
}
