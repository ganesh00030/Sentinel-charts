import { LogOut, User } from 'lucide-react';
import type { UserProfile } from '../../shared/types';

export type WorkspaceSection = 'overview' | 'klines' | 'depth';

interface TopBarProps {
  activeSection: WorkspaceSection;
  onSelectSection: (section: WorkspaceSection) => void;
  user: UserProfile | null;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export function TopBar({
  activeSection,
  onSelectSection,
  user,
  onOpenAuth,
  onLogout,
}: TopBarProps) {
  return (
    <header className="h-14 border-b border-[#1f2736] bg-[#0b0e14] px-6 flex items-center justify-between gap-8 shrink-0">
      <a
        href="#top"
        onClick={(e) => {
          e.preventDefault();
          onSelectSection('overview');
        }}
        className="text-base font-bold tracking-tight text-[#e6edf3] whitespace-nowrap shrink-0"
      >
        SENTINEL CHART TERMINAL
      </a>

      <nav aria-label="Primary workspace views" className="hidden md:flex items-center gap-6 text-sm font-medium">
        {(
          [
            { id: 'overview', label: 'Perpetual Feed' },
            { id: 'klines', label: 'Historical Klines' },
            { id: 'depth', label: 'Orderbook & Liquidations' },
          ] as const
        ).map((item) => {
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                active
                  ? 'border-[#3b82f6] text-[#e6edf3]'
                  : 'border-transparent text-[#8b96a8] hover:text-[#e6edf3]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      <div className="flex items-center gap-3 shrink-0">
        {user ? (
          <div className="flex items-center gap-3">
            <span className="text-xs text-[#8b96a8] whitespace-nowrap hidden sm:inline">
              {user.displayName} · Cloud Synced
            </span>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Sign out"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#e6edf3] bg-[#161c28] border border-[#263145] rounded-md hover:bg-[#1d2536] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#3b82f6] rounded-md hover:bg-[#2563eb] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <User className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sign In</span>
          </button>
        )}
      </div>
    </header>
  );
}
