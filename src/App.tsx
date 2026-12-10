import React, { useCallback, useEffect, useState } from 'react';
import { Menu, RefreshCw, Plus } from 'lucide-react';
import { Sidebar, type NavSection } from './components/Sidebar';
import { OverviewCards } from './components/OverviewCards';
import { LiveTradesPanel } from './components/LiveTradesPanel';
import { ClientListTable } from './components/ClientListTable';
import { RevenueChart } from './components/RevenueChart';
import { RegisterClientView } from './components/RegisterClientView';
import { ClientAnalyticsView } from './components/ClientAnalyticsView';
import { RevenueAnalyticsView } from './components/RevenueAnalyticsView';
import { SettingsView } from './components/SettingsView';
import type { DashboardResponse, SettingsConfig } from './types/tracker';
import { formatRelativeTime } from './utils/format';
import {
  clientKey,
  getSavedClients,
  getSavedSettings,
  pruneDeletedClients,
  saveClientsSnapshot,
  saveSettingsSnapshot,
  subscribeWindowSync,
  upsertSavedClient,
} from './utils/persistence';

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [selectedClientId, setSelectedClientId] = useState<number | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [settings, setSettings] = useState<SettingsConfig | null>(null);
  const [revenuePeriod, setRevenuePeriod] = useState<
    'weekly' | 'monthly' | 'yearly'
  >('monthly');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const fetchDashboard = useCallback(async () => {
    try {
      const savedSettings = getSavedSettings();

      const [dashRes, setRes] = await Promise.all([
        fetch(`/api/dashboard?period=${revenuePeriod}`),
        fetch('/api/settings'),
      ]);

      if (!dashRes.ok) throw new Error('Failed to fetch dashboard data');
      let dashJson = (await dashRes.json()) as DashboardResponse;

      if (dashJson.deletedKeys && dashJson.deletedKeys.length > 0) {
        pruneDeletedClients(dashJson.deletedKeys);
      }
      const activeSavedClients = getSavedClients();

      // Restore persisted clients automatically if server restarted or cold-started (e.g., Vercel)
      let hydrationPendingOrFailed = false;
      if (activeSavedClients.length > 0) {
        const presentKeys = new Set(
          dashJson.clients.map((c) => clientKey(c.normalized_address, c.chain))
        );
        const missing = activeSavedClients.filter(
          (c) => !presentKeys.has(clientKey(c.normalized_address, c.chain))
        );

        if (missing.length > 0) {
          hydrationPendingOrFailed = true;
          const hydrateRes = await fetch('/api/clients/hydrate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              clients: missing,
              settings: savedSettings,
            }),
          });
          if (hydrateRes.ok) {
            const refreshed = await fetch(`/api/dashboard?period=${revenuePeriod}`);
            if (refreshed.ok) {
              dashJson = (await refreshed.json()) as DashboardResponse;
              hydrationPendingOrFailed = false;
            }
          }
        }
      }

      setDashboard(dashJson);
      if (!hydrationPendingOrFailed) {
        saveClientsSnapshot(dashJson.clients);
      }

      if (setRes.ok) {
        const setJson = (await setRes.json()) as SettingsConfig;
        setSettings(setJson);
        saveSettingsSnapshot(setJson);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach backend API');
    } finally {
      setLoading(false);
    }
  }, [revenuePeriod]);

  useEffect(() => {
    void fetchDashboard();
  }, [fetchDashboard, refreshSignal]);

  // Real-time Server-Sent Events + cross-window BroadcastChannel / storage sync
  useEffect(() => {
    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/events');
      es.addEventListener('connected', () => setLiveConnected(true));
      es.addEventListener('sync_complete', () => {
        setRefreshSignal((s) => s + 1);
      });
      es.addEventListener('client_registered', () => {
        setRefreshSignal((s) => s + 1);
      });
      es.addEventListener('client_updated', () => {
        setRefreshSignal((s) => s + 1);
      });
      es.addEventListener('client_deleted', () => {
        setRefreshSignal((s) => s + 1);
      });
      es.addEventListener('settings_updated', () => {
        setRefreshSignal((s) => s + 1);
      });
      es.onerror = () => {
        setLiveConnected(false);
      };
    } catch {
      setLiveConnected(false);
    }

    const unsubscribeWindowSync = subscribeWindowSync(() => {
      setRefreshSignal((s) => s + 1);
    });

    return () => {
      es?.close();
      unsubscribeWindowSync();
    };
  }, []);

  // Adaptive polling fallback (5s when SSE is unavailable such as serverless, 20s when SSE is live)
  useEffect(() => {
    const pollMs = liveConnected ? 20000 : 5000;
    const fallbackInterval = setInterval(() => {
      void fetchDashboard();
    }, pollMs);

    return () => {
      clearInterval(fallbackInterval);
    };
  }, [fetchDashboard, liveConnected]);

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      await fetch('/api/sync-all', { method: 'POST' });
      setRefreshSignal((s) => s + 1);
    } finally {
      setSyncingAll(false);
    }
  };

  const handleSyncSingleClient = async (clientId: number) => {
    await fetch(`/api/clients/${clientId}/sync`, { method: 'POST' });
    setRefreshSignal((s) => s + 1);
  };

  const openClientAnalytics = (clientId: number) => {
    setSelectedClientId(clientId);
  };

  const navigateSection = (section: NavSection) => {
    setSelectedClientId(null);
    setActiveSection(section);
  };

  const sectionTitle = (() => {
    if (selectedClientId !== null) return 'Client Analytics';
    switch (activeSection) {
      case 'dashboard':
        return 'Dashboard Overview';
      case 'clients':
        return 'Registered Clients';
      case 'trades':
        return 'Live Trades';
      case 'revenue':
        return 'Revenue Analytics';
      case 'register':
        return 'Register Client';
      case 'settings':
        return 'Settings';
    }
  })();

  const clients = dashboard?.clients ?? [];
  const overview = dashboard?.overview ?? {
    totalClients: 0,
    totalVolumeUsd: 0,
    combinedPnlUsd: 0,
    totalMonthlyRevenueUsd: 0,
    previousMonthlyRevenueUsd: 0,
    totalAllTimeRevenueUsd: 0,
    totalTrades: 0,
  };

  return (
    <div className="min-h-screen bg-[#090A0D] text-zinc-100 flex">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={navigateSection}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        clientCount={clients.length}
        liveStreamConnected={liveConnected}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Workspace Header */}
        <header className="sticky top-0 z-30 bg-[#090A0D]/90 backdrop-blur-md border-b border-[#1C202B] px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 text-zinc-400 hover:text-zinc-100 rounded-lg border border-[#1E222D]"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-zinc-500 hidden sm:inline whitespace-nowrap">
                VaultDesk
              </span>
              <span className="text-zinc-600 hidden sm:inline">/</span>
              <span className="font-display font-semibold text-zinc-100 truncate">
                {sectionTitle}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {dashboard?.lastGlobalSyncAt && (
              <span className="hidden md:inline text-xs font-mono text-zinc-500 whitespace-nowrap">
                Synced {formatRelativeTime(dashboard.lastGlobalSyncAt)}
              </span>
            )}

            <button
              type="button"
              onClick={() => void handleSyncAll()}
              disabled={syncingAll || clients.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#12151C] hover:bg-[#191D27] border border-[#232836] text-zinc-200 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${syncingAll ? 'animate-spin' : ''}`}
              />
              {syncingAll ? 'Syncing…' : 'Sync Wallets'}
            </button>

            <button
              type="button"
              onClick={() => navigateSection('register')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-zinc-100 hover:bg-white text-[#090A0D] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Client
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1440px] w-full mx-auto">
          {error && (
            <div className="mb-6 p-4 bg-rose-500/10 border border-rose-500/30 rounded-xl flex items-center justify-between gap-4 text-xs text-rose-300">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void fetchDashboard()}
                className="px-3 py-1.5 bg-[#151821] border border-[#262C3A] rounded-md text-zinc-200 hover:bg-[#1C202B] shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {selectedClientId !== null ? (
            <ClientAnalyticsView
              clientId={selectedClientId}
              onBack={() => setSelectedClientId(null)}
              onDeleted={() => {
                setSelectedClientId(null);
                setRefreshSignal((s) => s + 1);
              }}
              onUpdated={() => setRefreshSignal((s) => s + 1)}
              refreshSignal={refreshSignal}
            />
          ) : activeSection === 'dashboard' ? (
            <div className="space-y-6">
              {/* A. Overview Cards */}
              <OverviewCards
                totalClients={overview.totalClients}
                totalVolumeUsd={overview.totalVolumeUsd}
                combinedPnlUsd={overview.combinedPnlUsd}
                totalMonthlyRevenueUsd={overview.totalMonthlyRevenueUsd}
                previousMonthlyRevenueUsd={overview.previousMonthlyRevenueUsd}
                totalTrades={overview.totalTrades}
                loading={loading && !dashboard}
              />

              {/* B. Live Trades Panel */}
              <LiveTradesPanel
                clients={clients}
                initialTrades={dashboard?.recentTrades}
                onSelectClient={openClientAnalytics}
                onRegisterClick={() => navigateSection('register')}
                compact
                refreshSignal={refreshSignal}
              />

              {/* C. Client List & PnL */}
              <ClientListTable
                clients={clients}
                onSelectClient={openClientAnalytics}
                onRegisterClick={() => navigateSection('register')}
                onSyncClient={handleSyncSingleClient}
                onDataImported={() => setRefreshSignal((s) => s + 1)}
                loading={loading && !dashboard}
              />

              {/* D. Monthly Revenue Chart */}
              <RevenueChart
                data={dashboard?.revenueSeries ?? []}
                period={revenuePeriod}
                onPeriodChange={setRevenuePeriod}
                totalRevenueUsd={overview.totalAllTimeRevenueUsd}
                currentMonthRevenueUsd={overview.totalMonthlyRevenueUsd}
                previousMonthRevenueUsd={overview.previousMonthlyRevenueUsd}
                loading={loading && !dashboard}
              />
            </div>
          ) : activeSection === 'clients' ? (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-xl font-semibold text-zinc-100">
                  Registered Clients
                </h1>
                <p className="mt-1 text-sm text-zinc-400">
                  Manage tracked client wallets, realized and unrealized PnL, and per-client revenue performance.
                </p>
              </div>
              <ClientListTable
                clients={clients}
                onSelectClient={openClientAnalytics}
                onRegisterClick={() => navigateSection('register')}
                onSyncClient={handleSyncSingleClient}
                onDataImported={() => setRefreshSignal((s) => s + 1)}
                loading={loading && !dashboard}
                title="All Tracked Wallets"
              />
            </div>
          ) : activeSection === 'trades' ? (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-xl font-semibold text-zinc-100">
                  Live On-Chain Trades
                </h1>
                <p className="mt-1 text-sm text-zinc-400">
                  Real-time execution stream across all monitored client addresses.
                </p>
              </div>
              <LiveTradesPanel
                clients={clients}
                initialTrades={dashboard?.recentTrades}
                onSelectClient={openClientAnalytics}
                onRegisterClick={() => navigateSection('register')}
                refreshSignal={refreshSignal}
              />
            </div>
          ) : activeSection === 'revenue' ? (
            <RevenueAnalyticsView
              onSelectClient={openClientAnalytics}
              refreshSignal={refreshSignal}
            />
          ) : activeSection === 'register' ? (
            <RegisterClientView
              defaultCommissionPct={settings?.default_commission_pct ?? 0.5}
              defaultRevenueMethod={
                settings?.default_revenue_method ?? 'volume_fee'
              }
              defaultFixedFeeUsd={settings?.default_fixed_fee_usd ?? 5}
              onSuccess={(client) => {
                upsertSavedClient(client);
                setRefreshSignal((s) => s + 1);
                setSelectedClientId(client.id);
                setActiveSection('clients');
              }}
              onCancel={() => navigateSection('dashboard')}
            />
          ) : (
            <SettingsView
              clients={clients}
              providers={dashboard?.providers ?? []}
              onSettingsSaved={() => setRefreshSignal((s) => s + 1)}
              onDataImported={() => setRefreshSignal((s) => s + 1)}
            />
          )}
        </main>
      </div>
    </div>
  );
}
