import { DEMO_EVENT_ID, makeWinterMarketEvent } from '@festiflow/contracts';
import { navigate } from '../lib/router.ts';
import { QrImage } from '../components/QrImage.tsx';

const SAMPLE = makeWinterMarketEvent(DEMO_EVENT_ID);

/** Landing page: what FestiFlow does, the sample market's join codes, and the way in for staff. */
export function Home() {
  const joinPath = (stall: string) => `/join/${DEMO_EVENT_ID}?stall=${stall}`;
  const queueStalls = SAMPLE.stalls.filter((s) => s.kind === 'queue');
  return (
    <div className="home">
      <section className="hero">
        <div>
          <p className="eyebrow">Virtual queues for outdoor events</p>
          <h1>Wait somewhere warmer.</h1>
          <p className="lede">Guests scan a stall's QR code, get a ticket on their phone and go somewhere warm. FestiFlow tells them when to head back. Organisers see every queue live and can test staffing changes before making them.</p>
          <div className="hero-actions">
            <button className="primary" onClick={() => navigate('/organiser?view=setup')}>Set up your event</button>
            <button onClick={() => navigate('/venue')}>See the 1,000-visitor rehearsal</button>
          </div>
        </div>
        <ol className="steps" aria-label="How it works">
          <li><strong>Scan</strong><span>No app or account. The ticket lives in the browser.</span></li>
          <li><strong>Roam</strong><span>The pass shows your place, an estimate and whether there's time to warm up.</span></li>
          <li><strong>Return</strong><span>When you're called, you get two minutes and a one-time code.</span></li>
        </ol>
      </section>

      <div className="home-grid">
        <section className="card">
          <h2>Try the sample market</h2>
          <p className="fine">{SAMPLE.name}. On one computer, open a join code in a separate browser window or profile to act as a guest.</p>
          <div className="qr-row">
            {queueStalls.map((s) => (
              <a key={s.id} href={joinPath(s.id)} onClick={(e) => { e.preventDefault(); navigate(joinPath(s.id)); }} className="qr-link">
                <QrImage text={`${window.location.origin}${joinPath(s.id)}`} label={`Join the ${s.name} queue`} size={150} />
                <span>Join {s.name}</span>
              </a>
            ))}
          </div>
        </section>
        <section className="card">
          <h2>For staff</h2>
          <ul className="link-list">
            <li><a href="/vendor" onClick={(e) => { e.preventDefault(); navigate('/vendor'); }}><strong>Vendor desk</strong><span>Call the next guest and check their one-time code.</span></a></li>
            <li><a href="/organiser" onClick={(e) => { e.preventDefault(); navigate('/organiser'); }}><strong>Organiser cockpit</strong><span>Live queues, staffing plans, event setup and staff codes.</span></a></li>
            <li><a href="/venue" onClick={(e) => { e.preventDefault(); navigate('/venue'); }}><strong>Venue view</strong><span>Rehearse a crowd surge in 2D or 3D, then watch it live.</span></a></li>
          </ul>
        </section>
      </div>
    </div>
  );
}
