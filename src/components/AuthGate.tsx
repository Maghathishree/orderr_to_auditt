import React, { useEffect, useState } from 'react';
import {
  BookOpenCheck,
  Calculator,
  Eye,
  EyeOff,
  Factory,
  FileSpreadsheet,
  Lock,
  LogIn,
  MapPin,
  ShieldCheck,
  ShoppingBag,
  TrendingUp,
  User as UserIcon,
  WifiOff,
} from 'lucide-react';
import kaveriFactoryHero from '../assets/images/kaveri_snacks_factory_1796475583373.jpg';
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
  salesman: 'Field Sales',
  admin: 'Orders & Billing',
  production: 'Manufacturing',
  accountant: 'Audit & Ledger (Read-Only)',
  owner: 'Executive View (View-Only)',
};

function getRoleMeta(acc: DemoAccount) {
  if (acc.username === 'salesman_a') {
    return {
      icon: ShoppingBag,
      description: 'Field Sales · Tamil Nadu',
    };
  }
  if (acc.username === 'salesman_b') {
    return {
      icon: MapPin,
      description: 'Field Sales · Karnataka',
    };
  }
  if (acc.role === 'admin') {
    return {
      icon: ShieldCheck,
      description: 'Factory Desk · Orders & Billing',
    };
  }
  if (acc.role === 'production') {
    return {
      icon: Factory,
      description: 'Production Floor · BOM & Stock',
    };
  }
  if (acc.role === 'accountant') {
    return {
      icon: FileSpreadsheet,
      description: 'Audit & Accounts · Read-Only',
    };
  }
  if (acc.role === 'owner') {
    return {
      icon: TrendingUp,
      description: 'All Regions · Executive View',
    };
  }
  return {
    icon: UserIcon,
    description: `${ROLE_LABELS[acc.role] ?? acc.role} · ${acc.assignedRegion}`,
  };
}

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated }) => {
  const [username, setUsername] = useState('salesman_a');
  const [password, setPassword] = useState('demo1234');
  const [showPassword, setShowPassword] = useState(false);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [heroImageError, setHeroImageError] = useState(false);

  useEffect(() => {
    apiRequest<DemoAccount[]>('/api/auth/demo-accounts')
      .then((accounts) => setDemoAccounts(accounts))
      .catch(() => {
        // Ignore if offline on initial screen
      })
      .finally(() => {
        setLoadingAccounts(false);
      });
  }, []);

  const handleStaffLogin = async (
    e?: React.FormEvent,
    overrideUsername?: string,
    overridePassword?: string,
  ) => {
    if (e) e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const targetUser = overrideUsername ?? username;
      const targetPassword = overridePassword ?? password;
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: { username: targetUser, password: targetPassword },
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
    <div className="font-login-ui min-h-screen bg-[#F8F6F0] text-[#111827] flex flex-col lg:flex-row">
      {/* Left Visual Section: Food Manufacturing & Traditional South Indian Snacks */}
      <aside className="relative w-full h-[270px] sm:h-[330px] lg:h-screen lg:sticky lg:top-0 lg:w-[42%] xl:w-[44%] shrink-0 overflow-hidden bg-[#111827]">
        {/* Warm factory gradient fallback underneath photography */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(circle_at_30%_30%,rgba(71,122,104,0.38),transparent_60%),linear-gradient(160deg,#1B2638_0%,#111827_100%)]"
        />

        {!heroImageError && (
          <img
            src={kaveriFactoryHero}
            alt="Traditional South Indian murukku and savory mixture prepared on stainless steel tables at Kaveri Heritage Foods in Tiruchirappalli"
            referrerPolicy="no-referrer"
            onError={() => setHeroImageError(true)}
            className="absolute inset-0 w-full h-full object-cover object-[center_56%] lg:object-center"
          />
        )}

        {/* Dual scrim gradient for guaranteed text contrast at both top label and bottom headline */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-[#111827]/70 via-[#111827]/20 to-[#111827]/95"
        />

        <div className="relative z-10 h-full flex flex-col justify-between p-6 sm:p-8 lg:p-10 xl:p-12">
          <div className="flex items-center gap-2.5 text-white">
            <span className="inline-block w-5 h-[2px] bg-[#7AB39F]" aria-hidden="true" />
            <span className="text-[11px] font-semibold tracking-[0.22em] uppercase text-[#F8F6F0] drop-shadow-xs">
              KAVERI HERITAGE FOODS
            </span>
          </div>

          <div className="max-w-md">
            <p className="text-xs font-medium tracking-wide text-[#B7D3C8] mb-2">
              Tiruchirappalli · Food Manufacturing ERP
            </p>
            <h2 className="text-2xl sm:text-3xl lg:text-[2.45rem] font-bold tracking-tight leading-[1.12] text-white text-balance">
              From Orders to Delivery.
            </h2>
            <p className="mt-2.5 text-sm sm:text-[15px] leading-relaxed text-[#E5E7EB]">
              One connected workspace for smarter factory operations.
            </p>
          </div>
        </div>
      </aside>

      {/* Right Workspace: Login Form, Factory Role Logins, and Core Safeguards */}
      <main className="flex-1 flex flex-col justify-center px-4 py-6 sm:px-8 sm:py-8 lg:px-8 xl:px-12 lg:py-7">
        <div className="w-full max-w-[710px] mx-auto space-y-5">
          {/* Login Card */}
          <section
            aria-labelledby="login-heading"
            className="bg-white border border-[#E5E7EB] rounded-2xl p-5 sm:p-6 shadow-[0_8px_28px_rgba(17,24,39,0.04)]"
          >
            <div className="flex items-center justify-between gap-3 pb-4 mb-4 border-b border-[#E5E7EB]">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#111827] flex items-center justify-center shrink-0">
                  <Factory className="w-5 h-5 text-[#7AB39F]" />
                </div>
                <div className="min-w-0">
                  <h1 id="login-heading" className="text-lg sm:text-2xl font-bold tracking-tight text-[#111827] truncate">
                    Order-to-Audit
                  </h1>
                  <p className="text-xs text-[#4B5563] mt-0.5 truncate">
                    Kaveri Heritage Foods · Tiruchirappalli
                  </p>
                </div>
              </div>
              <div className="shrink-0">
                <PWAInstallButton compact />
              </div>
            </div>

            <form onSubmit={(e) => handleStaffLogin(e)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#374151] mb-1.5" htmlFor="login-username">
                    Username
                  </label>
                  <div className="relative">
                    <UserIcon className="w-4 h-4 text-[#477A68] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-username"
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      autoComplete="username"
                      className="w-full rounded-xl border border-[#D1D5DB] bg-[#FCFBF8] pl-10 pr-3.5 py-2.5 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#477A68]/25 focus:border-[#477A68] transition-colors"
                      placeholder="salesman_a"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#374151] mb-1.5" htmlFor="login-password">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#477A68] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      className="w-full rounded-xl border border-[#D1D5DB] bg-[#FCFBF8] pl-10 pr-10 py-2.5 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#477A68]/25 focus:border-[#477A68] transition-colors"
                      placeholder="••••••••"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] transition-colors cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              {error && (
                <div
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
                  role="alert"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#111827] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1F2937] focus:outline-none focus:ring-2 focus:ring-[#111827]/30 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
              >
                <LogIn className="w-4 h-4 text-[#7AB39F]" />
                <span>{loading ? 'Signing in...' : 'Sign In'}</span>
              </button>
            </form>
          </section>

          {/* Factory Role Logins Section */}
          <section
            aria-labelledby="roles-heading"
            className="bg-white border border-[#E5E7EB] rounded-2xl p-5 sm:p-6 shadow-[0_8px_28px_rgba(17,24,39,0.03)]"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3.5">
              <div>
                <h2 id="roles-heading" className="text-base font-semibold text-[#111827]">
                  Factory Role Logins
                </h2>
                <p className="text-xs text-[#4B5563] mt-0.5">
                  Staff demo password <span className="font-login-mono font-medium text-[#111827]">demo1234</span> · Select a role workspace to sign in directly.
                </p>
              </div>
            </div>

            {loadingAccounts ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" aria-busy="true">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-[78px] rounded-xl border border-[#E5E7EB] bg-[#F8F6F0]/70"
                  />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {demoAccounts.map((acc) => {
                  const meta = getRoleMeta(acc);
                  const RoleIcon = meta.icon;
                  const roleTitle = getRoleDisplayName({ role: acc.role, username: acc.username });

                  return (
                    <div
                      key={acc.username}
                      className="group flex flex-col justify-between gap-2 rounded-xl border border-[#E5E7EB] bg-[#FCFBF8] px-3.5 py-3 hover:bg-white hover:border-[#477A68]/55 hover:shadow-xs transition-all"
                    >
                      <div className="flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-lg border border-[#E5E7EB] bg-white flex items-center justify-center shrink-0 text-[#477A68] group-hover:border-[#477A68]/40 group-hover:bg-[#477A68]/8 transition-colors">
                            <RoleIcon className="w-4 h-4" />
                          </div>
                          <span className="text-sm font-semibold text-[#111827] whitespace-nowrap">
                            {roleTitle}
                          </span>
                        </div>

                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => {
                            setUsername(acc.username);
                            setPassword('demo1234');
                            handleStaffLogin(undefined, acc.username, 'demo1234');
                          }}
                          className="px-2.5 py-1 rounded-lg border border-[#D1D5DB] bg-white text-xs font-semibold text-[#111827] hover:bg-[#111827] hover:text-white hover:border-[#111827] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Open Role
                        </button>
                      </div>

                      <div className="text-[11px] text-[#4B5563] pl-[42px] truncate">
                        <span className="font-login-mono font-medium text-[#477A68]">{acc.username}</span>
                        <span className="mx-1.5 text-[#D1D5DB]" aria-hidden="true">·</span>
                        <span>{meta.description}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Bottom Feature Highlights */}
            <div className="mt-4 pt-4 border-t border-[#E5E7EB] grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div className="flex items-start gap-2.5">
                <BookOpenCheck className="w-4 h-4 text-[#477A68] shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-semibold text-[#111827]">Append-Only Ledger</div>
                  <p className="text-[11px] text-[#4B5563] mt-0.5 leading-snug">
                    Reliable stock and transaction tracking.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <Calculator className="w-4 h-4 text-[#477A68] shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-semibold text-[#111827]">Integer Paisa Math</div>
                  <p className="text-[11px] text-[#4B5563] mt-0.5 leading-snug">
                    Accurate money and GST calculations.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <WifiOff className="w-4 h-4 text-[#477A68] shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-semibold text-[#111827]">Offline Field Sync</div>
                  <p className="text-[11px] text-[#4B5563] mt-0.5 leading-snug">
                    Reliable offline order capture.
                  </p>
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
