/**
 * An event's join kit: a printable join QR per queue stall (for guests) and the invite codes
 * (for vendors and co-organisers). Invite codes are secrets: give each vendor only their own.
 */
import { useState } from 'react';
import type { FestiEvent, StaffCode } from '@festiflow/contracts';
import { EventPoster } from './EventPoster.tsx';
import { QrImage } from './QrImage.tsx';
import { Icon } from './ui/index.tsx';

export function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied((c) => (c === text ? null : c)), 2000);
    } catch {
      setCopied(null);
    }
  }
  return { copied, copy };
}

export function StaffCodesCard({ event, codes, notice }: { event: FestiEvent; codes: StaffCode[] | null; notice?: string | null }) {
  const { copied, copy } = useCopy();
  const origin = window.location.origin;
  const joinUrl = (stallId: string) => `${origin}/join/${encodeURIComponent(event.id)}?stall=${encodeURIComponent(stallId)}`;
  const queueStalls = event.stalls.filter((s) => s.kind === 'queue');

  return (
    <div className="stack">
      {notice && <p className="banner-ok" role="status">{notice}</p>}
      <section className="card no-print">
        <div className="card-head"><h2>Invite codes</h2></div>
        <p className="fine">Each vendor creates an account at <code>{origin}/signup?as=vendor</code> with their stall's code; it links them to that stall. A co-organiser uses the organiser code. Treat codes like passwords.</p>
        {codes === null ? <p className="muted">Loading…</p> : codes.length === 0 ? <p className="muted">No invite codes for this event.</p> : (
          <div className="table-scroll">
            <table className="data">
              <thead><tr><th scope="col">For</th><th scope="col">Code</th><th scope="col"><span className="sr-only">Copy</span></th></tr></thead>
              <tbody>
                {codes.map((c) => (
                  <tr key={c.code}>
                    <th scope="row">{c.label}</th>
                    <td><code className="staff-code" data-testid={`code-${c.role}-${c.stallId ?? 'all'}`}>{c.code}</code></td>
                    <td className="right"><button type="button" className="sm" onClick={() => void copy(c.code)}><Icon name={copied === c.code ? 'check' : 'copy'} size={16} /> {copied === c.code ? 'Copied' : 'Copy'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card print-sheet">
        <div className="card-head no-print">
          <h2>Event QR and code</h2>
          <button type="button" className="sm" onClick={() => window.print()}><Icon name="print" size={16} /> Print</button>
        </div>
        <p className="fine no-print">Put this on posters, tickets and social posts. Visitors scan it (or type the code in the app's Stalls tab) to see this event's stalls. They never see other events.</p>
        <EventPoster eventId={event.id} name={event.name} />
      </section>

      <section className="card print-sheet">
        <div className="card-head no-print">
          <h2>Join QR codes</h2>
          <button type="button" className="sm" onClick={() => window.print()}><Icon name="print" size={16} /> Print</button>
        </div>
        <p className="fine no-print">Print one per stall and put it where people queue. Guests scan it with their phone camera; no app or account needed.</p>
        <div className="join-grid">
          {queueStalls.map((s) => (
            <figure key={s.id} className="join-poster">
              <figcaption><strong>{s.name}</strong><span>Scan to join the queue</span></figcaption>
              <QrImage text={joinUrl(s.id)} label={`Join code for ${s.name}`} size={180} />
              <code className="join-url">{joinUrl(s.id)}</code>
            </figure>
          ))}
        </div>
        <p className="fine">{event.name} · tickets start with {queueStalls.map((s) => `${s.ticketPrefix} (${s.name})`).join(', ')}</p>
      </section>
    </div>
  );
}
