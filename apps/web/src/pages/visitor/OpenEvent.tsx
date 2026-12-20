/** `/e/{code}`: what an event QR opens. Looks the code up, remembers the event, shows its stalls. */
import { useEffect, useState } from 'react';
import { normaliseEventCode } from '@festiflow/contracts';
import { data, visitorApi } from '../../lib/api.ts';
import { describeError, errorCode } from '../../lib/errors.ts';
import { rememberEvent } from '../../lib/myEvents.ts';
import { linkTo, navigate } from '../../lib/router.ts';
import { Notice, Spinner } from '../../components/ui/index.tsx';

export function OpenEvent({ code }: { code: string }) {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const c = normaliseEventCode(code);
    if (!c) { setError('That isn\'t a FestiFlow event code.'); return; }
    let live = true;
    data(visitorApi.resolveEventCode(c)).then(({ event }) => {
      if (!live) return;
      rememberEvent(event);
      navigate(`/stalls/${encodeURIComponent(event.id)}`, true);
    }, (e) => { if (live) setError(errorCode(e) === 'NOT_FOUND' ? 'No event has that code any more.' : describeError(e)); });
    return () => { live = false; };
  }, [code]);
  if (error) return <div className="stack"><Notice tone="danger" role="alert">{error}</Notice><a className="btn" href="/stalls" onClick={linkTo('/stalls')}>Enter a code instead</a></div>;
  return <Spinner label="Opening the event" />;
}
