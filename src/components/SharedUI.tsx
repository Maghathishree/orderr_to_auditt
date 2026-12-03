import React, { useEffect, useState } from 'react';
import { Clock, KeyRound, LogOut, Menu, User as UserIcon, X } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import { formatDateTime, getRoleBadge, getRoleDisplayName, humanizeStatus, statusColorClass } from '../lib/format.ts';
import type { UserProfile } from '../types/app.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

export const StatusLabel: React.FC<{ status: string }> = ({ status }) => (
  <span
    className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${statusColorClass(
      status
    )}`}
  >
    {humanizeStatus(status)}
  </span>
);

export const MetricCard: React.FC<{
  label: string;
  value: string | number;
  subtext?: string;
  tone?: 'default' | 'warn' | 'danger' | 'ok';
  onClick?: () => void;
}> = ({ label, value, subtext, tone = 'default', onClick }) => {
  const valueTone =
    tone === 'danger'
      ? 'text-rose-700'
      : tone === 'warn'
        ? 'text-amber-700'
        : tone === 'ok'
          ? 'text-emerald-700'
          : 'text-slate-900';

  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`text-left bg-white border border-slate-200 rounded-xl p-4 transition-colors ${
        onClick ? 'hover:border-slate-400 cursor-pointer' : ''
      }`}
    >
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={`mt-1.5 text-2xl font-bold font-mono-num tracking-tight ${valueTone}`}>{value}</div>
      {subtext && <div className="mt-1 text-xs text-slate-500 truncate">{subtext}</div>}
    </Tag>
  );
};

export const ProfileModal: React.FC<{
  user: UserProfile;
  onClose: () => void;
}> = ({ user, onClose }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setSaving(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setMessage({ type: 'ok', text: 'Password updated successfully.' });
      setCurrentPassword('');
      setNewPassword('');
    } catch (err: unknown) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Update failed.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-6 shadow-xl">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-slate-900">User Profile & Password</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
            aria-label="Close profile"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 text-sm space-y-1.5 mb-5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">{getRoleDisplayName(user)}</span>
            <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-semibold tracking-wider text-slate-700">
              {getRoleBadge(user.role)}
            </span>
          </div>
          <div className="text-xs text-slate-600">
            Username: <span className="font-mono-num text-slate-900">{user.username}</span> · Role:{' '}
            <span className="font-medium text-slate-900">{getRoleDisplayName(user)}</span>
          </div>
          <div className="text-xs text-slate-600">
            Email: {user.email} {user.assignedRegion ? `· ${user.assignedRegion}` : ''}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5" />
            <span>Change Password</span>
          </div>
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Current password"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            required
          />
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New password (min 6 characters)"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            required
            minLength={6}
          />
          {message && (
            <div
              className={`rounded-lg px-3 py-2 text-xs border ${
                message.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-rose-50 border-rose-200 text-rose-700'
              }`}
            >
              {message.text}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Update Password'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface AuditTimelineRow {
  id: number;
  action: string;
  actorName: string;
  actorRole: string;
  note: string;
  createdAt: string;
}

export const TimelineModal: React.FC<{
  entityType: string;
  entityId: number;
  title: string;
  onClose: () => void;
}> = ({ entityType, entityId, title, onClose }) => {
  const [rows, setRows] = useState<AuditTimelineRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<AuditTimelineRow[]>(`/api/timeline/${entityType}/${entityId}`)
      .then(setRows)
      .finally(() => setLoading(false));
  }, [entityType, entityId]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 p-6 shadow-xl max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-600" />
            <h3 className="text-base font-semibold text-slate-900">Timeline · {title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto flex-1 divide-y divide-slate-100">
          {loading ? (
            <div className="py-8 text-center text-xs text-slate-500">Loading timeline...</div>
          ) : rows.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">No timeline entries recorded yet.</div>
          ) : (
            rows.map((r) => (
              <div key={r.id} className="py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900">{humanizeStatus(r.action)}</span>
                  <span className="text-xs text-slate-500 font-mono-num">{formatDateTime(r.createdAt)}</span>
                </div>
                <div className="text-xs text-slate-600 mt-1">{r.note}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  By {getRoleDisplayName({ role: r.actorRole })} ({getRoleBadge(r.actorRole)})
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

export interface NavItem {
  id: string;
  label: string;
  badge?: number;
  icon: React.ReactNode;
}

export const DesktopSidebarShell: React.FC<{
  user: UserProfile;
  roleTitle: string;
  navItems: NavItem[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  onLogout: () => void;
  children: React.ReactNode;
}> = ({ user, roleTitle, navItems, activeTab, onSelectTab, onLogout, children }) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [showProfile, setShowProfile] = useState(false);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 w-64">
      <div className="px-5 py-4 border-b border-slate-200">
        <div className="text-base font-bold text-slate-900 tracking-tight">Order-to-Audit</div>
        <div className="text-xs text-slate-500 mt-0.5">{roleTitle}</div>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                setMobileOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0 truncate">
                <span className="shrink-0">{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </span>
              {item.badge !== undefined && item.badge > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[11px] font-mono-num font-semibold shrink-0 ${
                    active ? 'bg-teal-500 text-white' : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
      <div className="p-3 border-t border-slate-200 space-y-2">
        <button
          type="button"
          onClick={() => setShowProfile(true)}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left hover:bg-slate-100 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <UserIcon className="w-4 h-4 text-slate-500 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 truncate">{getRoleDisplayName(user)}</div>
              <div className="text-[11px] text-slate-500 truncate">Profile & Password</div>
            </div>
          </div>
          <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-semibold tracking-wider text-slate-700 shrink-0">
            {getRoleBadge(user.role)}
          </span>
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block shrink-0 sticky top-0 h-screen">{sidebarContent}</aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-semibold text-slate-900 truncate">
              {navItems.find((n) => n.id === activeTab)?.label ?? 'Dashboard'}
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton compact />
            <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-600">
              <span className="font-medium text-slate-800">{getRoleDisplayName(user)}</span>
              <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-semibold tracking-wider text-slate-700">
                {getRoleBadge(user.role)}
              </span>
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>

      {showProfile && <ProfileModal user={user} onClose={() => setShowProfile(false)} />}
    </div>
  );
};
