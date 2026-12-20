/**
 * Organiser app: live overview of every queue, events (create, edit, join QR codes, invite
 * codes), vendors in the organisation, and visitors in the queues today.
 */
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { makeWinterMarketEvent } from '@festiflow/contracts';
import type { FestiEvent, OrgEvent, StaffCode, StallStatus, VendorRow, VisitorRow } from '@festiflow/contracts';
import { data, orgApi } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.ts';
import type { AuthState } from '../../lib/auth.ts';
import { describeError } from '../../lib/errors.ts';
import { blankForm, copyAsNew, fromEvent } from '../../lib/eventSetup.ts';
import { linkTo, navigate } from '../../lib/router.ts';
import { formatClock, formatSpan, formatTime, formatWait, serverNow, timeAgo } from '../../lib/serverTime.ts';
import { usePoll } from '../../lib/usePoll.ts';
import { EventSetupForm } from '../../components/EventSetupForm.tsx';
import { LiveMapPage } from './LiveMap.tsx';
import type { SaveResult } from '../../components/EventSetupForm.tsx';
import { SimulationPill } from '../../components/SimulationPill.tsx';
import { StaffCodesCard, useCopy } from '../../components/StaffCodesCard.tsx';
import { Avatar, Badge, Empty, Icon, Notice, PageHead, Spinner, Stat } from '../../components/ui/index.tsx';
import type { IconName } from '../../components/ui/index.tsx';

const NAV: Array<{ to: string; label: string; icon: IconName; match: (p: string) => boolean }> = [
  { to: '/organiser', label: 'Overview', icon: 'grid', match: (p) => p === '/organiser' || p === '/organiser/' },
  { to: '/organiser/map', label: 'Live map', icon: 'map', match: (p) => p.startsWith('/organiser/map') },
  { to: '/organiser/events', label: 'Events', icon: 'calendar', match: (p) => p.startsWith('/organiser/events') },
  { to: '/organiser/vendors', label: 'Vendors', icon: 'store', match: (p) => p.startsWith('/organiser/vendors') },
  { to: '/organiser/visitors', label: 'Visitors', icon: 'users', match: (p) => p.startsWith('/organiser/visitors') },
];

export function OrganiserApp({ path, search }: { path: string; search: URLSearchParams }) {
  const auth = useAuth('organiser');
  const legacy = auth.status === 'signed-in' && !auth.principal?.orgId;
  let page: ReactNode;
  const ev = /^\/organiser\/events\/([A-Za-z0-9_-]+)\/?$/.exec(path);
  if (path === '/organiser/events/new') page = <NewEvent />;
  else if (ev) page = <EditEvent eventId={ev[1]!} />;
  else if (path.startsWith('/organiser/events')) page = <Events />;
  else if (path.startsWith('/organiser/map')) page = <LiveMapPage search={search} />;
  else if (path.startsWith('/organiser/vendors')) page = <Vendors />;
  else if (path.startsWith('/organiser/visitors')) page = <Visitors />;
  else page = <Overview auth={auth} />;

  return (
    <div className="org-shell">
      <header className="app-header">
        <div className="app-header-inner wide-inner">
          <a href="/" className="brand" onClick={linkTo('/')}><span className="brand-mark"><Icon name="snow" size={18} /></span> FestiFlow <span className="area-tag">Organiser</span></a>
          <div className="header-actions">
            <SimulationPill />
            {auth.account && (
              <button className="ghost account-chip" onClick={() => void auth.signOut().then(() => navigate('/signin?as=organiser'))} title="Sign out" data-testid="org-signout">
                <Avatar name={auth.account.name} size={28} /> <span className="hide-sm">{auth.account.orgName}</span> <Icon name="logout" size={16} />
              </button>
            )}
          </div>
        </div>
      </header>
      {auth.status === 'loading' ? <main className="org-main"><Spinner /></main> : auth.status !== 'signed-in' || legacy ? (
        <main className="org-main">
          <div className="card gate">
            <Empty icon="calendar" title="Run your event on FestiFlow" action={
              <div className="row-actions">
                <a className="btn primary" href="/signup?as=organiser" onClick={linkTo('/signup?as=organiser&next=/organiser')} data-testid="org-go-signup">Create an organiser account</a>
                <a className="btn" href="/signin?as=organiser" onClick={linkTo('/signin?as=organiser&next=/organiser')} data-testid="org-go-signin">Sign in</a>
              </div>
            }>Set up your stalls, counters and staff, print the join codes, invite your vendors and watch every queue live.</Empty>
          </div>
        </main>
      ) : (
        <div className="org-layout">
          <nav className="side-nav" aria-label="Organiser">
            <div className="side-org"><Avatar name={auth.account?.orgName ?? 'Org'} size={36} /><div><strong>{auth.account?.orgName}</strong><span className="muted">{auth.account?.name}</span></div></div>
            {NAV.map((n) => (
              <a key={n.to} href={n.to} onClick={linkTo(n.to)} aria-current={n.match(path) ? 'page' : undefined} data-testid={`org-nav-${n.label.toLowerCase().replace(/ /g, '-')}`}>
                <Icon name={n.icon} size={19} /> {n.label}
              </a>
            ))}
            <a href="/organiser/events/new" onClick={linkTo('/organiser/events/new')} className="side-cta" data-testid="new-event"><Icon name="plus" size={18} /> New event</a>
          </nav>
          <main id="main" className="org-main">{page}</main>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------ overview

function stallState(s: StallStatus) {
  if (s.ops.paused) return <Badge tone="warn">Paused</Badge>;
  if (!s.accepting) return <Badge>{s.closedReason?.startsWith('Last') ? 'Last orders' : 'Closed'}</Badge>;
  return <Badge tone="ok">Open</Badge>;
}

function Overview({ auth }: { auth: AuthState }) {
  const poll = usePoll(async () => data(orgApi.orgOverview()), []);
  const o = poll.last;
  if (!o) return poll.failures ? <Notice tone="danger" role="alert">{describeError(poll.error)}</Notice> : <Spinner label="Loading your events" />;
  return (
    <div className="stack">
      <PageHead title={`Hello, ${auth.account?.name.split(' ')[0] ?? 'there'}`} subtitle={`${o.org.name} · live, updated ${formatClock(o.sampledAt)}`}
        actions={<a className="btn primary" href="/organiser/events/new" onClick={linkTo('/organiser/events/new')}><Icon name="plus" size={18} /> New event</a>} />
      <div className="stat-grid">
        <Stat label="Waiting now" value={<span data-testid="total-waiting">{o.totals.waiting}</span>} hint="across all queues" tone="brand" />
        <Stat label="Called" value={o.totals.called} hint="on their way to a counter" tone="called" />
        <Stat label="Served today" value={o.totals.servedToday} hint="checked in at a counter" tone="ok" />
        <Stat label="Vendors" value={o.totals.vendors} hint={<a href="/organiser/vendors" onClick={linkTo('/organiser/vendors')}>manage</a>} />
      </div>
      {o.events.length === 0 ? (
        <div className="card"><Empty icon="calendar" title="No events yet" action={<a className="btn primary" href="/organiser/events/new" onClick={linkTo('/organiser/events/new')} data-testid="first-event">Create your first event</a>}>
          Add your stalls, counters and staff. You'll get a join QR for each stall and an invite code for each vendor.
        </Empty></div>
      ) : o.events.map((e) => <LiveEvent key={e.id} e={e} />)}
    </div>
  );
}

function LiveEvent({ e }: { e: OrgEvent }) {
  const queues = e.stalls.filter((s) => s.kind === 'queue');
  const max = Math.max(1, ...queues.map((s) => s.waiting + s.called));
  return (
    <section className="card" data-testid="live-event">
      <div className="card-head">
        <div><h2>{e.name} {e.demo && <Badge tone="demo">Simulation</Badge>}</h2><p className="muted">{formatTime(e.startsAt, e.timezone)}–{formatTime(e.endsAt, e.timezone)} · {queues.length} queue{queues.length === 1 ? '' : 's'}</p></div>
        <div className="row-actions">
          <a className="btn sm" href={`/organiser/events/${e.id}?tab=codes`} onClick={linkTo(`/organiser/events/${e.id}?tab=codes`)}><Icon name="qr" size={16} /> QR & invites</a>
          <a className="btn sm" href={`/organiser/events/${e.id}`} onClick={linkTo(`/organiser/events/${e.id}`)}><Icon name="edit" size={16} /> Edit</a>
        </div>
      </div>
      <div className="table-scroll">
        <table className="data live-table">
          <thead><tr><th scope="col">Stall</th><th scope="col">Queue</th><th scope="col">Waiting</th><th scope="col">Called</th><th scope="col">Counters</th><th scope="col">Wait to join</th><th scope="col">Status</th></tr></thead>
          <tbody>
            {queues.map((s) => (
              <tr key={s.stallId}>
                <th scope="row"><span className="stall-prefix sm">{s.ticketPrefix}</span> {s.name}</th>
                <td className="bar-cell"><span className="bar"><span style={{ width: `${((s.waiting + s.called) / max) * 100}%` }} /></span></td>
                <td data-testid={`live-waiting-${s.stallId}`}><strong>{s.waiting}</strong></td>
                <td>{s.called}</td>
                <td>{s.openCounters}/{s.counters}</td>
                <td>{s.accepting ? formatWait(s.estWaitSeconds) : '—'}{s.ops.delaySeconds > 0 && <span className="muted"> (+{Math.round(s.ops.delaySeconds / 60)} min late)</span>}</td>
                <td>{stallState(s)}{s.ops.closesAt && <span className="muted"> · closes {formatTime(s.ops.closesAt, e.timezone)}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ------------------------------------------------------------ events

function Events() {
  const poll = usePoll(async () => data(orgApi.orgOverview()), []);
  const o = poll.last;
  if (!o) return poll.failures ? <Notice tone="danger" role="alert">{describeError(poll.error)}</Notice> : <Spinner />;
  return (
    <div className="stack">
      <PageHead title="Events" subtitle="Each event has its own stalls, counters, staff, join QR codes and vendor invite codes."
        actions={<a className="btn primary" href="/organiser/events/new" onClick={linkTo('/organiser/events/new')}><Icon name="plus" size={18} /> New event</a>} />
      {o.events.length === 0 ? <div className="card"><Empty icon="calendar" title="No events yet" action={<a className="btn primary" href="/organiser/events/new" onClick={linkTo('/organiser/events/new')}>Create an event</a>} /></div> : (
        <ul className="event-cards">
          {o.events.map((e) => (
            <li key={e.id} className="card event-card">
              <div><h2>{e.name} {e.demo && <Badge tone="demo">Simulation</Badge>}</h2>
                <p className="muted">{new Date(e.startsAt).toLocaleDateString()} · {formatTime(e.startsAt, e.timezone)}–{formatTime(e.endsAt, e.timezone)} · {e.timezone}</p>
                <p className="muted">{e.stalls.filter((s) => s.kind === 'queue').map((s) => s.name).join(' · ')}</p></div>
              <div className="row-actions">
                <a className="btn sm" href={`/organiser/events/${e.id}?tab=codes`} onClick={linkTo(`/organiser/events/${e.id}?tab=codes`)}><Icon name="qr" size={16} /> QR & invites</a>
                <a className="btn sm primary" href={`/organiser/events/${e.id}`} onClick={linkTo(`/organiser/events/${e.id}`)}><Icon name="edit" size={16} /> Edit setup</a>
                <a className="btn sm ghost" href={`/stalls/${e.id}`} target="_blank" rel="noreferrer"><Icon name="external" size={16} /> Visitor view</a>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NewEvent() {
  const [start, setStart] = useState<'blank' | 'sample' | null>(null);
  const initial = useMemo(() => (start === 'sample' ? copyAsNew(makeWinterMarketEvent('template'), 'My winter market') : blankForm()), [start]);
  const done = (r: SaveResult) => navigate(`/organiser/events/${r.event.id}?tab=codes&created=1`);
  if (!start) {
    return (
      <div className="stack">
        <PageHead title="New event" subtitle="Start from scratch or from a ready-made winter market layout." />
        <div className="choice-cards">
          <button className="choice-card" onClick={() => setStart('blank')} data-testid="start-blank"><Icon name="plus" size={26} /><strong>Blank event</strong><span className="muted">One stall and a warm place to wait. Add the rest.</span></button>
          <button className="choice-card" onClick={() => setStart('sample')} data-testid="start-sample"><Icon name="sparkle" size={26} /><strong>Winter market template</strong><span className="muted">An entrance, hot cocoa, Santa photos and an indoor postcard table.</span></button>
        </div>
      </div>
    );
  }
  return <EventSetupForm key={start} initial={initial} existing={null} onSaved={done} onCancel={() => setStart(null)} />;
}

function EditEvent({ eventId }: { eventId: string }) {
  const params = new URLSearchParams(window.location.search);
  const [tab, setTab] = useState<'setup' | 'codes'>(params.get('tab') === 'codes' ? 'codes' : 'setup');
  const [event, setEvent] = useState<FestiEvent | null>(null);
  const [codes, setCodes] = useState<StaffCode[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(params.get('created') ? 'Event created. Print the join QR codes and send each vendor their invite code.' : null);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    let live = true;
    Promise.all([data(orgApi.event(eventId)), data(orgApi.staffCodes(eventId))]).then(([e, c]) => { if (live) { setEvent(e.event); setCodes(c.staffCodes); } }, (e) => live && setError(describeError(e)));
    return () => { live = false; };
  }, [eventId, rev]);
  function changeTab(t: 'setup' | 'codes') {
    setTab(t);
    window.history.replaceState({}, '', `/organiser/events/${eventId}${t === 'codes' ? '?tab=codes' : ''}`);
  }
  if (error) return <Notice tone="danger" role="alert">{error}</Notice>;
  if (!event) return <Spinner />;
  return (
    <div className="stack">
      <a href="/organiser/events" onClick={linkTo('/organiser/events')} className="back-link"><Icon name="back" size={16} /> Events</a>
      <PageHead title={event.name} subtitle={`Version ${event.version} · ${event.timezone}`} />
      <div className="seg" role="tablist">
        <button role="tab" aria-selected={tab === 'setup'} className={tab === 'setup' ? 'active' : ''} onClick={() => changeTab('setup')} data-testid="tab-setup">Setup</button>
        <button role="tab" aria-selected={tab === 'codes'} className={tab === 'codes' ? 'active' : ''} onClick={() => changeTab('codes')} data-testid="tab-codes">Join QR & invite codes</button>
      </div>
      {tab === 'codes' ? <StaffCodesCard event={event} codes={codes} notice={notice} /> : (
        <EventSetupForm key={`${event.id}-${event.version}-${rev}`} initial={fromEvent(event)} existing={event} onSaved={(r) => { setEvent(r.event); setCodes(r.staffCodes); setNotice(`Saved as version ${r.event.version}.`); setRev((n) => n + 1); changeTab('codes'); }} />
      )}
    </div>
  );
}

// ------------------------------------------------------------ vendors

function Vendors() {
  const poll = usePoll(async () => data(orgApi.orgVendors()), []);
  const { copied, copy } = useCopy();
  const [error, setError] = useState<string | null>(null);
  const v = poll.last;
  if (!v) return poll.failures ? <Notice tone="danger" role="alert">{describeError(poll.error)}</Notice> : <Spinner />;

  async function remove(row: VendorRow) {
    if (!window.confirm(`Remove ${row.name} from ${row.stallName}? They are signed out straight away.`)) return;
    try { await data(orgApi.removeVendor(row.userId)); poll.refresh(); } catch (e) { setError(describeError(e)); }
  }
  const vendorCodes = v.inviteCodes.filter((c) => c.role === 'vendor');
  const online = (r: VendorRow) => r.lastSeenAt && serverNow() - Date.parse(r.lastSeenAt) < 3 * 60_000;
  return (
    <div className="stack">
      <PageHead title="Vendors" subtitle="Everyone running a stall in your organisation." />
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
      <section className="card">
        <div className="card-head"><h2>Vendor accounts</h2><span className="muted">{v.vendors.length}</span></div>
        {v.vendors.length === 0 ? <Empty icon="store" title="No vendors yet">Send each stall its invite code below. Vendors create an account with it and appear here.</Empty> : (
          <div className="table-scroll">
            <table className="data" data-testid="vendor-table">
              <thead><tr><th scope="col">Vendor</th><th scope="col">Stall</th><th scope="col">Event</th><th scope="col">Last active</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {v.vendors.map((r) => (
                  <tr key={r.userId}>
                    <th scope="row"><div className="person"><Avatar name={r.name} size={30} /><div><strong>{r.name}</strong> {r.demo && <Badge tone="demo">Demo</Badge>}<span className="muted">{r.email}</span></div></div></th>
                    <td>{r.stallName}</td>
                    <td>{r.eventName}</td>
                    <td>{online(r) ? <Badge tone="ok">At the desk</Badge> : <span className="muted">{timeAgo(r.lastSeenAt)}</span>}</td>
                    <td className="right"><button className="sm ghost danger" onClick={() => void remove(r)}><Icon name="trash" size={16} /> Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="card">
        <div className="card-head"><h2>Invite codes</h2></div>
        <p className="fine">One code per stall. Vendors sign up at <code>{window.location.origin}/signup?as=vendor</code>. Several people can use the same stall's code.</p>
        {vendorCodes.length === 0 ? <p className="muted">Create an event to get invite codes.</p> : (
          <div className="table-scroll">
            <table className="data">
              <thead><tr><th scope="col">Stall</th><th scope="col">Event</th><th scope="col">Code</th><th scope="col"><span className="sr-only">Copy</span></th></tr></thead>
              <tbody>
                {vendorCodes.map((c) => (
                  <tr key={c.code}>
                    <th scope="row">{c.label.replace(/^Vendor: /, '')}</th>
                    <td>{c.eventName}</td>
                    <td><code className="staff-code">{c.code}</code></td>
                    <td className="right"><button className="sm" onClick={() => void copy(c.code)}><Icon name={copied === c.code ? 'check' : 'copy'} size={16} /> {copied === c.code ? 'Copied' : 'Copy'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// ------------------------------------------------------------ visitors

const STATUS_LABEL: Record<VisitorRow['status'], { label: string; tone: 'brand' | 'called' | 'ok' | 'neutral' | 'warn' }> = {
  waiting: { label: 'Waiting', tone: 'brand' }, called: { label: 'Called', tone: 'called' }, redeemed: { label: 'Served', tone: 'ok' },
  cancelled: { label: 'Left', tone: 'neutral' }, expired: { label: 'No-show', tone: 'warn' },
};

function Visitors() {
  const poll = usePoll(async () => data(orgApi.orgVisitors()), []);
  const [filter, setFilter] = useState<'active' | 'all'>('active');
  const [stall, setStall] = useState('');
  const rows = poll.last?.visitors;
  if (!rows) return poll.failures ? <Notice tone="danger" role="alert">{describeError(poll.error)}</Notice> : <Spinner />;
  const stalls = [...new Map(rows.map((r) => [`${r.eventId}/${r.stallId}`, `${r.stallName} · ${r.eventName}`])).entries()];
  const shown = rows.filter((r) => (filter === 'all' || r.status === 'waiting' || r.status === 'called') && (!stall || `${r.eventId}/${r.stallId}` === stall));
  const active = rows.filter((r) => r.status === 'waiting' || r.status === 'called').length;
  const waited = (r: VisitorRow) => formatSpan(((r.calledAt ? Date.parse(r.calledAt) : r.resolvedAt ? Date.parse(r.resolvedAt) : serverNow()) - Date.parse(r.joinedAt)) / 1000);
  return (
    <div className="stack">
      <PageHead title="Visitors" subtitle={`${active} in a queue right now · people who finished in the last two hours are kept here too · updated ${formatClock(poll.lastOkAt)}`} />
      <div className="filters">
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={filter === 'active'} className={filter === 'active' ? 'active' : ''} onClick={() => setFilter('active')}>In a queue ({active})</button>
          <button role="tab" aria-selected={filter === 'all'} className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>Everyone today ({rows.length})</button>
        </div>
        <select value={stall} onChange={(e) => setStall(e.target.value)} aria-label="Filter by stall" className="auto">
          <option value="">All stalls</option>
          {stalls.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </div>
      <section className="card">
        {shown.length === 0 ? <Empty icon="users" title={filter === 'active' ? 'Nobody is in a queue' : 'No visitors yet'}>Visitors appear here as soon as they get a pass.</Empty> : (
          <div className="table-scroll">
            <table className="data" data-testid="visitor-table">
              <thead><tr><th scope="col">Ticket</th><th scope="col">Visitor</th><th scope="col">Stall</th><th scope="col">Status</th><th scope="col">Joined</th><th scope="col">Waited</th></tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.ticketId}>
                    <th scope="row"><strong className="mono">{r.number}</strong></th>
                    <td>{r.simulated ? <span className="muted">{r.visitor}</span> : r.visitor}</td>
                    <td>{r.stallName}<span className="muted"> · {r.eventName}</span></td>
                    <td><Badge tone={STATUS_LABEL[r.status].tone}>{STATUS_LABEL[r.status].label}</Badge></td>
                    <td>{formatClock(r.joinedAt).slice(0, 5)}</td>
                    <td>{waited(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
