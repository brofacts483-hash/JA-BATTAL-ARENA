import React, { useState } from 'react';
import {
  LayoutDashboard,
  Trophy,
  KeyRound,
  ArrowDownToLine,
  ArrowUpFromLine,
  Award,
  Users,
  Wallet,
  Megaphone,
  Bell,
  LifeBuoy,
  Settings,
  Menu,
  X,
  LogOut,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { BrandMark } from '../auth/LoginGate';
import type { AdminModuleId } from '../../types/firestore';

export interface PendingCounts {
  deposits: number;
  withdrawals: number;
  tickets: number;
}

const NAV_GROUPS: {
  label: string;
  items: { id: AdminModuleId; label: string; icon: React.ComponentType<{ className?: string }> }[];
}[] = [
  {
    label: 'Operations',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'tournaments', label: 'Tournaments', icon: Trophy },
      { id: 'rooms', label: 'Room Credentials', icon: KeyRound },
      { id: 'results', label: 'Results & Winnings', icon: Award },
    ],
  },
  {
    label: 'Finance',
    items: [
      { id: 'deposits', label: 'Deposits', icon: ArrowDownToLine },
      { id: 'withdrawals', label: 'Withdrawals', icon: ArrowUpFromLine },
      { id: 'payments', label: 'Payment Methods', icon: Wallet },
    ],
  },
  {
    label: 'Community',
    items: [
      { id: 'players', label: 'Players', icon: Users },
      { id: 'content', label: 'Banners & News', icon: Megaphone },
      { id: 'notifications', label: 'Notifications', icon: Bell },
      { id: 'support', label: 'Support Tickets', icon: LifeBuoy },
      { id: 'settings', label: 'Settings & Logs', icon: Settings },
    ],
  },
];

const MODULE_LABELS: Record<AdminModuleId, string> = {
  overview: 'Overview Dashboard',
  tournaments: 'Tournament Manager',
  rooms: 'Room Credentials',
  deposits: 'Deposits Queue',
  withdrawals: 'Withdrawals Queue',
  results: 'Results & Winnings',
  players: 'Players Directory',
  payments: 'Payment Methods',
  content: 'Banners & Announcements',
  notifications: 'Notifications Center',
  support: 'Support Tickets',
  settings: 'Settings & Audit Logs',
};

const MOBILE_NAV_ITEMS: {
  id: AdminModuleId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'overview', label: 'Home', icon: LayoutDashboard },
  { id: 'tournaments', label: 'Matches', icon: Trophy },
  { id: 'deposits', label: 'Deposits', icon: ArrowDownToLine },
  { id: 'withdrawals', label: 'Payouts', icon: ArrowUpFromLine },
  { id: 'players', label: 'Players', icon: Users },
];

export function AdminShell({
  activeModule,
  onSelectModule,
  pendingCounts,
  onOpenAi,
  children,
}: {
  activeModule: AdminModuleId;
  onSelectModule: (id: AdminModuleId) => void;
  pendingCounts: PendingCounts;
  onOpenAi?: () => void;
  children: React.ReactNode;
}) {
  const { user, signOutUser, isBootstrapAdmin } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const getBadgeCount = (id: AdminModuleId): number => {
    if (id === 'deposits') return pendingCounts.deposits;
    if (id === 'withdrawals') return pendingCounts.withdrawals;
    if (id === 'support') return pendingCounts.tickets;
    return 0;
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="h-16 px-5 flex items-center justify-between border-b border-white/10 shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelectModule('overview');
            setMobileOpen(false);
          }}
          className="flex items-center gap-2.5 text-left min-w-0"
        >
          <BrandMark className="h-9 w-auto" />
          <span className="font-display text-2xl font-bold text-white tracking-wide whitespace-nowrap">
            JA BATTLE
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation"
          className="lg:hidden p-1.5 rounded-lg text-zinc-400 hover:text-white"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6" aria-label="Admin sections">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <p className="px-3 mb-2 text-[11px] font-medium text-zinc-500">
              {group.label}
            </p>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                const count = getBadgeCount(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectModule(item.id);
                      setMobileOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#7C3AED] text-white'
                        : 'text-zinc-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate flex-1 text-left">{item.label}</span>
                    {count > 0 && (
                      <span
                        className={`font-mono tabular-nums text-[11px] font-semibold ${
                          active ? 'text-[#FEF08A]' : 'text-[#EAB308]'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-4 border-t border-white/10 shrink-0">
        <div className="flex items-center gap-3 mb-3 min-w-0">
          {user?.photoURL ? (
            <img
              src={user.photoURL}
              alt={user.displayName || 'Admin'}
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-full object-cover border border-white/15 shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-[#7C3AED]/20 border border-[#7C3AED]/40 flex items-center justify-center text-xs font-semibold text-[#A78BFA] shrink-0">
              {(user?.email || 'A').charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-white truncate">
              {user?.displayName || (isBootstrapAdmin ? 'Owner Admin' : 'Admin')}
            </p>
            <p className="text-[11px] text-zinc-400 truncate font-mono">
              {user?.email}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={signOutUser}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-white/10 text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/5 transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#09090D] text-[#F4F4F5] flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 lg:left-0 bg-[#111118] border-r border-white/10 z-30">
        {renderSidebarContent()}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden bg-black/70 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileOpen(false);
          }}
        >
          <aside className="w-72 max-w-[85vw] h-[100dvh] bg-[#111118] border-r border-white/10 pb-[env(safe-area-inset-bottom)]">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main workspace */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-14 lg:h-16 bg-[#09090D]/90 backdrop-blur-md border-b border-white/10 px-3.5 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5 min-w-[40px] min-h-[40px] flex items-center justify-center shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 whitespace-nowrap">
              <span className="text-zinc-500 hidden sm:inline">JA BATTLE</span>
              <span className="text-zinc-600 hidden sm:inline">/</span>
              <span className="font-medium text-white truncate">
                {MODULE_LABELS[activeModule]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenAi && (
              <button
                type="button"
                onClick={onOpenAi}
                aria-label="Open AI Assistant"
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-[#EAB308]/40 bg-[#EAB308]/10 hover:bg-[#EAB308]/20 text-[#FDE047] text-xs font-medium transition-colors whitespace-nowrap shrink-0 min-h-[36px]"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span className="sm:hidden">AI</span>
                <span className="hidden sm:inline">AI Assistant</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onSelectModule('tournaments')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 hidden sm:inline-flex ${
                activeModule === 'tournaments'
                  ? 'bg-[#7C3AED] text-white'
                  : 'border border-white/10 text-zinc-200 hover:bg-white/5'
              }`}
            >
              Tournaments
            </button>
            <button
              type="button"
              onClick={() => onSelectModule('deposits')}
              className="hidden sm:inline-flex px-3 py-1.5 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              Review Queue
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1440px] mx-auto px-3.5 sm:px-6 lg:px-8 pt-4 pb-24 lg:py-6">
          {children}
        </main>
      </div>

      {/* Fixed Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Quick mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#111118]/95 backdrop-blur-md border-t border-white/10 pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 h-14">
          {MOBILE_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeModule === item.id;
            const count = getBadgeCount(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectModule(item.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors active:bg-white/5 ${
                  active ? 'text-[#C4B5FD]' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <div className="relative">
                  <Icon className="w-[18px] h-[18px]" />
                  {count > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[15px] h-[15px] px-1 rounded-full bg-[#EAB308] text-[#09090D] font-mono text-[9px] font-bold flex items-center justify-center leading-none tabular-nums">
                      {count > 99 ? '99+' : count}
                    </span>
                  )}
                </div>
                <span className="truncate max-w-full px-0.5">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
