/**
 * Organiser: live venue map. The layout follows where vendors pinned their stalls on the day,
 * crowd heat shows busy 10 m squares (phones that opted in; squares with fewer than 3 are hidden),
 * and queue sizes sit on each stall. Warm places are placed by clicking the map.
 */
import { useEffect, useState } from 'react';
import type { LiveMap, OrgEvent } from '@festiflow/contracts';
import { data, orgApi } from '../../lib/api.ts';
import { describeError } from '../../lib/errors.ts';
import { linkTo, navigate } from '../../lib/router.ts';
import { formatClock, timeAgo } from '../../lib/serverTime.ts';
import { usePoll } from '../../lib/usePoll.ts';
import { LiveMap2D } from '../../components/LiveMap2D.tsx';
import { LiveMap3D } from '../../components/LiveMap3D.tsx';
import { Badge, Empty, Icon, Notice, PageHead, Spinner, Stat } from '../../components/ui/index.tsx';

export function LiveMapPage({ search }: { search: URLSearchParams }) {
  const overview = usePoll(async () => data(orgApi.orgOverview()), [], true, 60_000);
  const events: OrgEvent[] = overview.last?.events ?? [];
  const wanted = search.get('event');
  const eventId = events.find((e) => e.id === wanted)?.id ?? events[0]?.id ?? null;
  const [view, setView] = useState<'2d' | '3d'>('2d');
  const [placing, setPlacing] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const poll = usePoll(async () => (eventId ? data(orgApi.liveMap(eventId)) : null), [eventId], Boolean(eventId), 30_000);
  const [live, setLive] = useState<LiveMap | null>(null);
  useEffect(() => { if (poll.last) setLive(poll.last); }, [poll.last]);
  useEffect(() => { setPlacing(null); setMsg(null); }, [eventId]);

  if (!overview.last) return overview.failures ? <Notice tone="danger" role="alert">{describeError(overview.error)}</Notice> : <Spinner label="Loading" />;
  if (!eventId) {
    return <div className="card"><Empty icon="map" title="No events yet" action={<a className="btn primary" href="/organiser/events/new" onClick={linkTo('/organiser/events/new')}>Create an event</a>}>Create an event to see its live map.</Empty></div>;
  }

  async function act(fn: () => Promise<LiveMap['map']>, done: string) {
    try {
      const map = await fn();
      setLive((l) => (l ? { ...l, map } : l));
      setMsg({ tone: 'ok', text: done });
    } catch (e) { setMsg({ tone: 'danger', text: describeError(e) }); }
    poll.refresh();
  }

  const lm = live && live.map.eventId === eventId ? live : null;
  const placingName = lm?.map.stalls.find((s) => s.stallId === placing)?.name;
  return (
    <div className="stack">
      <PageHead title="Live map" subtitle={lm ? `${lm.map.eventName} · updated ${formatClock(lm.sampledAt)}` : 'Loading…'}
        actions={events.length > 1 ? (
          <select value={eventId} onChange={(e) => navigate(`/organiser/map?event=${encodeURIComponent(e.target.value)}`)} aria-label="Event">
            {events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        ) : undefined} />
      {!lm ? <Spinner label="Loading the map" /> : !lm.map.geo ? (
        <Notice tone="warn">
          This event has no venue location yet, so stalls can't be pinned and visitors can't share where they are.{' '}
          <a href={`/organiser/events/${eventId}`} onClick={linkTo(`/organiser/events/${eventId}`)}>Set it in event setup</a> (stand at the map's bottom-left corner and press "Use this device's location").
        </Notice>
      ) : null}
      {lm && (
        <>
          <div className="stat-grid">
            <Stat label="Phones sharing" value={<span data-testid="sharing-count">{lm.sharing}</span>} hint="opted in, inside the venue" tone="brand" />
            <Stat label="Busy squares" value={lm.heat.length} hint={`${lm.minCount}+ people per ${lm.map.cellMetres} m square`} tone="warn" />
            <Stat label="Stalls pinned" value={`${lm.map.stalls.filter((s) => s.pin).length}/${lm.map.stalls.length}`} hint="by vendors on the day" />
            <Stat label="In queues" value={lm.queues.reduce((a, q) => a + q.waiting + q.called, 0)} hint="waiting or called" tone="ok" />
          </div>
          {msg && <Notice tone={msg.tone} role={msg.tone === 'danger' ? 'alert' : 'status'}>{msg.text}</Notice>}
          <div className="live-grid">
            <section className="card live-card">
              <div className="card-head">
                <div className="seg" role="tablist" aria-label="Map view">
                  <button role="tab" aria-selected={view === '2d'} className={view === '2d' ? 'active' : ''} onClick={() => setView('2d')} data-testid="view-2d"><Icon name="map" size={16} /> Map</button>
                  <button role="tab" aria-selected={view === '3d'} className={view === '3d' ? 'active' : ''} onClick={() => { setView('3d'); setPlacing(null); }} data-testid="view-3d"><Icon name="cube" size={16} /> 3D</button>
                </div>
                {placing && <span className="placing-hint" role="status">Click the map where <strong>{placingName}</strong> is. <button className="sm ghost" onClick={() => setPlacing(null)}>Cancel</button></span>}
              </div>
              {view === '2d'
                ? <LiveMap2D live={lm} placing={placing} onPlace={(x, y) => { const id = placing!; setPlacing(null); void act(() => data(orgApi.setPin(eventId, id, { x, y })), `${placingName} placed on the map.`); }} />
                : <LiveMap3D live={lm} />}
              <p className="fine legend">
                <span className="lm-swatch lm-swatch-heat" /> Busy square (number = people) · <span className="lm-swatch lm-swatch-pin" /> Pinned stall · <span className="lm-swatch lm-swatch-unpinned" /> Not pinned yet (shown where it was drawn) · dashed outline = where it was drawn.
                {' '}Phones send only which {lm.map.cellMetres} m square they're in; squares with fewer than {lm.minCount} people are hidden{lm.hiddenCells ? ` (${lm.hiddenCells} hidden now)` : ''}. Counts cover only visitors who opted in, so treat them as a guide, not a headcount.
              </p>
            </section>
            <aside className="card">
              <h2>Stalls</h2>
              <ul className="pin-list" data-testid="pin-list">
                {lm.map.stalls.map((s) => {
                  const q = lm.queues.find((x) => x.stallId === s.stallId);
                  return (
                    <li key={s.stallId} data-testid={`pin-row-${s.stallId}`}>
                      <div>
                        <strong>{s.name}</strong> {s.kind === 'activity' ? <Badge tone="ok">Warm place</Badge> : q ? <span className="muted">{q.waiting + q.called} in line</span> : null}
                        <p className="fine">
                          {s.pin ? <>Pinned {s.pin.pinnedBy === 'vendor' ? 'by the vendor' : s.pin.pinnedBy === 'organiser' ? 'by you' : 'by the simulation'} {timeAgo(s.pin.pinnedAt)}{s.movedMetres !== null && s.movedMetres > 3 ? `, ${s.movedMetres} m from where it was drawn` : ''}</>
                            : s.kind === 'activity' ? 'Not placed. Click "Place" and then the map.' : 'Waiting for the vendor to pin it from their desk.'}
                        </p>
                      </div>
                      <div className="row-actions">
                        {lm.map.geo && view === '2d' && <button className="sm" onClick={() => setPlacing(s.stallId)} data-testid={`place-${s.stallId}`}>{s.pin ? 'Move' : 'Place'}</button>}
                        {s.pin && <button className="sm ghost" onClick={() => void act(() => data(orgApi.resetPin(eventId, s.stallId)), `${s.name}'s pin was cleared. ${s.kind === 'queue' ? 'The vendor can pin it again.' : ''}`)} data-testid={`reset-${s.stallId}`}>Reset</button>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
