/**
 * Printable sheet for an event: a join QR per queue stall (for guests) and the staff codes
 * (for vendors and organisers). Staff codes are secrets: hand each vendor only their own.
 */
import { useState } from 'react';
import type { FestiEvent, StaffCode } from '@festiflow/contracts';
import { QrImage } from './QrImage.tsx';

export function StaffCodesCard({ event, codes, notice }: { event: FestiEvent; codes: StaffCode[] | null; notice?: string | null }) {
  const [copied, setCopied] = useState<string | null>(null);
  const origin = window.location.origin;
  const joinUrl = (stallId: string) => `${origin}/join/${encodeURIComponent(event.id)}?stall=${encodeURIComponent(stallId)}`;
  const queueStalls = event.stalls.filter((s) => s.kind === 'queue');

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(code);
      setTimeout(() => setCopied((c) => (c === code ? null : c)), 2000);
    } catch {
      setCopied(null);
    }
  }

  return (
    <div className="stack">
      {notice && <p className="banner-ok" role="status">{notice}</p>}
      <section className="card print-sheet">
        <div className="section-head no-print">
          <h3>Join codes for guests</h3>
          <button type="button" onClick={() => window.print()}>Print</button>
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

      <section className="card no-print">
        <h3>Staff codes</h3>
        <p className="fine">Vendors open <code>{origin}/vendor</code> and type their code. Organisers sign in at <code>{origin}/organiser</code>. Treat these like passwords: give each vendor only their own stall's code.</p>
        {codes === null ? <p className="muted">Loading…</p> : codes.length === 0 ? <p className="muted">No staff codes are available for this event in this mode.</p> : (
          <table className="data">
            <thead><tr><th scope="col">For</th><th scope="col">Code</th><th scope="col"><span className="sr-only">Copy</span></th></tr></thead>
            <tbody>
              {codes.map((c) => (
                <tr key={c.code}>
                  <th scope="row">{c.label}</th>
                  <td><code className="staff-code" data-testid={`code-${c.role}-${c.stallId ?? 'all'}`}>{c.code}</code></td>
                  <td><button type="button" onClick={() => void copy(c.code)}>{copied === c.code ? 'Copied' : 'Copy'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
