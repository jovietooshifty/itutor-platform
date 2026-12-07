'use client';

/**
 * A single-series line over time for the growth dashboard (one axis, no
 * chart library). The line is a level — total accounts, or paid joins still
 * active — and the tooltip shows the level plus what changed in that bucket.
 * Crosshair + tooltip on hover/touch; a hidden table for screen readers.
 */

import { useMemo, useRef, useState } from 'react';

export interface RangePoint {
  /** Bucket start, ISO. */
  at: string;
  /** Level at the end of the bucket (what the line plots). */
  value: number;
  /** Lines of detail for the tooltip, e.g. "+3 new". */
  detail: string[];
}

const W = 720;
const H = 220;
const PAD = { top: 12, right: 12, bottom: 26, left: 40 };

function niceMax(v: number) {
  if (v <= 4) return 4;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= v) return m * pow;
  return 10 * pow;
}

export default function RangeChart({
  points,
  label,
  formatAt,
}: {
  points: RangePoint[];
  label: string;
  formatAt: (iso: string) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const geo = useMemo(() => {
    const max = niceMax(Math.max(1, ...points.map((p) => p.value)));
    const innerW = W - PAD.left - PAD.right;
    const innerH = H - PAD.top - PAD.bottom;
    const x = (i: number) => PAD.left + (points.length <= 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
    const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
    const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
    const area = points.length
      ? `${path} L${x(points.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`
      : '';
    const ticks = [0, max / 2, max];
    const labelIdx = points.length <= 1 ? [0] : [0, Math.floor((points.length - 1) / 2), points.length - 1];
    return { max, x, y, path, area, ticks, labelIdx, innerW };
  }, [points]);

  if (points.length === 0) {
    return <p className="py-10 text-center text-sm text-gray-500">No data in this range.</p>;
  }

  const onMove = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * W;
    const t = (px - PAD.left) / geo.innerW;
    const i = Math.round(t * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  };

  const h = hover !== null ? points[hover] : null;
  const hx = hover !== null ? geo.x(hover) : 0;

  return (
    <div className="relative">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full touch-none select-none"
        role="img"
        aria-label={label}
        onMouseMove={(e) => onMove(e.clientX)}
        onMouseLeave={() => setHover(null)}
        onTouchStart={(e) => onMove(e.touches[0].clientX)}
        onTouchMove={(e) => onMove(e.touches[0].clientX)}
        onTouchEnd={() => setHover(null)}
      >
        {geo.ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={geo.y(t)} y2={geo.y(t)} stroke="#e5e7eb" strokeWidth={1} />
            <text x={PAD.left - 6} y={geo.y(t) + 4} textAnchor="end" fontSize={11} fill="#6b7280">
              {Math.round(t).toLocaleString('en-TT')}
            </text>
          </g>
        ))}
        {geo.labelIdx.map((i, k) => (
          <text
            key={`${i}-${k}`}
            x={geo.x(i)}
            y={H - 6}
            textAnchor={k === 0 ? 'start' : k === geo.labelIdx.length - 1 ? 'end' : 'middle'}
            fontSize={11}
            fill="#6b7280"
          >
            {formatAt(points[i].at)}
          </text>
        ))}
        <path d={geo.area} fill="#199356" opacity={0.08} />
        <path d={geo.path} fill="none" stroke="#199356" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {points.length === 1 ? <circle cx={geo.x(0)} cy={geo.y(points[0].value)} r={4} fill="#199356" /> : null}
        {h ? (
          <g pointerEvents="none">
            <line x1={hx} x2={hx} y1={PAD.top} y2={H - PAD.bottom} stroke="#9ca3af" strokeWidth={1} strokeDasharray="3 3" />
            <circle cx={hx} cy={geo.y(h.value)} r={5} fill="#199356" stroke="#fff" strokeWidth={2} />
          </g>
        ) : null}
      </svg>

      {h ? (
        <div
          className="pointer-events-none absolute top-0 z-10 min-w-[9rem] rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs shadow-md"
          style={{
            left: `${(hx / W) * 100}%`,
            transform: hx / W > 0.6 ? 'translateX(calc(-100% - 8px))' : 'translateX(8px)',
          }}
        >
          <p className="font-semibold text-gray-900">{formatAt(h.at)}</p>
          <p className="mt-0.5 tabular-nums text-gray-900">{h.value.toLocaleString('en-TT')}</p>
          {h.detail.map((d) => (
            <p key={d} className="tabular-nums text-gray-600">{d}</p>
          ))}
        </div>
      ) : null}

      <table className="sr-only">
        <caption>{label}</caption>
        <tbody>
          {points.map((p) => (
            <tr key={p.at}>
              <th scope="row">{formatAt(p.at)}</th>
              <td>{p.value}</td>
              <td>{p.detail.join(', ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
