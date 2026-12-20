/**
 * The events this visitor has opened (by event code, event QR, stall QR or a pass), remembered on
 * this device. Visitors only ever see these, never a list of every event on the platform.
 */
export interface MyEvent { id: string; name: string; code: string; at: number }
const KEY = 'ff_my_events';
const MAX = 8;

export function myEvents(): MyEvent[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? (v as MyEvent[]).filter((e) => e && typeof e.id === 'string' && typeof e.name === 'string').sort((a, b) => b.at - a.at) : [];
  } catch { return []; }
}

export function rememberEvent(e: { id: string; name: string; code: string }): void {
  try {
    const rest = myEvents().filter((x) => x.id !== e.id);
    localStorage.setItem(KEY, JSON.stringify([{ id: e.id, name: e.name, code: e.code, at: Date.now() }, ...rest].slice(0, MAX)));
  } catch { /* private mode */ }
}

export function forgetEvent(id: string): void {
  try { localStorage.setItem(KEY, JSON.stringify(myEvents().filter((x) => x.id !== id))); } catch { /* private mode */ }
}
