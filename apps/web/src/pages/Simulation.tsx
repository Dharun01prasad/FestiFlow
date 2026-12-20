/**
 * The Simulation button's page: one click builds a demo market with demo accounts and keeps
 * it busy with simulated visitors and staff, all through the real queue engine.
 */
import { useState } from 'react';
import type { DemoAccount } from '@festiflow/contracts';
import { data, orgApi, vendorApi, visitorApi } from '../lib/api.ts';
import { describeError } from '../lib/errors.ts';
import { linkTo, navigate } from '../lib/router.ts';
import { formatClock } from '../lib/serverTime.ts';
import { useSimulationStatus } from '../components/SimulationPill.tsx';
import { Badge, Icon, Notice, Spinner, Stat } from '../components/ui/index.tsx';
import { EventPoster } from '../components/EventPoster.tsx';
import type { IconName } from '../components/ui/index.tsx';

const HOME: Record<DemoAccount['role'], string> = { organiser: '/organiser', vendor: '/vendor', visitor: '/passes' };
const ICON: Record<DemoAccount['role'], IconName> = { organiser: 'grid', vendor: 'store', visitor: 'ticket' };

export function Simulation() {
  const [s, refresh] = useSimulationStatus();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function control(action: 'start' | 'stop', autoServe?: boolean) {
    setBusy(action);
    setError(null);
    try { await data(visitorApi.simulationControl({ action, ...(autoServe === undefined ? {} : { autoServe }) })); await refresh(); } catch (e) { setError(describeError(e)); } finally { setBusy(null); }
  }
  async function open(a: DemoAccount, newTab: boolean) {
    setBusy(a.key);
    setError(null);
    try {
      const client = a.role === 'organiser' ? orgApi : a.role === 'vendor' ? vendorApi : visitorApi;
      await data(client.demoSignIn(a.key));
      if (newTab) window.open(HOME[a.role], '_blank', 'noopener');
      else navigate(HOME[a.role]);
    } catch (e) { setError(describeError(e)); } finally { setBusy(null); }
  }

  return (
    <div className="sim-page">
      <header className="app-header">
        <div className="app-header-inner wide-inner">
          <a href="/" className="brand" onClick={linkTo('/')}><span className="brand-mark"><Icon name="snow" size={18} /></span> FestiFlow <span className="area-tag">Simulation</span></a>
        </div>
      </header>
      <main id="main" className="sim-main">
        <section className="sim-hero">
          <div>
            <p className="eyebrow light">Simulation</p>
            <h1>See the whole platform working, in one click.</h1>
            <p className="lede">This sets up <strong>Winter Market (simulation)</strong> with an organiser, two vendors and a visitor account. Simulated visitors then join the queues, get called, show up (most of them) and get served. It all runs through the real queue, so every screen behaves exactly as it would at a real market.</p>
          </div>
          {!s ? <Spinner /> : !s.available ? (
            <Notice tone="warn">The simulation is only available when FestiFlow runs locally or in demo mode.</Notice>
          ) : (
            <div className="sim-control">
              <div className="sim-state">{s.running ? <><span className="live-dot" /> Running since {formatClock(s.startedAt)}</> : 'Stopped'}</div>
              {s.running ? (
                <button className="lg danger-solid" onClick={() => control('stop')} disabled={busy !== null} data-testid="sim-stop"><Icon name="stop" /> Stop simulation</button>
              ) : (
                <button className="lg primary" onClick={() => control('start')} disabled={busy !== null} data-testid="sim-start"><Icon name="play" /> {busy === 'start' ? 'Starting…' : 'Start simulation'}</button>
              )}
              <label className="check light">
                <input type="checkbox" checked={s.autoServe} onChange={(e) => control(s.running ? 'start' : 'stop', e.target.checked)} disabled={busy !== null} />
                Simulated staff serve the queues
              </label>
              <p className="fine light">Turn this off to serve every guest yourself from a vendor desk.</p>
            </div>
          )}
        </section>

        {error && <Notice tone="danger" role="alert">{error}</Notice>}

        {s?.available && (
          <>
            <div className="stat-grid">
              <Stat label="Waiting now" value={<span data-testid="sim-waiting">{s.stats.waitingNow}</span>} hint="across the demo market" tone="brand" />
              <Stat label="Joined" value={s.stats.joined} hint="simulated visitors" />
              <Stat label="Served" value={s.stats.served} hint="by simulated staff" tone="ok" />
              <Stat label="No-shows" value={s.stats.noShows} hint={`${s.stats.cancelled} left the queue`} tone="warn" />
            </div>

            <section>
              <h2 className="section-title">Demo accounts</h2>
              <p className="muted">Open each one in its own tab: this browser keeps a separate session for the visitor, the vendor and the organiser. You can also sign in with the email and password shown.</p>
              <div className="account-grid">
                {s.accounts.map((a) => (
                  <article key={a.key} className="card account-card" data-testid={`demo-${a.key}`}>
                    <div className="account-top"><span className={`role-icon role-${a.role}`}><Icon name={ICON[a.role]} /></span><div><strong>{a.label}</strong><span className="muted">{a.name}</span></div><Badge tone="demo">Demo</Badge></div>
                    <dl className="creds"><dt>Email</dt><dd className="mono">{a.email}</dd><dt>Password</dt><dd className="mono">{a.password}</dd></dl>
                    <div className="row-actions">
                      <button className="primary sm" onClick={() => open(a, false)} disabled={busy !== null} data-testid={`open-${a.key}`}>Open</button>
                      <button className="sm" onClick={() => open(a, true)} disabled={busy !== null}><Icon name="external" size={16} /> New tab</button>
                    </div>
                  </article>
                ))}
              </div>
            </section>

            {s.eventId && (
              <section className="card sim-poster">
                <div>
                  <h2>The demo market's event QR</h2>
                  <p className="muted">This is what the organiser puts on posters. On a phone, open FestiFlow → <strong>Scan</strong> and point it at this QR, or tap <strong>Stalls</strong> and type the code.</p>
                </div>
                <EventPoster eventId={s.eventId} name="Winter Market (simulation)" size={190} />
              </section>
            )}

            <section className="card">
              <h2>Try this</h2>
              <ol className="walkthrough">
                <li><strong>Start the simulation</strong> and open the <em>Organiser dashboard</em>: queues fill and drain live.</li>
                <li>Open the <em>Visitor app</em> in a new tab and get a pass at <em>Hot cocoa</em>. Watch your place and the "warm up / head back" advice change.</li>
                <li>Open <em>Vendor desk: Hot cocoa</em>. Pause the stall, add "running 5 min behind" or set a closing time, and watch the visitor side update.</li>
                <li>When your visitor pass is called, it shows a QR code and a code. Simulated staff can't check in a real visitor, so check yourself in from the Hot cocoa vendor desk (scan it or type the code) within the call window, or the pass becomes a no-show.</li>
              </ol>
              <p className="fine">Simulated visitors are labelled "Simulated visitor" everywhere and only ever use the simulation's own event.</p>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
