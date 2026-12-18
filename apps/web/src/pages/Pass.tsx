import { useEffect, useRef, useState } from 'react';
import type { AdviceKind, FestiEvent, Pass as PassT } from '@festiflow/contracts';
import { api, data } from '../lib/api.ts';
import { describeError, errorCode } from '../lib/errors.ts';
import { clearLastTicket, forgetProof, groupProof, lastTicket, loadProof, passPayload, rememberLastTicket } from '../lib/passStore.ts';
import { navigate } from '../lib/router.ts';
import { formatClock, formatDuration, secondsUntil } from '../lib/serverTime.ts';
import { usePoll } from '../lib/usePoll.ts';
import { QrImage } from '../components/QrImage.tsx';
import { useTick } from '../components/useTick.ts';
import { VenueMap } from '../components/VenueMap.tsx';

const ADVICE_TEXT: Record<AdviceKind, { title: string; tone: string }> = {
  roam: { title: 'You have time to go indoors', tone: 'calm' },
  stay: { title: 'Stay close to the stall', tone: 'neutral' },
  'return-now': { title: 'Head back now', tone: 'alert' },
  'go-to-counter': { title: 'It\'s your turn: go to the counter', tone: 'urgent' },
  unavailable: { title: 'No estimate right now', tone: 'neutral' },
};

export function Pass() {
  const [event, setEvent] = useState<FestiEvent | null>(null);
  const [eventId, setEventId] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const prevAdvice = useRef<AdviceKind | null>(null);
  const [reminder, setReminder] = useState<string | null>(null);
  useTick();

  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', on); };
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const { principal } = await data(api.me());
        if (principal.role !== 'guest') { setAuthError('This page is for guests. Open the join link from the venue QR code.'); return; }
        setEventId(principal.eventId);
        setEvent((await data(api.event(principal.eventId))).event);
      } catch (e) {
        setAuthError(errorCode(e) === 'UNAUTHENTICATED' ? 'No ticket on this device yet. Scan the QR code at the stall to join.' : describeError(e));
      }
    })();
  }, []);

  const poll = usePoll(async () => (await data(api.myPass())).pass, [eventId], eventId !== null);
  const pass: PassT | null = poll.last ?? null;

  useEffect(() => {
    if (pass) rememberLastTicket(pass.ticket);
    const kind = poll.stale ? null : pass?.advice.kind ?? null;
    if (kind && kind !== prevAdvice.current && (kind === 'return-now' || kind === 'go-to-counter')) {
      setReminder(kind === 'go-to-counter' ? `Ticket ${pass!.ticket.number} is called. Go to the counter now.` : `Ticket ${pass!.ticket.number}: head back to the stall now.`);
      try { navigator.vibrate?.([200, 100, 200]); } catch { /* not supported */ }
    }
    prevAdvice.current = kind;
  }, [pass, poll.stale]);

  async function cancel() {
    if (!pass || !window.confirm(`Leave the queue and give up ticket ${pass.ticket.number}?`)) return;
    setActionError(null);
    try {
      await data(api.cancel(pass.ticket.id));
      forgetProof(pass.ticket.id);
      clearLastTicket();
      poll.refresh();
    } catch (e) {
      setActionError(describeError(e));
    }
  }

  if (authError) return <section className="card" role="alert"><h2>No active pass</h2><p>{authError}</p></section>;
  if (!eventId || !event || (poll.last === null && poll.lastOkAt === null && poll.failures === 0)) {
    return <section className="card" aria-busy="true"><p className="muted">Loading your pass…</p></section>;
  }

  if (poll.lastOkAt === null) {
    return (
      <section className="card" role="alert" data-testid="stale">
        <h2>{online ? 'Cannot load your pass' : 'You are offline'}</h2>
        <p>{describeError(poll.error)}</p>
        <button onClick={poll.refresh}>Try again</button>
      </section>
    );
  }

  if (!pass) {
    const last = lastTicket();
    return (
      <section className="card">
        <h2>No active ticket</h2>
        {last ? <p>Ticket <strong>{last.number}</strong> is no longer active. It was redeemed, cancelled or expired.</p> : <p>You are not in a queue.</p>}
        <button className="primary" onClick={() => { clearLastTicket(); navigate(`/join/${eventId}`); }}>Join a queue</button>
      </section>
    );
  }

  const t = pass.ticket;
  const stall = event.stalls.find((s) => s.id === t.stallId);
  const activity = event.stalls.find((s) => s.id === pass.advice.activityStallId) ?? event.stalls.find((s) => s.kind === 'activity');
  const proof = loadProof(t.id);
  const advice = ADVICE_TEXT[pass.advice.kind];
  const remaining = secondsUntil(t.expiresAt);
  const stale = poll.stale || !online;

  return (
    <div className="stack">
      {reminder && (
        <div className="reminder" role="alert" aria-live="assertive">
          <span>{reminder}</span>
          <button onClick={() => setReminder(null)} aria-label="Dismiss reminder">OK</button>
        </div>
      )}
      <section className="card ticket-card" aria-labelledby="ticket-number">
        <p className="muted">{stall?.name ?? t.stallId}</p>
        <h2 id="ticket-number" className="ticket-number" data-testid="ticket-number">{t.number}</h2>
        <p className={`status status-${t.status}`} data-testid="ticket-status" aria-live="polite">
          {t.status === 'waiting' ? `${pass.ahead} ahead of you` : t.status === 'called' ? 'Called' : t.status}
        </p>
        {t.status === 'waiting' && <p className="eta">Estimated call in <strong>{formatDuration(pass.etaSeconds)}</strong></p>}
        {t.status === 'called' && (
          <p className="eta urgent" data-testid="call-countdown">
            Redeem within <strong>{formatDuration(remaining)}</strong> (by {formatClock(t.expiresAt)})
          </p>
        )}
      </section>

      {stale ? (
        <section className="card advice advice-neutral" role="status" data-testid="stale">
          <h3>{online ? 'Connection problems' : 'You are offline'}</h3>
          <p>We could not update your ticket. Advice is paused so we don't give a wrong time. Last update {formatClock(poll.lastOkAt)}.</p>
          <p className="muted">Your ticket is still held. Stay within reach of the stall if you can.</p>
        </section>
      ) : (
        <section className={`card advice advice-${advice.tone}`} aria-live="polite" data-testid="advice">
          <h3>{advice.title}</h3>
          <p>{pass.advice.reason}</p>
          {pass.advice.kind === 'roam' && activity && (
            <p>About {formatDuration(pass.advice.secondsAvailable)} before your call. The {activity.name} round trip needs {formatDuration(pass.advice.requiredSeconds)} including a safety buffer.</p>
          )}
          <p className="fine">Updated {formatClock(poll.lastOkAt)} · refreshes every 5 s while this page is open</p>
        </section>
      )}

      {(t.status === 'called' || showCode) && (
        <section className="card pass-proof" aria-labelledby="pass-h">
          <h3 id="pass-h">Your private pass</h3>
          {proof ? (
            <>
              <QrImage text={passPayload(t.id, proof)} label={`Pass QR code for ticket ${t.number}`} />
              <p className="proof-code" data-testid="proof-code">{groupProof(proof)}</p>
              <p className="fine">Show this only to the vendor. It works once.</p>
            </>
          ) : (
            <p role="alert">This device doesn't have the pass code. It is only stored on the phone that joined. Show your ticket number to the vendor and ask for help.</p>
          )}
        </section>
      )}
      {t.status === 'waiting' && !showCode && <button onClick={() => setShowCode(true)}>Show my pass</button>}

      <VenueMap event={event} highlight={[stall?.zoneId ?? '', activity?.zoneId ?? '']} title={`Map: ${stall?.name} and ${activity?.name}`} />

      {actionError && <p role="alert" className="error">{actionError}</p>}
      <button className="danger" onClick={cancel}>Leave queue</button>
    </div>
  );
}
