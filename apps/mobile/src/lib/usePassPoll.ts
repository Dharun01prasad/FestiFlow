import { useCallback, useEffect, useRef, useState } from 'react';
import { POLL_INTERVAL_MS, initialPollState, pollFailed, pollSucceeded } from '@festiflow/client';
import type { PollState } from '@festiflow/client';
import type { Pass } from '@festiflow/contracts';
import { clientFor, serverNow, unwrap } from './api';
import { useForeground } from './useForeground';

/** Poll /me/pass every 5 s while in the foreground; two failures mark the pass stale. */
export function usePassPoll(baseUrl: string) {
  const fg = useForeground();
  const [state, setState] = useState<PollState<Pass | null>>(initialPollState());
  const [error, setError] = useState<unknown>(null);
  const busy = useRef(false);

  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const { pass } = await unwrap(clientFor(baseUrl).myPass());
      setState((s) => pollSucceeded(s, pass, new Date(serverNow()).toISOString()));
      setError(null);
    } catch (e) {
      setState((s) => pollFailed(s));
      setError(e);
    } finally {
      busy.current = false;
    }
  }, [baseUrl]);

  useEffect(() => {
    if (!fg) return;
    void run();
    const t = setInterval(() => void run(), POLL_INTERVAL_MS);
    return () => clearInterval(t);
  }, [fg, run]);

  return { ...state, error, refresh: run, foreground: fg };
}
