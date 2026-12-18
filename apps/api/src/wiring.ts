/**
 * Module wiring guard. Mocks carry the MOCK_MARKER symbol. Outside local
 * development the API refuses to start with a mock or a placeholder, so a
 * demo or AWS build can never silently run on substitute logic.
 */
import { FestiError } from '@festiflow/contracts';
import type { ImplementationStatus } from '@festiflow/contracts';

export const MOCK_MARKER = Symbol.for('festiflow.mock');

export type RuntimeMode = 'local-dev' | 'demo' | 'aws';

export interface WiredModule {
  readonly implementationStatus: ImplementationStatus;
}

export function isMockModule(m: object): boolean {
  return (m as Record<symbol, unknown>)[MOCK_MARKER] === true;
}

export function assertWiring(mode: RuntimeMode, modules: Record<string, WiredModule>): { mocks: string[] } {
  const mocks = Object.entries(modules).filter(([, m]) => isMockModule(m)).map(([k]) => k);
  const placeholders = Object.entries(modules).filter(([, m]) => m.implementationStatus !== 'implemented').map(([k]) => k);
  if (mode !== 'local-dev' && (mocks.length || placeholders.length)) {
    throw new FestiError('INTERNAL', `Refusing to start in ${mode} mode: mock modules [${mocks.join(', ')}], unimplemented modules [${placeholders.join(', ')}]`);
  }
  return { mocks };
}
