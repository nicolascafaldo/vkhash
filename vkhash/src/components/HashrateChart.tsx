import React from 'react';
import { formatHashrate, type HashratePoint } from '../engine/localMinerController';

interface HashrateChartProps {
  points: HashratePoint[];
  running: boolean;
}

export const HashrateChart: React.FC<HashrateChartProps> = ({ points, running }) => {
  const width = 680;
  const height = 210;
  const padLeft = 64;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  if (points.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-[210px] text-center px-6 border border-slate-800/80 rounded-lg bg-[#0D131F]">
        <p className="text-sm font-medium text-slate-300">
          {running ? 'Collecting first hashrate sample...' : 'Hashrate telemetry idle'}
        </p>
        <p className="text-xs text-slate-500 mt-1 max-w-md">
          Start the local multi-threaded SHA-256d engine to plot instantaneous and rolling average throughput in real time.
        </p>
      </div>
    );
  }

  const maxHps = Math.max(
    1000,
    ...points.map((p) => Math.max(p.instantHps, p.avgHps)),
  ) * 1.15;

  const minX = points[0].elapsedSec;
  const maxX = Math.max(minX + 1, points[points.length - 1].elapsedSec);

  const mapX = (sec: number) =>
    padLeft + ((sec - minX) / Math.max(0.001, maxX - minX)) * plotW;
  const mapY = (hps: number) =>
    padTop + plotH - (Math.min(hps, maxHps) / maxHps) * plotH;

  const instantPath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapX(p.elapsedSec).toFixed(1)} ${mapY(p.instantHps).toFixed(1)}`)
    .join(' ');

  const avgPath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapX(p.elapsedSec).toFixed(1)} ${mapY(p.avgHps).toFixed(1)}`)
    .join(' ');

  const areaPath =
    points.length > 1
      ? `${instantPath} L ${mapX(points[points.length - 1].elapsedSec).toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${mapX(points[0].elapsedSec).toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : '';

  const yTicks = [0, 0.33, 0.66, 1].map((ratio) => ({
    val: maxHps * ratio,
    y: padTop + plotH * (1 - ratio),
  }));

  const xTicks = [
    minX,
    minX + (maxX - minX) * 0.5,
    maxX,
  ];

  const latest = points[points.length - 1];

  return (
    <div className="w-full overflow-hidden rounded-lg border border-slate-800/80 bg-[#0D131F] p-3">
      <div className="flex items-center justify-between gap-4 mb-2 px-1 text-xs">
        <div className="flex items-center gap-4 text-slate-400">
          <span className="inline-flex items-center gap-2">
            <span className="w-3 h-0.5 bg-amber-400 inline-block" />
            <span>Instant</span>
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="w-3 h-0.5 border-t border-dashed border-emerald-400 inline-block" />
            <span>Average</span>
          </span>
        </div>
        <div className="font-mono tabular-nums text-slate-300">
          Peak {formatHashrate(Math.max(...points.map((p) => p.instantHps)))}
          <span className="mx-2 text-slate-600">·</span>
          Window {points.length}s
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[185px] block"
        role="img"
        aria-label="Live SHA-256d hashrate monitor chart"
      >
        <defs>
          <linearGradient id="vkhashArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {yTicks.map((tick, idx) => (
          <g key={idx}>
            <line
              x1={padLeft}
              y1={tick.y}
              x2={width - padRight}
              y2={tick.y}
              stroke="#1E293B"
              strokeWidth="1"
            />
            <text
              x={padLeft - 8}
              y={tick.y + 4}
              textAnchor="end"
              className="fill-slate-500 text-[10px] font-mono"
            >
              {formatHashrate(tick.val)}
            </text>
          </g>
        ))}

        {xTicks.map((sec, idx) => (
          <text
            key={idx}
            x={mapX(sec)}
            y={height - 6}
            textAnchor={idx === 0 ? 'start' : idx === xTicks.length - 1 ? 'end' : 'middle'}
            className="fill-slate-500 text-[10px] font-mono"
          >
            {sec.toFixed(0)}s
          </text>
        ))}

        {areaPath && <path d={areaPath} fill="url(#vkhashArea)" />}

        {points.length > 1 && (
          <path
            d={avgPath}
            fill="none"
            stroke="#34D399"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          />
        )}

        {points.length > 1 && (
          <path
            d={instantPath}
            fill="none"
            stroke="#F59E0B"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}

        <circle
          cx={mapX(latest.elapsedSec)}
          cy={mapY(latest.instantHps)}
          r="3.5"
          fill="#F59E0B"
          stroke="#0D131F"
          strokeWidth="1.5"
        />
      </svg>
    </div>
  );
};
