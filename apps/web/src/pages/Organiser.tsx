import { useEffect, useMemo, useState } from 'react';
import { PLAN_2_2, PLAN_3_1, REPLAY_SCENARIOS } from '@festiflow/contracts';
import type { Comparison, FestiEvent, HealthBody, Plan, SessionPrincipal, SimulationModule } from '@festiflow/contracts';
import { simulationModule } from '@festiflow/simulation';
import { mockSimulationModule } from '@festiflow/mocks/simulation';
import { api, data, getHealth } from '../lib/api.ts';
import { describeError } from '../lib/errors.ts';
import { formatClock, formatDuration } from '../lib/serverTime.ts';
import { usePoll } from '../lib/usePoll.ts';
import { StaffSignIn, useStaffSession } from '../components/StaffSignIn.tsx';
import { VenueMap } from '../components/VenueMap.tsx';
import { ComparisonView } from '../components/ComparisonView.tsx';

export function Organiser() {
  const { principal, setPrincipal, checked } = useStaffSession('organiser');
  if (!checked) return <section className="card" aria-busy="true"><p className="muted">Loading…</p></section>;
  if (!principal) return <StaffSignIn role="organiser" onSignedIn={setPrincipal} />;
  return <Cockpit principal={principal} />;
}

/** Browser-side simulation for synthetic rehearsals: the real module, or the labelled mock in local-dev only. */
function pickRehearsalModule(health: HealthBody | null): { mod: SimulationModule | null; mock: boolean } {
  if (simulationModule.implementationStatus === 'implemented') return { mod: simulationModule, mock: false };
  if (health?.mode === 'local-dev') return { mod: mockSimulationModule, mock: true };
  return { mod: null, mock: false };
}

function Cockpit({ principal }: { principal: SessionPrincipal }) {
  const eventId = principal.eventId;
  const [event, setEvent] = useState<FestiEvent | null>(null);
  const [health, setHealth] = useState<HealthBody | null>(null);
  const [alt, setAlt] = useState<Plan>(PLAN_3_1);
  const [live, setLive] = useState<Comparison | null>(null);
  const [liveErr, setLiveErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scenario, setScenario] = useState(0);
  const [clockMsg, setClockMsg] = useState<string | null>(null);

  useEffect(() => {
    data(api.event(eventId)).then((r) => setEvent(r.event), () => {});
    getHealth().then(setHealth, () => {});
  }, [eventId]);

  const snap = usePoll(async () => (await data(api.snapshot(eventId))).snapshot, [eventId]);
  const { mod, mock } = pickRehearsalModule(health);

  const baseline = PLAN_2_2;
  const workersUsed = Object.values(alt.workers).reduce((a, b) => a + b, 0);
  const totalWorkers = event?.trainedWorkers ?? 4;

  async function compareLive() {
    setBusy(true);
    setLiveErr(null);
    try {
      setLive((await data(api.compare(eventId, { baselinePlanId: baseline.id, plans: [baseline, alt] }))).comparison);
    } catch (e) {
      setLiveErr(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  const rehearsal = useMemo(() => {
    if (!mod || !event) return null;
    const sc = REPLAY_SCENARIOS[scenario]!;
    try {
      // The replay fixture is re-targeted at this cockpit's event; demand and assumptions are unchanged.
      const snapshot = { ...sc.request.snapshot, eventId: event.id };
      return { comparison: mod.comparePlans(event, { ...sc.request, eventId: event.id, snapshot, plans: [baseline, alt] }), error: null };
    } catch (e) {
      return { comparison: null, error: describeError(e) };
    }
  }, [mod, event, scenario, alt, baseline]);

  async function advance(seconds: number) {
    try {
      const r = await data(api.demoClock({ advanceSeconds: seconds }));
      setClockMsg(`Demo clock now ${formatClock(r.now)} (offset ${r.offsetSeconds} s)`);
      snap.refresh();
    } catch (e) {
      setClockMsg(describeError(e));
    }
  }

  if (!event) return <section className="card" aria-busy="true"><p className="muted">Loading cockpit…</p></section>;
  const queueStalls = event.stalls.filter((s) => s.kind === 'queue');

  return (
    <div className="cockpit">
      <section className="card span-2">
        <h2>Organiser cockpit · {event.name}</h2>
        {snap.stale && <p role="status" className="error">Live data paused: two updates failed. Last update {formatClock(snap.lastOkAt)}.</p>}
        {snap.last ? (
          <div className="grid-2">
            <VenueMap event={event} snapshot={snap.last} title="Live venue map" />
            <div>
              <h3>Live queues <span className="source-tag source-live">LIVE</span></h3>
              <table className="data">
                <thead><tr><th scope="col">Stall</th><th scope="col">Waiting</th><th scope="col">Called</th><th scope="col">Open counters</th><th scope="col">Service time</th></tr></thead>
                <tbody>
                  {snap.last.queues.map((q) => (
                    <tr key={q.stallId}>
                      <th scope="row">{event.stalls.find((s) => s.id === q.stallId)?.name}</th>
                      <td data-testid={`live-waiting-${q.stallId}`}>{q.waiting}</td><td>{q.called}</td><td>{q.servingWorkers}</td>
                      <td>{formatDuration(q.serviceSeconds)} <small className="muted">({q.serviceSecondsSource})</small></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="fine">Sampled {formatClock(snap.last.sampledAt)} · version {snap.last.version}. Opt-in zone counts are not a crowd-safety assessment.</p>
            </div>
          </div>
        ) : snap.lastOkAt === null && snap.failures > 0 ? <p role="alert" className="error">{describeError(snap.error)}</p> : <p className="muted">Loading live snapshot…</p>}
      </section>

      <section className="card">
        <h3>Staffing plans</h3>
        <p>Baseline: <strong>{baseline.label}</strong>. Proposed alternative ({workersUsed}/{totalWorkers} trained workers):</p>
        {queueStalls.map((s) => (
          <div key={s.id} className="stepper">
            <span id={`lbl-${s.id}`}>{s.name}</span>
            <button aria-label={`Fewer workers at ${s.name}`} onClick={() => setAlt((p) => ({ ...p, id: 'plan-custom', label: 'Custom', workers: { ...p.workers, [s.id]: Math.max(0, (p.workers[s.id] ?? 0) - 1) } }))}>−</button>
            <output aria-labelledby={`lbl-${s.id}`}>{alt.workers[s.id] ?? 0}</output>
            <button aria-label={`More workers at ${s.name}`} disabled={workersUsed >= totalWorkers} onClick={() => setAlt((p) => ({ ...p, id: 'plan-custom', label: 'Custom', workers: { ...p.workers, [s.id]: (p.workers[s.id] ?? 0) + 1 } }))}>+</button>
          </div>
        ))}
        <p className="fine">Plan label: {Object.entries(alt.workers).map(([k, v]) => `${v} ${k}`).join(' + ')}</p>
        <button className="primary" onClick={compareLive} disabled={busy} data-testid="compare-live">Compare with live counts</button>
        {liveErr && <p role="alert" className="error">{liveErr}</p>}
        {live && <ComparisonView event={event} comparison={live} plans={[baseline, alt]} />}
      </section>

      <section className="card">
        <p className="fine"><a href="/venue">Open the venue view</a>: 1,000-visitor replay, paired comparison and decision panel.</p>
        <h3>Rehearsal: carol concert surge <span className="source-tag source-rehearsal">SYNTHETIC</span>{mock && <span className="source-tag source-mock">MOCK MODULE</span>}</h3>
        <p className="fine">80 simultaneous synthetic visitors, no travel time, 60 s per guest per worker. Never mixed with live queues.</p>
        <label htmlFor="scenario">Demand</label>
        <select id="scenario" value={scenario} onChange={(e) => setScenario(Number(e.target.value))}>
          {REPLAY_SCENARIOS.map((s, i) => <option key={i} value={i}>{s.request.snapshot.queues.map((q) => `${q.waiting} ${q.stallId}`).join(' / ')}</option>)}
        </select>
        {!mod && <p role="alert">The simulation module is not available in this build yet.</p>}
        {rehearsal?.error && <p role="alert" className="error">{rehearsal.error}</p>}
        {rehearsal?.comparison && <ComparisonView event={event} comparison={rehearsal.comparison} plans={[baseline, alt]} />}
      </section>

      {health && health.mode !== 'aws' && (
        <section className="card span-2">
          <h3>Demo clock <span className="source-tag">LOCAL ONLY</span></h3>
          <p className="fine">Moves server time for this local demo only, e.g. to show the 18:06 call and 18:08 expiry.</p>
          <button onClick={() => advance(60)}>+1 min</button> <button onClick={() => advance(180)}>+3 min</button> <button onClick={() => advance(-60)}>−1 min</button>
          {clockMsg && <p role="status">{clockMsg}</p>}
        </section>
      )}
    </div>
  );
}
