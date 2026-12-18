/**
 * Server-time offset. All countdowns use server time (x-server-time header),
 * so a wrong device clock never shows a wrong deadline.
 */
let offsetMs = 0;

export function noteServerTime(serverIso: string | null): void {
  if (!serverIso) return;
  const t = Date.parse(serverIso);
  if (!Number.isNaN(t)) offsetMs = t - Date.now();
}

export function serverNow(): number {
  return Date.now() + offsetMs;
}

export function secondsUntil(iso: string | null): number | null {
  if (!iso) return null;
  return Math.round((Date.parse(iso) - serverNow()) / 1000);
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null) return '—';
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m === 0) return `${r} s`;
  return r === 0 ? `${m} min` : `${m} min ${r.toString().padStart(2, '0')} s`;
}

export function formatClock(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
