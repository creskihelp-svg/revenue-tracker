import React from 'react';
import {
  formatSignedUsd,
  formatUsd,
} from '../utils/format';

interface OverviewCardsProps {
  totalClients: number;
  totalVolumeUsd: number;
  combinedPnlUsd: number;
  totalMonthlyRevenueUsd: number;
  previousMonthlyRevenueUsd: number;
  totalTrades: number;
  loading?: boolean;
}

export const OverviewCards: React.FC<OverviewCardsProps> = ({
  totalClients,
  totalVolumeUsd,
  combinedPnlUsd,
  totalMonthlyRevenueUsd,
  previousMonthlyRevenueUsd,
  totalTrades,
  loading = false,
}) => {
  const monthDelta =
    previousMonthlyRevenueUsd > 0
      ? ((totalMonthlyRevenueUsd - previousMonthlyRevenueUsd) /
          previousMonthlyRevenueUsd) *
        100
      : totalMonthlyRevenueUsd > 0
        ? 100
        : 0;

  if (loading) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="bg-[#101217] border border-[#1E222D] rounded-xl p-5 h-[108px] animate-pulse"
          />
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
      <div className="bg-[#101217] border border-[#1E222D] rounded-xl p-5">
        <p className="text-xs font-medium text-zinc-400">
          Total Registered Clients
        </p>
        <p className="mt-2 font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
          {totalClients}
        </p>
        <p className="mt-1.5 text-xs text-zinc-500">
          {totalClients === 0
            ? 'Register a wallet to begin indexing'
            : 'Active on-chain wallet monitoring'}
        </p>
      </div>

      <div className="bg-[#101217] border border-[#1E222D] rounded-xl p-5">
        <p className="text-xs font-medium text-zinc-400">
          Total Trading Volume
        </p>
        <p className="mt-2 font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
          {formatUsd(totalVolumeUsd)}
        </p>
        <p className="mt-1.5 text-xs text-zinc-500 font-mono tabular-nums">
          {totalTrades} executed {totalTrades === 1 ? 'trade' : 'trades'}
        </p>
      </div>

      <div className="bg-[#101217] border border-[#1E222D] rounded-xl p-5">
        <p className="text-xs font-medium text-zinc-400">
          Combined Client PnL
        </p>
        <p
          className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
            combinedPnlUsd > 0
              ? 'text-emerald-400'
              : combinedPnlUsd < 0
                ? 'text-rose-400'
                : 'text-zinc-100'
          }`}
        >
          {formatSignedUsd(combinedPnlUsd)}
        </p>
        <p className="mt-1.5 text-xs text-zinc-500">
          {combinedPnlUsd > 0
            ? 'Net profit across tracked positions'
            : combinedPnlUsd < 0
              ? 'Net loss across tracked positions'
              : 'Realized + priced unrealized PnL'}
        </p>
      </div>

      <div className="bg-[#101217] border border-[#1E222D] rounded-xl p-5">
        <p className="text-xs font-medium text-zinc-400">
          Total Monthly Revenue
        </p>
        <p className="mt-2 font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
          {formatUsd(totalMonthlyRevenueUsd)}
        </p>
        <p className="mt-1.5 text-xs text-zinc-500">
          <span
            className={`font-mono ${
              monthDelta >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {monthDelta >= 0 ? '+' : ''}
            {monthDelta.toFixed(1)}%
          </span>{' '}
          vs prior month ({formatUsd(previousMonthlyRevenueUsd)})
        </p>
      </div>
    </div>
  );
};
