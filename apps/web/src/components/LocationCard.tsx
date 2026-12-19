/**
 * Visitor: turn on location for walking times from where you are. Asks "are you inside the
 * venue?" once per event. Explains exactly what is shared (a 10 m square, never coordinates).
 */
import { CELL_METRES } from '@festiflow/contracts';
import type { VisitorLocation } from '../lib/location.ts';
import { Icon } from './ui/index.tsx';

export function LocationCard({ loc, eventName }: { loc: VisitorLocation; eventName: string }) {
  const { phase, inside, fix } = loc;
  const privacy = `Your phone works out walking times itself. FestiFlow only receives which ${CELL_METRES} m square of the venue you're in, for the organiser's crowd map; never your coordinates, and nothing is kept once you leave.`;

  if (phase === 'confirm') {
    return (
      <section className="card location-card is-asking" aria-labelledby="loc-q" data-testid="location-confirm">
        <h3 id="loc-q"><Icon name="pin" size={18} /> Are you at {eventName} now?</h3>
        <p className="muted">{inside ? 'Your location looks like you are inside the venue.' : 'Your location looks like you are outside the venue (or GPS is still settling).'}</p>
        <div className="row-actions">
          <button className="primary" onClick={() => loc.answer(true)} data-testid="location-yes">Yes, I'm inside</button>
          <button onClick={() => loc.answer(false)} data-testid="location-no">No, not yet</button>
        </div>
        <p className="fine">{privacy}</p>
      </section>
    );
  }

  if (phase === 'sharing' || phase === 'starting') {
    return (
      <section className="card location-card is-on" aria-live="polite" data-testid="location-on">
        <div className="location-row">
          <span className={`dot ${inside ? 'dot-ok' : 'dot-warn'}`} aria-hidden="true" />
          <div>
            <strong>{phase === 'starting' ? 'Finding your location…' : inside ? 'Walking times from where you are' : 'You seem to be outside the venue'}</strong>
            <p className="fine">
              {phase === 'starting' ? 'Allow location when your browser asks.'
                : inside ? `${fix?.demo ? 'Demo position (simulation). ' : ''}Accurate to about ${Math.round(fix?.accuracy ?? 0)} m. Sharing a ${CELL_METRES} m square only.`
                : 'Nothing is shared until you are inside. Walking times appear once you are in.'}
            </p>
          </div>
          <button className="sm ghost" onClick={loc.stop} data-testid="location-stop">Turn off</button>
        </div>
      </section>
    );
  }

  const note = phase === 'denied' ? 'Location is blocked for this site. Allow it in your browser settings to get walking times.'
    : phase === 'unsupported' ? 'Location needs a secure (https) page. Your queue works the same without it.'
    : phase === 'error' ? 'Location is not available right now.'
    : phase === 'declined' ? 'Fine. Turn it on when you arrive.'
    : null;
  return (
    <section className="card location-card" aria-labelledby="loc-h">
      <div className="location-row">
        <Icon name="walk" size={22} />
        <div>
          <strong id="loc-h">Get walking times from where you are</strong>
          <p className="fine">{note ?? 'We\'ll tell you when to head back based on how far away you actually are.'}</p>
        </div>
      </div>
      <div className="row-actions">
        <button className="primary sm" onClick={() => loc.begin(false)} data-testid="location-start"><Icon name="pin" size={16} /> Turn on location</button>
        {loc.demo && <button className="sm" onClick={() => loc.begin(true)} data-testid="location-demo">Use a demo position</button>}
      </div>
      <details className="fine"><summary>What is shared?</summary>{privacy}</details>
    </section>
  );
}
