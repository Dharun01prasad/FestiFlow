/**
 * Event codes (contract 2.3). Every event has a short public code, e.g. "FF-7K3QX2", that the
 * organiser advertises on posters and in a QR (`{origin}/e/{code}`). A visitor scans it or types
 * it to see that event's stalls, so visitors never see a list of every event on the platform.
 *
 * The code is worked out from the event id, so existing events have one without any migration.
 * It is public by design: knowing it only shows the event's stalls, like walking up to the market.
 */

/** Crockford-style alphabet without 0/O, 1/I/L, U: easy to read aloud and type. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
export const EVENT_CODE_PATTERN = /^FF-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{6}$/;

function fnv1a(text: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** The event's public code: "FF-" + 6 characters (about 29 bits). */
export function eventCodeOf(eventId: string): string {
  let n = fnv1a(`festiflow-event:${eventId}`, 0x811c9dc5);
  let out = '';
  for (let i = 0; i < 6; i++) { out += ALPHABET[n % ALPHABET.length]; n = Math.floor(n / ALPHABET.length); }
  return `FF-${out}`;
}

/** Tidies what a visitor typed ("ff 7k3qx2", "7K3QX2") into "FF-7K3QX2", or null. */
export function normaliseEventCode(text: string): string | null {
  const t = text.toUpperCase().replace(/[\s_.-]/g, '');
  const body = t.startsWith('FF') ? t.slice(2) : t;
  const code = `FF-${body}`;
  return EVENT_CODE_PATTERN.test(code) ? code : null;
}

/** Reads an event code from a scanned QR or pasted link (`…/e/FF-7K3QX2`) or a bare code. */
export function eventCodeFrom(text: string): string | null {
  const m = /(?:^|\/)e\/(FF-[A-Za-z0-9]{6})\/?(?:[?#].*)?$/i.exec(text.trim());
  return normaliseEventCode(m ? m[1]! : text);
}
