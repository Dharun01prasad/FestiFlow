import { navigate, useLocation } from './lib/router.ts';
import { StatusFooter, SystemAlerts } from './components/ModeBanner.tsx';
import { Home } from './pages/Home.tsx';
import { Join } from './pages/Join.tsx';
import { Pass } from './pages/Pass.tsx';
import { Vendor } from './pages/Vendor.tsx';
import { Organiser } from './pages/Organiser.tsx';
import { Venue } from './pages/Venue.tsx';

const NAV = [
  { to: '/pass', label: 'My pass' },
  { to: '/vendor', label: 'Vendor' },
  { to: '/organiser', label: 'Organiser' },
  { to: '/venue', label: 'Venue view' },
];

export function App() {
  const { path, search } = useLocation();
  const join = /^\/join\/([A-Za-z0-9_-]+)\/?$/.exec(path);
  let page;
  if (join) page = <Join eventId={join[1]!} stallId={search.get('stall')} />;
  else if (path === '/pass') page = <Pass />;
  else if (path === '/vendor') page = <Vendor />;
  else if (path === '/organiser') page = <Organiser />;
  else if (path === '/venue') page = <Venue initialTab={search.get('view') === 'live' ? 'live' : 'rehearsal'} />;
  else if (path === '/' || path === '') page = <Home />;
  else page = <section className="card"><h2>Page not found</h2><button onClick={() => navigate('/')}>Home</button></section>;
  const wide = path === '/organiser' || path === '/venue' || path === '/';
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top">
        <div className="top-inner">
          <a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }} className="brand"><span className="brand-mark" aria-hidden="true">❄</span> FestiFlow</a>
          <nav aria-label="Main">
            {NAV.map((n) => (
              <a key={n.to} href={n.to} aria-current={path === n.to ? 'page' : undefined} onClick={(e) => { e.preventDefault(); navigate(n.to); }}>{n.label}</a>
            ))}
          </nav>
        </div>
      </header>
      <SystemAlerts />
      <main id="main" className={wide ? 'wide' : 'narrow'}>{page}</main>
      <StatusFooter />
    </>
  );
}
