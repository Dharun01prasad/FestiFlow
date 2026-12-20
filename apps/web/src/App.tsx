import { useEffect } from 'react';
import { navigate, useLocation } from './lib/router.ts';
import { StatusFooter, SystemAlerts } from './components/ModeBanner.tsx';
import { Landing } from './pages/Landing.tsx';
import { Auth, roleFrom } from './pages/Auth.tsx';
import { VisitorApp } from './pages/visitor/VisitorApp.tsx';
import { VendorApp } from './pages/vendor/VendorDesk.tsx';
import { OrganiserApp } from './pages/organiser/OrganiserApp.tsx';
import { Simulation } from './pages/Simulation.tsx';

/** Old links from v1 keep working. */
const REDIRECTS: Record<string, string> = { '/pass': '/passes', '/venue': '/simulation' };

export function App() {
  const { path, search } = useLocation();
  const redirect = REDIRECTS[path];
  useEffect(() => { if (redirect) navigate(redirect, true); }, [redirect]);
  if (redirect) return null;

  let page;
  let footer = true;
  if (path === '/' || path === '') page = <Landing />;
  else if (path === '/signin' || path === '/signup') page = <Auth mode={path === '/signin' ? 'signin' : 'signup'} role={roleFrom(search.get('as'))} next={search.get('next')} />;
  else if (path === '/passes' || path === '/scan' || path.startsWith('/stalls') || path.startsWith('/join/') || path.startsWith('/e/')) { page = <VisitorApp path={path} search={search} />; footer = false; }
  else if (path === '/vendor') page = <VendorApp />;
  else if (path.startsWith('/organiser')) page = <OrganiserApp path={path} search={search} />;
  else if (path === '/simulation') page = <Simulation />;
  else page = <main className="not-found"><h1>Page not found</h1><button onClick={() => navigate('/')}>Go home</button></main>;
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <SystemAlerts />
      {page}
      {footer && <StatusFooter />}
    </>
  );
}
