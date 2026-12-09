import React, { useMemo, useState } from 'react';
import type { PnlCurvePoint } from '../types/tracker';
import { formatSignedUsd, formatTimestamp } from '../utils/format';

interface PnlChartProps {
  points: PnlCurvePoint[];
}

export const PnlChart: React.FC<PnlChartProps> = ({ points }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const svgWidth = 720;
  const svgHeight = 230;
  const padLeft = 64;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 32;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;

  const { minVal, maxVal } = useMemo(() => {
    if (points.length === 0) return { minVal: -100, maxVal: 100 };
    const vals = points.map((p) => p.cumulativeRealizedPnlUsd);
    const min = Math.min(0, ...vals);
    const max = Math.max(0, ...vals);
    const span = Math.max(10, max - min);
    return {
      minVal: min - span * 0.12,
      maxVal: max + span * 0.12,
    };
  }, [points]);

  const toY = (val: number): number => {
    const ratio = (val - minVal) / Math.max(1e-6, maxVal - minVal);
    return padTop + plotH - ratio * plotH;
  };

  const toX = (idx: number): number => {
    if (points.length <= 1) return padLeft + plotW / 2;
    return padLeft + (idx / (points.length - 1)) * plotW;
  };

  const zeroY = toY(0);
  const lastVal = points.length > 0 ? points[points.length - 1].cumulativeRealizedPnlUsd : 0;
  const lineColor = lastVal >= 0 ? '#10B981' : '#F43F5E';

  const linePath = useMemo(() => {
    if (points.length === 0) return '';
    return points
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.cumulativeRealizedPnlUsd).toFixed(1)}`)
      .join(' ');
  }, [points, minVal, maxVal]);

  const areaPath = useMemo(() => {
    if (points.length === 0) return '';
    const firstX = toX(0).toFixed(1);
    const lastX = toX(points.length - 1).toFixed(1);
    return `${linePath} L ${lastX} ${zeroY.toFixed(1)} L ${firstX} ${zeroY.toFixed(1)} Z`;
  }, [linePath, points.length, zeroY]);

  const hovered = hoveredIdx !== null ? points[hoveredIdx] : null;

  if (points.length === 0) {
    return (
      <div className="h-[220px] flex items-center justify-center border border-dashed border-[#232836] rounded-lg text-sm text-zinc-500">
        No closed trade PnL events recorded for this wallet yet.
      </div>
    );
  }

  return (
    <div>
      <svg
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        className="w-full h-[220px] overflow-visible select-none"
        role="img"
        aria-label="Cumulative realized PnL performance over time"
      >
        <defs>
          <linearGradient id="pnlAreaPos" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={lineColor} stopOpacity="0.25" />
            <stop offset="100%" stopColor={lineColor} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Zero baseline */}
        <line
          x1={padLeft}
          x2={svgWidth - padRight}
          y1={zeroY}
          y2={zeroY}
          stroke="#2A3040"
          strokeDasharray="4 4"
        />
        <text
          x={padLeft - 8}
          y={zeroY + 4}
          textAnchor="end"
          className="fill-zinc-500 text-[10px] font-mono"
        >
          $0
        </text>

        {/* Top and bottom scale labels */}
        <text
          x={padLeft - 8}
          y={padTop + 6}
          textAnchor="end"
          className="fill-zinc-500 text-[10px] font-mono"
        >
          {formatSignedUsd(maxVal)}
        </text>
        <text
          x={padLeft - 8}
          y={padTop + plotH}
          textAnchor="end"
          className="fill-zinc-500 text-[10px] font-mono"
        >
          {formatSignedUsd(minVal)}
        </text>

        {/* Area and Line */}
        {points.length > 1 && <path d={areaPath} fill="url(#pnlAreaPos)" />}
        <path
          d={linePath}
          fill="none"
          stroke={lineColor}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Interactive nodes */}
        {points.map((pt, idx) => {
          const cx = toX(idx);
          const cy = toY(pt.cumulativeRealizedPnlUsd);
          const active = hoveredIdx === idx;
          return (
            <g
              key={`${pt.tx_hash}-${idx}`}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="cursor-pointer"
            >
              <circle cx={cx} cy={cy} r={12} fill="transparent" />
              {(active || points.length <= 24) && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={active ? 4.5 : 2.5}
                  fill={pt.cumulativeRealizedPnlUsd >= 0 ? '#10B981' : '#F43F5E'}
                  stroke="#090A0D"
                  strokeWidth={1.5}
                />
              )}
            </g>
          );
        })}

        {/* X-axis start/mid/end labels */}
        {points.length > 0 && (
          <>
            <text
              x={padLeft}
              y={svgHeight - 8}
              textAnchor="start"
              className="fill-zinc-500 text-[10px] font-mono"
            >
              {points[0].label}
            </text>
            {points.length > 2 && (
              <text
                x={padLeft + plotW / 2}
                y={svgHeight - 8}
                textAnchor="middle"
                className="fill-zinc-500 text-[10px] font-mono"
              >
                {points[Math.floor(points.length / 2)].label}
              </text>
            )}
            <text
              x={svgWidth - padRight}
              y={svgHeight - 8}
              textAnchor="end"
              className="fill-zinc-500 text-[10px] font-mono"
            >
              {points[points.length - 1].label}
            </text>
          </>
        )}
      </svg>

      <div className="mt-3 pt-3 border-t border-[#1B1E28] flex flex-wrap items-center justify-between gap-2 text-xs">
        {hovered ? (
          <div className="flex flex-wrap items-center gap-3 font-mono">
            <span className="text-zinc-400">{formatTimestamp(hovered.timestamp)}</span>
            <span className="text-zinc-200">
              {hovered.side} {hovered.token_symbol}
            </span>
            <span
              className={
                hovered.tradePnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }
            >
              Trade PnL: {formatSignedUsd(hovered.tradePnlUsd)}
            </span>
            <span
              className={
                hovered.cumulativeRealizedPnlUsd >= 0
                  ? 'text-emerald-400'
                  : 'text-rose-400'
              }
            >
              Cumulative: {formatSignedUsd(hovered.cumulativeRealizedPnlUsd)}
            </span>
          </div>
        ) : (
          <span className="text-zinc-500">
            Cumulative realized PnL across {points.length} tracked on-chain trades
          </span>
        )}
      </div>
    </div>
  );
};
