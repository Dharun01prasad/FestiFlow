/**
 * Organiser decision panel: the recommendation with its benefit AND its downside,
 * stated in plain words from a real Comparison. Approval is recorded only in this
 * browser session; FestiFlow never moves staff by itself.
 */
import { useState } from 'react';
import type { Comparison, FestiEvent, Plan } from '@festiflow/contracts';
import { formatDuration } from '../lib/serverTime.ts';

export function DecisionPanel({ event, comparison, plans, sourceLabel }: { event: FestiEvent; comparison: Comparison; plans: Plan[]; sourceLabel: string }) {
  const [decision, setDecision] = useState<{ planId: string; at: string } | null>(null);
  const label = (id: string) => plans.find((p) => p.id === id)?.label ?? id;
  const stall = (id: string) => event.stalls.find((s) => s.id === id)?.name ?? id;
  const base = comparison.results.find((r) => r.planId === comparison.baselinePlanId);
  const rec = comparison.results.find((r) => r.planId === comparison.recommendedPlanId);
  const keepBaseline = comparison.recommendedPlanId === comparison.baselinePlanId;
  const alternatives = comparison.results.filter((r) => r.planId !== comparison.baselinePlanId);
  return (
    <section className="decision" aria-labelledby="decision-h" data-testid="decision-panel">
      <h3 id="decision-h">Decision <span className="source-tag">{sourceLabel}</span></h3>
      {keepBaseline ? (
        <>
          <p className="decision-head">Keep <strong>{label(comparison.baselinePlanId)}</strong>{comparison.tie ? ' (another plan is equally fast, so nothing changes)' : ''}.</p>
          <ul>
            {alternatives.map((a) => (
              <li key={a.planId}>
                {label(a.planId)} would clear in {a.clearSeconds === null ? 'never (a stall has no worker)' : formatDuration(a.clearSeconds)}
                {' '}instead of {base?.clearSeconds == null ? '—' : formatDuration(base.clearSeconds)}.
                {a.downsides.length > 0 && ` It would slow ${a.downsides.map((d) => `${stall(d.stallId)} from ${formatDuration(d.baselineSeconds)} to ${d.planSeconds === null ? 'never' : formatDuration(d.planSeconds)}`).join(', ')}.`}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <p className="decision-head">Switch to <strong>{label(comparison.recommendedPlanId)}</strong>.</p>
          <dl className="tradeoff">
            <div className="benefit">
              <dt>Benefit</dt>
              <dd>Everyone is served {rec?.benefitSeconds != null ? formatDuration(rec.benefitSeconds) : '—'} sooner ({base?.clearSeconds != null ? formatDuration(base.clearSeconds) : '—'} → {rec?.clearSeconds != null ? formatDuration(rec.clearSeconds) : '—'}).</dd>
            </div>
            <div className="downside">
              <dt>Downside</dt>
              <dd>
                {rec && rec.downsides.length > 0
                  ? rec.downsides.map((d) => `${stall(d.stallId)} takes longer: ${formatDuration(d.baselineSeconds)} → ${d.planSeconds === null ? 'never' : formatDuration(d.planSeconds)}`).join('; ')
                  : 'No stall clears later than today.'}
              </dd>
            </div>
          </dl>
        </>
      )}
      <details>
        <summary>Assumptions</summary>
        <ul className="fine">{comparison.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
      </details>
      <div className="decision-actions">
        <button type="button" className="primary" onClick={() => setDecision({ planId: comparison.recommendedPlanId, at: new Date().toLocaleTimeString() })} data-testid="approve">
          {keepBaseline ? 'Confirm: keep current staffing' : `Approve ${label(comparison.recommendedPlanId)}`}
        </button>
        {decision && <p role="status">Recorded at {decision.at} in this browser only: {label(decision.planId)}. Tell the team; FestiFlow does not reassign staff.</p>}
      </div>
    </section>
  );
}
