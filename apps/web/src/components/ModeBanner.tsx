import { useEffect, useState } from 'react';
import type { HealthBody } from '@festiflow/contracts';
import { getHealth } from '../lib/api.ts';

function useHealth() {
  const [h, setH] = useState<HealthBody | null>(null);
  const [down, setDown] = useState(false);
  useEffect(() => { getHealth().then(setH, () => setDown(true)); }, []);
  return { h, down };
}

/**
 * Top-of-page alerts only when something is wrong: the API is unreachable, or a labelled
 * mock module is wired in (possible only in local development). Nothing is shown otherwise.
 */
export function SystemAlerts() {
  const { h, down } = useHealth();
  if (down) return <div className="banner banner-error" role="alert">Can't reach the FestiFlow server. Start it with <code>npm run dev</code>, then reload.</div>;
  const mocks = h ? Object.entries(h.modules).filter(([, k]) => k === 'mock').map(([m]) => m) : [];
  if (!mocks.length) return null;
  return (
    <div className="banner banner-mock" role="alert" data-testid="mock-banner">
      <strong>Mock {mocks.join(' + ')} module{mocks.length > 1 ? 's' : ''} in use.</strong> This is not the real implementation; local development only.
    </div>
  );
}

/** Quiet footer line saying what is running (mode and store). */
export function StatusFooter() {
  const { h } = useHealth();
  return (
    <footer className="site-footer">
      <span>❄ FestiFlow · virtual queues that move the wait somewhere warmer</span>
      {h && (
        <span data-testid="run-status">
          {h.mode === 'aws' ? 'Live' : h.mode === 'demo' ? 'Local demo' : 'Local development'} · {h.store === 'memory' ? 'in-memory store' : 'DynamoDB'}
          {h.mode !== 'aws' && ' · sample staff codes on'}
        </span>
      )}
    </footer>
  );
}
