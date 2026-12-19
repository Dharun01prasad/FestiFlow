import { createClient } from '@festiflow/client';
import type { ApiResult } from '@festiflow/client';
import type { HealthBody } from '@festiflow/contracts';
import { noteServerTime } from './serverTime.ts';

/**
 * Explicit API base URL. Default: same origin (the Vite proxy forwards /api to the local API).
 * Override with VITE_API_BASE_URL at build time.
 */
export const API_BASE_URL: string = (import.meta.env.VITE_API_BASE_URL as string | undefined) || window.location.origin;

/**
 * One client per area. Each sends its role so the server reads that role's HttpOnly cookie,
 * which lets one browser be a visitor, a vendor and an organiser at the same time.
 */
export const visitorApi = createClient({ baseUrl: API_BASE_URL, role: 'guest' });
export const vendorApi = createClient({ baseUrl: API_BASE_URL, role: 'vendor' });
export const orgApi = createClient({ baseUrl: API_BASE_URL, role: 'organiser' });
/** Public endpoints (no session needed). */
export const api = visitorApi;

let healthPromise: Promise<HealthBody> | null = null;
export function getHealth(force = false): Promise<HealthBody> {
  if (force || !healthPromise) healthPromise = api.health().then((r) => r.data).catch((e) => { healthPromise = null; throw e; });
  return healthPromise;
}

/** Unwrap an API result and record server time for countdowns. */
export async function data<T>(p: Promise<ApiResult<T>>): Promise<T> {
  const r = await p;
  noteServerTime(r.serverTime);
  return r.data;
}
