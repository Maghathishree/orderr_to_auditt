import React, { useEffect, useState } from 'react';
import { apiRequest, getAuthToken, setAuthToken } from './lib/api.ts';
import { AuthGate } from './components/AuthGate.tsx';
import { SalesmanView } from './views/SalesmanView.tsx';
import { AdminView } from './views/AdminView.tsx';
import { ProductionView } from './views/ProductionView.tsx';
import { OwnerView } from './views/OwnerView.tsx';
import { AccountantView } from './views/AccountantView.tsx';
import type { UserProfile } from './types/app.ts';

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [checking, setChecking] = useState<boolean>(true);

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      setChecking(false);
      return;
    }
    apiRequest<UserProfile>('/api/auth/me')
      .then((u) => {
        setUser(u);
      })
      .catch(() => {
        setAuthToken(null);
        setUser(null);
      })
      .finally(() => {
        setChecking(false);
      });
  }, []);

  const handleLogout = () => {
    setAuthToken(null);
    setUser(null);
  };

  if (checking) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center">
          <div className="w-8 h-8 border-4 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-600">Loading Order-to-Audit...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate onAuthenticated={setUser} />;
  }

  switch (user.role) {
    case 'salesman':
      return <SalesmanView key={user.id} user={user} onLogout={handleLogout} />;
    case 'admin':
      return <AdminView key={user.id} user={user} onLogout={handleLogout} />;
    case 'production':
      return <ProductionView key={user.id} user={user} onLogout={handleLogout} />;
    case 'owner':
      return <OwnerView key={user.id} user={user} onLogout={handleLogout} />;
    case 'accountant':
      return <AccountantView key={user.id} user={user} onLogout={handleLogout} />;
    default:
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-md w-full text-center">
            <h1 className="text-lg font-semibold text-slate-900 mb-2">Unknown Role</h1>
            <p className="text-xs text-slate-500 mb-4">Your user account role ({user.role}) is not recognized.</p>
            <button
              type="button"
              onClick={handleLogout}
              className="px-4 py-2 bg-slate-900 text-white rounded-lg text-xs font-medium hover:bg-slate-800"
            >
              Sign Out
            </button>
          </div>
        </div>
      );
  }
}
