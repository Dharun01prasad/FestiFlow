import { useEffect, useState } from 'react';
import type { SimulationStatus } from '@festiflow/contracts';
import { api, data } from '../lib/api.ts';
import { linkTo } from '../lib/router.ts';
import { Icon } from './ui/index.tsx';

const shared: { status: SimulationStatus | null; listeners: Set<(s: SimulationStatus | null) => void>; timer: ReturnType<typeof setInterval> | null } = { status: null, listeners: new Set(), timer: null };

async function refreshShared() {
  try { shared.status = await data(api.simulation()); } catch { shared.status = null; }
  for (const l of shared.listeners) l(shared.status);
}

/** Shared, lightly polled simulation status (every 10 s while any header is mounted). */
export function useSimulationStatus(): [SimulationStatus | null, () => Promise<void>] {
  const [s, setS] = useState<SimulationStatus | null>(shared.status);
  useEffect(() => {
    shared.listeners.add(setS);
    if (!shared.timer) { void refreshShared(); shared.timer = setInterval(() => void refreshShared(), 10_000); }
    return () => {
      shared.listeners.delete(setS);
      if (!shared.listeners.size && shared.timer) { clearInterval(shared.timer); shared.timer = null; }
    };
  }, []);
  return [s, refreshShared];
}

/** The "Simulation" button in every header (local and demo modes only). */
export function SimulationPill() {
  const [s] = useSimulationStatus();
  if (!s?.available) return null;
  return (
    <a href="/simulation" onClick={linkTo('/simulation')} className={`sim-pill ${s.running ? 'on' : ''}`} data-testid="simulation-button" title={s.running ? 'Simulation running' : 'Run the simulation'}>
      {s.running ? <span className="live-dot" aria-hidden="true" /> : <Icon name="play" size={14} />}
      <span>Simulation</span>
    </a>
  );
}
