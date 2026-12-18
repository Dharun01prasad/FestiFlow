/** Pure mapping from a pass to what the guest sees and hears. Unit-tested. */
import type { FestiEvent, Pass } from '@festiflow/contracts';

export type Tone = 'calm' | 'alert' | 'urgent' | 'neutral';
export interface PassView { headline: string; detail: string; tone: Tone; announce: string | null; showRedemption: boolean; terminal: boolean }

export function minutes(sec: number): string {
  if (sec < 60) return 'under a minute';
  const m = Math.round(sec / 60);
  return m === 1 ? '1 minute' : `${m} minutes`;
}

export function countdown(expiresAt: string | null, nowMs: number): string | null {
  if (!expiresAt) return null;
  const left = Math.max(0, Math.floor((Date.parse(expiresAt) - nowMs) / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

export function viewPass(pass: Pass, event: FestiEvent | null, stale: boolean): PassView {
  const t = pass.ticket;
  const stall = event?.stalls.find((s) => s.id === t.stallId)?.name ?? 'the stall';
  switch (t.status) {
    case 'redeemed':
      return { headline: 'Served. Enjoy!', detail: `Ticket ${t.number} was used at ${stall}. It cannot be used again.`, tone: 'neutral', announce: `Ticket ${t.number} redeemed.`, showRedemption: false, terminal: true };
    case 'expired':
      return { headline: 'Ticket expired', detail: `Ticket ${t.number} was not collected in time. You can join again.`, tone: 'neutral', announce: `Ticket ${t.number} expired.`, showRedemption: false, terminal: true };
    case 'cancelled':
      return { headline: 'Ticket cancelled', detail: `You left the ${stall} queue.`, tone: 'neutral', announce: null, showRedemption: false, terminal: true };
    case 'called':
      return { headline: 'Your turn: go to the counter now', detail: `Show this screen at ${stall}.`, tone: 'urgent', announce: `Ticket ${t.number} is called. Go to the counter at ${stall} now.`, showRedemption: true, terminal: false };
    case 'waiting':
    default: {
      if (stale) return { headline: `${pass.ahead} ahead (last known)`, detail: 'Connection lost, so no walking advice. Stay near the stall until it updates.', tone: 'alert', announce: null, showRedemption: false, terminal: false };
      const a = pass.advice;
      const eta = pass.etaSeconds !== null ? `About ${minutes(pass.etaSeconds)}.` : 'No estimate yet.';
      if (a.kind === 'roam') {
        const act = event?.stalls.find((s) => s.id === a.activityStallId)?.name;
        return { headline: `${pass.ahead} ahead. You have time.`, detail: `${eta} ${act ? `Time for ${act} and back.` : 'Feel free to walk around.'}`, tone: 'calm', announce: null, showRedemption: false, terminal: false };
      }
      if (a.kind === 'return-now') return { headline: 'Head back now', detail: `${pass.ahead} ahead. ${eta}`, tone: 'alert', announce: `Ticket ${t.number}: head back to ${stall} now.`, showRedemption: false, terminal: false };
      if (a.kind === 'stay') return { headline: `${pass.ahead} ahead. Stay close.`, detail: `${eta} Not enough time for a round trip.`, tone: 'alert', announce: null, showRedemption: false, terminal: false };
      return { headline: `${pass.ahead} ahead`, detail: a.reason || eta, tone: 'neutral', announce: null, showRedemption: false, terminal: false };
    }
  }
}

export const redemptionPayload = (ticketId: string, proof: string) => `FF1:${ticketId}:${proof}`;
export const groupProof = (proof: string) => proof.replace(/(.{4})(?=.)/g, '$1 ');
