import { useCallback, useEffect, useRef, useState } from 'react';
import { POLL_INTERVAL_MS, initialPollState, pollFailed, pollSucceeded } from '@festiflow/client';
import type { PollState } from '@festiflow/client';
import { serverNow } from './serverTime.ts';

/**
 * Poll every 5 s while the page is visible. Two consecutive failures mark the state stale
 * (callers hide advice and show the last update time). With hiddenIntervalMs, keep polling
 * slowly while the tab is hidden (browsers throttle this further), e.g. for "your turn" alerts.
 */
export function usePoll<T>(fetcher: () => Promise<T>, deps: unknown[], enabled = true, hiddenIntervalMs?: number): PollState<T> & { refresh: () => void; error: unknown } {
  const [state, setState] = useState<PollState<T>>(initialPollState<T>());
  const [error, setError] = useState<unknown>(null);
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;
  const inflight = useRef(false);

  const run = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    try {
      const v = await fetchRef.current();
      setState((s) => pollSucceeded(s, v, new Date(serverNow()).toISOString()));
      setError(null);
    } catch (e) {
      setState((s) => pollFailed(s));
      setError(e);
    } finally {
      inflight.current = false;
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    let every = 0;
    const start = (ms: number) => {
      if (timer && every === ms) return;
      if (timer) clearInterval(timer);
      every = ms;
      if (ms === POLL_INTERVAL_MS) void run();
      timer = setInterval(() => void run(), ms);
    };
    const stop = () => { if (timer) { clearInterval(timer); timer = undefined; } };
    const onVis = () => (document.visibilityState === 'visible' ? start(POLL_INTERVAL_MS) : hiddenIntervalMs ? start(hiddenIntervalMs) : stop());
    onVis();
    document.addEventListener('visibilitychange', onVis);
    return () => { stop(); document.removeEventListener('visibilitychange', onVis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, run, ...deps]);

  return { ...state, refresh: () => void run(), error };
}
