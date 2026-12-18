import { useEffect, useState } from 'react';
import type { FestiEvent } from '@festiflow/contracts';
import { api, data } from '../lib/api.ts';
import { describeError, errorCode } from '../lib/errors.ts';
import { rememberLastTicket, saveProof } from '../lib/passStore.ts';
import { navigate } from '../lib/router.ts';
import { formatDuration } from '../lib/serverTime.ts';

/** Public join link target (from the venue QR): /join/{eventId}?stall=cocoa */
export function Join({ eventId, stallId }: { eventId: string; stallId: string | null }) {
  const [event, setEvent] = useState<FestiEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<string | null>(stallId);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const ev = (await data(api.event(eventId))).event;
        await data(api.guestSession({ eventId }));
        // Recover an existing pass instead of joining twice.
        const { pass } = await data(api.myPass());
        if (!live) return;
        if (pass) { navigate('/pass'); return; }
        setEvent(ev);
      } catch (e) {
        if (live) setError(describeError(e));
      }
    })();
    return () => { live = false; };
  }, [eventId]);

  async function join() {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      const res = await data(api.joinQueue(eventId, { stallId: chosen }));
      saveProof(res.pass.ticket.id, res.proof);
      rememberLastTicket(res.pass.ticket);
      navigate('/pass');
    } catch (e) {
      if (errorCode(e) === 'ALREADY_ACTIVE') { navigate('/pass'); return; }
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  if (error) return <section className="card" role="alert"><h2>Could not open the queue</h2><p>{error}</p><button onClick={() => window.location.reload()}>Try again</button></section>;
  if (!event) return <section className="card" aria-busy="true"><p className="muted">Opening the market queue…</p></section>;

  const queues = event.stalls.filter((s) => s.kind === 'queue');
  const activity = event.stalls.find((s) => s.kind === 'activity');
  return (
    <section className="card">
      <h2>{event.name}</h2>
      <p>Join a queue on your phone and wait somewhere warmer. We tell you when to head back.</p>
      <fieldset className="choices">
        <legend>Which queue?</legend>
        {queues.map((s) => {
          const lane = event.lanes.find((l) => l.stallId === s.id && l.open);
          return (
            <label key={s.id} className={`choice ${chosen === s.id ? 'chosen' : ''}`}>
              <input type="radio" name="stall" value={s.id} checked={chosen === s.id} onChange={() => setChosen(s.id)} />
              <span><strong>{s.name}</strong><br /><small className="muted">about {formatDuration(lane?.serviceSeconds ?? null)} per guest at each counter</small></span>
            </label>
          );
        })}
      </fieldset>
      {activity && <p className="muted">While you wait you can visit the <strong>{activity.name}</strong> indoors.</p>}
      <button className="primary big" disabled={!chosen || busy} onClick={join}>{busy ? 'Joining…' : 'Join the queue'}</button>
      <p className="fine">One ticket per phone. No account. Location is never required.</p>
    </section>
  );
}
