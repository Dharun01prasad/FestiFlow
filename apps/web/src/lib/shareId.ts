/** "p_" + 32 URL-safe random characters (192 bits). Not derived from the account. */
export function newShareId(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let b64 = btoa(String.fromCharCode(...bytes));
  b64 = b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `p_${b64}`;
}
