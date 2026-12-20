/**
 * Visitor and vendor location on the web. The visitor's coordinates stay in this browser:
 * they are projected to venue metres here, walking times are worked out here, and only a
 * coarse cell id is sent (see packages/contracts/src/location.ts).
 */
import { newShareId } from './shareId.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  NEARBY_METRES, PIN_MAX_ACCURACY_METRES, PRESENCE_MAX_ACCURACY_METRES, SIMULATION_EVENT_ID,
  cellOf, insideVenue, toVenueMetres, walkSecondsBetween,
} from '@festiflow/contracts';
import type { VenueMap } from '@festiflow/contracts';
import { visitorApi } from './api.ts';

/** A position in venue metres. */
export interface Fix { x: number; y: number; accuracy: number; at: number; demo: boolean }
export type LocPhase = 'off' | 'unsupported' | 'starting' | 'confirm' | 'sharing' | 'denied' | 'declined' | 'error';

const SEND_EVERY_MS = 20_000;
const MIN_GAP_MS = 6_000;

const choiceKey = (eventId: string) => `ff_location_${eventId}`;

export function savedChoice(eventId: string | null): 'yes' | 'no' | null {
  if (!eventId) return null;
  try {
    const v = localStorage.getItem(choiceKey(eventId));
    return v === 'yes' || v === 'no' ? v : null;
  } catch { return null; }
}
function saveChoice(eventId: string, v: 'yes' | 'no' | null) {
  try { if (v) localStorage.setItem(choiceKey(eventId), v); else localStorage.removeItem(choiceKey(eventId)); } catch { /* private mode */ }
}

export const locationSupported = () => typeof navigator !== 'undefined' && 'geolocation' in navigator && window.isSecureContext;
export const isDemoEvent = (eventId: string | null | undefined) => eventId === SIMULATION_EVENT_ID;

/** Where a stall is on the day: its pin. Walking times are only given for pinned stalls. */
export function stallPoint(map: VenueMap, stallId: string): [number, number] | null {
  const s = map.stalls.find((x) => x.stallId === stallId);
  return s?.pin ? [s.pin.x, s.pin.y] : null;
}

export interface Walk { metres: number; seconds: number; nearby: boolean }
export function walkFrom(fix: Fix, map: VenueMap, stallId: string): Walk | null {
  const p = stallPoint(map, stallId);
  if (!p) return null;
  const metres = Math.hypot(fix.x - p[0], fix.y - p[1]);
  return { metres, seconds: walkSecondsBetween([fix.x, fix.y], p), nearby: metres < NEARBY_METRES };
}

/**
 * The visitor's own location for one event: ask permission, ask "are you inside the venue?",
 * then keep a live fix and send the coarse cell every 20 s while inside.
 */
export function useVisitorLocation(map: VenueMap | null) {
  const eventId = map?.eventId ?? null;
  const geo = map?.geo ?? null;
  const [phase, setPhase] = useState<LocPhase>('off');
  const [fix, setFix] = useState<Fix | null>(null);
  const watch = useRef<number | null>(null);
  const demoTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const sent = useRef<{ cell: string | null; at: number }>({ cell: null, at: 0 });
  // A fresh random code each time sharing starts: the server files the cell under it, not the account.
  const shareId = useRef<string>(newShareId());
  const mapRef = useRef(map);
  mapRef.current = map;

  const stopWatching = useCallback(() => {
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
    watch.current = null;
    if (demoTimer.current) clearInterval(demoTimer.current);
    demoTimer.current = null;
  }, []);

  const forget = useCallback(() => {
    if (eventId && sent.current.cell) void visitorApi.clearPresence(eventId, { shareId: shareId.current }).catch(() => {});
    sent.current = { cell: null, at: 0 };
  }, [eventId]);

  const begin = useCallback((demo = false) => {
    if (!geo || !eventId) return;
    stopWatching();
    forget(); // withdraw any earlier code before starting a new one
    shareId.current = newShareId();
    if (demo) {
      // Demo position for the simulation's market: start at the warm place and wander between stalls.
      const m = mapRef.current!;
      const targets = m.stalls.map((s) => (s.pin ? [s.pin.x, s.pin.y] : s.planned) as [number, number]);
      const warm = m.stalls.find((s) => s.kind === 'activity');
      let pos: [number, number] = warm ? (warm.pin ? [warm.pin.x, warm.pin.y] : warm.planned) : [m.bounds.width / 2, m.bounds.height / 2];
      let target = pos;
      const step = () => {
        if (Math.hypot(target[0] - pos[0], target[1] - pos[1]) < 1.5) target = targets[Math.floor(Math.random() * targets.length)] ?? pos;
        const d = Math.hypot(target[0] - pos[0], target[1] - pos[1]) || 1;
        pos = [pos[0] + ((target[0] - pos[0]) / d) * 1.2, pos[1] + ((target[1] - pos[1]) / d) * 1.2];
        setFix({ x: pos[0], y: pos[1], accuracy: 8, at: Date.now(), demo: true });
      };
      step();
      demoTimer.current = setInterval(step, 1000);
      setPhase(savedChoice(eventId) === 'yes' ? 'sharing' : 'confirm');
      return;
    }
    if (!locationSupported()) { setPhase('unsupported'); return; }
    setPhase((p) => (p === 'sharing' ? p : 'starting'));
    watch.current = navigator.geolocation.watchPosition(
      (p) => {
        const [x, y] = toVenueMetres(geo, p.coords.latitude, p.coords.longitude);
        setFix({ x, y, accuracy: p.coords.accuracy, at: Date.now(), demo: false });
      },
      (e) => { stopWatching(); setPhase(e.code === e.PERMISSION_DENIED ? 'denied' : 'error'); },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    );
  }, [eventId, geo, stopWatching, forget]);

  // First fix: ask whether they are inside, unless they already said yes for this event.
  useEffect(() => {
    if (phase === 'starting' && fix) setPhase(savedChoice(eventId) === 'yes' ? 'sharing' : 'confirm');
  }, [phase, fix, eventId]);

  // Resume after a reload if they already agreed (no prompt: permission was granted before).
  useEffect(() => {
    if (eventId && geo && savedChoice(eventId) === 'yes' && locationSupported() && phase === 'off') begin(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, Boolean(geo)]);

  useEffect(() => () => stopWatching(), [stopWatching]);

  const answer = useCallback((inside: boolean) => {
    if (!eventId) return;
    if (inside) { saveChoice(eventId, 'yes'); setPhase('sharing'); }
    else { saveChoice(eventId, 'no'); stopWatching(); setFix(null); setPhase('declined'); }
  }, [eventId, stopWatching]);

  const stop = useCallback(() => {
    if (eventId) saveChoice(eventId, null);
    stopWatching();
    forget();
    setFix(null);
    setPhase('off');
  }, [eventId, stopWatching, forget]);

  const inside = Boolean(fix && fix.accuracy <= PRESENCE_MAX_ACCURACY_METRES && insideVenue(fix.x, fix.y));

  // Share the coarse cell while inside; forget it when they leave.
  useEffect(() => {
    if (phase !== 'sharing' || !fix || !eventId) return;
    const cell = inside ? cellOf(fix.x, fix.y) : null;
    const now = Date.now();
    if (!cell) { forget(); return; }
    if (cell === sent.current.cell && now - sent.current.at < SEND_EVERY_MS) return;
    if (now - sent.current.at < MIN_GAP_MS) return; // at most ~10 updates a minute while walking
    sent.current = { cell, at: now };
    void visitorApi.presence(eventId, { shareId: shareId.current, cell, observedAt: new Date().toISOString() }).catch(() => { sent.current = { cell: null, at: 0 }; });
  }, [phase, fix, inside, eventId, forget]);

  return { phase, fix, inside, begin, answer, stop, demo: isDemoEvent(eventId) };
}

export type VisitorLocation = ReturnType<typeof useVisitorLocation>;

/**
 * One accurate reading for pinning a stall: watch for up to `ms` and keep the most accurate
 * reading, finishing early once it is better than 12 m.
 */
export function bestFix(ms = 10_000, onProgress?: (accuracy: number) => void): Promise<{ lat: number; lng: number; accuracyM: number }> {
  return new Promise((resolve, reject) => {
    if (!locationSupported()) { reject(new Error('Location needs a secure (https) page and a browser that supports it.')); return; }
    let best: GeolocationPosition | null = null;
    const done = () => {
      navigator.geolocation.clearWatch(id);
      clearTimeout(timer);
      if (best) resolve({ lat: best.coords.latitude, lng: best.coords.longitude, accuracyM: best.coords.accuracy });
      else reject(new Error('Could not get your location. Check that location is on and try again.'));
    };
    const id = navigator.geolocation.watchPosition(
      (p) => {
        if (!best || p.coords.accuracy < best.coords.accuracy) best = p;
        onProgress?.(best.coords.accuracy);
        if (best.coords.accuracy <= 12) done();
      },
      (e) => {
        navigator.geolocation.clearWatch(id);
        clearTimeout(timer);
        reject(new Error(e.code === e.PERMISSION_DENIED ? 'Location permission was denied. Allow it for this site and try again.' : 'Location is not available right now.'));
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: ms },
    );
    const timer = setTimeout(done, ms);
  });
}

export const PIN_ACCURACY = PIN_MAX_ACCURACY_METRES;
