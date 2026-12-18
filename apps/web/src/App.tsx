import { DEMO_EVENT_ID } from '@festiflow/contracts';
import { navigate, useLocation } from './lib/router.ts';
import { ModeBanner } from './components/ModeBanner.tsx';
import { Home } from './pages/Home.tsx';
import { Join } from './pages/Join.tsx';
import { Pass } from './pages/Pass.tsx';
import { Vendor } from './pages/Vendor.tsx';
import { Organiser } from './pages/Organiser.tsx';
import { Venue } from './pages/Venue.tsx';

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
  const wide = path === '/organiser' || path === '/venue';
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top">
        <a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }} className="brand">❄ FestiFlow</a>
        <nav aria-label="Main">
          <a href="/pass" onClick={(e) => { e.preventDefault(); navigate('/pass'); }}>My pass</a>
          <a href="/vendor" onClick={(e) => { e.preventDefault(); navigate('/vendor'); }}>Vendor</a>
          <a href="/organiser" onClick={(e) => { e.preventDefault(); navigate('/organiser'); }}>Organiser</a>
          <a href="/venue" onClick={(e) => { e.preventDefault(); navigate('/venue'); }}>Venue view</a>
        </nav>
      </header>
      <ModeBanner />
      <main id="main" className={wide ? 'wide' : 'narrow'} data-event={DEMO_EVENT_ID}>{page}</main>
    </>
  );
}
