/**
 * Vendor desk: everything a stall needs and nothing else. Queue size, who is next, a call
 * button per counter, the pass scanner, and the stall's own settings (pause, closing time,
 * running late, time per guest, open counters, a note for guests). Plus the stall's join QR.
 */
import { useCallback, useEffect, useState } from 'react';
import type { DeskOpsBody, DeskView, Ticket } from '@festiflow/contracts';
import { data, vendorApi } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.ts';
import { describeError } from '../../lib/errors.ts';
import { utcToZoned, zonedToUtc } from '../../lib/eventSetup.ts';
import { parsePassPayload } from '../../lib/passStore.ts';
import { linkTo, navigate } from '../../lib/router.ts';
import { formatClock, formatDuration, formatSpan, formatTime, formatWait, secondsUntil, serverNow, timeAgo } from '../../lib/serverTime.ts';
import { usePoll } from '../../lib/usePoll.ts';
import { QrImage } from '../../components/QrImage.tsx';
import { Scanner } from '../../components/Scanner.tsx';
import { SimulationPill } from '../../components/SimulationPill.tsx';
import { StallPinCard } from '../../components/StallPinCard.tsx';
import { useTick } from '../../components/useTick.ts';
import { Avatar, Badge, Empty, Icon, Modal, Notice, Spinner, Stat } from '../../components/ui/index.tsx';

type Msg = { tone: 'ok' | 'danger' | 'neutral'; text: string } | null;

export function VendorApp() {
  const auth = useAuth('vendor');
  return (
    <div className="staff-shell">
      <header className="app-header">
        <div className="app-header-inner">
          <a href="/" className="brand" onClick={linkTo('/')}><span className="brand-mark"><Icon name="snow" size={18} /></span> FestiFlow <span className="area-tag">Vendor</span></a>
          <div className="header-actions">
            <SimulationPill />
            {auth.account && (
              <button className="ghost account-chip" onClick={() => void auth.signOut().then(() => navigate('/signin?as=vendor'))} title="Sign out" data-testid="vendor-signout">
                <Avatar name={auth.account.name} size={28} /> <span className="hide-sm">{auth.account.name}</span> <Icon name="logout" size={16} />
              </button>
            )}
          </div>
        </div>
      </header>
      <main id="main" className="staff-main">
        {auth.status === 'loading' ? <Spinner label="Opening your desk" /> : auth.status !== 'signed-in' ? (
          <div className="card gate">
            <Empty icon="store" title="Sign in to your stall's desk" action={
              <div className="row-actions">
                <a className="btn primary" href="/signin?as=vendor" onClick={linkTo('/signin?as=vendor&next=/vendor')} data-testid="vendor-go-signin">Sign in</a>
                <a className="btn" href="/signup?as=vendor" onClick={linkTo('/signup?as=vendor&next=/vendor')}>I have an invite code</a>
              </div>
            }>Your organiser gives you an invite code that links your account to your stall.</Empty>
          </div>
        ) : <Desk />}
      </main>
    </div>
  );
}

function Desk() {
  const desk = usePoll(async () => data(vendorApi.desk()), []);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [view, setView] = useState<DeskView | null>(null);
  useTick();
  useEffect(() => { if (desk.last) setView(desk.last); }, [desk.last]);

  const act = useCallback(async (label: string, fn: () => Promise<string>) => {
    setBusy(true);
    setMsg(null);
    try { setMsg({ tone: 'ok', text: await fn() }); } catch (e) { setMsg({ tone: 'danger', text: `${label}: ${describeError(e)}` }); } finally { setBusy(false); desk.refresh(); }
  }, [desk]);

  const redeem = useCallback((ticketId: string, proof: string) => act('Serve', async () => {
    const { ticket } = await data(vendorApi.redeem(ticketId, { proof }));
    return `${ticket.number} checked in. Serve them now.`;
  }), [act]);

  const onScan = useCallback((text: string) => {
    setScanning(false);
    const p = parsePassPayload(text);
    if (!p) { setMsg({ tone: 'danger', text: 'That QR code is not a FestiFlow pass. Ask the guest to open My passes.' }); return; }
    void redeem(p.ticketId, p.proof);
  }, [redeem]);

  async function ops(body: DeskOpsBody, done: string) {
    setBusy(true);
    setMsg(null);
    try { setView(await data(vendorApi.deskOps(body))); setMsg({ tone: 'ok', text: done }); } catch (e) { setMsg({ tone: 'danger', text: describeError(e) }); } finally { setBusy(false); }
  }

  if (!view) {
    if (desk.failures) return <Notice tone="danger" role="alert">{describeError(desk.error)}</Notice>;
    return <Spinner label="Opening your desk" />;
  }
  const d = view;
  const open = d.lanes.filter((l) => l.open);
  const nowIso = new Date(serverNow()).toISOString();
  const closed = d.ops.closesAt && Date.parse(d.ops.closesAt) <= serverNow();
  const state = d.ops.paused ? { tone: 'warn' as const, label: 'Paused' } : closed ? { tone: 'neutral' as const, label: 'Closed' } : !open.length ? { tone: 'neutral' as const, label: 'No counter open' } : { tone: 'ok' as const, label: 'Taking guests' };

  return (
    <div className="desk">
      <div className="desk-head">
        <div>
          <p className="eyebrow">{d.eventName}</p>
          <h1 data-testid="desk-stall">{d.stall.name}</h1>
          <p className="muted"><Badge tone={state.tone} testId="desk-state">{state.label}</Badge> {d.ops.closesAt && !closed && <>· closes at {formatTime(d.ops.closesAt, d.timezone)}</>} {d.ops.delaySeconds > 0 && <>· running {Math.round(d.ops.delaySeconds / 60)} min behind</>}</p>
        </div>
        <div className="row-actions">
          <button className="primary" onClick={() => setScanning(true)} data-testid="scan-pass"><Icon name="scan" /> Scan a pass</button>
          <button onClick={() => setShowQr(true)} data-testid="show-join-qr"><Icon name="qr" /> Stall QR</button>
        </div>
      </div>

      {msg && <Notice tone={msg.tone} role={msg.tone === 'danger' ? 'alert' : 'status'}><span data-testid="vendor-message">{msg.text}</span></Notice>}
      {desk.stale && <Notice tone="warn" role="status">Connection problems. Last update {formatClock(desk.lastOkAt)}. Don't hand anything over you can't check in.</Notice>}

      <div className="stat-grid">
        <Stat label="In queue" value={<span data-testid="desk-waiting">{d.waiting}</span>} hint={d.called.length ? `${d.called.length} called` : 'waiting to be called'} tone="brand" />
        <Stat label="Next up" value={d.nextUp[0]?.number ?? '—'} hint={d.nextUp[0] ? `waiting ${formatSpan((serverNow() - Date.parse(d.nextUp[0].joinedAt)) / 1000)}` : 'nobody waiting'} />
        <Stat label="Clears in" value={d.waiting ? formatWait(d.estClearSeconds) : '—'} hint={`${open.length} counter${open.length === 1 ? '' : 's'} at ${formatWait(open[0]?.serviceSeconds ?? d.lanes[0]?.serviceSeconds ?? 0)}`} />
        <Stat label="Served today" value={d.stats.served} hint={`${d.stats.noShows} no-show${d.stats.noShows === 1 ? '' : 's'} · ${d.stats.cancelled} left`} tone="ok" />
      </div>

      <div className="desk-grid">
        <section className="stack">
          <h2 className="section-title">Counters</h2>
          {d.lanes.map((lane) => {
            const called = d.called.find((t) => t.laneId === lane.id) ?? null;
            return <CounterCard key={lane.id} laneId={lane.id} name={lane.name} open={lane.open} called={called} next={d.nextUp[0]?.number ?? null} busy={busy} callWindow={d.callWindowSeconds}
              onCall={() => act('Call next', async () => {
                const { ticket } = await data(vendorApi.callNext(d.stall.id, { laneId: lane.id }));
                return ticket ? `Called ${ticket.number} to ${lane.name}. They have until ${formatClock(ticket.expiresAt)}.` : 'Nobody is waiting.';
              })}
              onRedeem={redeem}
              onNoShow={(t) => act('No-show', async () => { const { ticket } = await data(vendorApi.expire(t.id)); return `${ticket.number} marked as a no-show. Call the next guest.`; })}
              onScan={() => setScanning(true)} />;
          })}
        </section>

        <aside className="stack">
          <section className="card">
            <div className="card-head"><h2>Next up</h2><span className="muted">{d.waiting} waiting</span></div>
            {d.nextUp.length === 0 ? <p className="muted">Nobody is waiting. New guests appear here as they join.</p> : (
              <ol className="next-list" data-testid="next-up">
                {d.nextUp.map((g) => (
                  <li key={g.ticketId}><strong>{g.number}</strong><span>{g.name ?? 'Guest'}</span><span className="muted">{formatSpan((serverNow() - Date.parse(g.joinedAt)) / 1000)}</span></li>
                ))}
                {d.waiting > d.nextUp.length && <li className="muted more">and {d.waiting - d.nextUp.length} more</li>}
              </ol>
            )}
          </section>
          <StallPinCard d={d} onPinned={(v) => { setView(v); setMsg({ tone: 'ok', text: 'Stall pinned. The organiser\'s map and visitors\' walking times now use it.' }); }} />
          <StallSettings d={d} busy={busy} nowIso={nowIso} onSave={ops} />
        </aside>
      </div>

      {scanning && <Modal title="Scan a guest's pass" onClose={() => setScanning(false)}><Scanner onResult={onScan} label="Scan a guest pass" fallback="Type the pass code on the counter card instead." /></Modal>}
      {showQr && <JoinQr d={d} onClose={() => setShowQr(false)} />}
    </div>
  );
}

function CounterCard({ laneId, name, open, called, next, busy, callWindow, onCall, onRedeem, onNoShow, onScan }: {
  laneId: string; name: string; open: boolean; called: Ticket | null; next: string | null; busy: boolean; callWindow: number;
  onCall: () => void; onRedeem: (ticketId: string, proof: string) => void; onNoShow: (t: Ticket) => void; onScan: () => void;
}) {
  const [code, setCode] = useState('');
  if (!open) return <div className="counter card counter-closed"><div className="card-head"><h3>{name}</h3><Badge>Closed</Badge></div><p className="muted">Open it under Stall settings when someone is free to serve.</p></div>;
  if (!called) {
    return (
      <div className="counter card" data-testid={`counter-${laneId}`}>
        <div className="card-head"><h3>{name}</h3><Badge tone="ok">Free</Badge></div>
        <button className="primary xl block" onClick={onCall} disabled={busy || !next} data-testid="call-next">
          {next ? <>Call next · <strong>{next}</strong></> : 'Nobody waiting'}
        </button>
        <p className="fine">The guest gets {formatDuration(callWindow)} to reach this counter.</p>
      </div>
    );
  }
  const left = secondsUntil(called.expiresAt);
  const over = left !== null && left <= 0;
  const pct = left === null ? 0 : Math.max(0, Math.min(100, (left / callWindow) * 100));
  return (
    <div className={`counter card counter-called ${over ? 'is-over' : ''}`} data-testid={`counter-${laneId}`}>
      <div className="card-head"><h3>{name}</h3><Badge tone={over ? 'danger' : 'called'}>{over ? 'Call window over' : 'Called'}</Badge></div>
      <div className="called-number">
        <strong className="pass-number" data-testid="called-number">{called.number}</strong>
        <span aria-live="polite">{over ? 'Not here yet' : `${formatDuration(left)} left`}</span>
      </div>
      <div className="countdown" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>
      <form className="redeem-row" onSubmit={(e) => { e.preventDefault(); onRedeem(called.id, code); setCode(''); }}>
        <label className="sr-only" htmlFor={`code-${called.id}`}>Pass code for {called.number}</label>
        <input id={`code-${called.id}`} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Pass code" autoComplete="off" className="mono" data-testid="proof-input" />
        <button type="submit" className="primary" disabled={busy || !code.trim()} data-testid="redeem">Check in</button>
      </form>
      <div className="row-actions">
        <button onClick={onScan} disabled={busy}><Icon name="scan" size={18} /> Scan pass</button>
        <button className="ghost" onClick={() => onNoShow(called)} disabled={busy || !over} title={over ? '' : 'Available when the call window ends'} data-testid="no-show">Mark no-show</button>
      </div>
    </div>
  );
}

function StallSettings({ d, busy, nowIso, onSave }: { d: DeskView; busy: boolean; nowIso: string; onSave: (b: DeskOpsBody, done: string) => Promise<void> }) {
  const tz = d.timezone;
  const today = utcToZoned(nowIso, tz).slice(0, 10);
  const [closing, setClosing] = useState(d.ops.closesAt ? utcToZoned(d.ops.closesAt, tz).slice(11, 16) : '');
  const [minutes, setMinutes] = useState(String(Math.round(((d.lanes[0]?.serviceSeconds ?? 60) / 60) * 100) / 100));
  const [note, setNote] = useState(d.ops.note ?? '');
  useEffect(() => { setClosing(d.ops.closesAt ? utcToZoned(d.ops.closesAt, tz).slice(11, 16) : ''); }, [d.ops.closesAt, tz]);
  useEffect(() => { setNote(d.ops.note ?? ''); }, [d.ops.note]);
  const delayMin = Math.round(d.ops.delaySeconds / 60);
  const openIds = d.lanes.filter((l) => l.open).map((l) => l.id);

  return (
    <section className="card settings" aria-labelledby="settings-h">
      <div className="card-head"><h2 id="settings-h">Stall settings</h2></div>

      <div className="setting">
        <div><strong>Taking new guests</strong><p className="fine">Pausing keeps everyone's place; nobody new can join.</p></div>
        <button className={`switch ${d.ops.paused ? '' : 'on'}`} role="switch" aria-checked={!d.ops.paused} disabled={busy} onClick={() => onSave({ paused: !d.ops.paused }, d.ops.paused ? 'Taking guests again.' : 'Paused. Nobody new can join.')} data-testid="toggle-pause">
          <span />
        </button>
      </div>

      <div className="setting">
        <div><strong>Running behind</strong><p className="fine">Added to every guest's estimate.</p></div>
        <div className="stepper">
          <button className="sm" aria-label="5 minutes less" disabled={busy || delayMin <= 0} onClick={() => onSave({ delaySeconds: Math.max(0, d.ops.delaySeconds - 300) }, 'Delay updated.')}><Icon name="minus" size={16} /></button>
          <output data-testid="delay">{delayMin} min</output>
          <button className="sm" aria-label="5 minutes more" disabled={busy} onClick={() => onSave({ delaySeconds: d.ops.delaySeconds + 300 }, 'Delay updated. Guests see the new time.')} data-testid="delay-plus"><Icon name="plus" size={16} /></button>
        </div>
      </div>

      <form className="setting" onSubmit={(e) => { e.preventDefault(); void onSave({ closesAt: closing ? zonedToUtc(`${today}T${closing}`, tz) || null : null }, closing ? `Closing at ${closing}. Joining stops when the queue would run past it.` : 'No closing time set.'); }}>
        <div><strong>Closing time</strong><p className="fine">Last orders are automatic: joining stops when the wait would run past it.</p></div>
        <div className="inline-form">
          <input type="time" value={closing} onChange={(e) => setClosing(e.target.value)} aria-label="Closing time" data-testid="closing-time" />
          <button type="submit" className="sm" disabled={busy}>Set</button>
          {d.ops.closesAt && <button type="button" className="sm ghost" disabled={busy} onClick={() => onSave({ closesAt: null }, 'Closing time cleared.')}>Clear</button>}
        </div>
      </form>

      <form className="setting" onSubmit={(e) => { e.preventDefault(); const m = Number(minutes); if (m > 0) void onSave({ serviceSeconds: Math.round(m * 60) }, `Now ${m} min per guest.`); }}>
        <div><strong>Time per guest</strong><p className="fine">How long one counter takes to serve one person.</p></div>
        <div className="inline-form">
          <input type="number" min={0.2} max={60} step={0.05} value={minutes} onChange={(e) => setMinutes(e.target.value)} aria-label="Minutes per guest" />
          <span className="muted">min</span>
          <button type="submit" className="sm" disabled={busy}>Save</button>
        </div>
      </form>

      <div className="setting column">
        <div><strong>Open counters</strong><p className="fine">Limited by the trained staff your organiser set.</p></div>
        <div className="chips">
          {d.lanes.map((l) => (
            <label key={l.id} className={`chip ${l.open ? 'on' : ''}`}>
              <input type="checkbox" checked={l.open} disabled={busy} onChange={() => {
                const next = l.open ? openIds.filter((id) => id !== l.id) : [...openIds, l.id];
                void onSave({ openLaneIds: next }, `${l.name} ${l.open ? 'closed' : 'opened'}.`);
              }} /> {l.name}
            </label>
          ))}
        </div>
      </div>

      <form className="setting column" onSubmit={(e) => { e.preventDefault(); void onSave({ note: note.trim() || null }, note.trim() ? 'Note shown to guests.' : 'Note removed.'); }}>
        <div><strong>Note for guests</strong></div>
        <div className="inline-form">
          <input value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Card payments only" />
          <button type="submit" className="sm" disabled={busy}>Save</button>
        </div>
      </form>
    </section>
  );
}

function JoinQr({ d, onClose }: { d: DeskView; onClose: () => void }) {
  const url = `${window.location.origin}/join/${encodeURIComponent(d.eventId)}?stall=${encodeURIComponent(d.stall.id)}`;
  return (
    <Modal title={`${d.stall.name} join QR`} onClose={onClose}>
      <figure className="join-poster big">
        <figcaption><strong>{d.stall.name}</strong><span>Scan to join the queue. No app needed.</span></figcaption>
        <QrImage text={url} label={`Join QR for ${d.stall.name}`} size={260} />
        <code className="join-url">{url}</code>
      </figure>
      <div className="row-actions center"><button onClick={() => window.print()}><Icon name="print" size={18} /> Print</button></div>
    </Modal>
  );
}
