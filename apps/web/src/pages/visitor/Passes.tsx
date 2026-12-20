import { useEffect, useRef, useState } from 'react';
import type { AdviceKind, PassView, ReturnAdvice, VenueMap } from '@festiflow/contracts';
import { data, visitorApi } from '../../lib/api.ts';
import { describeError, errorCode } from '../../lib/errors.ts';
import { useVisitorLocation, walkFrom } from '../../lib/location.ts';
import type { Fix } from '../../lib/location.ts';
import { groupProof, passPayload } from '../../lib/passStore.ts';
import { linkTo } from '../../lib/router.ts';
import { formatClock, formatDuration, formatWait, secondsUntil } from '../../lib/serverTime.ts';
import { usePoll } from '../../lib/usePoll.ts';
import { LocationCard } from '../../components/LocationCard.tsx';
import { VisitorMap } from '../../components/VisitorMap.tsx';
import { QrImage } from '../../components/QrImage.tsx';
import { useTick } from '../../components/useTick.ts';
import { Badge, Empty, Icon, Notice, PageHead, Spinner } from '../../components/ui/index.tsx';
import { useVisitor } from './VisitorApp.tsx';
import { alertVisitor, unlockSound, useKeepAwake, useInstall } from '../../lib/alerts.ts';

const ADVICE: Record<AdviceKind, { title: string; tone: string; icon: 'coffee' | 'clock' | 'alert' | 'bell' | 'info' }> = {
  roam: { title: 'You have time to warm up', tone: 'calm', icon: 'coffee' },
  stay: { title: 'Stay close to the stall', tone: 'neutral', icon: 'clock' },
  'return-now': { title: 'Head back now', tone: 'alert', icon: 'alert' },
  'go-to-counter': { title: 'It\'s your turn! Go to the counter', tone: 'urgent', icon: 'bell' },
  unavailable: { title: 'No estimate right now', tone: 'neutral', icon: 'info' },
};

/** While a pass is active: keep the screen on, allow notifications, add to home screen. */
function WaitTools({ notifyState, onNotify }: { notifyState: NotificationPermission | 'unsupported'; onNotify: () => void }) {
  const awake = useKeepAwake(true);
  const inst = useInstall();
  return (
    <section className="wait-tools" aria-label="While you wait" data-testid="wait-tools">
      <p className="wait-tools-title"><Icon name="bell" size={16} /> While you wait, keep this page open. We'll chime and buzz when it's time.</p>
      <div className="wait-tools-row">
        {awake.supported && (
          <button className={`chip ${awake.wanted ? 'on' : ''}`} aria-pressed={awake.wanted} onClick={awake.toggle} data-testid="keep-awake">
            <Icon name="sun" size={16} /> {awake.wanted ? (awake.held ? 'Screen stays on' : 'Screen on (when open)') : 'Keep screen on'}
          </button>
        )}
        {notifyState === 'default' && (
          <button className="chip" onClick={onNotify} data-testid="notify-me"><Icon name="bell" size={16} /> Alert me when it's my turn</button>
        )}
        {notifyState === 'granted' && <span className="chip on static"><Icon name="check" size={16} /> Alerts on</span>}
        {inst.mode === 'prompt' && (
          <button className="chip" onClick={() => void inst.install()} data-testid="install-app"><Icon name="plus" size={16} /> Add to home screen</button>
        )}
      </div>
      {inst.mode === 'ios' && <p className="fine">On iPhone: tap Share, then <strong>Add to Home Screen</strong>, to open FestiFlow like an app.</p>}
    </section>
  );
}

export function Passes({ highlight }: { highlight: string | null }) {
  const auth = useVisitor();
  const signedIn = auth.status === 'signed-in';
  const poll = usePoll(async () => (await data(visitorApi.myPasses())).passes, [signedIn], signedIn, 20_000);
  const passes: PassView[] = poll.last ?? [];
  const [reminder, setReminder] = useState<string | null>(null);
  const [notifyState, setNotifyState] = useState<NotificationPermission | 'unsupported'>(() => ('Notification' in window ? Notification.permission : 'unsupported'));
  const previous = useRef<Map<string, AdviceKind>>(new Map());
  useTick();
  // Location is per event: use the event of the first pass that has a venue location.
  const eventId = passes[0]?.eventId ?? null;
  const mapPoll = usePoll(async () => (eventId ? (await data(visitorApi.eventMap(eventId))) : null), [eventId], Boolean(eventId), 60_000);
  const map: VenueMap | null = mapPoll.last && mapPoll.last.eventId === eventId && mapPoll.last.geo ? mapPoll.last : null;
  const loc = useVisitorLocation(map);
  const liveFix = loc.phase === 'sharing' && loc.inside ? loc.fix : null;
  const effective = (p: PassView) => liveAdvice(p, map, liveFix);

  useEffect(() => {
    if (poll.stale) return;
    for (const p of passes) {
      const kind = effective(p)?.kind ?? p.pass.advice.kind;
      const before = previous.current.get(p.pass.ticket.id);
      if (before && before !== kind && (kind === 'go-to-counter' || kind === 'return-now')) {
        const text = kind === 'go-to-counter' ? `${p.pass.ticket.number} at ${p.stallName} is called. Go to the counter now.` : `${p.pass.ticket.number}: head back to ${p.stallName} now.`;
        setReminder(text);
        void alertVisitor(text);
      }
      previous.current.set(p.pass.ticket.id, kind);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passes, poll.stale, liveFix?.x, liveFix?.y]);

  if (auth.status === 'loading') return <Spinner label="Loading your passes" />;
  if (auth.status === 'error') return <Notice tone="danger" role="alert">Can't reach FestiFlow right now. Check your connection and reload.</Notice>;

  const max = 3;
  return (
    <div className="stack">
      <PageHead title="My passes" subtitle={signedIn && passes.length ? `${passes.length} of ${max} passes in use · updates every 5 seconds` : 'Your place in every queue, in one spot.'} />
      {reminder && (
        <div className="reminder" role="alert" aria-live="assertive">
          <Icon name="bell" /> <span>{reminder}</span>
          <button onClick={() => setReminder(null)} aria-label="Dismiss reminder">OK</button>
        </div>
      )}
      {signedIn && passes.length > 0 && (
        <WaitTools notifyState={notifyState} onNotify={async () => { unlockSound(); setNotifyState(await Notification.requestPermission()); }} />
      )}
      {poll.stale && <Notice tone="warn" role="status">Connection problems. Showing your passes from {formatClock(poll.lastOkAt)}; advice is paused until we reconnect.</Notice>}

      {!signedIn || (poll.lastOkAt && passes.length === 0) ? (
        <Empty icon="ticket" title="No passes yet" action={
          <div className="row-actions">
            <a className="btn primary" href="/scan" onClick={linkTo('/scan')}><Icon name="scan" size={18} /> Scan a stall's QR</a>
            <a className="btn" href="/stalls" onClick={linkTo('/stalls')}><Icon name="store" size={18} /> Browse stalls</a>
          </div>
        }>
          Join a queue and wait somewhere warmer. We'll tell you when to head back.
          {!auth.account && <><br /><a href="/signin?as=visitor&next=/passes" onClick={linkTo('/signin?as=visitor&next=/passes')}>Sign in</a> to see passes from another device.</>}
        </Empty>
      ) : poll.lastOkAt === null ? (
        poll.failures ? <Notice tone="danger" role="alert">{describeError(poll.error)} <button className="sm" onClick={poll.refresh}>Try again</button></Notice> : <Spinner label="Loading your passes" />
      ) : (
        <div className="pass-list">
          {passes.map((p) => <PassCard key={p.pass.ticket.id} view={p} live={effective(p)} stale={poll.stale} fresh={highlight === p.pass.ticket.id} onChanged={poll.refresh} />)}
          {passes.length < max && (
            <a className="add-pass" href="/stalls" onClick={linkTo('/stalls')}><Icon name="plus" size={18} /> Join another queue <span className="muted">({max - passes.length} left)</span></a>
          )}
        </div>
      )}
      {signedIn && map && passes.length > 0 && <LocationCard loc={loc} eventName={map.eventName} />}
      {signedIn && map && passes.length > 0 && <VisitorMap map={map} passes={passes} fix={liveFix} />}
      {signedIn && !auth.account && passes.length > 0 && (
        <p className="fine center">These passes live on this device. <a href="/signup?as=visitor&next=/passes" onClick={linkTo('/signup?as=visitor&next=/passes')}>Create an account</a> to keep future passes on any device.</p>
      )}
    </div>
  );
}

function PassCard({ view, live, stale, fresh, onChanged }: { view: PassView; live: LiveAdvice | null; stale: boolean; fresh: boolean; onChanged: () => void }) {
  const { pass } = view;
  const t = pass.ticket;
  const called = t.status === 'called';
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const advice = live ? { ...ADVICE[live.kind], title: live.title } : ADVICE[pass.advice.kind];
  const left = secondsUntil(t.expiresAt);

  async function leave() {
    if (!window.confirm(`Leave the ${view.stallName} queue and give up ${t.number}?`)) return;
    setBusy(true);
    setError(null);
    try {
      await data(visitorApi.cancel(t.id));
      onChanged();
    } catch (e) {
      setError(errorCode(e) === 'INVALID_TRANSITION' ? 'This pass was already used or closed.' : describeError(e));
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className={`pass-card ${called ? 'is-called' : ''} ${fresh ? 'is-fresh' : ''}`} data-testid="pass-card" aria-labelledby={`pass-${t.id}`}>
      <header className="pass-head">
        <div>
          <h2 id={`pass-${t.id}`} className="pass-stall">{view.stallName}</h2>
          <p className="muted pass-event">{view.eventName}</p>
        </div>
        {called ? <Badge tone="called">Called</Badge> : <Badge tone="brand">In queue</Badge>}
      </header>

      <div className="pass-main">
        <div className="pass-number" data-testid="ticket-number">{t.number}</div>
        <div className="pass-facts">
          {called ? (
            <>
              <p className="pass-big urgent" data-testid="call-countdown">{left !== null && left > 0 ? formatDuration(left) : 'Now'}</p>
              <p className="muted">left to reach {view.counterName ?? 'the counter'} (by {formatClock(t.expiresAt)})</p>
            </>
          ) : (
            <>
              <p className="pass-big" data-testid="ticket-ahead">{pass.ahead === 0 ? 'You\'re next' : `${pass.ahead} ahead`}</p>
              <p className="muted">{pass.etaSeconds === null ? 'No estimate right now' : pass.etaSeconds < 30 ? 'Called any moment now' : `Called in ${formatWait(pass.etaSeconds)}`}</p>
            </>
          )}
        </div>
      </div>

      {stale ? null : (
        <div className={`advice advice-${advice.tone}`} data-testid="advice" aria-live="polite">
          <Icon name={advice.icon} />
          <div>
            <strong>{advice.title}</strong>
            <p>{live ? live.text : adviceText(pass.advice, view.activityName)}</p>
          </div>
        </div>
      )}
      {(view.ops.delaySeconds > 0 || view.ops.note || view.ops.paused) && (
        <p className="pass-note">
          <Icon name="info" size={16} />
          {[view.ops.delaySeconds > 0 ? `Running about ${Math.round(view.ops.delaySeconds / 60)} min behind (included above).` : null, view.ops.paused ? 'Not taking new guests; you keep your place.' : null, view.ops.note].filter(Boolean).join(' ')}
        </p>
      )}

      {(called || show) && (
        <div className="pass-proof">
          {view.proof ? (
            <>
              <QrImage text={passPayload(t.id, view.proof)} label={`Pass QR code for ${t.number}`} size={200} />
              <p className="proof-code" data-testid="proof-code">{groupProof(view.proof)}</p>
              <p className="fine">Show this to the vendor. It works once.</p>
            </>
          ) : <Notice tone="warn">The pass code isn't available on this device. Show your ticket number at the counter and ask for help.</Notice>}
        </div>
      )}

      {error && <Notice tone="danger" role="alert">{error}</Notice>}
      <footer className="pass-actions">
        {!called && <button onClick={() => setShow((s) => !s)}><Icon name="qr" size={18} /> {show ? 'Hide pass' : 'Show pass'}</button>}
        <button className="danger ghost" onClick={leave} disabled={busy}>Leave queue</button>
      </footer>
    </article>
  );
}

interface LiveAdvice { kind: AdviceKind; title: string; text: string }

/**
 * Advice from where the visitor actually is (worked out on this device). Only when the stall
 * is pinned and the visitor is sharing from inside the venue; otherwise the server's advice.
 */
function liveAdvice(view: PassView, map: VenueMap | null, fix: Fix | null): LiveAdvice | null {
  if (!map || !fix || map.eventId !== view.eventId) return null;
  const walk = walkFrom(fix, map, view.pass.ticket.stallId);
  if (!walk) return null;
  const t = view.pass.ticket;
  const away = walk.nearby ? 'You\'re right by the stall.' : `It's about ${formatWait(walk.seconds).replace('~', '')} walk from where you are.`;
  if (t.status === 'called') return { kind: 'go-to-counter', title: ADVICE['go-to-counter'].title, text: `${away} Show your pass at the counter.` };
  const eta = view.pass.etaSeconds;
  if (t.status !== 'waiting' || eta === null) return null;
  if (walk.nearby) return { kind: 'stay', title: 'You\'re close by', text: 'Stay around here; we\'ll alert you when it\'s your turn.' };
  const need = walk.seconds + map.returnBufferSeconds;
  if (eta <= need) return { kind: 'return-now', title: 'Head back now', text: `${away} Your turn is in ${formatWait(eta).replace('~', 'about ')}.` };
  return { kind: 'roam', title: 'You have time', text: `${away} Start heading back in ${formatWait(eta - need).replace('~', 'about ')}; we'll alert you.` };
}

function adviceText(advice: ReturnAdvice, place: string | null | undefined): string {
  const left = formatWait(advice.secondsAvailable);
  const trip = formatWait(advice.requiredSeconds);
  if (!place || advice.secondsAvailable === null || advice.requiredSeconds === null) return advice.reason;
  if (advice.kind === 'roam') return `${left} until your turn. A trip to ${place} and back takes ${trip}, safety margin included.`;
  if (advice.kind === 'return-now') return `Walking back from ${place} takes ${trip}, safety margin included.`;
  if (advice.kind === 'stay') return `${left} until your turn: not enough for a trip to ${place} and back (${trip}).`;
  return advice.reason;
}
