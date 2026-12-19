/**
 * Paired comparison: people remaining (waiting or being served), minute by minute, for the same demand
 * under two staffing plans. Step lines (service happens in whole service slots),
 * one panel per demand scenario, shared y scale so panels compare honestly.
 */
import { useId, useState } from 'react';
import type { PairedSeries } from '../lib/paired.ts';

// Categorical slots 1-2 of the validated default palette (light surface).
const SERIES = ['#257DE0', '#F47230'];
const DASH = ['', '6 4'];

export interface PairedPanel { title: string; subtitle: string; series: PairedSeries[]; recommendedPlanId: string }

export function PairedChart({ panels, caption }: { panels: PairedPanel[]; caption: string }) {
  const yMax = Math.max(1, ...panels.flatMap((p) => p.series.flatMap((s) => s.points.map((pt) => pt.waiting))));
  const xMax = Math.max(1, ...panels.flatMap((p) => p.series.flatMap((s) => s.points.map((pt) => pt.minute))));
  const labels = panels[0]?.series.map((s) => s.label) ?? [];
  return (
    <figure className="paired">
      <figcaption>{caption}</figcaption>
      <ul className="legend" aria-label="Plans">
        {labels.map((l, i) => (
          <li key={l}><svg width="22" height="8" aria-hidden="true"><line x1="1" y1="4" x2="21" y2="4" stroke={SERIES[i]} strokeWidth="2" strokeDasharray={DASH[i]} /></svg>{l}</li>
        ))}
      </ul>
      <div className="paired-panels">
        {panels.map((p) => <Panel key={p.title} panel={p} yMax={yMax} xMax={xMax} />)}
      </div>
      <details>
        <summary>Show the numbers as a table</summary>
        {panels.map((p) => (
          <table key={p.title} className="data">
            <caption>{p.title}: people remaining (waiting or being served)</caption>
            <thead><tr><th scope="col">Minute</th>{p.series.map((s) => <th key={s.planId} scope="col">{s.label}</th>)}</tr></thead>
            <tbody>
              {p.series[0]!.points.filter((pt) => pt.minute % 5 === 0 || pt.minute === p.series[0]!.points.length - 1).map((pt) => (
                <tr key={pt.minute}><th scope="row">{pt.minute}</th>{p.series.map((s) => <td key={s.planId}>{s.points[pt.minute]?.waiting ?? '—'}</td>)}</tr>
              ))}
            </tbody>
          </table>
        ))}
      </details>
    </figure>
  );
}

const W = 340, H = 200, M = { l: 40, r: 12, t: 14, b: 30 };

function Panel({ panel, yMax, xMax }: { panel: PairedPanel; yMax: number; xMax: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const titleId = useId();
  const x = (m: number) => M.l + (m / xMax) * (W - M.l - M.r);
  const y = (v: number) => H - M.b - (v / yMax) * (H - M.t - M.b);
  const step = (pts: PairedSeries['points']) => pts.map((pt, i) => (i === 0 ? `M${x(pt.minute)},${y(pt.waiting)}` : `H${x(pt.minute)}V${y(pt.waiting)}`)).join('');
  const yTicks = niceTicks(yMax);
  const xTicks = Array.from({ length: Math.floor(xMax / 10) + 1 }, (_, i) => i * 10);
  const rec = panel.series.find((s) => s.planId === panel.recommendedPlanId);
  return (
    <div className="paired-panel">
      <h4 id={titleId}>{panel.title}</h4>
      <p className="fine">{panel.subtitle}</p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-labelledby={titleId}
        aria-describedby={`${titleId}-d`}
        onPointerMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          const m = Math.round(((px - M.l) / (W - M.l - M.r)) * xMax);
          setHover(m >= 0 && m <= xMax ? m : null);
        }}
        onPointerLeave={() => setHover(null)}
      >
        <desc id={`${titleId}-d`}>People remaining (waiting or being served). {panel.series.map((s) => `${s.label} clears in ${s.clearSeconds === null ? 'never' : `${s.clearSeconds / 60} minutes`}`).join('; ')}. Recommended: {rec?.label}.</desc>
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} stroke="#E3E8EE" />
            <text x={M.l - 6} y={y(v)} textAnchor="end" dominantBaseline="middle" className="axis">{v}</text>
          </g>
        ))}
        {xTicks.map((m) => <text key={m} x={x(m)} y={H - M.b + 16} textAnchor="middle" className="axis">{m}</text>)}
        <text x={W - M.r} y={H - 2} textAnchor="end" className="axis">minutes</text>
        <line x1={M.l} x2={W - M.r} y1={y(0)} y2={y(0)} stroke="#9AA9B8" />
        {panel.series.map((s, i) => (
          <path key={s.planId} d={step(s.points)} fill="none" stroke={SERIES[i]} strokeWidth="2" strokeDasharray={DASH[i]} strokeLinejoin="round" />
        ))}
        {panel.series.map((s, i) => s.clearSeconds !== null && (
          <g key={`c-${s.planId}`}>
            <circle cx={x(s.clearSeconds / 60)} cy={y(0)} r="4" fill={SERIES[i]} stroke="#fff" strokeWidth="2" />
            <text x={x(s.clearSeconds / 60)} y={y(0) - 10 - i * 12} textAnchor="middle" className="direct">{s.label}: {s.clearSeconds / 60} min</text>
          </g>
        ))}
        {hover !== null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={M.t} y2={y(0)} stroke="#666" strokeDasharray="2 3" />
            <rect x={Math.min(x(hover) + 6, W - 130)} y={M.t} width="124" height={18 + panel.series.length * 14} rx="4" fill="#fff" stroke="#C9D3DD" />
            <text x={Math.min(x(hover) + 12, W - 124)} y={M.t + 13} className="tip">Minute {hover}</text>
            {panel.series.map((s, i) => (
              <text key={s.planId} x={Math.min(x(hover) + 12, W - 124)} y={M.t + 27 + i * 14} className="tip">
                <tspan fill={SERIES[i]}>■</tspan> {s.label}: {s.points[hover]?.waiting ?? 0} remaining
              </text>
            ))}
          </g>
        )}
      </svg>
    </div>
  );
}

function niceTicks(max: number): number[] {
  const step = max <= 20 ? 5 : max <= 50 ? 10 : max <= 100 ? 20 : Math.ceil(max / 5 / 10) * 10;
  return Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step);
}
