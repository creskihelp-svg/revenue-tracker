import React from 'react';
import {
  Activity,
  BarChart3,
  LayoutDashboard,
  Settings,
  UserPlus,
  Users,
  X,
} from 'lucide-react';

export type NavSection =
  | 'dashboard'
  | 'clients'
  | 'trades'
  | 'revenue'
  | 'register'
  | 'settings';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  clientCount: number;
  liveStreamConnected: boolean;
}

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'clients', label: 'Clients', icon: Users },
  { id: 'trades', label: 'Live Trades', icon: Activity },
  { id: 'revenue', label: 'Revenue Analytics', icon: BarChart3 },
  { id: 'register', label: 'Register Client', icon: UserPlus },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeSection,
  onSelectSection,
  mobileOpen,
  onCloseMobile,
  clientCount,
  liveStreamConnected,
}) => {
  const navContent = (
    <div className="flex h-full flex-col justify-between bg-[#0D0F14] border-r border-[#1C202B] w-[248px] px-4 py-6">
      <div>
        {/* Brand */}
        <div className="flex items-center justify-between px-2 mb-8">
          <button
            type="button"
            onClick={() => {
              onSelectSection('dashboard');
              onCloseMobile();
            }}
            className="flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 rounded-md"
          >
            <div className="w-7 h-7 rounded-md bg-zinc-100 text-[#090A0D] flex items-center justify-center font-display font-bold text-sm tracking-tight">
              V
            </div>
            <span className="font-display font-semibold text-base tracking-tight text-zinc-100 whitespace-nowrap shrink-0">
              VaultDesk
            </span>
          </button>

          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 text-zinc-400 hover:text-zinc-100 rounded-md"
            aria-label="Close navigation menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav aria-label="Primary navigation" className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectSection(item.id);
                  onCloseMobile();
                }}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                  isActive
                    ? 'bg-[#171B24] text-zinc-100 border border-[#262C3A]'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#13161E] border border-transparent'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? 'text-emerald-400' : 'text-zinc-500'
                    }`}
                  />
                  <span>{item.label}</span>
                </span>
                {item.id === 'clients' && clientCount > 0 && (
                  <span className="text-xs font-mono tabular-nums text-zinc-500">
                    {clientCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Real-time connection status */}
      <div className="pt-4 border-t border-[#1C202B] px-2">
        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span>Live Feed</span>
          <span className="flex items-center gap-1.5 font-mono text-[11px]">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                liveStreamConnected ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
            {liveStreamConnected ? 'Connected' : 'Polling'}
          </span>
        </div>
        <p className="mt-1.5 text-[11px] text-zinc-500 leading-relaxed">
          On-chain indexing via Blockscout, Etherscan &amp; Solana RPC.
        </p>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden lg:block shrink-0 h-screen sticky top-0">
        {navContent}
      </aside>

      {/* Mobile overlay drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 h-full">{navContent}</div>
        </div>
      )}
    </>
  );
};
