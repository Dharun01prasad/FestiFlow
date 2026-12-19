/**
 * Device-only storage in the platform keystore (expo-secure-store). Nothing here is sent
 * anywhere except the session token (to the configured FestiFlow API) and the proof
 * (shown to the vendor).
 *
 * Everything market-specific is scoped to the endpoint and event, so a new market
 * always starts with no session, no pending join and zone sharing off.
 */
import * as SecureStore from 'expo-secure-store';

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, '_');
const market = (baseUrl: string, eventId: string) => `${safe(baseUrl)}.${safe(eventId)}`;
const K = {
  baseUrl: 'ff.baseUrl',
  eventId: 'ff.eventId',
  token: (baseUrl: string) => `ff.token.${safe(baseUrl)}`,
  sessionId: (baseUrl: string) => `ff.session.${safe(baseUrl)}`,
  proof: (ticketId: string) => `ff.proof.${safe(ticketId)}`,
  zoneOptIn: (baseUrl: string, eventId: string) => `ff.zone.${market(baseUrl, eventId)}`,
  /** Pre-1.0.1 global opt-in flag: deleted on startup, never honoured. */
  legacyZoneOptIn: 'ff.zoneOptIn',
  activeTicket: 'ff.activeTicket',
  pendingJoin: 'ff.pendingJoin',
};

async function getJson<T>(key: string): Promise<T | null> {
  const raw = await SecureStore.getItemAsync(key);
  if (!raw) return null;
  try { return JSON.parse(raw) as T; } catch { await SecureStore.deleteItemAsync(key); return null; }
}
const setJson = (key: string, value: unknown) => SecureStore.setItemAsync(key, JSON.stringify(value));

// ---- connection and session
export async function getConnection(): Promise<{ baseUrl: string; eventId: string } | null> {
  const [baseUrl, eventId] = await Promise.all([SecureStore.getItemAsync(K.baseUrl), SecureStore.getItemAsync(K.eventId)]);
  return baseUrl && eventId ? { baseUrl, eventId } : null;
}
export async function setConnection(baseUrl: string, eventId: string): Promise<void> {
  await SecureStore.setItemAsync(K.baseUrl, baseUrl);
  await SecureStore.setItemAsync(K.eventId, eventId);
}
export async function clearConnection(): Promise<void> {
  await Promise.all([SecureStore.deleteItemAsync(K.baseUrl), SecureStore.deleteItemAsync(K.eventId)]);
}
export const getToken = (baseUrl: string) => SecureStore.getItemAsync(K.token(baseUrl));
export const getSessionId = (baseUrl: string) => SecureStore.getItemAsync(K.sessionId(baseUrl));
export async function setSession(baseUrl: string, token: string, sessionId: string): Promise<void> {
  await SecureStore.setItemAsync(K.token(baseUrl), token);
  await SecureStore.setItemAsync(K.sessionId(baseUrl), sessionId);
}
export async function clearSession(baseUrl: string): Promise<void> {
  await Promise.all([SecureStore.deleteItemAsync(K.token(baseUrl)), SecureStore.deleteItemAsync(K.sessionId(baseUrl))]);
}

// ---- one-time proof and the ticket it belongs to
export const getProof = (ticketId: string) => SecureStore.getItemAsync(K.proof(ticketId));
export const setProof = (ticketId: string, proof: string) => SecureStore.setItemAsync(K.proof(ticketId), proof);
export const clearProof = (ticketId: string) => SecureStore.deleteItemAsync(K.proof(ticketId));

/** The ticket this phone last showed. Persisted so a ticket resolved while the app was closed is still cleaned up. */
export interface ActiveTicket { baseUrl: string; eventId: string; ticketId: string; number: string }
export const getActiveTicket = () => getJson<ActiveTicket>(K.activeTicket);
export const setActiveTicket = (t: ActiveTicket) => setJson(K.activeTicket, t);
export const clearActiveTicket = () => SecureStore.deleteItemAsync(K.activeTicket);

// ---- pending join (lost-response recovery)
/** A join request whose response has not been confirmed. Replaying its id returns the original result and proof. */
export interface PendingJoin { baseUrl: string; eventId: string; sessionId: string; stallId: string; requestId: string; createdAt: string }
export const getPendingJoin = () => getJson<PendingJoin>(K.pendingJoin);
export const setPendingJoin = (p: PendingJoin) => setJson(K.pendingJoin, p);
export const clearPendingJoin = () => SecureStore.deleteItemAsync(K.pendingJoin);

// ---- zone-sharing consent, per market
export async function getZoneOptIn(baseUrl: string, eventId: string): Promise<boolean> {
  return (await SecureStore.getItemAsync(K.zoneOptIn(baseUrl, eventId))) === 'yes';
}
export const setZoneOptIn = (baseUrl: string, eventId: string, on: boolean) =>
  (on ? SecureStore.setItemAsync(K.zoneOptIn(baseUrl, eventId), 'yes') : SecureStore.deleteItemAsync(K.zoneOptIn(baseUrl, eventId)));
export const dropLegacyConsent = () => SecureStore.deleteItemAsync(K.legacyZoneOptIn);
