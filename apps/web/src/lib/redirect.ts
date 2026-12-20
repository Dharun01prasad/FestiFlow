import type { AccountRole } from '@festiflow/contracts';

export const ROLE_HOME: Record<AccountRole, string> = { visitor: '/passes', vendor: '/vendor', organiser: '/organiser' };

/** True when `path` (no query) is a page of that role's own app. */
function inRoleApp(role: AccountRole, path: string): boolean {
  if (role === 'visitor') return path === '/passes' || path === '/scan' || path === '/stalls' || path.startsWith('/stalls/') || path.startsWith('/join/') || path.startsWith('/e/');
  const home = ROLE_HOME[role];
  return path === home || path.startsWith(`${home}/`);
}

/**
 * Where to go after signing in or up as `role`: `next` only if it is a same-site path inside
 * that role's own app, otherwise the role's home. A visitor's /passes is never an organiser's landing page.
 */
export function afterAuth(role: AccountRole, next: string | null): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return ROLE_HOME[role];
  return inRoleApp(role, next.split(/[?#]/)[0]!) ? next : ROLE_HOME[role];
}
