import { useEffect, useState } from 'react';
import type { HealthBody } from '@festiflow/contracts';
import { getHealth } from '../lib/api.ts';

/** Always-visible statement of what is running: mode, mock modules, store. */
export function ModeBanner() {
  const [h, setH] = useState<HealthBody | null>(null);
  const [down, setDown] = useState(false);
  useEffect(() => {
    getHealth().then(setH, () => setDown(true));
  }, []);
  if (down) return <div className="banner banner-error" role="status">API unreachable. Start it with <code>npm run dev</code>.</div>;
  if (!h) return null;
  const mocks = Object.entries(h.modules).filter(([, k]) => k === 'mock').map(([m]) => m);
  return (
    <div className={`banner ${mocks.length ? 'banner-mock' : 'banner-local'}`} role="status" data-testid="mode-banner">
      {h.mode === 'aws' ? 'Live' : h.mode === 'demo' ? 'Local demo' : 'Local development'}
      {' · '}store: {h.store === 'memory' ? 'in-memory (single process)' : 'DynamoDB'}
      {mocks.length > 0 && <strong> · MOCK {mocks.join(' + ')} module{mocks.length > 1 ? 's' : ''} (not the real implementation)</strong>}
      {h.mode !== 'aws' && ' · sample staff codes enabled (local only)'}
    </div>
  );
}
