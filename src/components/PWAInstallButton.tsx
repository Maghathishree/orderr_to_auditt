import React from 'react';
import { Download } from 'lucide-react';

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact }) => {
  return (
    <button
      type="button"
      onClick={() => {
        alert('PWA installation is supported on mobile and desktop browsers via browser menu.');
      }}
      className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer ${
        compact ? 'px-2 py-1 text-xs' : 'px-3 py-2 text-sm font-medium'
      }`}
      title="Install PWA"
    >
      <Download className="w-3.5 h-3.5 text-teal-600" />
      <span>Install App</span>
    </button>
  );
};
