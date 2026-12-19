// In-memory stand-in for expo-secure-store in jest.
const store = new Map<string, string>();
export async function getItemAsync(k: string) { return store.has(k) ? store.get(k)! : null; }
export async function setItemAsync(k: string, v: string) { store.set(k, v); }
export async function deleteItemAsync(k: string) { store.delete(k); }
export function __reset() { store.clear(); }
export function __snapshot() { return new Map(store); }
