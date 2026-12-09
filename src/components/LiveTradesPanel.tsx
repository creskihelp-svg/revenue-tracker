import React, { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw, Search } from 'lucide-react';
import {
  SUPPORTED_CHAINS,
  type ClientSummary,
  type TradeRecord,
} from '../types/tracker';
import {
  formatTimestamp,
  formatTokenAmount,
  formatUsd,
  shortenAddress,
} from '../utils/format';

interface LiveTradesPanelProps {
  clients: ClientSummary[];
  initialTrades?: TradeRecord[];
  onSelectClient: (clientId: number) => void;
  onRegisterClick: () => void;
  compact?: boolean;
  refreshSignal?: number;
}

export const LiveTradesPanel: React.FC<LiveTradesPanelProps> = ({
  clients,
  initialTrades,
  onSelectClient,
  onRegisterClick,
  compact = false,
  refreshSignal = 0,
}) => {
  const [sideFilter, setSideFilter] = useState<'ALL' | 'BUY' | 'SELL'>('ALL');
  const [clientIdFilter, setClientIdFilter] = useState<string>('ALL');
  const [timeframe, setTimeframe] = useState<'24h' | '7d' | '30d' | 'all'>('all');
  const [search, setSearch] = useState('');
  const [trades, setTrades] = useState<TradeRecord[]>(initialTrades ?? []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTrades = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('side', sideFilter);
      params.set('timeframe', timeframe);
      if (clientIdFilter !== 'ALL') params.set('clientId', clientIdFilter);
      if (search.trim()) params.set('search', search.trim());
      params.set('limit', compact ? '25' : '120');

      const res = await fetch(`/api/trades?${params.toString()}`);
      if (!res.ok) throw new Error('Failed to load live trades');
      const data = (await res.json()) as { trades: TradeRecord[] };
      setTrades(data.trades);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load trades');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTrades();
  }, [sideFilter, clientIdFilter, timeframe, refreshSignal]);

  // Debounce text search
  useEffect(() => {
    const t = setTimeout(() => {
      void loadTrades();
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  return (
    <section className="bg-[#101217] border border-[#1E222D] rounded-xl overflow-hidden">
      {/* Header & Filter Bar */}
      <div className="p-5 border-b border-[#1E222D] flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-zinc-100">
              Live Trades
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              On-chain swaps and token executions synced automatically across registered wallets
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadTrades()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-300 bg-[#151821] hover:bg-[#1B202C] border border-[#232836] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Buy / Sell Segmented Tabs */}
          <div
            className="inline-flex items-center p-1 bg-[#0A0B0F] border border-[#1E222D] rounded-lg"
            role="group"
            aria-label="Filter by trade side"
          >
            {(['ALL', 'BUY', 'SELL'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSideFilter(s)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  sideFilter === s
                    ? 'bg-[#1A1F2B] text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {s === 'ALL' ? 'All Sides' : s === 'BUY' ? 'Buy' : 'Sell'}
              </button>
            ))}
          </div>

          {/* Client filter */}
          <select
            aria-label="Filter by client"
            value={clientIdFilter}
            onChange={(e) => setClientIdFilter(e.target.value)}
            className="px-3 py-1.5 text-xs bg-[#0A0B0F] border border-[#1E222D] rounded-lg text-zinc-200 focus:outline-none focus:border-zinc-500"
          >
            <option value="ALL">All Clients ({clients.length})</option>
            {clients.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name} ({SUPPORTED_CHAINS[c.chain]?.shortName})
              </option>
            ))}
          </select>

          {/* Timeframe filter */}
          <select
            aria-label="Filter by time period"
            value={timeframe}
            onChange={(e) =>
              setTimeframe(e.target.value as '24h' | '7d' | '30d' | 'all')
            }
            className="px-3 py-1.5 text-xs bg-[#0A0B0F] border border-[#1E222D] rounded-lg text-zinc-200 focus:outline-none focus:border-zinc-500"
          >
            <option value="24h">Last 24 Hours</option>
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
            <option value="all">All Time</option>
          </select>

          {/* Search */}
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search token, client, or tx hash…"
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#0A0B0F] border border-[#1E222D] rounded-lg text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-500"
            />
          </div>
        </div>
      </div>

      {/* Table Content */}
      {error ? (
        <div className="p-8 text-center">
          <p className="text-sm text-rose-400">{error}</p>
          <button
            type="button"
            onClick={() => void loadTrades()}
            className="mt-3 px-4 py-2 text-xs font-medium bg-[#151821] border border-[#262C3A] rounded-lg text-zinc-200 hover:bg-[#1C202B]"
          >
            Retry
          </button>
        </div>
      ) : loading && trades.length === 0 ? (
        <div className="p-5 space-y-2.5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-10 bg-[#151821] rounded-md animate-pulse"
            />
          ))}
        </div>
      ) : trades.length === 0 ? (
        <div className="p-10 text-center">
          <p className="text-sm text-zinc-300 font-medium">
            {clients.length === 0
              ? 'No client wallets registered yet'
              : 'No on-chain trades match the current filters'}
          </p>
          <p className="mt-1 text-xs text-zinc-500 max-w-md mx-auto">
            {clients.length === 0
              ? 'Register any EVM or Solana wallet address to begin live trade indexing and revenue tracking.'
              : 'Try broadening the time period, switching side filters, or syncing wallets to fetch recent blocks.'}
          </p>
          {clients.length === 0 && (
            <button
              type="button"
              onClick={onRegisterClick}
              className="mt-4 px-4 py-2 text-xs font-medium bg-zinc-100 text-[#090A0D] rounded-lg hover:bg-white transition-colors"
            >
              Register First Client
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E222D] text-[11px] font-medium text-zinc-500">
                <th className="py-3 px-4 whitespace-nowrap">Client</th>
                <th className="py-3 px-4 whitespace-nowrap">Wallet</th>
                <th className="py-3 px-4 whitespace-nowrap">Token</th>
                <th className="py-3 px-4 whitespace-nowrap">Side</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Amount</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Value (USD)</th>
                <th className="py-3 px-4 whitespace-nowrap">Timestamp</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Tx Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#181B24] text-xs">
              {trades.map((trade) => {
                const isBuy = trade.side === 'BUY';
                return (
                  <tr
                    key={`${trade.id}-${trade.tx_hash}-${trade.log_index}`}
                    className="hover:bg-[#151821] transition-colors"
                  >
                    <td className="py-3 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onSelectClient(trade.client_id)}
                        className="font-medium text-zinc-100 hover:text-emerald-400 transition-colors text-left"
                      >
                        {trade.client_name || `Client #${trade.client_id}`}
                      </button>
                      <span className="ml-2 text-[11px] text-zinc-500">
                        {SUPPORTED_CHAINS[trade.chain]?.shortName}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-zinc-400 whitespace-nowrap">
                      {shortenAddress(trade.wallet_address || '', 6, 4)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className="font-medium text-zinc-100">
                        {trade.token_symbol}
                      </span>
                      <span className="ml-1.5 text-zinc-500 max-w-[140px] truncate inline-block align-bottom">
                        {trade.token_name !== trade.token_symbol ? trade.token_name : ''}
                      </span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`font-medium ${
                          isBuy ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {isBuy ? 'Buy' : 'Sell'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-zinc-200 whitespace-nowrap">
                      {formatTokenAmount(trade.amount)} {trade.token_symbol}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-zinc-100 whitespace-nowrap">
                      {trade.value_usd !== null ? formatUsd(trade.value_usd) : 'Price N/A'}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-zinc-400 whitespace-nowrap">
                      {formatTimestamp(trade.timestamp)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <a
                        href={trade.explorer_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-zinc-300 hover:text-emerald-400 transition-colors"
                      >
                        {shortenAddress(trade.tx_hash, 6, 4)}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
