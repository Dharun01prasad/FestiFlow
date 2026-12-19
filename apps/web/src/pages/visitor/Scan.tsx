import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { navigate } from '../../lib/router.ts';
import { Scanner } from '../../components/Scanner.tsx';
import { Icon, Notice, PageHead } from '../../components/ui/index.tsx';

/** Accepts a stall join link (any host) and returns the in-app path, or null. */
export function joinPathFrom(text: string): string | null {
  const t = text.trim();
  const m = /(?:^|\/)join\/([A-Za-z0-9_-]{1,64})\/?(?:\?(?:[^#]*&)?stall=([A-Za-z0-9_-]{1,64}))?/.exec(t);
  if (!m) return null;
  return `/join/${m[1]}${m[2] ? `?stall=${m[2]}` : ''}`;
}

export function Scan() {
  const [manual, setManual] = useState('');
  const [error, setError] = useState<string | null>(null);
  const onResult = useCallback((text: string) => {
    const path = joinPathFrom(text);
    if (path) navigate(path);
    else if (/^FF1:/.test(text)) setError('That is a visitor\'s pass code, which only vendors scan. Scan the QR code on the stall\'s sign instead.');
    else setError('That QR code is not a FestiFlow stall code.');
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    const path = joinPathFrom(manual);
    if (path) navigate(path);
    else setError('Paste the full link from the stall\'s sign, e.g. …/join/winter-market?stall=cocoa');
  }

  return (
    <div className="stack">
      <PageHead title="Scan to join" subtitle="Point your camera at the QR code on a stall's sign." />
      <Scanner onResult={onResult} label="Scan a stall QR code" fallback="Paste the link from the sign below." />
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
      <form className="card manual-join" onSubmit={submit}>
        <label>No camera? Paste the link from the sign
          <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="https://…/join/…?stall=…" inputMode="url" data-testid="manual-link" />
        </label>
        <button className="primary" type="submit"><Icon name="chevron" size={18} /> Open</button>
      </form>
    </div>
  );
}
