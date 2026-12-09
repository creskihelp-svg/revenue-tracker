import React, { useEffect, useState } from 'react';
import {
  SUPPORTED_CHAINS,
  type ClientSummary,
  type RevenueChartPoint,
  type RevenueMethod,
  type RevenueRecord,
} from '../types/tracker';
import {
  formatRevenueMethodLabel,
  formatSignedUsd,
  formatTimestamp,
  formatUsd,
  shortenAddress,
} from '../utils/format';
import { upsertSavedClient } from '../utils/persistence';
import { RevenueChart } from './RevenueChart';

interface RevenueAnalyticsViewProps {
  onSelectClient: (clientId: number) => void;
  refreshSignal?: number;
}

interface RevenueApiResponse {
  summary: {
    totalRevenueUsd: number;
    currentMonthRevenueUsd: number;
    previousMonthRevenueUsd: number;
  };
  series: RevenueChartPoint[];
  clients: ClientSummary[];
  records: RevenueRecord[];
}

export const RevenueAnalyticsView: React.FC<RevenueAnalyticsViewProps> = ({
  onSelectClient,
  refreshSignal = 0,
}) => {
  const [period, setPeriod] = useState<'weekly' | 'monthly' | 'yearly'>('monthly');
  const [clientId, setClientId] = useState<string>('ALL');
  const [data, setData] = useState<RevenueApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [editingClientId, setEditingClientId] = useState<number | null>(null);
  const [editMethod, setEditMethod] = useState<RevenueMethod>('final_pnl_cut');
  const [editPct, setEditPct] = useState('20');
  const [editFixed, setEditFixed] = useState('5');
  const [savingClient, setSavingClient] = useState(false);

  const loadRevenue = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ period });
      if (clientId !== 'ALL') params.set('clientId', clientId);
      const res = await fetch(`/api/revenue?${params.toString()}`);
      if (res.ok) {
        setData((await res.json()) as RevenueApiResponse);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRevenue();
  }, [period, clientId, refreshSignal]);

  const startEdit = (e: React.MouseEvent, c: ClientSummary) => {
    e.stopPropagation();
    setEditingClientId(c.id);
    setEditMethod(c.revenue_method);
    setEditPct(String(c.commission_pct));
    setEditFixed(String(c.fixed_fee_usd));
  };

  const saveEdit = async (e: React.MouseEvent, targetId: number) => {
    e.stopPropagation();
    setSavingClient(true);
    try {
      const res = await fetch(`/api/clients/${targetId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          revenue_method: editMethod,
          commission_pct: Number(editPct),
          fixed_fee_usd: Number(editFixed),
        }),
      });
      if (res.ok) {
        const patched = (await res.json()) as { client?: ClientSummary };
        if (patched.client) {
          upsertSavedClient(patched.client);
        }
        setEditingClientId(null);
        await loadRevenue();
      }
    } finally {
      setSavingClient(false);
    }
  };

  const clients = data?.clients ?? [];
  const summary = data?.summary ?? {
    totalRevenueUsd: 0,
    currentMonthRevenueUsd: 0,
    previousMonthRevenueUsd: 0,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-zinc-100">
            Revenue Analytics
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Track business commissions separately from client PnL across customizable fee models.
          </p>
        </div>

        <select
          aria-label="Filter revenue by client"
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          className="px-3.5 py-2 text-xs bg-[#101217] border border-[#1E222D] rounded-lg text-zinc-200 focus:outline-none focus:border-zinc-500 self-start"
        >
          <option value="ALL">All Registered Clients</option>
          {clients.map((c) => (
            <option key={c.id} value={String(c.id)}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      {/* Revenue Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#101217] border border-[#1E222D] rounded-xl p-5">
          <p className="text-xs text-zinc-400">Total Revenue (All Time)</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
            {formatUsd(summary.totalRevenueUsd)}
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            Aggregated across all recorded commission events
          </p>
        </div>

        <div className="bg-[#101217] border border-[#1E222D] rounded-xl p-5">
          <p className="text-xs text-zinc-400">Current Month Revenue</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-emerald-400 tabular-nums">
            {formatUsd(summary.currentMonthRevenueUsd)}
          </p>
          <p className="mt-1 text-xs text-zinc-500">Month-to-date earnings</p>
        </div>

        <div className="bg-[#101217] border border-[#1E222D] rounded-xl p-5">
          <p className="text-xs text-zinc-400">Prior Month Revenue</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-zinc-200 tabular-nums">
            {formatUsd(summary.previousMonthRevenueUsd)}
          </p>
          <p className="mt-1 text-xs text-zinc-500">Previous calendar month baseline</p>
        </div>
      </div>

      {/* Interactive Chart */}
      <RevenueChart
        data={data?.series ?? []}
        period={period}
        onPeriodChange={setPeriod}
        totalRevenueUsd={summary.totalRevenueUsd}
        currentMonthRevenueUsd={summary.currentMonthRevenueUsd}
        previousMonthRevenueUsd={summary.previousMonthRevenueUsd}
        loading={loading && !data}
      />

      {/* Per-Client Revenue Breakdown */}
      <section className="bg-[#101217] border border-[#1E222D] rounded-xl overflow-hidden">
        <div className="p-5 border-b border-[#1E222D]">
          <h2 className="font-display text-base font-semibold text-zinc-100">
            Revenue Per Client
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Click a client to adjust their individual commission rate or revenue calculation method
          </p>
        </div>

        {clients.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">
            No clients registered yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E222D] text-[11px] font-medium text-zinc-500">
                  <th className="py-3 px-4">Client</th>
                  <th className="py-3 px-4">Revenue Method</th>
                  <th className="py-3 px-4 text-right">Cut / Rate</th>
                  <th className="py-3 px-4 text-right">Final PnL</th>
                  <th className="py-3 px-4 text-right">Monthly Revenue</th>
                  <th className="py-3 px-4 text-right">Total Revenue</th>
                  <th className="py-3 px-4 text-right">Configure</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#181B24] text-xs">
                {clients.map((c) => {
                  const isEditing = editingClientId === c.id;
                  return (
                    <React.Fragment key={c.id}>
                      <tr
                        onClick={() => onSelectClient(c.id)}
                        className="hover:bg-[#151821] cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className="font-medium text-zinc-100">{c.name}</span>
                          <span className="ml-2 text-zinc-500">
                            {SUPPORTED_CHAINS[c.chain]?.shortName}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-zinc-300 whitespace-nowrap">
                          {formatRevenueMethodLabel(c.revenue_method)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-zinc-300 whitespace-nowrap">
                          {c.revenue_method === 'fixed_per_trade'
                            ? `${formatUsd(c.fixed_fee_usd)} / trade`
                            : `${c.commission_pct}%`}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                            c.total_pnl_usd > 0
                              ? 'text-emerald-400'
                              : c.total_pnl_usd < 0
                                ? 'text-rose-400'
                                : 'text-zinc-400'
                          }`}
                        >
                          {formatSignedUsd(c.total_pnl_usd)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-400 whitespace-nowrap">
                          {formatUsd(c.monthly_revenue_usd)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-zinc-100 font-medium whitespace-nowrap">
                          {formatUsd(c.revenue_generated_usd)}
                        </td>
                        <td
                          className="py-3 px-4 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={(e) =>
                              isEditing ? setEditingClientId(null) : startEdit(e, c)
                            }
                            className="text-xs text-emerald-400 hover:underline"
                          >
                            {isEditing ? 'Cancel' : 'Edit Cut'}
                          </button>
                        </td>
                      </tr>
                      {isEditing && (
                        <tr className="bg-[#0D0F14]">
                          <td colSpan={7} className="px-4 py-3.5">
                            <div className="flex flex-wrap items-end gap-3">
                              <div>
                                <label className="block text-[11px] text-zinc-400 mb-1">
                                  Method
                                </label>
                                <select
                                  value={editMethod}
                                  onChange={(e) =>
                                    setEditMethod(e.target.value as RevenueMethod)
                                  }
                                  className="px-2.5 py-1.5 text-xs bg-[#090A0D] border border-[#232836] rounded-md text-zinc-100"
                                >
                                  <option value="final_pnl_cut">Final PnL Cut (%)</option>
                                  <option value="volume_fee">Volume Commission (%)</option>
                                  <option value="profit_share">Per-Trade Profit Share (%)</option>
                                  <option value="fixed_per_trade">Fixed Fee Per Trade ($)</option>
                                </select>
                              </div>

                              {editMethod === 'fixed_per_trade' ? (
                                <div>
                                  <label className="block text-[11px] text-zinc-400 mb-1">
                                    Fixed Fee (USD)
                                  </label>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    value={editFixed}
                                    onChange={(e) => setEditFixed(e.target.value)}
                                    className="w-28 px-2.5 py-1.5 text-xs font-mono bg-[#090A0D] border border-[#232836] rounded-md text-zinc-100"
                                  />
                                </div>
                              ) : (
                                <div>
                                  <label className="block text-[11px] text-zinc-400 mb-1">
                                    {editMethod === 'final_pnl_cut'
                                      ? 'Cut on Final PnL (%)'
                                      : 'Rate (%)'}
                                  </label>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    max="100"
                                    value={editPct}
                                    onChange={(e) => setEditPct(e.target.value)}
                                    className="w-24 px-2.5 py-1.5 text-xs font-mono bg-[#090A0D] border border-[#232836] rounded-md text-zinc-100"
                                  />
                                </div>
                              )}

                              <button
                                type="button"
                                disabled={savingClient}
                                onClick={(e) => void saveEdit(e, c.id)}
                                className="px-3.5 py-1.5 text-xs font-semibold bg-zinc-100 text-[#090A0D] rounded-md hover:bg-white transition-colors"
                              >
                                {savingClient ? 'Saving…' : 'Apply'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Historical Revenue Ledger */}
      <section className="bg-[#101217] border border-[#1E222D] rounded-xl overflow-hidden">
        <div className="p-5 border-b border-[#1E222D]">
          <h2 className="font-display text-base font-semibold text-zinc-100">
            Historical Revenue Records
          </h2>
        </div>

        {(data?.records ?? []).length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">
            No historical revenue records recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E222D] text-[11px] font-medium text-zinc-500">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Client</th>
                  <th className="py-3 px-4">Trade</th>
                  <th className="py-3 px-4">Method</th>
                  <th className="py-3 px-4 text-right">Basis (USD)</th>
                  <th className="py-3 px-4 text-right">Revenue (USD)</th>
                  <th className="py-3 px-4 text-right">Tx Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#181B24] text-xs">
                {(data?.records ?? []).map((r) => (
                  <tr key={r.id} className="hover:bg-[#151821]">
                    <td className="py-3 px-4 font-mono text-zinc-400 whitespace-nowrap">
                      {formatTimestamp(r.timestamp)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onSelectClient(r.client_id)}
                        className="font-medium text-zinc-100 hover:text-emerald-400"
                      >
                        {r.client_name}
                      </button>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={
                          r.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                        }
                      >
                        {r.side === 'BUY' ? 'Buy' : 'Sell'}
                      </span>{' '}
                      <span className="text-zinc-200">{r.token_symbol}</span>
                    </td>
                    <td className="py-3 px-4 text-zinc-400 whitespace-nowrap">
                      {formatRevenueMethodLabel(r.method)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-zinc-300 whitespace-nowrap">
                      {formatUsd(r.basis_usd)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-400 whitespace-nowrap">
                      {formatUsd(r.revenue_usd)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-zinc-400 whitespace-nowrap">
                      {shortenAddress(r.tx_hash, 6, 4)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
