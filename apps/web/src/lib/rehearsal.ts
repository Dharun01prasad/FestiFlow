import type { FestiEvent, SimulationConfig } from '@festiflow/contracts';
import { simulationModule } from '@festiflow/simulation';
import { packRun } from './replay.ts';
import type { PackedRun } from './replay.ts';
import type { RehearsalRequest, RehearsalResponse } from '../workers/rehearsal.worker.ts';

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: { packed: PackedRun; computeMs: number; where: 'worker' | 'main' }) => void; reject: (e: Error) => void }>();

function getWorker(): Worker | null {
  if (worker) return worker;
  try {
    worker = new Worker(new URL('../workers/rehearsal.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<RehearsalResponse>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok) p.resolve({ packed: e.data.packed, computeMs: e.data.computeMs, where: 'worker' });
      else p.reject(new Error(e.data.error));
    };
    worker.onerror = () => { for (const [, p] of pending) p.reject(new Error('The rehearsal worker failed.')); pending.clear(); worker = null; };
    return worker;
  } catch {
    return null;
  }
}

/** Run the seeded rehearsal in a Web Worker; falls back to the main thread if workers are unavailable. */
export function runRehearsal(event: FestiEvent, config: SimulationConfig): Promise<{ packed: PackedRun; computeMs: number; where: 'worker' | 'main' }> {
  const w = typeof Worker !== 'undefined' ? getWorker() : null;
  if (!w) {
    return new Promise((resolve, reject) => setTimeout(() => {
      try {
        const t0 = performance.now();
        resolve({ packed: packRun(simulationModule.simulate(event, config)), computeMs: Math.round(performance.now() - t0), where: 'main' });
      } catch (e) { reject(e instanceof Error ? e : new Error(String(e))); }
    }, 0));
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ id, event, config } satisfies RehearsalRequest);
  });
}
