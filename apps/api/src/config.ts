/**
 * Runtime configuration and module wiring from environment variables.
 *
 * FESTIFLOW_MODE           local-dev | demo | aws   (default local-dev)
 * FESTIFLOW_DYNAMODB_ENDPOINT  e.g. http://localhost:8000 for DynamoDB Local (omit on AWS)
 * FESTIFLOW_QUEUE_TABLE    queue tickets table (QueueStore, schema owned by @festiflow/queue)
 * FESTIFLOW_APP_TABLE      sessions / observations / demo clock table (pk, sk, expiresAt TTL)
 * FESTIFLOW_VENUE_ANCHOR  "lat,lng[,rotationDeg]" of venue metre (0,0); enables on-device zones
 * FESTIFLOW_PROOF_SECRET   stable server-only proof secret (>= 32 chars) for multi-process runs
 *
 * Without DynamoDB settings the stores are in-memory, which is only valid for a
 * single local process (the default `npm run dev` server).
 */
import type { HealthBody, QueueModule, QueueStore, RuntimeModeName, SimulationModule, VenueGeoAnchor } from '@festiflow/contracts';
import { queueModule as realQueue } from '@festiflow/queue';
import { simulationModule as realSimulation } from '@festiflow/simulation';
import type { AppConfig } from './app.ts';
import { createDynamoKv, createMemoryKv } from './kv.ts';
import type { KvStore } from './kv.ts';
import { assertWiring } from './wiring.ts';

export interface Env { [k: string]: string | undefined }

export function parseMode(v: string | undefined): RuntimeModeName {
  if (v === undefined || v === '') return 'local-dev';
  if (v === 'local-dev' || v === 'demo' || v === 'aws') return v;
  throw new Error(`FESTIFLOW_MODE must be local-dev, demo or aws (got ${v})`);
}

/**
 * Pick implementations. Real packages always win once implemented. Mocks are
 * loaded only in local-dev, only when the real package is still a placeholder,
 * and are reported through /api/health so the UI can show a MOCK banner.
 */
export async function selectModules(mode: RuntimeModeName): Promise<{ queue: QueueModule; simulation: SimulationModule; kinds: HealthBody['modules'] }> {
  let queue: QueueModule = realQueue;
  let simulation: SimulationModule = realSimulation;
  const kinds: HealthBody['modules'] = { queue: 'real', simulation: 'real' };
  if (mode === 'local-dev' && (realQueue.implementationStatus !== 'implemented' || realSimulation.implementationStatus !== 'implemented')) {
    const mocks = await import('@festiflow/mocks');
    if (realQueue.implementationStatus !== 'implemented') { queue = mocks.mockQueueModule; kinds.queue = 'mock'; }
    if (realSimulation.implementationStatus !== 'implemented') { simulation = mocks.mockSimulationModule; kinds.simulation = 'mock'; }
  }
  assertWiring(mode, { queue, simulation });
  return { queue, simulation, kinds };
}

export async function configFromEnv(env: Env = process.env): Promise<AppConfig> {
  const mode = parseMode(env.FESTIFLOW_MODE);
  const { queue, simulation, kinds } = await selectModules(mode);
  const endpoint = env.FESTIFLOW_DYNAMODB_ENDPOINT || undefined;
  const queueTable = env.FESTIFLOW_QUEUE_TABLE;
  const appTable = env.FESTIFLOW_APP_TABLE;
  const region = env.AWS_REGION ?? 'us-east-1';
  const useDynamo = Boolean(queueTable && appTable) || mode === 'aws';
  const proofSecret = env.FESTIFLOW_PROOF_SECRET;
  if (proofSecret !== undefined && proofSecret.length < 32) throw new Error('FESTIFLOW_PROOF_SECRET must be at least 32 characters');
  // Persistent stores outlive the process, so lost-response join retries must reproduce the
  // same proof in any process: that needs one stable server secret, never a per-process key.
  if (useDynamo && !proofSecret) throw new Error('FESTIFLOW_PROOF_SECRET (32+ random characters, server-only) is required with the DynamoDB store');
  let queueStore: QueueStore;
  let kv: KvStore;
  if (useDynamo) {
    if (!queueTable || !appTable) throw new Error('FESTIFLOW_QUEUE_TABLE and FESTIFLOW_APP_TABLE are required for DynamoDB');
    queueStore = queue.createDynamoQueueStore({ tableName: queueTable, region, ...(endpoint ? { endpoint } : {}) });
    kv = createDynamoKv({ tableName: appTable, region, ...(endpoint ? { endpoint } : {}) });
  } else {
    queueStore = queue.createMemoryQueueStore();
    kv = createMemoryKv();
  }
  const venueGeo = parseAnchor(env.FESTIFLOW_VENUE_ANCHOR);
  return { mode, queue, simulation, moduleKinds: kinds, queueStore, kv, secureCookies: mode === 'aws', enableSimulation: env.FESTIFLOW_ENABLE_SIMULATION === '1', ...(proofSecret ? { proofSecret } : {}), ...(venueGeo ? { venueGeo } : {}) };
}

export function parseAnchor(v: string | undefined): VenueGeoAnchor | undefined {
  if (!v) return undefined;
  const parts = v.split(',').map((x) => Number(x.trim()));
  const [lat, lng, rot = 0] = parts;
  if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isFinite(n)) || Math.abs(lat!) > 90 || Math.abs(lng!) > 180) {
    throw new Error('FESTIFLOW_VENUE_ANCHOR must be "lat,lng" or "lat,lng,rotationDeg"');
  }
  return { originLat: lat!, originLng: lng!, rotationDeg: rot };
}
