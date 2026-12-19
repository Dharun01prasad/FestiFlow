import { useEffect } from 'react';
import type { PassView } from '@festiflow/contracts';
import { data, visitorApi } from '../../lib/api.ts';
import { describeError, errorCode } from '../../lib/errors.ts';
import { linkTo, navigate } from '../../lib/router.ts';
import { formatTime, formatWait } from '../../lib/serverTime.ts';
import { usePoll } from '../../lib/usePoll.ts';
import { Icon, Notice, Spinner } from '../../components/ui/index.tsx';
import { stallBadge, useJoin } from './Stalls.tsx';
import { useVisitor } from './VisitorApp.tsx';

/** Target of a stall's QR code: /join/{eventId}?stall={stallId}. One tap to get a pass. */
export function Join({ eventId, stallId }: { eventId: string; stallId: string | null }) {
  const auth = useVisitor();
  const status = usePoll(async () => data(visitorApi.eventStatus(eventId)), [eventId]);
  const mine = usePoll(async () => (await data(visitorApi.myPasses())).passes, [auth.status], auth.status === 'signed-in');
  const { join, busy, error } = useJoin();
  useEffect(() => { if (!stallId) navigate(`/stalls/${eventId}`, true); }, [eventId, stallId]);

  if (!stallId) return null;
  if (!status.last) {
    if (status.failures) return <Notice tone="danger" role="alert">{errorCode(status.error) === 'NOT_FOUND' ? 'This QR code points to an event that does not exist.' : describeError(status.error)}</Notice>;
    return <Spinner label="Opening the queue" />;
  }
  const { event, stalls } = status.last;
  const s = stalls.find((x) => x.stallId === stallId && x.kind === 'queue');
  if (!s) return <Notice tone="danger" role="alert">This stall is not part of {event.name} any more. <a href={`/stalls/${eventId}`} onClick={linkTo(`/stalls/${eventId}`)}>See its stalls</a>.</Notice>;
  const have = (mine.last ?? []).find((p: PassView) => p.eventId === eventId && p.pass.ticket.stallId === stallId);

  return (
    <div className="stack join-page">
      <div className="join-hero card">
        <p className="eyebrow">{event.name}</p>
        <div className="stall-top">
          <span className="stall-prefix lg" aria-hidden="true">{s.ticketPrefix}</span>
          <div className="stall-name"><h1>{s.name}</h1><p className="muted">{s.waiting + s.called} in the queue</p></div>
          {stallBadge(s)}
        </div>
        <div className="join-wait">
          <span className="muted">Your wait if you join now</span>
          <strong data-testid="join-wait">{s.accepting ? formatWait(s.estWaitSeconds) : '—'}</strong>
        </div>
        {s.ops.closesAt && <p className="muted">Closes at {formatTime(s.ops.closesAt, event.timezone)}</p>}
        {(s.closedReason || s.ops.note) && <Notice tone={s.accepting ? 'neutral' : 'warn'}>{s.closedReason ?? ''} {s.ops.note ?? ''}</Notice>}
        {error && <Notice tone="danger" role="alert">{error}</Notice>}
        {have ? (
          <a className="btn primary lg block" href="/passes" onClick={linkTo('/passes')}><Icon name="ticket" /> You're {have.pass.ticket.number} · view pass</a>
        ) : (
          <button className="primary lg block" onClick={() => join(eventId, stallId)} disabled={!s.accepting || busy !== null} data-testid="join-button">
            {busy ? 'Getting your pass…' : 'Get my pass'}
          </button>
        )}
        <p className="fine center">No app needed. Location is never required. Wait somewhere warm and we'll tell you when to come back.</p>
      </div>
      <a className="back-link center" href={`/stalls/${eventId}`} onClick={linkTo(`/stalls/${eventId}`)}>Other stalls at {event.name} <Icon name="chevron" size={16} /></a>
    </div>
  );
}
