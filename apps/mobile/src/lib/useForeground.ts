import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/** True while the app is in the foreground. Polling and location stop otherwise. */
export function useForeground(): boolean {
  // 'unknown' can be reported at startup; only an explicit background/inactive state pauses work.
  const [fg, setFg] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setFg(s === 'active'));
    return () => sub.remove();
  }, []);
  return fg;
}
