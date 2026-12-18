/// <reference lib="webworker" />
// Runs the real @festiflow/simulation off the main thread and transfers a packed run back.
import type { FestiEvent, SimulationConfig } from '@festiflow/contracts';
import { simulationModule } from '@festiflow/simulation';
import { packRun, transferables } from '../lib/replay.ts';

export interface RehearsalRequest { id: number; event: FestiEvent; config: SimulationConfig }
export type RehearsalResponse =
  | { id: number; ok: true; packed: ReturnType<typeof packRun>; computeMs: number }
  | { id: number; ok: false; error: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = (e: MessageEvent<RehearsalRequest>) => {
  const { id, event, config } = e.data;
  try {
    if (simulationModule.implementationStatus !== 'implemented') throw new Error('The simulation module is not implemented in this build.');
    const t0 = performance.now();
    const packed = packRun(simulationModule.simulate(event, config));
    const msg: RehearsalResponse = { id, ok: true, packed, computeMs: Math.round(performance.now() - t0) };
    scope.postMessage(msg, transferables(packed));
  } catch (err) {
    scope.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) } satisfies RehearsalResponse);
  }
};
