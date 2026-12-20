import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { eventCodeFrom } from '@festiflow/contracts';
import { navigate } from '../../lib/router.ts';
import { Scanner } from '../../components/Scanner.tsx';
import { Icon, Notice, PageHead } from '../../components/ui/index.tsx';

/** Where a scanned or pasted code leads: a stall's join link, or an event's QR / code. */
export function scanPathFrom(text: string): string | null {
  const join = joinPathFrom(text);
  if (join) return join;
  const code = eventCodeFrom(text);
  return code ? `/e/${code}` : null;
}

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
    const path = scanPathFrom(text);
    if (path) navigate(path);
    else if (/^FF1:/.test(text)) setError('That is a visitor\'s pass code, which only vendors scan. Scan the QR code on the stall\'s sign or the event poster instead.');
    else setError('That QR code is not a FestiFlow stall or event code.');
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    const path = scanPathFrom(manual);
    if (path) navigate(path);
    else setError('Type the event code (like FF-7K3QX2) or paste the link from a stall\'s sign.');
  }

  return (
    <div className="stack">
      <PageHead title="Scan" subtitle="Point your camera at the event's QR code (on its posters) or a stall's sign." />
      <Scanner onResult={onResult} label="Scan an event or stall QR code" fallback="Type the event code or paste the link below." />
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
      <form className="card manual-join" onSubmit={submit}>
        <label>No camera? Type the event code or paste a link
          <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="FF-7K3QX2 or https://…/join/…" autoCapitalize="characters" autoComplete="off" spellCheck={false} data-testid="manual-link" />
        </label>
        <button className="primary" type="submit"><Icon name="chevron" size={18} /> Open</button>
      </form>
    </div>
  );
}
