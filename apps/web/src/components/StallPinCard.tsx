/**
 * Vendor: pin the stall's real position once, from inside it. The organiser's live map and
 * visitors' walking times follow the pin. A wrong pin can only be reset by the organiser.
 */
import { useState } from 'react';
import { fromVenueMetres } from '@festiflow/contracts';
import type { DeskView } from '@festiflow/contracts';
import { data, vendorApi } from '../lib/api.ts';
import { describeError } from '../lib/errors.ts';
import { PIN_ACCURACY, bestFix, isDemoEvent } from '../lib/location.ts';
import { formatClock } from '../lib/serverTime.ts';
import { Icon, Notice } from './ui/index.tsx';

type Step = 'idle' | 'confirm' | 'locating';

export function StallPinCard({ d, onPinned }: { d: DeskView; onPinned: (v: DeskView) => void }) {
  const [step, setStep] = useState<Step>('idle');
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!d.venueLocated) return null;
  if (d.pin) {
    return (
      <section className="card pin-card is-pinned" data-testid="stall-pinned">
        <div className="location-row">
          <Icon name="pin" size={20} />
          <div>
            <strong>Stall location pinned</strong>
            <p className="fine">At {formatClock(d.pin.pinnedAt)}{d.pin.accuracyM !== null ? `, accurate to about ${d.pin.accuracyM} m` : ''}{d.pin.pinnedBy === 'organiser' ? ', placed by your organiser' : d.pin.pinnedBy === 'simulation' ? ' (simulation)' : ''}. Visitors' walking times use it. If it's wrong, ask your organiser to reset it.</p>
          </div>
        </div>
      </section>
    );
  }

  async function pin(demo: boolean) {
    setError(null);
    setStep('locating');
    try {
      let reading: { lat: number; lng: number; accuracyM: number };
      if (demo) {
        // Demo market only: use the stall's drawn spot, since nobody is standing at that venue.
        const map = await data(vendorApi.eventMap(d.eventId));
        const s = map.stalls.find((x) => x.stallId === d.stall.id)!;
        reading = { ...fromVenueMetres(map.geo!, s.planned[0], s.planned[1]), accuracyM: 5 };
      } else {
        reading = await bestFix(10_000, setAccuracy);
      }
      onPinned(await data(vendorApi.deskPin(reading)));
      setStep('idle');
    } catch (e) {
      setError(e instanceof Error && !('code' in e) ? e.message : describeError(e));
      setStep('idle');
    }
  }

  return (
    <section className="card pin-card" aria-labelledby="pin-h" data-testid="stall-pin">
      <h2 id="pin-h"><Icon name="pin" size={18} /> Pin your stall's location</h2>
      {step === 'confirm' ? (
        <>
          <p><strong>Are you standing inside your stall right now?</strong></p>
          <p className="fine">The pin is saved once and used all day, so only do this at the stall.</p>
          <div className="row-actions">
            <button className="primary" onClick={() => void pin(false)} data-testid="pin-yes">Yes, pin it here</button>
            <button onClick={() => setStep('idle')}>Not yet</button>
          </div>
        </>
      ) : step === 'locating' ? (
        <p className="muted" role="status">Getting an accurate fix{accuracy !== null ? ` (about ${Math.round(accuracy)} m so far)` : ''}… stay where you are.</p>
      ) : (
        <>
          <p className="fine">Do this once when you've set up. Your organiser's map moves your stall to where you really are, and visitors get walking times to you. Needs a reading accurate to {PIN_ACCURACY} m.</p>
          <div className="row-actions">
            <button className="primary" onClick={() => setStep('confirm')} data-testid="pin-start">Pin my stall</button>
            {isDemoEvent(d.eventId) && <button onClick={() => void pin(true)} data-testid="pin-demo">Demo: pin at the drawn spot</button>}
          </div>
        </>
      )}
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
    </section>
  );
}
