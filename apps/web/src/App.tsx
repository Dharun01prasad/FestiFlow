import { CONTRACT_VERSION, VENUE_BOUNDS, makeWinterMarketEvent } from '@festiflow/contracts';
import { polygonPoints } from './venue.ts';

/** Foundation shell. MVP1 replaces this with the guest, vendor and organiser views. */
export function App() {
  const event = makeWinterMarketEvent();
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 720, margin: '0 auto', padding: 16 }}>
      <h1>FestiFlow</h1>
      <p>
        Foundation build · contract v{CONTRACT_VERSION} · <strong>fixture venue, not live data</strong>
      </p>
      <svg viewBox={`0 0 ${VENUE_BOUNDS.width} ${VENUE_BOUNDS.height}`} role="img" aria-label={`Map of ${event.name}`} style={{ width: '100%', background: '#eef3f8' }}>
        {event.zones.map((z) => (
          <polygon key={z.id} points={polygonPoints(z.polygon, VENUE_BOUNDS.height)} fill={z.sheltered ? '#cfe8d6' : z.kind === 'path' ? '#f7f7f7' : '#dbe6f3'} stroke="#456" strokeWidth={0.2} />
        ))}
      </svg>
      <ul>
        {event.zones.map((z) => (
          <li key={z.id}>{z.name}{z.sheltered ? ' (sheltered)' : ''}</li>
        ))}
      </ul>
    </main>
  );
}
