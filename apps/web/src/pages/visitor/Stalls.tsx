import { useCallback, useEffect, useState } from 'react';
import type { EventSummary, PassView, StallStatus } from '@festiflow/contracts';
import { data, visitorApi } from '../../lib/api.ts';
import { describeError, errorCode } from '../../lib/errors.ts';
import { linkTo, navigate } from '../../lib/router.ts';
import { formatTime, formatWait } from '../../lib/serverTime.ts';
import { usePoll } from '../../lib/usePoll.ts';
import { Badge, Empty, Icon, Notice, PageHead, Spinner } from '../../components/ui/index.tsx';
import { useVisitor } from './VisitorApp.tsx';

const LAST_EVENT = 'ff_last_event';

/** Join a queue, creating an anonymous visitor session first if needed. */
export function useJoin() {
  const auth = useVisitor();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const join = useCallback(async (eventId: string, stallId: string) => {
    setBusy(stallId);
    setError(null);
    try {
      if (auth.status !== 'signed-in') {
        await data(visitorApi.guestSession({}));
        await auth.refresh();
      }
      const res = await data(visitorApi.joinQueue(eventId, { stallId }));
      navigate(`/passes?new=${encodeURIComponent(res.pass.ticket.id)}`);
    } catch (e) {
      if (errorCode(e) === 'ALREADY_ACTIVE' && /this stall|Restore/.test(describeError(e))) { navigate('/passes'); return; }
      setError(describeError(e));
    } finally {
      setBusy(null);
    }
  }, [auth]);
  return { join, busy, error };
}

export function stallBadge(s: StallStatus) {
  if (s.accepting) return <Badge tone="ok">Open</Badge>;
  if (s.ops.paused) return <Badge tone="warn">Paused</Badge>;
  if (s.closedReason?.startsWith('Last orders')) return <Badge tone="warn">Last orders</Badge>;
  return <Badge tone="neutral">Closed</Badge>;
}

export function Stalls({ eventId }: { eventId: string | null }) {
  return eventId ? <EventStalls eventId={eventId} /> : <EventList />;
}

function EventList() {
  const [events, setEvents] = useState<EventSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const last = localStorage.getItem(LAST_EVENT);
  useEffect(() => { data(visitorApi.listEvents()).then((r) => setEvents(r.events), (e) => setError(describeError(e))); }, []);
  if (error) return <Notice tone="danger" role="alert">{error}</Notice>;
  if (!events) return <Spinner label="Finding events" />;
  const sorted = [...events].sort((a, b) => Number(b.id === last) - Number(a.id === last));
  return (
    <div className="stack">
      <PageHead title="Events" subtitle="Pick an event to see its stalls and live waits." />
      {sorted.length === 0 ? (
        <Empty icon="calendar" title="No events yet">When an organiser publishes an event it appears here. You can also scan a stall's QR code.</Empty>
      ) : (
        <ul className="event-list">
          {sorted.map((e) => (
            <li key={e.id}>
              <a href={`/stalls/${e.id}`} onClick={linkTo(`/stalls/${e.id}`)} className="event-row" data-testid="event-row">
                <span className="event-icon"><Icon name="calendar" /></span>
                <span className="event-text">
                  <strong>{e.name} {e.demo && <Badge tone="demo">Simulation</Badge>} {e.id === last && <Badge tone="brand">Recent</Badge>}</strong>
                  <span className="muted">{e.orgName ?? 'Independent'} · {formatTime(e.startsAt, e.timezone)}–{formatTime(e.endsAt, e.timezone)} · {e.queueStalls} stall{e.queueStalls === 1 ? '' : 's'}</span>
                </span>
                <Icon name="chevron" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EventStalls({ eventId }: { eventId: string }) {
  const auth = useVisitor();
  const status = usePoll(async () => data(visitorApi.eventStatus(eventId)), [eventId]);
  const mine = usePoll(async () => (await data(visitorApi.myPasses())).passes, [auth.status], auth.status === 'signed-in');
  const { join, busy, error } = useJoin();
  useEffect(() => { localStorage.setItem(LAST_EVENT, eventId); }, [eventId]);

  if (!status.last) {
    if (status.failures) return <Notice tone="danger" role="alert">{errorCode(status.error) === 'NOT_FOUND' ? 'This event does not exist any more.' : describeError(status.error)}</Notice>;
    return <Spinner label="Loading stalls" />;
  }
  const { event, stalls } = status.last;
  const passes: PassView[] = mine.last ?? [];
  const queues = stalls.filter((s) => s.kind === 'queue');
  const warm = stalls.filter((s) => s.kind === 'activity');
  const full = passes.length >= 3;

  return (
    <div className="stack">
      <a href="/stalls" onClick={linkTo('/stalls')} className="back-link"><Icon name="back" size={16} /> All events</a>
      <PageHead title={event.name} eyebrow={event.demo ? 'Simulation · demo market' : event.orgName ?? undefined}
        subtitle={`Open ${formatTime(event.startsAt, event.timezone)}–${formatTime(event.endsAt, event.timezone)} · live waits update every 5 seconds`} />
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
      {full && <Notice tone="warn">You hold 3 passes, the most at once. Use or leave one to join another queue.</Notice>}
      <ul className="stall-list">
        {queues.map((s) => {
          const have = passes.find((p) => p.eventId === eventId && p.pass.ticket.stallId === s.stallId);
          return (
            <li key={s.stallId} className="stall-card" data-testid={`stall-${s.stallId}`}>
              <div className="stall-top">
                <span className="stall-prefix" aria-hidden="true">{s.ticketPrefix}</span>
                <div className="stall-name">
                  <h3>{s.name}</h3>
                  <p className="muted">{s.openCounters} of {s.counters} counter{s.counters === 1 ? '' : 's'} open · {formatWait(s.serviceSeconds)} per guest</p>
                </div>
                {stallBadge(s)}
              </div>
              <div className="stall-stats">
                <div><span className="muted">Waiting</span><strong>{s.waiting + s.called}</strong></div>
                <div><span className="muted">Wait if you join now</span><strong data-testid="stall-wait">{s.accepting ? formatWait(s.estWaitSeconds) : '—'}</strong></div>
                {s.ops.closesAt && <div><span className="muted">Closes</span><strong>{formatTime(s.ops.closesAt, event.timezone)}</strong></div>}
              </div>
              {(s.ops.note || s.closedReason) && <p className="stall-note">{s.closedReason ?? ''} {s.ops.note ?? ''}</p>}
              {have ? (
                <a className="btn block" href="/passes" onClick={linkTo('/passes')}><Icon name="ticket" size={18} /> You're {have.pass.ticket.number} · view pass</a>
              ) : (
                <button className="primary block" disabled={!s.accepting || full || busy !== null} onClick={() => join(eventId, s.stallId)} data-testid={`join-${s.stallId}`}>
                  {busy === s.stallId ? 'Getting your pass…' : 'Get a pass'}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {warm.length > 0 && (
        <section className="card">
          <h3><Icon name="coffee" size={18} /> Warm places to wait</h3>
          <ul className="plain-list">{warm.map((w) => <li key={w.stallId}>{w.name}</li>)}</ul>
          <p className="fine">Your pass tells you when you have time for a trip there and when to head back.</p>
        </section>
      )}
    </div>
  );
}
