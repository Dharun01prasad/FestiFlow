import type { Comparison, FestiEvent, Plan } from '@festiflow/contracts';
import { formatDuration } from '../lib/serverTime.ts';

const mins = (s: number | null) => (s === null ? 'never (no staff)' : formatDuration(s));

/** Decision panel: every plan's clearing time, the benefit, and the downside. Staff approve; nothing auto-applies. */
export function ComparisonView({ event, comparison, plans }: { event: FestiEvent; comparison: Comparison; plans: Plan[] }) {
  const name = (id: string) => event.stalls.find((s) => s.id === id)?.name ?? id;
  const label = (id: string) => plans.find((p) => p.id === id)?.label ?? id;
  const rec = comparison.results.find((r) => r.planId === comparison.recommendedPlanId)!;
  const keepBaseline = comparison.recommendedPlanId === comparison.baselinePlanId;
  return (
    <div className="comparison" data-testid="comparison" aria-live="polite">
      <p className="verdict">
        <span className={`source-tag source-${comparison.source}`}>{comparison.source === 'live' ? 'LIVE COUNTS' : `SYNTHETIC · seed ${comparison.seed}`}</span>{' '}
        {keepBaseline
          ? <><strong data-testid="verdict">Keep {label(comparison.baselinePlanId)}</strong>{comparison.tie ? ': the alternative is no faster (tie).' : ': it clears soonest.'}</>
          : <><strong data-testid="verdict">Consider {label(rec.planId)}</strong>: everyone served {formatDuration(rec.benefitSeconds)} sooner ({mins(rec.clearSeconds)} vs {mins(comparison.results.find((r) => r.planId === comparison.baselinePlanId)!.clearSeconds)}).</>}
      </p>
      <table className="data">
        <thead>
          <tr><th scope="col">Plan</th>{rec.stalls.map((s) => <th key={s.stallId} scope="col">{name(s.stallId)}</th>)}<th scope="col">All served</th></tr>
        </thead>
        <tbody>
          {comparison.results.map((r) => (
            <tr key={r.planId} className={r.planId === comparison.recommendedPlanId ? 'recommended' : ''}>
              <th scope="row">{label(r.planId)}{r.planId === comparison.baselinePlanId ? ' (baseline)' : ''}</th>
              {r.stalls.map((s) => <td key={s.stallId}>{s.demand} guests · {s.workers} staff · {mins(s.clearSeconds)}</td>)}
              <td><strong>{mins(r.clearSeconds)}</strong></td>
            </tr>
          ))}
        </tbody>
      </table>
      {comparison.results.filter((r) => r.planId !== comparison.baselinePlanId).map((r) => (
        <div key={r.planId} className="tradeoff">
          <p><strong>{label(r.planId)}</strong>: benefit {r.benefitSeconds === null ? 'n/a' : r.benefitSeconds >= 0 ? `${formatDuration(r.benefitSeconds)} sooner overall` : `${formatDuration(-r.benefitSeconds)} later overall`}.</p>
          {r.downsides.length > 0 ? (
            <ul className="downsides">{r.downsides.map((d) => <li key={d.stallId}>Downside: {name(d.stallId)} takes {mins(d.planSeconds)} instead of {mins(d.baselineSeconds)}.</li>)}</ul>
          ) : <p className="fine">No stall gets slower.</p>}
        </div>
      ))}
      <details><summary>Assumptions</summary><ul>{comparison.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul></details>
      <p className="fine">An estimate of time to clear current queues, not measured waiting. Staff decide; nothing changes automatically.</p>
    </div>
  );
}
