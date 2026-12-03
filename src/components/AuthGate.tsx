import React, { useEffect, useState } from 'react';
import { Lock, LogIn, User as UserIcon } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api.ts';
import { getRoleDisplayName } from '../lib/format.ts';
import type { UserProfile } from '../types/app.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface DemoAccount {
  username: string;
  fullName: string;
  role: string;
  assignedRegion: string;
}

interface AuthGateProps {
  onAuthenticated: (user: UserProfile) => void;
}

const ROLE_LABELS: Record<string, string> = {
  salesman: 'Salesman (Mobile)',
  admin: 'Admin',
  production: 'Production',
  accountant: 'Auditor (Read-Only)',
  owner: 'Owner (View-Only)',
};

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated }) => {
  const [username, setUsername] = useState('salesman_a');
  const [password, setPassword] = useState('demo1234');
  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    apiRequest<DemoAccount[]>('/api/auth/demo-accounts')
      .then(setDemoAccounts)
      .catch(() => {
        // Ignore if offline on initial screen
      });
  }, []);

  const handleStaffLogin = async (e?: React.FormEvent, overrideUsername?: string) => {
    if (e) e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const targetUser = overrideUsername ?? username;
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: { username: targetUser, password },
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center px-4 py-8 sm:px-6 lg:px-8">
      <div className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          <div className="flex items-center justify-between gap-4 mb-6">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">Order-to-Audit</h1>
              <p className="text-xs text-slate-500 mt-1">Kaveri Heritage Foods · Tiruchirappalli</p>
            </div>
            <PWAInstallButton compact />
          </div>

          <form onSubmit={(e) => handleStaffLogin(e)} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="login-username">
                Username
              </label>
              <div className="relative">
                <UserIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="login-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                  placeholder="salesman_a"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="login-password">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="login-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                  placeholder="••••••••"
                  required
                />
              </div>
            </div>

            {error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700" role="alert">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>{loading ? 'Signing in...' : 'Sign In'}</span>
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Factory Role Logins</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                All demo staff logins use password <span className="font-mono-num font-medium text-slate-800">demo1234</span>. Click a role to sign in directly.
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
            {demoAccounts.map((acc) => (
              <div
                key={acc.username}
                className="flex items-center justify-between gap-4 px-4 py-3 bg-white hover:bg-slate-50 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 truncate">
                    {getRoleDisplayName({ role: acc.role, username: acc.username })}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
                    <span className="font-mono-num text-slate-700">{acc.username}</span>
                    <span aria-hidden="true">·</span>
                    <span>{ROLE_LABELS[acc.role] ?? acc.role}</span>
                    <span aria-hidden="true">·</span>
                    <span>{acc.assignedRegion}</span>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setUsername(acc.username);
                    setPassword('demo1234');
                    handleStaffLogin(undefined, acc.username);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-900 hover:text-white hover:border-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Open Role
                </button>
              </div>
            ))}
          </div>

          <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs text-slate-600 pt-4 border-t border-slate-100">
            <div>
              <div className="font-semibold text-slate-900">Append-Only Ledger</div>
              <p className="mt-1 leading-relaxed">Stock balances derive from ledger movements with negative-stock blocking.</p>
            </div>
            <div>
              <div className="font-semibold text-slate-900">Integer Paisa Math</div>
              <p className="mt-1 leading-relaxed">All money and GST values calculate in integer paisa without float drift.</p>
            </div>
            <div>
              <div className="font-semibold text-slate-900">Offline Field Sync</div>
              <p className="mt-1 leading-relaxed">Salesmen queue orders offline in IndexedDB with duplicate-safe retries.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
