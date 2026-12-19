/**
 * Opt-in coarse zone sharing. Foreground only, explicit opt-in, stops on opt-out,
 * on background and on unmount. The device maps each reading to a zone locally
 * (locateZone) and sends only { zoneId, observedAt }. Coordinates never leave this hook.
 */
import { useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { locateZone } from '@festiflow/client';
import type { FestiEvent } from '@festiflow/contracts';
import { clientFor, serverNow } from './api';
import { getZoneOptIn, setZoneOptIn } from './storage';
import { useForeground } from './useForeground';

export type ZoneStatus =
  | { kind: 'off' }
  | { kind: 'unavailable'; reason: string }
  | { kind: 'denied' }
  | { kind: 'starting' }
  | { kind: 'sharing'; zoneName: string | null; note: string | null };

const RESEND_MS = 30_000;
const REASON_TEXT = { inaccurate: 'Location too imprecise; nothing sent.', stale: 'Reading too old; nothing sent.', outside: 'You are outside the market area; nothing sent.', boundary: 'Near a zone edge; nothing sent until it is clear.', 'no-anchor': '' } as const;

export function useZoneSharing(baseUrl: string, event: FestiEvent | null) {
  const fg = useForeground();
  const [optIn, setOptIn] = useState(false);
  const [status, setStatus] = useState<ZoneStatus>({ kind: 'off' });
  const last = useRef<{ zoneId: string; at: number } | null>(null);

  // Consent belongs to this endpoint + event only; a different market starts with sharing off.
  const eventId = event?.id ?? null;
  useEffect(() => {
    setOptIn(false);
    if (!eventId) return;
    let live = true;
    void getZoneOptIn(baseUrl, eventId).then((on) => { if (live) setOptIn(on); });
    return () => { live = false; };
  }, [baseUrl, eventId]);

  useEffect(() => {
    if (!event) return;
    if (!event.geo) { setStatus({ kind: 'unavailable', reason: 'The organiser has not set the venue location, so zone sharing is off. Everything else works.' }); return; }
    if (!optIn) { setStatus({ kind: 'off' }); return; }
    if (!fg) return; // paused in background; resumes on return
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;
    (async () => {
      setStatus({ kind: 'starting' });
      const perm = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;
      if (perm.status !== 'granted') { setStatus({ kind: 'denied' }); return; }
      sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 15_000, distanceInterval: 5 }, (loc) => {
        if (cancelled) return;
        const now = Date.now();
        const r = locateZone(event, { latitude: loc.coords.latitude, longitude: loc.coords.longitude, accuracy: loc.coords.accuracy, timestamp: loc.timestamp }, now);
        if (r.zoneId === null) { setStatus({ kind: 'sharing', zoneName: null, note: REASON_TEXT[r.reason] || null }); return; }
        const zoneName = event.zones.find((z) => z.id === r.zoneId)?.name ?? r.zoneId;
        setStatus({ kind: 'sharing', zoneName, note: null });
        const prev = last.current;
        if (prev && prev.zoneId === r.zoneId && now - prev.at < RESEND_MS) return;
        last.current = { zoneId: r.zoneId, at: now };
        // observedAt is when the reading was taken (not upload time), mapped onto the server clock.
        const observedAt = new Date(loc.timestamp + (serverNow() - now)).toISOString();
        clientFor(baseUrl).observe(event.id, { zoneId: r.zoneId, observedAt }).catch(() => {});
      });
      if (cancelled) sub.remove();
    })().catch(() => setStatus({ kind: 'unavailable', reason: 'Location is not available on this device.' }));
    return () => { cancelled = true; sub?.remove(); };
  }, [baseUrl, event, optIn, fg]);

  async function enable() {
    if (!event) return;
    await setZoneOptIn(baseUrl, event.id, true);
    setOptIn(true);
  }
  async function disable() {
    if (event) await setZoneOptIn(baseUrl, event.id, false);
    setOptIn(false);
    last.current = null;
    setStatus({ kind: 'off' });
    if (event) await clientFor(baseUrl).withdrawObservations(event.id).catch(() => {});
  }
  return { optIn, status, enable, disable };
}
