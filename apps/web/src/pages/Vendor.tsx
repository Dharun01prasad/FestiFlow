import { useCallback, useEffect, useState } from 'react';
import type { FestiEvent, SessionPrincipal, Ticket } from '@festiflow/contracts';
import { api, data } from '../lib/api.ts';
import { describeError } from '../lib/errors.ts';
import { parsePassPayload } from '../lib/passStore.ts';
import { formatClock, formatDuration, secondsUntil } from '../lib/serverTime.ts';
import { usePoll } from '../lib/usePoll.ts';
import { Scanner } from '../components/Scanner.tsx';
import { StaffSignIn, useStaffSession } from '../components/StaffSignIn.tsx';
import { useTick } from '../components/useTick.ts';

export function Vendor() {
  const { principal, setPrincipal, checked } = useStaffSession('vendor');
  if (!checked) return <section className="card" aria-busy="true"><p className="muted">Loading…</p></section>;
  if (!principal) return <StaffSignIn role="vendor" onSignedIn={setPrincipal} />;
  return <VendorDesk principal={principal} />;
}

function VendorDesk({ principal }: { principal: SessionPrincipal }) {
  const stallId = principal.stallId!;
  const [event, setEvent] = useState<FestiEvent | null>(null);
  const [laneId, setLaneId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [codeFor, setCodeFor] = useState<Record<string, string>>({});
  useTick();

  useEffect(() => {
    data(api.event(principal.eventId)).then(({ event: ev }) => {
      setEvent(ev);
      setLaneId(ev.lanes.find((l) => l.stallId === stallId && l.open)?.id ?? null);
    }, (e) => setMessage({ kind: 'error', text: describeError(e) }));
  }, [principal.eventId, stallId]);

  const called = usePoll(async () => (await data(api.calledTickets(stallId))).tickets, [stallId]);
  const tickets: Ticket[] = called.last ?? [];

  async function act(label: string, fn: () => Promise<string>) {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ kind: 'ok', text: await fn() });
    } catch (e) {
      setMessage({ kind: 'error', text: `${label}: ${describeError(e)}` });
    } finally {
      setBusy(false);
      called.refresh();
    }
  }

  const callNext = () => act('Call next', async () => {
    const { ticket } = await data(api.callNext(stallId, { laneId: laneId! }));
    return ticket ? `Called ${ticket.number}. They have until ${formatClock(ticket.expiresAt)}.` : 'Nobody is waiting.';
  });

  const redeem = (ticketId: string, proof: string) => act('Redeem', async () => {
    const { ticket } = await data(api.redeem(ticketId, { proof }));
    setCodeFor((m) => ({ ...m, [ticketId]: '' }));
    return `${ticket.number} redeemed. Serve the guest.`;
  });

  const expire = (t: Ticket) => act('No-show', async () => {
    const { ticket } = await data(api.expire(t.id));
    return `${ticket.number} marked as no-show. You can call the next guest.`;
  });

  const onScan = useCallback((text: string) => {
    setScanning(false);
    const p = parsePassPayload(text);
    if (!p) { setMessage({ kind: 'error', text: 'That QR code is not a FestiFlow pass.' }); return; }
    void redeem(p.ticketId, p.proof);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!event) return <section className="card" aria-busy="true"><p className="muted">Loading desk…</p></section>;
  const stall = event.stalls.find((s) => s.id === stallId);
  const lanes = event.lanes.filter((l) => l.stallId === stallId);
  const laneBusy = tickets.some((t) => t.laneId === laneId);

  return (
    <div className="stack">
      <section className="card">
        <h2>{stall?.name} · vendor desk</h2>
        <label htmlFor="lane">Counter</label>
        <select id="lane" value={laneId ?? ''} onChange={(e) => setLaneId(e.target.value)}>
          {lanes.map((l) => <option key={l.id} value={l.id} disabled={!l.open}>{l.name}{l.open ? '' : ' (closed)'}</option>)}
        </select>
        <button className="primary big" onClick={callNext} disabled={busy || !laneId || laneBusy} data-testid="call-next">
          {laneBusy ? 'Guest already called at this counter' : 'Call next guest'}
        </button>
        {message && <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind} data-testid="vendor-message">{message.text}</p>}
        {called.stale && <p role="status" className="error">Connection problems. List last updated {formatClock(called.lastOkAt)}.</p>}
      </section>

      <section className="card">
        <h3>Called guests</h3>
        {tickets.length === 0 ? <p className="muted">No one is called right now.</p> : (
          <ul className="called-list">
            {tickets.map((t) => {
              const left = secondsUntil(t.expiresAt);
              const expired = left !== null && left <= 0;
              return (
                <li key={t.id} className={expired ? 'expired' : ''}>
                  <div className="called-head">
                    <strong className="ticket-number small">{t.number}</strong>
                    <span aria-live="polite">{expired ? 'Call window over' : `${formatDuration(left)} left`}</span>
                  </div>
                  <form onSubmit={(e) => { e.preventDefault(); void redeem(t.id, codeFor[t.id] ?? ''); }}>
                    <label htmlFor={`code-${t.id}`}>Pass code for {t.number}</label>
                    <input id={`code-${t.id}`} value={codeFor[t.id] ?? ''} onChange={(e) => setCodeFor((m) => ({ ...m, [t.id]: e.target.value }))} autoComplete="off" inputMode="text" placeholder="XXXX XXXX XXXX XXXX" />
                    <button type="submit" className="primary" disabled={busy || !(codeFor[t.id] ?? '').trim()}>Redeem</button>
                    <button type="button" onClick={() => expire(t)} disabled={busy || !expired} title={expired ? '' : 'Available once the two-minute window has passed'}>Mark no-show</button>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
        {scanning ? <Scanner onResult={onScan} onClose={() => setScanning(false)} /> : <button onClick={() => setScanning(true)}>Scan pass QR</button>}
      </section>
    </div>
  );
}
