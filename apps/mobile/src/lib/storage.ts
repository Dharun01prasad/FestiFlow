/**
 * Device-only storage. The session token and the one-time pass proof live in the
 * platform keystore (expo-secure-store). Nothing here is sent anywhere except the
 * token (to the configured FestiFlow API) and the proof (shown to the vendor).
 */
import * as SecureStore from 'expo-secure-store';

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, '_');
const K = {
  baseUrl: 'ff.baseUrl',
  eventId: 'ff.eventId',
  token: (baseUrl: string) => `ff.token.${safe(baseUrl)}`,
  proof: (ticketId: string) => `ff.proof.${safe(ticketId)}`,
  zoneOptIn: 'ff.zoneOptIn',
};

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
export const setToken = (baseUrl: string, token: string) => SecureStore.setItemAsync(K.token(baseUrl), token);
export const clearToken = (baseUrl: string) => SecureStore.deleteItemAsync(K.token(baseUrl));
export const getProof = (ticketId: string) => SecureStore.getItemAsync(K.proof(ticketId));
export const setProof = (ticketId: string, proof: string) => SecureStore.setItemAsync(K.proof(ticketId), proof);
export const clearProof = (ticketId: string) => SecureStore.deleteItemAsync(K.proof(ticketId));
export async function getZoneOptIn(): Promise<boolean> {
  return (await SecureStore.getItemAsync(K.zoneOptIn)) === 'yes';
}
export const setZoneOptIn = (on: boolean) => (on ? SecureStore.setItemAsync(K.zoneOptIn, 'yes') : SecureStore.deleteItemAsync(K.zoneOptIn));
