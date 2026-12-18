import { useEffect, useState } from 'react';

/** Re-render every second (for countdowns). Respects nothing else; cheap. */
export function useTick(ms = 1000): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
  return n;
}
