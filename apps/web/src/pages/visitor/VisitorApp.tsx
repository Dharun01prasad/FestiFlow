/**
 * The visitor app: My passes, Stalls and Scan. Works without an account (an anonymous
 * visitor session is created on first join); an account keeps passes across devices.
 */
import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from '../../lib/auth.ts';
import type { AuthState } from '../../lib/auth.ts';
import { linkTo, navigate } from '../../lib/router.ts';
import { Avatar, Icon } from '../../components/ui/index.tsx';
import type { IconName } from '../../components/ui/index.tsx';
import { SimulationPill } from '../../components/SimulationPill.tsx';
import { Passes } from './Passes.tsx';
import { Stalls } from './Stalls.tsx';
import { OpenEvent } from './OpenEvent.tsx';
import { Scan } from './Scan.tsx';
import { Join } from './Join.tsx';

const VisitorAuth = createContext<AuthState | null>(null);
export function useVisitor(): AuthState {
  const v = useContext(VisitorAuth);
  if (!v) throw new Error('useVisitor outside VisitorApp');
  return v;
}

const TABS: Array<{ to: string; label: string; icon: IconName; match: (p: string) => boolean }> = [
  { to: '/passes', label: 'My passes', icon: 'ticket', match: (p) => p === '/passes' },
  { to: '/scan', label: 'Scan', icon: 'scan', match: (p) => p === '/scan' },
  { to: '/stalls', label: 'Stalls', icon: 'store', match: (p) => p.startsWith('/stalls') || p.startsWith('/join') || p.startsWith('/e/') },
];

export function VisitorApp({ path, search }: { path: string; search: URLSearchParams }) {
  const auth = useAuth('visitor');
  const join = /^\/join\/([A-Za-z0-9_-]+)\/?$/.exec(path);
  const stallsEvent = /^\/stalls\/([A-Za-z0-9_-]+)\/?$/.exec(path);
  const eventCode = /^\/e\/([A-Za-z0-9-]{1,16})\/?$/.exec(path);
  let page: ReactNode;
  if (join) page = <Join eventId={join[1]!} stallId={search.get('stall')} />;
  else if (eventCode) page = <OpenEvent code={eventCode[1]!} />;
  else if (path === '/scan') page = <Scan />;
  else if (stallsEvent) page = <Stalls eventId={stallsEvent[1]!} />;
  else if (path === '/stalls') page = <Stalls eventId={search.get('event')} />;
  else page = <Passes highlight={search.get('new')} />;

  return (
    <VisitorAuth.Provider value={auth}>
      <div className="visitor-shell">
        <header className="app-header">
          <div className="app-header-inner narrow-inner">
            <a href="/" className="brand" onClick={linkTo('/')}><span className="brand-mark"><Icon name="snow" size={18} /></span> FestiFlow</a>
            <div className="header-actions">
              <SimulationPill />
              {auth.account ? (
                <button className="ghost account-chip" onClick={() => { if (window.confirm(`Sign out of ${auth.account!.name}'s visitor account on this device?`)) void auth.signOut().then(() => navigate('/passes')); }} title="Sign out" data-testid="visitor-signout">
                  <Avatar name={auth.account.name} size={28} /> <span className="hide-sm">{auth.account.name}</span> <Icon name="logout" size={16} />
                </button>
              ) : (
                <a className="btn ghost sm" href="/signin?as=visitor" onClick={linkTo('/signin?as=visitor&next=/passes')} data-testid="visitor-signin">Sign in</a>
              )}
            </div>
          </div>
        </header>
        <main id="main" className="visitor-main">{page}</main>
        <nav className="tabbar" aria-label="Visitor">
          {TABS.map((t) => (
            <a key={t.to} href={t.to} onClick={linkTo(t.to)} aria-current={t.match(path) ? 'page' : undefined} className={t.to === '/scan' ? 'tab-scan' : ''} data-testid={`tab-${t.to.slice(1)}`}>
              <span className="tab-icon"><Icon name={t.icon} size={t.to === '/scan' ? 26 : 22} /></span>
              <span className="tab-label">{t.label}</span>
            </a>
          ))}
        </nav>
      </div>
    </VisitorAuth.Provider>
  );
}
