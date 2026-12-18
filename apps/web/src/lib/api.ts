import { createClient } from '@festiflow/client';
import type { HealthBody } from '@festiflow/contracts';

/**
 * Explicit API base URL. Default: same origin (the Vite proxy forwards /api to the local API).
 * Override with VITE_API_BASE_URL at build time.
 */
export const API_BASE_URL: string = (import.meta.env.VITE_API_BASE_URL as string | undefined) || window.location.origin;

/** Web uses the HttpOnly session cookie, so no bearer token is attached. */
export const api = createClient({ baseUrl: API_BASE_URL });

let healthPromise: Promise<HealthBody> | null = null;
export function getHealth(force = false): Promise<HealthBody> {
  if (force || !healthPromise) healthPromise = api.health().then((r) => r.data).catch((e) => { healthPromise = null; throw e; });
  return healthPromise;
}

import type { ApiResult } from '@festiflow/client';
import { noteServerTime } from './serverTime.ts';

/** Unwrap an API result and record server time for countdowns. */
export async function data<T>(p: Promise<ApiResult<T>>): Promise<T> {
  const r = await p;
  noteServerTime(r.serverTime);
  return r.data;
}
