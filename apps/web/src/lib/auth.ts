import { useCallback, useEffect, useState } from 'react';
import type { Account, SessionPrincipal } from '@festiflow/contracts';
import { data, orgApi, vendorApi, visitorApi } from './api.ts';
import { errorCode } from './errors.ts';

export type Area = 'visitor' | 'vendor' | 'organiser';
export const clientFor = (area: Area) => (area === 'visitor' ? visitorApi : area === 'vendor' ? vendorApi : orgApi);

export interface AuthState {
  status: 'loading' | 'signed-out' | 'signed-in' | 'error';
  principal: SessionPrincipal | null;
  account: Account | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

/** The session for one area. Visitors may be signed in without an account (anonymous guest). */
export function useAuth(area: Area): AuthState {
  const [state, setState] = useState<Omit<AuthState, 'refresh' | 'signOut'>>({ status: 'loading', principal: null, account: null });
  const client = clientFor(area);
  const refresh = useCallback(async () => {
    try {
      const me = await data(client.me());
      const want = area === 'visitor' ? 'guest' : area;
      if (me.principal.role !== want) setState({ status: 'signed-out', principal: null, account: null });
      else setState({ status: 'signed-in', principal: me.principal, account: me.account });
    } catch (e) {
      setState({ status: errorCode(e) === 'UNAUTHENTICATED' ? 'signed-out' : 'error', principal: null, account: null });
    }
  }, [client, area]);
  useEffect(() => { void refresh(); }, [refresh]);
  const signOut = useCallback(async () => {
    try { await client.endSession(); } finally { setState({ status: 'signed-out', principal: null, account: null }); }
  }, [client]);
  return { ...state, refresh, signOut };
}

export const initials = (name: string) => name.split(/\s+/).filter((w) => /^\p{L}/u.test(w)).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
