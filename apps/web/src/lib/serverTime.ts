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

/** Short wait label for lists: "No wait", "~4 min", "~1 h 10 min". */
export function formatWait(seconds: number | null): string {
  if (seconds === null) return 'No estimate';
  if (seconds < 30) return 'No wait';
  const m = Math.max(1, Math.round(seconds / 60));
  if (m < 60) return `~${m} min`;
  return `~${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** Hours and minutes in the event's time zone. */
export function formatTime(iso: string | null, timeZone?: string): string {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', ...(timeZone ? { timeZone } : {}) }); } catch { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
}

/** Elapsed span for lists: "<1 min", "12 min", "1 h 5 min". */
export function formatSpan(seconds: number): string {
  const m = Math.floor(Math.max(0, seconds) / 60);
  if (m < 1) return '<1 min';
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

export function timeAgo(iso: string | null): string {
  if (!iso) return 'never';
  const s = Math.round((serverNow() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}
