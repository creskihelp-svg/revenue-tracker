import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  RefreshCw,
  Save,
  Trash2,
  AlertCircle,
} from 'lucide-react';
import {
  SUPPORTED_CHAINS,
  type ClientAnalytics,
  type RevenueMethod,
} from '../types/tracker';
import {
  formatRelativeTime,
  formatRevenueMethodLabel,
  formatSignedUsd,
  formatTimestamp,
  formatTokenAmount,
  formatUnitPrice,
  formatUsd,
  getExplorerAddressUrl,
  shortenAddress,
} from '../utils/format';
import { removeSavedClient, upsertSavedClient } from '../utils/persistence';
import { PnlChart } from './PnlChart';

interface ClientAnalyticsViewProps {
  clientId: number;
  onBack: () => void;
  onDeleted: () => void;
  onUpdated: () => void;
  refreshSignal?: number;
}

export const ClientAnalyticsView: React.FC<ClientAnalyticsViewProps> = ({
  clientId,
  onBack,
  onDeleted,
  onUpdated,
  refreshSignal = 0,
}) => {
  const [data, setData] = useState<ClientAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [copied, setCopied] = useState(false);

  // Commission / Revenue editor state
  const [editingRev, setEditingRev] = useState(false);
  const [revMethod, setRevMethod] = useState<RevenueMethod>('volume_fee');
  const [commPct, setCommPct] = useState('0.5');
  const [fixedFee, setFixedFee] = useState('0');
  const [savingRev, setSavingRev] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadAnalytics = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/clients/${clientId}`);
      if (!res.ok) throw new Error('Failed to load client analytics');
      const json = (await res.json()) as ClientAnalytics;
      setData(json);
      setRevMethod(json.client.revenue_method);
      setCommPct(String(json.client.commission_pct));
      setFixedFee(String(json.client.fixed_fee_usd));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch analytics');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAnalytics();
  }, [clientId, refreshSignal]);

  const handleManualSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch(`/api/clients/${clientId}/sync`, { method: 'POST' });
      if (res.ok) {
        const json = (await res.json()) as { analytics?: ClientAnalytics };
        if (json.analytics) setData(json.analytics);
        onUpdated();
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveRevenueConfig = async () => {
    setSavingRev(true);
    try {
      const res = await fetch(`/api/clients/${clientId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          revenue_method: revMethod,
          commission_pct: Number(commPct),
          fixed_fee_usd: Number(fixedFee),
        }),
      });
      if (res.ok) {
        const patched = (await res.json()) as { client?: ClientAnalytics['client'] };
        if (patched.client) {
          upsertSavedClient(patched.client);
        }
        setEditingRev(false);
        await loadAnalytics();
        onUpdated();
      }
    } finally {
      setSavingRev(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      const res = await fetch(`/api/clients/${clientId}`, { method: 'DELETE' });
      if (res.ok) {
        if (data?.client) {
          removeSavedClient(data.client.normalized_address, data.client.chain);
        }
        onDeleted();
      }
    } finally {
      setDeleting(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="h-12 w-64 bg-[#101217] rounded-lg animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 bg-[#101217] rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-[#101217] rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="bg-[#101217] border border-[#1E222D] rounded-xl p-8 text-center">
        <p className="text-sm text-rose-400">{error || 'Client not found'}</p>
        <button
          type="button"
          onClick={onBack}
          className="mt-4 px-4 py-2 text-xs font-medium bg-[#151821] border border-[#232836] rounded-lg text-zinc-200"
        >
          Back to Dashboard
        </button>
      </div>
    );
  }

  const { client, trades, pnlCurve, topTokens } = data;
  const chainMeta = SUPPORTED_CHAINS[client.chain];

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-5 border-b border-[#1E222D]">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100 mb-2 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Clients
          </button>

          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="font-display text-2xl font-semibold text-zinc-100">
              {client.name}
            </h1>
            <span className="text-xs text-zinc-400">
              {chainMeta.name} · Registered {formatTimestamp(client.created_at)}
            </span>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-1.5 font-mono text-zinc-300">
              <span>{client.wallet_address}</span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(client.wallet_address);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="p-1 text-zinc-400 hover:text-zinc-100"
                aria-label="Copy wallet address"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <a
              href={getExplorerAddressUrl(client.chain, client.wallet_address)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-zinc-400 hover:text-emerald-400 transition-colors"
            >
              Explorer
              <ExternalLink className="w-3 h-3" />
            </a>
            {client.contact && (
              <span className="text-zinc-500">Contact: {client.contact}</span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <span className="text-xs font-mono text-zinc-500 mr-1">
            Synced {formatRelativeTime(client.last_synced_at)}
          </span>
          <button
            type="button"
            onClick={() => void handleManualSync()}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#151821] hover:bg-[#1C212E] border border-[#242938] text-zinc-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing…' : 'Sync Wallet'}
          </button>

          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-400 bg-[#151821] hover:bg-rose-500/10 border border-[#242938] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={deleting}
                className="px-3 py-2 text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white rounded-lg whitespace-nowrap shrink-0"
              >
                {deleting ? 'Removing…' : 'Confirm Remove'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-2.5 py-2 text-xs text-zinc-400 hover:text-zinc-200"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Sync error banner if live provider failed */}
      {client.sync_status === 'error' && client.sync_error && (
        <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-start gap-3 text-xs text-amber-300">
          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-amber-200">
              Blockchain Provider Connection Notice
            </p>
            <p className="mt-0.5">{client.sync_error}</p>
          </div>
        </div>
      )}

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-[#101217] border border-[#1E222D] rounded-xl p-4">
          <p className="text-xs text-zinc-400">Total Trades</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-zinc-100 tabular-nums">
            {client.total_trades}
          </p>
          <p className="mt-1 text-[11px] text-zinc-500 font-mono">
            Buy {formatUsd(client.buy_volume_usd, true)} · Sell{' '}
            {formatUsd(client.sell_volume_usd, true)}
          </p>
        </div>

        <div className="bg-[#101217] border border-[#1E222D] rounded-xl p-4">
          <p className="text-xs text-zinc-400">Total Trading Volume</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-zinc-100 tabular-nums">
            {formatUsd(client.trading_volume_usd)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-500">
            Buy + Sell executed value
          </p>
        </div>

        <div className="bg-[#101217] border border-[#1E222D] rounded-xl p-4">
          <p className="text-xs text-zinc-400">Overall PnL</p>
          <p
            className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${
              client.total_pnl_usd > 0
                ? 'text-emerald-400'
                : client.total_pnl_usd < 0
                  ? 'text-rose-400'
                  : 'text-zinc-100'
            }`}
          >
            {formatSignedUsd(client.total_pnl_usd)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-500 font-mono">
            Realized {formatSignedUsd(client.realized_pnl_usd)} · Unrealized{' '}
            {client.unrealized_pnl_usd === null
              ? 'N/A'
              : formatSignedUsd(client.unrealized_pnl_usd)}
          </p>
        </div>

        <div className="bg-[#101217] border border-[#1E222D] rounded-xl p-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-zinc-400">Revenue Generated</p>
            <button
              type="button"
              onClick={() => setEditingRev((v) => !v)}
              className="text-[11px] text-emerald-400 hover:underline"
            >
              {editingRev ? 'Close' : 'Configure'}
            </button>
          </div>
          <p className="mt-1.5 font-mono text-xl font-semibold text-zinc-100 tabular-nums">
            {formatUsd(client.revenue_generated_usd)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-500">
            {formatRevenueMethodLabel(client.revenue_method)} ·{' '}
            {client.revenue_method === 'fixed_per_trade'
              ? `${formatUsd(client.fixed_fee_usd)}/trade`
              : `${client.commission_pct}%`}
          </p>
        </div>
      </div>

      {/* Final PnL Cut & Revenue Configuration Panel */}
      <section className="bg-[#101217] border border-[#1E222D] rounded-xl p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h2 className="font-display text-sm font-semibold text-zinc-100">
                Revenue &amp; Final PnL Cut
              </h2>
              <span className="text-xs text-zinc-400">
                {formatRevenueMethodLabel(client.revenue_method)} ·{' '}
                <span className="font-mono text-zinc-200">
                  {client.revenue_method === 'fixed_per_trade'
                    ? `${formatUsd(client.fixed_fee_usd)} / trade`
                    : `${client.commission_pct}%`}
                </span>
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
              <span className="text-zinc-400">
                Client Final PnL:{' '}
                <span
                  className={`font-mono ${
                    client.total_pnl_usd > 0
                      ? 'text-emerald-400'
                      : client.total_pnl_usd < 0
                        ? 'text-rose-400'
                        : 'text-zinc-200'
                  }`}
                >
                  {formatSignedUsd(client.total_pnl_usd)}
                </span>
              </span>
              <span className="text-zinc-400">
                Your Cut:{' '}
                <span className="font-mono text-emerald-400">
                  {formatUsd(client.revenue_generated_usd)}
                </span>
              </span>
              <span className="text-zinc-400">
                Client Net After Cut:{' '}
                <span
                  className={`font-mono ${
                    client.total_pnl_usd - client.revenue_generated_usd > 0
                      ? 'text-zinc-100'
                      : client.total_pnl_usd - client.revenue_generated_usd < 0
                        ? 'text-rose-400'
                        : 'text-zinc-300'
                  }`}
                >
                  {formatSignedUsd(client.total_pnl_usd - client.revenue_generated_usd)}
                </span>
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setEditingRev((v) => !v)}
            className="px-3.5 py-2 text-xs font-medium bg-[#151821] hover:bg-[#1C212E] border border-[#242938] text-zinc-200 rounded-lg transition-colors self-start lg:self-auto whitespace-nowrap shrink-0"
          >
            {editingRev ? 'Hide Cut Settings' : 'Set Final PnL Cut / Fee'}
          </button>
        </div>

        {editingRev && (
          <div className="mt-5 pt-5 border-t border-[#1E222D] grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div className="md:col-span-4">
              <label className="block text-xs text-zinc-400 mb-1.5">
                Revenue Calculation Method
              </label>
              <select
                value={revMethod}
                onChange={(e) => setRevMethod(e.target.value as RevenueMethod)}
                className="w-full px-3 py-2 text-xs bg-[#090A0D] border border-[#232836] rounded-lg text-zinc-100"
              >
                <option value="final_pnl_cut">Final PnL Cut (% of Net Final PnL)</option>
                <option value="volume_fee">Volume Commission (%)</option>
                <option value="profit_share">Per-Trade Profit Share (%)</option>
                <option value="fixed_per_trade">Fixed Fee Per Trade (USD)</option>
              </select>
            </div>

            {revMethod === 'fixed_per_trade' ? (
              <div className="md:col-span-4">
                <label className="block text-xs text-zinc-400 mb-1.5">
                  Fixed Fee Per Trade (USD)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={fixedFee}
                  onChange={(e) => setFixedFee(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#090A0D] border border-[#232836] rounded-lg text-zinc-100"
                />
              </div>
            ) : (
              <div className="md:col-span-5">
                <label className="block text-xs text-zinc-400 mb-1.5">
                  {revMethod === 'final_pnl_cut'
                    ? 'Cut on Final PnL (%)'
                    : 'Commission Percentage (%)'}
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={commPct}
                    onChange={(e) => setCommPct(e.target.value)}
                    className="w-28 px-3 py-2 text-xs font-mono bg-[#090A0D] border border-[#232836] rounded-lg text-zinc-100"
                  />
                  {revMethod === 'final_pnl_cut' &&
                    [10, 15, 20, 25, 30].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setCommPct(String(preset))}
                        className={`px-2.5 py-1.5 text-[11px] font-mono rounded-md border transition-colors ${
                          Number(commPct) === preset
                            ? 'bg-zinc-100 text-[#090A0D] border-zinc-100'
                            : 'bg-[#151821] text-zinc-400 border-[#232836] hover:text-zinc-200'
                        }`}
                      >
                        {preset}%
                      </button>
                    ))}
                </div>
              </div>
            )}

            <div className="md:col-span-3 flex md:justify-end">
              <button
                type="button"
                onClick={() => void handleSaveRevenueConfig()}
                disabled={savingRev}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-zinc-100 text-[#090A0D] rounded-lg hover:bg-white transition-colors whitespace-nowrap shrink-0"
              >
                <Save className="w-3.5 h-3.5" />
                {savingRev ? 'Recalculating…' : 'Apply & Recalculate'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* PnL Chart + Frequently Traded Tokens */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-7 bg-[#101217] border border-[#1E222D] rounded-xl p-5">
          <h2 className="font-display text-base font-semibold text-zinc-100 mb-4">
            PnL Performance Over Time
          </h2>
          <PnlChart points={pnlCurve} />
        </div>

        <div className="xl:col-span-5 bg-[#101217] border border-[#1E222D] rounded-xl overflow-hidden">
          <div className="p-5 border-b border-[#1E222D]">
            <h2 className="font-display text-base font-semibold text-zinc-100">
              Most Frequently Traded Tokens
            </h2>
          </div>
          {topTokens.length === 0 ? (
            <div className="p-8 text-center text-xs text-zinc-500">
              No token activity indexed for this wallet yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E222D] text-[11px] font-medium text-zinc-500">
                    <th className="py-2.5 px-4">Token</th>
                    <th className="py-2.5 px-3 text-right">Trades</th>
                    <th className="py-2.5 px-3 text-right">Volume</th>
                    <th className="py-2.5 px-4 text-right">Realized PnL</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#181B24] text-xs">
                  {topTokens.slice(0, 8).map((tok) => (
                    <tr key={tok.token_address} className="hover:bg-[#151821]">
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-zinc-100">
                          {tok.token_symbol}
                        </div>
                        <div className="text-[11px] text-zinc-500 font-mono">
                          {tok.buy_count}B / {tok.sell_count}S
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-300">
                        {tok.trade_count}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-200">
                        {formatUsd(tok.volume_usd, true)}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono tabular-nums ${
                          tok.realized_pnl_usd > 0
                            ? 'text-emerald-400'
                            : tok.realized_pnl_usd < 0
                              ? 'text-rose-400'
                              : 'text-zinc-400'
                        }`}
                      >
                        {formatSignedUsd(tok.realized_pnl_usd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Detailed Trade History Table */}
      <section className="bg-[#101217] border border-[#1E222D] rounded-xl overflow-hidden">
        <div className="p-5 border-b border-[#1E222D] flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-zinc-100">
              Detailed Trade History
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Complete chronological execution ledger with transaction prices and explorer links
            </p>
          </div>
          <span className="text-xs font-mono text-zinc-500">
            {trades.length} {trades.length === 1 ? 'record' : 'records'}
          </span>
        </div>

        {trades.length === 0 ? (
          <div className="p-10 text-center text-sm text-zinc-400">
            No on-chain trades found for this address yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E222D] text-[11px] font-medium text-zinc-500">
                  <th className="py-3 px-4 whitespace-nowrap">Token</th>
                  <th className="py-3 px-4 whitespace-nowrap">Buy / Sell</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Quantity</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Price</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Value</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Realized PnL</th>
                  <th className="py-3 px-4 whitespace-nowrap">Date &amp; Time</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Transaction</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#181B24] text-xs">
                {trades.map((t) => {
                  const isBuy = t.side === 'BUY';
                  return (
                    <tr
                      key={`${t.id}-${t.tx_hash}-${t.log_index}`}
                      className="hover:bg-[#151821]"
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-medium text-zinc-100">
                          {t.token_symbol}
                        </span>
                        <span className="ml-1.5 text-zinc-500">
                          {t.token_name !== t.token_symbol ? t.token_name : ''}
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
                        {formatTokenAmount(t.amount)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-zinc-300 whitespace-nowrap">
                        {formatUnitPrice(t.price_usd)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-zinc-100 whitespace-nowrap">
                        {t.value_usd !== null ? formatUsd(t.value_usd) : 'Price N/A'}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                          t.realized_pnl_usd > 0
                            ? 'text-emerald-400'
                            : t.realized_pnl_usd < 0
                              ? 'text-rose-400'
                              : 'text-zinc-500'
                        }`}
                      >
                        {t.side === 'SELL' ? formatSignedUsd(t.realized_pnl_usd) : '—'}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-zinc-400 whitespace-nowrap">
                        {formatTimestamp(t.timestamp)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <a
                          href={t.explorer_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-zinc-300 hover:text-emerald-400 transition-colors"
                        >
                          {shortenAddress(t.tx_hash, 6, 4)}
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
    </div>
  );
};
