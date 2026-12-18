/**
 * The one-time redemption proof is returned exactly once, at join. It is kept
 * only on this device (localStorage) and never sent anywhere except to the
 * vendor via the on-screen code/QR.
 */
const key = (ticketId: string) => `ff_proof:${ticketId}`;
const LAST = 'ff_last_ticket';

export function saveProof(ticketId: string, proof: string): void {
  localStorage.setItem(key(ticketId), proof);
}
export function loadProof(ticketId: string): string | null {
  return localStorage.getItem(key(ticketId));
}
export function forgetProof(ticketId: string): void {
  localStorage.removeItem(key(ticketId));
}
export function rememberLastTicket(t: { id: string; number: string; status: string }): void {
  localStorage.setItem(LAST, JSON.stringify(t));
}
export function lastTicket(): { id: string; number: string; status: string } | null {
  try { return JSON.parse(localStorage.getItem(LAST) ?? 'null'); } catch { return null; }
}
export function clearLastTicket(): void {
  localStorage.removeItem(LAST);
}

/** QR payload the vendor scans: versioned, ticket id + proof. */
export function passPayload(ticketId: string, proof: string): string {
  return `FF1:${ticketId}:${proof}`;
}
export function parsePassPayload(text: string): { ticketId: string; proof: string } | null {
  const m = /^FF1:([A-Za-z0-9_-]{1,64}):([A-Za-z0-9]{4,128})$/.exec(text.trim());
  return m ? { ticketId: m[1]!, proof: m[2]! } : null;
}
export function groupProof(proof: string): string {
  return proof.replace(/(.{4})(?=.)/g, '$1 ');
}
