import { useCallback, useEffect, useState } from 'react';
import { eventCodeFrom, eventCodeOf } from '@festiflow/contracts';
import type { PassView, StallStatus } from '@festiflow/contracts';
import type { FormEvent } from 'react';
import { forgetEvent, myEvents, rememberEvent } from '../../lib/myEvents.ts';
import { data, visitorApi } from '../../lib/api.ts';
import { describeError, errorCode } from '../../lib/errors.ts';
import { linkTo, navigate } from '../../lib/router.ts';
import { formatTime, formatWait } from '../../lib/serverTime.ts';
import { usePoll } from '../../lib/usePoll.ts';
import { Badge, Empty, Icon, Notice, PageHead, Spinner } from '../../components/ui/index.tsx';
import { useVisitor } from './VisitorApp.tsx';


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
  return eventId ? <EventStalls eventId={eventId} /> : <MyEventsPage />;
}

/** Enter the code from the event's poster. */
export function EventCodeForm({ autoFocus = false }: { autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const code = eventCodeFrom(text);
    if (!code) { setError('An event code looks like FF-7K3QX2. It\'s on the event\'s posters.'); return; }
    setBusy(true);
    setError(null);
    try {
      const { event } = await data(visitorApi.resolveEventCode(code));
      rememberEvent(event);
      navigate(`/stalls/${encodeURIComponent(event.id)}`);
    } catch (err) {
      setError(errorCode(err) === 'NOT_FOUND' ? 'No event has that code. Check it against the poster.' : describeError(err));
    } finally { setBusy(false); }
  }
  return (
    <form className="code-form" onSubmit={submit}>
      <label htmlFor="event-code">Event code</label>
      <div className="code-row">
        <input id="event-code" value={text} onChange={(e) => setText(e.target.value)} placeholder="FF-7K3QX2" autoCapitalize="characters" autoComplete="off" spellCheck={false} autoFocus={autoFocus} data-testid="event-code-input" />
        <button className="primary" type="submit" disabled={busy} data-testid="event-code-go">{busy ? 'Opening…' : 'Open'}</button>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
    </form>
  );
}

function MyEventsPage() {
  const auth = useVisitor();
  const mine = usePoll(async () => (await data(visitorApi.myPasses())).passes, [auth.status], auth.status === 'signed-in');
  const [list, setList] = useState(myEvents);
  // Events the visitor holds passes at count as theirs too (e.g. passes joined on another device).
  const passEvents = new Map((mine.last ?? []).map((p) => [p.eventId, p.eventName] as const));
  const known = new Set(list.map((e) => e.id));
  const extra = [...passEvents].filter(([id]) => !known.has(id)).map(([id, name]) => ({ id, name, code: '', at: 0 }));
  const events = [...list, ...extra];
  return (
    <div className="stack">
      <PageHead title="Find your event" subtitle="Scan the event's QR code or type the code from its poster to see its stalls." />
      <section className="card event-entry">
        <a className="btn primary lg block" href="/scan" onClick={linkTo('/scan')} data-testid="scan-event"><Icon name="scan" /> Scan event QR</a>
        <div className="or"><span>or</span></div>
        <EventCodeForm />
      </section>
      {events.length > 0 && (
        <section aria-labelledby="h-my-events">
          <h2 id="h-my-events" className="section-label">Your events</h2>
          <ul className="event-list">
            {events.map((e) => (
              <li key={e.id} className="event-li">
                <a href={`/stalls/${e.id}`} onClick={linkTo(`/stalls/${e.id}`)} className="event-row" data-testid="my-event-row">
                  <span className="event-icon"><Icon name="calendar" /></span>
                  <span className="event-text">
                    <strong>{e.name} {passEvents.has(e.id) && <Badge tone="brand">Your passes</Badge>}</strong>
                    {e.code && <span className="muted">Code {e.code}</span>}
                  </span>
                  <Icon name="chevron" />
                </a>
                {known.has(e.id) && !passEvents.has(e.id) && (
                  <button className="ghost sm" aria-label={`Remove ${e.name} from your events`} onClick={() => { forgetEvent(e.id); setList(myEvents()); }}><Icon name="x" size={16} /></button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function EventStalls({ eventId }: { eventId: string }) {
  const auth = useVisitor();
  const status = usePoll(async () => data(visitorApi.eventStatus(eventId)), [eventId]);
  const mine = usePoll(async () => (await data(visitorApi.myPasses())).passes, [auth.status], auth.status === 'signed-in');
  const { join, busy, error } = useJoin();
  // Opening an event's stalls (by code, QR or link) makes it one of "your events".
  const seen = status.last?.event;
  useEffect(() => { if (seen) rememberEvent(seen); }, [seen?.id]); // eslint-disable-line react-hooks/exhaustive-deps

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
      <a href="/stalls" onClick={linkTo('/stalls')} className="back-link"><Icon name="back" size={16} /> Your events</a>
      <PageHead title={event.name} eyebrow={event.demo ? 'Simulation · demo market' : event.orgName ?? undefined}
        subtitle={`Open ${formatTime(event.startsAt, event.timezone)}–${formatTime(event.endsAt, event.timezone)} · event code ${event.code ?? eventCodeOf(event.id)} · live waits update every 5 seconds`} />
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
