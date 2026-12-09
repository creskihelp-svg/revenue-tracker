import React, { useMemo, useState } from 'react';
import type { RevenueChartPoint } from '../types/tracker';
import { formatUsd } from '../utils/format';

interface RevenueChartProps {
  data: RevenueChartPoint[];
  period: 'weekly' | 'monthly' | 'yearly';
  onPeriodChange: (period: 'weekly' | 'monthly' | 'yearly') => void;
  totalRevenueUsd: number;
  currentMonthRevenueUsd: number;
  previousMonthRevenueUsd: number;
  loading?: boolean;
}

export const RevenueChart: React.FC<RevenueChartProps> = ({
  data,
  period,
  onPeriodChange,
  totalRevenueUsd,
  currentMonthRevenueUsd,
  previousMonthRevenueUsd,
  loading = false,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const monthDeltaPct = useMemo(() => {
    if (previousMonthRevenueUsd <= 0) {
      return currentMonthRevenueUsd > 0 ? 100 : 0;
    }
    return (
      ((currentMonthRevenueUsd - previousMonthRevenueUsd) / previousMonthRevenueUsd) *
      100
    );
  }, [currentMonthRevenueUsd, previousMonthRevenueUsd]);

  const maxVal = useMemo(() => {
    const m = Math.max(
      1,
      ...data.map((d) => Math.max(d.revenueUsd, d.previousRevenueUsd))
    );
    return m * 1.15;
  }, [data]);

  const svgWidth = 760;
  const svgHeight = 250;
  const padLeft = 58;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 34;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;

  const yTicks = useMemo(() => {
    return [0, 0.25, 0.5, 0.75, 1].map((t) => ({
      val: maxVal * t,
      y: padTop + plotH - plotH * t,
    }));
  }, [maxVal, plotH]);

  const hoveredPoint = hoveredIdx !== null ? data[hoveredIdx] : null;

  return (
    <section className="bg-[#101217] border border-[#1E222D] rounded-xl p-5 sm:p-6">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
        <div>
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <h2 className="font-display text-base font-semibold text-zinc-100">
              Revenue Analytics
            </h2>
            <span className="text-xs text-zinc-500">
              Total recorded:{' '}
              <span className="font-mono text-zinc-200">
                {formatUsd(totalRevenueUsd)}
              </span>
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-zinc-400">
            <span>
              This month:{' '}
              <span className="font-mono text-zinc-100">
                {formatUsd(currentMonthRevenueUsd)}
              </span>
            </span>
            <span aria-hidden="true" className="text-zinc-600">
              ·
            </span>
            <span>
              Last month:{' '}
              <span className="font-mono text-zinc-300">
                {formatUsd(previousMonthRevenueUsd)}
              </span>
            </span>
            <span aria-hidden="true" className="text-zinc-600">
              ·
            </span>
            <span
              className={`font-mono ${
                monthDeltaPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {monthDeltaPct >= 0 ? '+' : ''}
              {monthDeltaPct.toFixed(1)}% vs prior month
            </span>
          </div>
        </div>

        {/* Period Filter Segmented Control */}
        <div
          className="inline-flex items-center p-1 bg-[#0A0B0F] border border-[#1E222D] rounded-lg self-start sm:self-auto"
          role="group"
          aria-label="Revenue timeframe"
        >
          {(['weekly', 'monthly', 'yearly'] as const).map((p) => {
            const active = period === p;
            return (
              <button
                key={p}
                type="button"
                onClick={() => onPeriodChange(p)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#1A1F2B] text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {p}
              </button>
            );
          })}
        </div>
      </div>

      {/* Chart viewport */}
      {loading ? (
        <div className="h-[250px] w-full animate-pulse bg-[#151821] rounded-lg" />
      ) : (
        <div className="relative">
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="w-full h-[240px] sm:h-[260px] overflow-visible select-none"
            role="img"
            aria-label="Client revenue over time"
          >
            {/* Horizontal grid lines */}
            {yTicks.map((tick, i) => (
              <g key={i}>
                <line
                  x1={padLeft}
                  x2={svgWidth - padRight}
                  y1={tick.y}
                  y2={tick.y}
                  stroke="#1C202B"
                  strokeDasharray={i === 0 ? undefined : '3 3'}
                />
                <text
                  x={padLeft - 8}
                  y={tick.y + 4}
                  textAnchor="end"
                  className="fill-zinc-500 text-[10px] font-mono"
                >
                  {formatUsd(tick.val, true)}
                </text>
              </g>
            ))}

            {/* Bars */}
            {data.map((point, idx) => {
              const slotW = plotW / Math.max(1, data.length);
              const barW = Math.min(22, Math.max(8, slotW * 0.34));
              const prevBarW = Math.max(4, barW * 0.55);
              const centerX = padLeft + idx * slotW + slotW / 2;

              const curH = (point.revenueUsd / maxVal) * plotH;
              const prevH = (point.previousRevenueUsd / maxVal) * plotH;
              const isHovered = hoveredIdx === idx;

              return (
                <g
                  key={point.periodKey}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className="cursor-pointer"
                >
                  {/* Hover column highlight */}
                  <rect
                    x={padLeft + idx * slotW}
                    y={padTop}
                    width={slotW}
                    height={plotH}
                    fill={isHovered ? 'rgba(255,255,255,0.03)' : 'transparent'}
                  />

                  {/* Previous period comparison bar */}
                  <rect
                    x={centerX - barW * 0.72}
                    y={padTop + plotH - prevH}
                    width={prevBarW}
                    height={Math.max(0, prevH)}
                    rx={2}
                    fill="#272D3D"
                    opacity={isHovered ? 0.95 : 0.7}
                  />

                  {/* Current period revenue bar */}
                  <rect
                    x={centerX - barW * 0.05}
                    y={padTop + plotH - curH}
                    width={barW}
                    height={Math.max(point.revenueUsd > 0 ? 2 : 0, curH)}
                    rx={2}
                    fill={isHovered ? '#34D399' : '#10B981'}
                    className="transition-colors duration-150"
                  />

                  {/* X-axis label */}
                  <text
                    x={centerX}
                    y={svgHeight - 10}
                    textAnchor="middle"
                    className={`text-[10px] font-mono ${
                      isHovered ? 'fill-zinc-200' : 'fill-zinc-500'
                    }`}
                  >
                    {point.label}
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Legend & Interactive Hover Readout */}
          <div className="mt-3 pt-3 border-t border-[#1B1E28] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-4 text-zinc-400">
              <span className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" />
                Current period revenue
              </span>
              <span className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#272D3D] inline-block" />
                Previous period comparison
              </span>
            </div>

            {hoveredPoint ? (
              <div className="flex flex-wrap items-center gap-3 font-mono text-zinc-200">
                <span className="text-zinc-400">{hoveredPoint.label}</span>
                <span className="text-emerald-400">
                  {formatUsd(hoveredPoint.revenueUsd)}
                </span>
                <span className="text-zinc-500">
                  Prior: {formatUsd(hoveredPoint.previousRevenueUsd)}
                </span>
                <span className="text-zinc-400">
                  {hoveredPoint.tradeCount} trades
                </span>
              </div>
            ) : (
              <span className="text-zinc-500">
                Hover bars to inspect period revenue and comparison
              </span>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
