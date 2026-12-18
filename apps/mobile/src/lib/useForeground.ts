import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/** True while the app is in the foreground. Polling and location stop otherwise. */
export function useForeground(): boolean {
  const [fg, setFg] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setFg(s === 'active'));
    return () => sub.remove();
  }, []);
  return fg;
}
