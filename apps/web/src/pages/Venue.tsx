/**
 * Venue view: the synthetic 1,000-visitor rehearsal and the live market, kept in
 * separate tabs with different colours, labels and watermarks so they can never
 * be confused. The rehearsal runs the real simulation in a Web Worker and works
 * offline; live needs an organiser session and shows aggregate counts only.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { PLAN_2_2, PLAN_3_1, REPLAY_SCENARIOS, SURGE_CONFIG, makeWinterMarketEvent } from '@festiflow/contracts';
import type { FestiEvent, Plan, SessionPrincipal } from '@festiflow/contracts';
import { simulationModule } from '@festiflow/simulation';
import { api, data } from '../lib/api.ts';
import { describeError } from '../lib/errors.ts';
import { formatClock } from '../lib/serverTime.ts';
import { usePoll } from '../lib/usePoll.ts';
import { runRehearsal } from '../lib/rehearsal.ts';
import type { PackedRun } from '../lib/replay.ts';
import { pairedSeries } from '../lib/paired.ts';
import { StaffSignIn, useStaffSession } from '../components/StaffSignIn.tsx';
import { VenueScene } from '../components/scene/VenueScene.tsx';
import { PairedChart } from '../components/PairedChart.tsx';
import { DecisionPanel } from '../components/DecisionPanel.tsx';

type Tab = 'rehearsal' | 'live';

export function Venue({ initialTab }: { initialTab: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const tabs: Array<{ id: Tab; label: string }> = [{ id: 'rehearsal', label: 'Rehearsal · synthetic' }, { id: 'live', label: 'Live market' }];
  const refs = useRef<Record<Tab, HTMLButtonElement | null>>({ rehearsal: null, live: null });
  function onKey(e: ReactKeyboardEvent) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const next: Tab = tab === 'rehearsal' ? 'live' : 'rehearsal';
    setTab(next);
    refs.current[next]?.focus();
  }
  useEffect(() => { history.replaceState(null, '', `/venue?view=${tab}`); }, [tab]);
  return (
    <div className="venue-page">
      <div role="tablist" aria-label="Venue view" className="tabs" onKeyDown={onKey}>
        {tabs.map((t) => (
          <button
            key={t.id}
            ref={(el) => { refs.current[t.id] = el; }}
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className={`tab tab-${t.id}`}
            onClick={() => setTab(t.id)}
            data-testid={`tab-${t.id}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className={`tabpanel panel-${tab}`}>
        {tab === 'rehearsal' ? <Rehearsal /> : <LiveGate />}
      </div>
    </div>
  );
}

function Rehearsal() {
  // The rehearsal is fixture-based by design: the seeded winter market, not live data.
  const event = useMemo(() => makeWinterMarketEvent(), []);
  const [plan, setPlan] = useState<Plan>(PLAN_2_2);
  const [state, setState] = useState<{ kind: 'loading' } | { kind: 'ready'; run: PackedRun; ms: number; where: string } | { kind: 'error'; message: string }>({ kind: 'loading' });
  const [scenario, setScenario] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading' });
    runRehearsal(event, { ...SURGE_CONFIG, plan }).then(
      (r) => { if (!cancelled) setState({ kind: 'ready', run: r.packed, ms: r.computeMs, where: r.where }); },
      (e) => { if (!cancelled) setState({ kind: 'error', message: describeError(e) }); },
    );
    return () => { cancelled = true; };
  }, [event, plan]);

  const plans = [PLAN_2_2, PLAN_3_1];
  const panels = REPLAY_SCENARIOS.slice(0, 2).map((sc) => {
    const cmp = simulationModule.comparePlans(event, { ...sc.request, plans });
    const q = sc.request.snapshot.queues;
    return {
      title: `${q.map((x) => `${x.waiting} ${event.stalls.find((s) => s.id === x.stallId)?.name.toLowerCase()}`).join(' / ')}`,
      subtitle: `Recommended: ${plans.find((p) => p.id === cmp.recommendedPlanId)?.label}`,
      series: pairedSeries(sc.request.snapshot, plans),
      recommendedPlanId: cmp.recommendedPlanId,
    };
  });
  const chosen = REPLAY_SCENARIOS[scenario]!;
  const comparison = simulationModule.comparePlans(event, { ...chosen.request, plans });

  return (
    <div className="cockpit">
      <section className="card span-2 synthetic-frame">
        <h2>Carol concert surge · rehearsal <span className="source-tag source-rehearsal">SYNTHETIC</span></h2>
        <p className="fine">
          {SURGE_CONFIG.visitorCount.toLocaleString()} simulated visitors, seed {SURGE_CONFIG.seed}, {SURGE_CONFIG.durationSeconds / 60} minutes at {SURGE_CONFIG.tickSeconds} s ticks,
          {' '}{Object.values(SURGE_CONFIG.serviceSeconds)[0]} s per guest per worker (assumed). Same seed and inputs always give the same run. Not live data.
        </p>
        <fieldset className="seg">
          <legend>Staffing in the replay</legend>
          {plans.map((p) => (
            <label key={p.id}><input type="radio" name="rehearsal-plan" checked={plan.id === p.id} onChange={() => setPlan(p)} /> {p.label}</label>
          ))}
        </fieldset>
        {state.kind === 'loading' && <p role="status" aria-busy="true" className="scene-loading">Simulating {SURGE_CONFIG.visitorCount.toLocaleString()} visitors…</p>}
        {state.kind === 'error' && <p role="alert" className="error">Rehearsal unavailable: {state.message}</p>}
        {state.kind === 'ready' && (
          <>
            <VenueScene event={event} mode="synthetic" run={state.run} />
            <p className="fine" data-testid="rehearsal-meta">Computed in {state.ms} ms ({state.where === 'worker' ? 'Web Worker' : 'main thread'}) · {state.run.frameCount} frames · plan {plans.find((p) => p.id === state.run.planId)?.label}.</p>
          </>
        )}
      </section>

      <section className="card span-2">
        <h3>Paired comparison: same demand, two plans <span className="source-tag source-rehearsal">SYNTHETIC</span></h3>
        <PairedChart
          panels={panels}
          caption="People remaining (waiting or being served) after a sudden crowd, if staffing changes now. Same assumptions as the live comparison: no new arrivals, no travel, 60 s per guest per worker. The winner reverses when demand is balanced."
        />
      </section>

      <section className="card span-2">
        <label htmlFor="decision-scenario">Decide for demand</label>{' '}
        <select id="decision-scenario" value={scenario} onChange={(e) => setScenario(Number(e.target.value))}>
          {REPLAY_SCENARIOS.map((s, i) => <option key={i} value={i}>{s.request.snapshot.queues.map((q) => `${q.waiting} ${q.stallId}`).join(' / ')}</option>)}
        </select>
        {/* keyed by scenario: an approval never carries over to different demand */}
        <DecisionPanel key={scenario} event={event} comparison={comparison} plans={plans} sourceLabel="SYNTHETIC" />
      </section>
    </div>
  );
}

function LiveGate() {
  const { principal, setPrincipal, checked } = useStaffSession('organiser');
  if (!checked) return <section className="card" aria-busy="true"><p className="muted">Checking your session…</p></section>;
  if (!principal) {
    return (
      <>
        <p className="fine" role="note">The live view needs an organiser session. Guests and vendors are refused by the server.</p>
        <StaffSignIn role="organiser" onSignedIn={setPrincipal} />
      </>
    );
  }
  return <Live principal={principal} />;
}

function useOnline(): boolean {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

function Live({ principal }: { principal: SessionPrincipal }) {
  const online = useOnline();
  const [event, setEvent] = useState<FestiEvent | null>(null);
  const [eventErr, setEventErr] = useState<string | null>(null);
  useEffect(() => { data(api.event(principal.eventId)).then((r) => setEvent(r.event), (e) => setEventErr(describeError(e))); }, [principal.eventId]);
  const snap = usePoll(async () => (await data(api.snapshot(principal.eventId))).snapshot, [principal.eventId], online);
  if (eventErr) return <section className="card"><p role="alert" className="error">{eventErr}</p></section>;
  if (!event) return <section className="card" aria-busy="true"><p className="muted">Loading venue…</p></section>;
  return (
    <section className="card live-frame">
      <h2>{event.name} · now <span className="source-tag source-live">LIVE</span></h2>
      <p className="fine">Queue counts come from tickets. Zone counts come only from phones that opted in, are forgotten after 60 s, and never include positions or trails. This is not a crowd-safety assessment.</p>
      {snap.last ? (
        <VenueScene event={event} mode="live" snapshot={snap.last} stale={snap.stale} offline={!online} lastUpdated={formatClock(snap.lastOkAt)} />
      ) : snap.lastOkAt === null && snap.failures > 0 ? (
        <p role="alert" className="error">{describeError(snap.error)}</p>
      ) : !online ? (
        <p role="status">You are offline. The live view will load when the connection returns.</p>
      ) : (
        <p className="muted" aria-busy="true">Loading live counts…</p>
      )}
    </section>
  );
}
