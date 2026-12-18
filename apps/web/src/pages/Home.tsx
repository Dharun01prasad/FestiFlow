import { useEffect, useState } from 'react';
import { DEMO_EVENT_ID } from '@festiflow/contracts';
import type { HealthBody } from '@festiflow/contracts';
import { getHealth } from '../lib/api.ts';
import { navigate } from '../lib/router.ts';
import { QrImage } from '../components/QrImage.tsx';

/** Landing page: the venue join QR codes and links to the staff surfaces. */
export function Home() {
  const [health, setHealth] = useState<HealthBody | null>(null);
  useEffect(() => { getHealth().then(setHealth, () => {}); }, []);
  const joinUrl = (stall: string) => `${window.location.origin}/join/${DEMO_EVENT_ID}?stall=${stall}`;
  return (
    <div className="stack">
      <section className="card">
        <h2>Wait somewhere warmer</h2>
        <p>Scan a stall's QR code to take a virtual ticket. Visit the indoor postcard table and we'll tell you when to head back. A virtual ticket doesn't make the queue faster. It moves your wait indoors.</p>
      </section>
      <section className="card">
        <h3>Stall join codes</h3>
        <p className="fine">Printed at each stall. On this laptop, open them in a separate browser window or profile to act as a guest.</p>
        <div className="qr-row">
          {(['cocoa', 'photos'] as const).map((s) => (
            <a key={s} href={joinUrl(s)} onClick={(e) => { e.preventDefault(); navigate(`/join/${DEMO_EVENT_ID}?stall=${s}`); }} className="qr-link">
              <QrImage text={joinUrl(s)} label={`Join the ${s} queue`} size={160} />
              <span>Join {s === 'cocoa' ? 'Hot cocoa' : 'Santa photos'}</span>
            </a>
          ))}
        </div>
      </section>
      <section className="card">
        <h3>Staff</h3>
        <button onClick={() => navigate('/vendor')}>Vendor desk</button> <button onClick={() => navigate('/organiser')}>Organiser cockpit</button>
        {health && health.mode !== 'aws' && <p className="fine">Local mode: sample staff codes are available on the sign-in screens.</p>}
      </section>
    </div>
  );
}
