import { useAuth } from '../lib/auth.ts';
import { linkTo } from '../lib/router.ts';
import { useSimulationStatus } from '../components/SimulationPill.tsx';
import { Icon } from '../components/ui/index.tsx';
import type { IconName } from '../components/ui/index.tsx';

function RoleCard({ icon, title, text, children, testId }: { icon: IconName; title: string; text: string; children: React.ReactNode; testId: string }) {
  return (
    <article className="role-card" data-testid={testId}>
      <span className="role-card-icon"><Icon name={icon} size={24} /></span>
      <h2>{title}</h2>
      <p className="muted">{text}</p>
      <div className="role-card-actions">{children}</div>
    </article>
  );
}

export function Landing() {
  const visitor = useAuth('visitor');
  const vendor = useAuth('vendor');
  const organiser = useAuth('organiser');
  const [sim] = useSimulationStatus();

  return (
    <div className="landing">
      <header className="landing-header">
        <div className="app-header-inner wide-inner">
          <a href="/" className="brand light" onClick={linkTo('/')}><span className="brand-mark"><Icon name="snow" size={18} /></span> FestiFlow</a>
          <div className="header-actions">
            {sim?.available && (
              <a href="/simulation" onClick={linkTo('/simulation')} className={`sim-pill light ${sim.running ? 'on' : ''}`} data-testid="simulation-button">
                {sim.running ? <span className="live-dot" /> : <Icon name="play" size={14} />} Simulation
              </a>
            )}
          </div>
        </div>
      </header>

      <section className="landing-hero">
        <div className="wide-inner hero-inner">
          <p className="eyebrow light">Virtual queues for winter markets and fairs</p>
          <h1>Keep your place in line.<br />Wait somewhere warm.</h1>
          <p className="lede">Visitors join a queue by scanning a QR code at the stall, then go and do something nicer. FestiFlow tells them when to head back. Vendors see who's next, and organisers see every queue live.</p>
          <div className="hero-actions">
            <a className="btn primary lg" href="/scan" onClick={linkTo('/scan')}><Icon name="scan" /> Scan a stall's QR</a>
            <a className="btn lg glass" href="/stalls" onClick={linkTo('/stalls')}><Icon name="store" /> Browse stalls</a>
          </div>
        </div>
        <div className="snow" aria-hidden="true" />
      </section>

      <main id="main" className="wide-inner landing-main">
        <div className="role-grid">
          <RoleCard icon="ticket" title="Visitors" text="One pass per stall, up to three at once. Live place in line, time to wait, and when to head back." testId="role-visitor">
            {visitor.status === 'signed-in' ? <a className="btn primary" href="/passes" onClick={linkTo('/passes')}>My passes</a> : <a className="btn primary" href="/stalls" onClick={linkTo('/stalls')}>Get a pass</a>}
            {!visitor.account && <a className="btn ghost" href="/signin?as=visitor" onClick={linkTo('/signin?as=visitor')}>Sign in</a>}
          </RoleCard>
          <RoleCard icon="store" title="Vendors" text="Your queue, who's next, the pass scanner, and quick controls: pause, closing time, running late." testId="role-vendor">
            {vendor.status === 'signed-in' ? <a className="btn primary" href="/vendor" onClick={linkTo('/vendor')}>Open my desk</a> : <a className="btn primary" href="/signin?as=vendor" onClick={linkTo('/signin?as=vendor')}>Sign in</a>}
            {vendor.status !== 'signed-in' && <a className="btn ghost" href="/signup?as=vendor" onClick={linkTo('/signup?as=vendor')}>I have an invite code</a>}
          </RoleCard>
          <RoleCard icon="grid" title="Organisers" text="Set up stalls, counters and staff, print join codes, invite vendors, and see every queue and visitor live." testId="role-organiser">
            {organiser.status === 'signed-in' ? <a className="btn primary" href="/organiser" onClick={linkTo('/organiser')}>Open dashboard</a> : <a className="btn primary" href="/signup?as=organiser" onClick={linkTo('/signup?as=organiser')} data-testid="landing-org-signup">Create an account</a>}
            {organiser.status !== 'signed-in' && <a className="btn ghost" href="/signin?as=organiser" onClick={linkTo('/signin?as=organiser')}>Sign in</a>}
          </RoleCard>
        </div>

        <section className="how card">
          <h2>How it works</h2>
          <ol className="how-steps">
            <li><span><Icon name="qr" /></span><strong>Scan at the stall</strong><p className="muted">The QR on the stall's sign gives you a numbered pass. No app or account needed.</p></li>
            <li><span><Icon name="coffee" /></span><strong>Go somewhere warm</strong><p className="muted">Your pass shows people ahead and the wait, and says if you have time for the indoor table.</p></li>
            <li><span><Icon name="bell" /></span><strong>Come back on time</strong><p className="muted">"Head back now" when it's close, then your pass turns into a code the vendor scans once.</p></li>
          </ol>
        </section>

        {sim?.available && (
          <section className="sim-cta card">
            <div>
              <h2>Want to see it running?</h2>
              <p className="muted">The simulation builds a demo market with ready-made organiser, vendor and visitor accounts, and fills it with simulated visitors.</p>
            </div>
            <a className="btn primary lg" href="/simulation" onClick={linkTo('/simulation')}><Icon name="play" /> Open the simulation</a>
          </section>
        )}
      </main>
    </div>
  );
}
