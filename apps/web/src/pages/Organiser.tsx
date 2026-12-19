import { useEffect, useMemo, useState } from 'react';
import { PLAN_2_2, PLAN_3_1, REPLAY_SCENARIOS, isSeededEvent } from '@festiflow/contracts';
import type { Comparison, FestiEvent, HealthBody, Plan, SessionPrincipal, SimulationModule, Snapshot, StaffCode } from '@festiflow/contracts';
import { simulationModule } from '@festiflow/simulation';
import { mockSimulationModule } from '@festiflow/mocks/simulation';
import { api, data, getHealth } from '../lib/api.ts';
import { describeError } from '../lib/errors.ts';
import { formatClock, formatDuration } from '../lib/serverTime.ts';
import { usePoll } from '../lib/usePoll.ts';
import { blankForm, copyAsNew, fromEvent } from '../lib/eventSetup.ts';
import { StaffSignIn, useStaffSession } from '../components/StaffSignIn.tsx';
import { VenueMap } from '../components/VenueMap.tsx';
import { ComparisonView } from '../components/ComparisonView.tsx';
import { EventSetupForm } from '../components/EventSetupForm.tsx';
import type { SaveResult } from '../components/EventSetupForm.tsx';
import { StaffCodesCard } from '../components/StaffCodesCard.tsx';

type View = 'live' | 'setup' | 'codes' | 'new';

export function Organiser() {
  const { principal, setPrincipal, checked } = useStaffSession('organiser');
  if (!checked) return <section className="card" aria-busy="true"><p className="muted">Loading…</p></section>;
  if (!principal) return <StaffSignIn role="organiser" onSignedIn={setPrincipal} />;
  return <OrganiserHome principal={principal} onPrincipal={setPrincipal} />;
}

function initialView(): View {
  const v = new URLSearchParams(window.location.search).get('view');
  return v === 'setup' || v === 'codes' || v === 'new' ? v : 'live';
}

function OrganiserHome({ principal, onPrincipal }: { principal: SessionPrincipal; onPrincipal: (p: SessionPrincipal | null) => void }) {
  const eventId = principal.eventId;
  const [event, setEvent] = useState<FestiEvent | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [codes, setCodes] = useState<StaffCode[] | null>(null);
  const [view, setView] = useState<View>(initialView);
  const [notice, setNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState(() => blankForm());
  const seeded = isSeededEvent(eventId);

  useEffect(() => {
    setEvent(null);
    setCodes(null);
    data(api.event(eventId)).then((r) => setEvent(r.event), (e) => setLoadErr(describeError(e)));
    data(api.staffCodes(eventId)).then((r) => setCodes(r.staffCodes), () => setCodes([]));
  }, [eventId]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    q.delete('event');
    if (view === 'live') q.delete('view'); else q.set('view', view);
    const s = q.toString();
    history.replaceState(null, '', `/organiser${s ? `?${s}` : ''}`);
  }, [view]);

  function go(v: View) { setNotice(null); setView(v); }
  function startNew(from: 'blank' | 'copy') {
    setDraft(from === 'copy' && event ? copyAsNew(event, `${event.name} (copy)`) : blankForm());
    go('new');
  }
  async function signOut() {
    try { await api.endSession(); } catch { /* the cookie expires on its own */ }
    onPrincipal(null);
  }
  function saved(r: SaveResult) {
    setCodes(r.staffCodes);
    if (r.kind === 'created') {
      onPrincipal(r.principal);
      setView('codes');
      setNotice(`${r.event.name} is ready. Print the join codes and give each vendor their staff code. You are now signed in as its organiser.`);
    } else {
      setEvent(r.event);
      setNotice(`Saved version ${r.event.version}. Guests see the changes on their next refresh.`);
    }
  }

  if (loadErr) return <section className="card"><p role="alert" className="error">{loadErr}</p><button onClick={() => void signOut()}>Sign out</button></section>;
  if (!event) return <section className="card" aria-busy="true"><p className="muted">Loading your event…</p></section>;

  const tabs: Array<{ id: View; label: string }> = [{ id: 'live', label: 'Live' }, { id: 'setup', label: 'Event setup' }, { id: 'codes', label: 'Join & staff codes' }];
  return (
    <div className="stack">
      <header className="org-head card">
        <div className="org-title">
          <p className="eyebrow">{seeded ? 'Sample event · read-only' : 'Your event'}</p>
          <h2>{event.name}</h2>
          <p className="fine">{event.stalls.filter((s) => s.kind === 'queue').length} queue stalls · {event.trainedWorkers} trained staff · {event.geo ? 'location set' : 'no location set'}</p>
        </div>
        <div className="org-actions">
          <button type="button" onClick={() => startNew('blank')} data-testid="new-event">+ New event</button>
          <button type="button" onClick={() => void signOut()}>Sign out</button>
        </div>
        <nav className="subnav" aria-label="Organiser">
          {tabs.map((t) => (
            <button key={t.id} type="button" className={view === t.id || (t.id === 'setup' && view === 'new') ? 'active' : ''} aria-current={view === t.id ? 'page' : undefined} onClick={() => go(t.id)} data-testid={`org-${t.id}`}>{t.label}</button>
          ))}
        </nav>
      </header>

      {notice && view !== 'codes' && <p className="banner-ok" role="status">{notice}</p>}

      {view === 'live' && <Cockpit key={`${event.id}:${event.version}`} event={event} />}
      {view === 'setup' && (seeded ? (
        <section className="card">
          <h3>This is the sample market</h3>
          <p>The seeded demo event is read-only, so the demo always behaves the same. To set up your own stalls, staff and layout, start a new event. Copying this layout is a quick way to begin.</p>
          <button type="button" className="primary" onClick={() => startNew('copy')} data-testid="copy-layout">Copy this layout into a new event</button>{' '}
          <button type="button" onClick={() => startNew('blank')}>Start from a blank layout</button>
        </section>
      ) : <EventSetupForm key={`${event.id}:${event.version}`} initial={fromEvent(event)} existing={event} onSaved={saved} />)}
      {view === 'new' && <EventSetupForm key={`new:${draft.areas[0]?.id ?? ''}`} initial={draft} existing={null} onSaved={saved} onCancel={() => go('live')} />}
      {view === 'codes' && <StaffCodesCard event={event} codes={codes} notice={notice} />}
    </div>
  );
}

/** Browser-side simulation for synthetic rehearsals: the real module, or the labelled mock in local-dev only. */
function pickRehearsalModule(health: HealthBody | null): { mod: SimulationModule | null; mock: boolean } {
  if (simulationModule.implementationStatus === 'implemented') return { mod: simulationModule, mock: false };
  if (health?.mode === 'local-dev') return { mod: mockSimulationModule, mock: true };
  return { mod: null, mock: false };
}

function planLabel(prefix: string, event: FestiEvent, workers: Record<string, number>): string {
  const parts = Object.entries(workers).map(([id, n]) => `${n} ${event.stalls.find((s) => s.id === id)?.name.toLowerCase() ?? id}`);
  const label = `${prefix}: ${parts.join(' + ')}`;
  return label.length > 80 ? `${label.slice(0, 77)}…` : label;
}

/** The staffing in place now: one trained worker per open counter. */
function currentPlan(event: FestiEvent): Plan {
  const workers: Record<string, number> = {};
  for (const s of event.stalls.filter((x) => x.kind === 'queue')) workers[s.id] = event.lanes.filter((l) => l.stallId === s.id && l.open).length;
  return { id: 'plan-now', label: planLabel('Now', event, workers), workers };
}

function Cockpit({ event }: { event: FestiEvent }) {
  const eventId = event.id;
  const seeded = isSeededEvent(eventId);
  const [health, setHealth] = useState<HealthBody | null>(null);
  // The seeded demo keeps its fixed 2+2 vs 3+1 story; other events start from the staffing in place now.
  const baseline = useMemo(() => (seeded ? PLAN_2_2 : currentPlan(event)), [seeded, event]);
  const [alt, setAlt] = useState<Plan>(() => (seeded ? PLAN_3_1 : { ...currentPlan(event), id: 'plan-custom', label: planLabel('Proposed', event, currentPlan(event).workers) }));
  const [live, setLive] = useState<Comparison | null>(null);
  const [liveErr, setLiveErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scenario, setScenario] = useState(0);
  const queueStalls = useMemo(() => event.stalls.filter((s) => s.kind === 'queue'), [event]);
  const [crowd, setCrowd] = useState<Record<string, number>>(() => Object.fromEntries(queueStalls.map((s) => [s.id, 30])));
  const [clockMsg, setClockMsg] = useState<string | null>(null);

  useEffect(() => { getHealth().then(setHealth, () => {}); }, []);
  const snap = usePoll(async () => (await data(api.snapshot(eventId))).snapshot, [eventId]);
  const { mod, mock } = pickRehearsalModule(health);

  const workersUsed = Object.values(alt.workers).reduce((a, b) => a + b, 0);
  const totalWorkers = event.trainedWorkers;

  function setWorkers(stallId: string, n: number) {
    setAlt((p) => {
      const workers = { ...p.workers, [stallId]: Math.max(0, n) };
      return { id: 'plan-custom', label: seeded ? 'Custom' : planLabel('Proposed', event, workers), workers };
    });
  }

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
    if (!mod) return null;
    try {
      if (seeded) {
        const sc = REPLAY_SCENARIOS[scenario]!;
        // The replay fixture is re-targeted at this cockpit's event; demand and assumptions are unchanged.
        const snapshot = { ...sc.request.snapshot, eventId: event.id };
        return { comparison: mod.comparePlans(event, { ...sc.request, eventId: event.id, snapshot, plans: [baseline, alt] }), error: null };
      }
      const snapshot: Snapshot = {
        eventId: event.id, version: 1, source: 'rehearsal', seed: 0, sampledAt: new Date().toISOString(),
        queues: queueStalls.map((s) => {
          const lanes = event.lanes.filter((l) => l.stallId === s.id);
          return { stallId: s.id, waiting: crowd[s.id] ?? 0, called: 0, servingWorkers: lanes.filter((l) => l.open).length, serviceSeconds: lanes[0]?.serviceSeconds ?? 120, serviceSecondsSource: 'assumed' as const };
        }),
        zones: [],
      };
      return { comparison: mod.comparePlans(event, { eventId: event.id, snapshot, baselinePlanId: baseline.id, plans: [baseline, alt] }), error: null };
    } catch (e) {
      return { comparison: null, error: describeError(e) };
    }
  }, [mod, event, seeded, scenario, crowd, alt, baseline, queueStalls]);

  async function advance(seconds: number) {
    try {
      const r = await data(api.demoClock({ advanceSeconds: seconds }));
      setClockMsg(`Demo clock now ${formatClock(r.now)} (offset ${r.offsetSeconds} s)`);
      snap.refresh();
    } catch (e) {
      setClockMsg(describeError(e));
    }
  }

  return (
    <div className="cockpit">
      <section className="card span-2">
        <h3>Right now <span className="source-tag source-live">LIVE</span></h3>
        {snap.stale && <p role="status" className="error">Live data paused: two updates failed. Last update {formatClock(snap.lastOkAt)}.</p>}
        {snap.last ? (
          <div className="grid-2">
            <VenueMap event={event} snapshot={snap.last} title="Live venue map" />
            <div>
              <table className="data">
                <thead><tr><th scope="col">Stall</th><th scope="col">Waiting</th><th scope="col">Called</th><th scope="col">Open counters</th><th scope="col">Per guest</th></tr></thead>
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
              <p className="fine">Updated {formatClock(snap.last.sampledAt)}. Zone counts come only from phones that opted in and are not a crowd-safety assessment.</p>
            </div>
          </div>
        ) : snap.lastOkAt === null && snap.failures > 0 ? <p role="alert" className="error">{describeError(snap.error)}</p> : <p className="muted">Loading live snapshot…</p>}
      </section>

      <section className="card">
        <h3>Staffing plans</h3>
        <p>Current: <strong>{baseline.label}</strong>. Try moving staff ({workersUsed}/{totalWorkers} trained staff used):</p>
        {queueStalls.map((s) => (
          <div key={s.id} className="stepper">
            <span id={`lbl-${s.id}`}>{s.name}</span>
            <button aria-label={`Fewer workers at ${s.name}`} onClick={() => setWorkers(s.id, (alt.workers[s.id] ?? 0) - 1)}>−</button>
            <output aria-labelledby={`lbl-${s.id}`}>{alt.workers[s.id] ?? 0}</output>
            <button aria-label={`More workers at ${s.name}`} disabled={workersUsed >= totalWorkers} onClick={() => setWorkers(s.id, (alt.workers[s.id] ?? 0) + 1)}>+</button>
          </div>
        ))}
        <button className="primary" onClick={compareLive} disabled={busy} data-testid="compare-live">Compare with live counts</button>
        {liveErr && <p role="alert" className="error">{liveErr}</p>}
        {live && <ComparisonView event={event} comparison={live} plans={[baseline, alt]} />}
      </section>

      <section className="card">
        <h3>{seeded ? 'Rehearsal: carol concert surge' : 'Rehearsal: a sudden crowd'} <span className="source-tag source-rehearsal">SYNTHETIC</span>{mock && <span className="source-tag source-mock">MOCK MODULE</span>}</h3>
        <p className="fine">Everyone arrives at once, no travel time, each worker serves one guest at a time. Never mixed with live queues.</p>
        {seeded ? (
          <>
            <label htmlFor="scenario">Demand</label>
            <select id="scenario" value={scenario} onChange={(e) => setScenario(Number(e.target.value))}>
              {REPLAY_SCENARIOS.map((s, i) => <option key={i} value={i}>{s.request.snapshot.queues.map((q) => `${q.waiting} ${q.stallId}`).join(' / ')}</option>)}
            </select>
          </>
        ) : (
          <div className="row-3">
            {queueStalls.map((s) => (
              <label key={s.id}>{s.name}: people<input type="number" min={0} max={2000} value={crowd[s.id] ?? 0} onChange={(e) => setCrowd((c) => ({ ...c, [s.id]: Math.max(0, Math.round(Number(e.target.value))) }))} /></label>
            ))}
          </div>
        )}
        {!mod && <p role="alert">The simulation module is not available in this build yet.</p>}
        {rehearsal?.error && <p role="alert" className="error">{rehearsal.error}</p>}
        {rehearsal?.comparison && <ComparisonView event={event} comparison={rehearsal.comparison} plans={[baseline, alt]} />}
        {seeded && <p className="fine"><a href="/venue">Open the venue view</a>: 1,000-visitor replay, paired comparison and decision panel.</p>}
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
