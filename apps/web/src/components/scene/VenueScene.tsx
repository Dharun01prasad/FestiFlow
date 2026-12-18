/**
 * Venue scene: fast 2D map or optional isometric WebGL view, camera controls,
 * queue markers, and (synthetic mode) a seeded replay with time scrubbing.
 *
 * Playback time is simulated seconds advanced from wall-clock deltas, and
 * positions are interpolated between ticks, so the replay runs at the same
 * pace at any frame rate. Live mode shows aggregate counts only: never
 * individual positions or trails.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { FestiEvent, Snapshot } from '@festiflow/contracts';
import { DEFAULT_CAMERA, panBy, zoomAt } from '../../lib/camera.ts';
import type { Camera, Projection, Viewport } from '../../lib/camera.ts';
import { ACTIVITIES, advance, formatOffset, formatSimTime, positionsAt, sampleAt, stallName, summaryAt, zoneName } from '../../lib/replay.ts';
import type { FrameSummary, PackedRun } from '../../lib/replay.ts';
import { ACTIVITY_COLOURS, drawBase, drawOverlay } from './draw.ts';
import type { SceneInput, SceneMode } from './draw.ts';
import { IsoGlRenderer } from './gl.ts';

export function usePrefersReducedMotion(): boolean {
  const q = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const [reduced, setReduced] = useState(q?.matches ?? false);
  useEffect(() => {
    if (!q) return;
    const on = () => setReduced(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, [q]);
  return reduced;
}

const SPEEDS = [1, 10, 30, 60];

export interface VenueSceneProps {
  event: FestiEvent;
  mode: SceneMode;
  /** Synthetic: the seeded replay. */
  run?: PackedRun | null;
  /** Live: the latest aggregate snapshot. */
  snapshot?: Snapshot | null;
  /** Live: data is stale or the browser is offline. */
  stale?: boolean;
  offline?: boolean;
  lastUpdated?: string | null;
  highlightStallId?: string | null;
  /** Called with the current replay time (seconds) a few times a second. */
  onTime?: (t: number) => void;
}

export function VenueScene(props: VenueSceneProps) {
  const { event, mode, run, snapshot } = props;
  const reduced = usePrefersReducedMotion();
  const wrapRef = useRef<HTMLDivElement>(null);
  const glCanvas = useRef<HTMLCanvasElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const gl = useRef<IsoGlRenderer | null>(null);
  const [glState, setGlState] = useState<'unknown' | 'ready' | 'unavailable' | 'lost'>('unknown');
  const [projection, setProjection] = useState<Projection>('2d');
  const [camera, setCamera] = useState<Camera>(DEFAULT_CAMERA);
  const [viewport, setViewport] = useState<Viewport>({ width: 800, height: 520 });
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(30);
  const [shownT, setShownT] = useState(0);
  const tRef = useRef(0);
  const positions = useRef<Float32Array>(new Float32Array(0));
  const acts = useRef<Uint8Array>(new Uint8Array(0));
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);

  // New run: rewind; autoplay unless the user prefers reduced motion.
  useEffect(() => {
    tRef.current = 0;
    setShownT(0);
    setPlaying(!!run && !reduced);
    if (run) {
      positions.current = new Float32Array(run.agentCount * 2);
      acts.current = new Uint8Array(run.agentCount);
    }
  }, [run]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (reduced) setPlaying(false); }, [reduced]);

  // Size canvases to the container at device pixel ratio.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = Math.max(280, Math.round(el.clientWidth));
      const h = Math.round(Math.min(620, Math.max(300, w * 0.62)));
      setViewport({ width: w, height: h });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // WebGL only when the isometric view is chosen; fall back to 2D on failure.
  useEffect(() => {
    if (projection !== 'iso' || gl.current || !glCanvas.current) return;
    const r = IsoGlRenderer.create(glCanvas.current);
    gl.current = r;
    setGlState(r ? 'ready' : 'unavailable');
  }, [projection]);

  const summary: FrameSummary | null = useMemo(() => (run ? summaryAt(run, shownT) : null), [run, shownT]);

  const sceneInput = useCallback((): SceneInput => {
    const queues = new Map<string, number>();
    const zones = new Map<string, number>();
    let watermark: string;
    if (mode === 'synthetic' && run) {
      const s = summaryAt(run, tRef.current);
      s.queues.forEach((q) => queues.set(q.stallId, q.waiting));
      s.zones.forEach((z) => zones.set(z.zoneId, z.count));
      positionsAt(run, tRef.current, positions.current, reduced);
      const { i, j, alpha } = sampleAt(run, tRef.current);
      const f = alpha >= 0.5 ? j : i;
      acts.current.set(run.activity.subarray(f * run.agentCount, (f + 1) * run.agentCount));
      watermark = `SYNTHETIC REHEARSAL · seed ${run.seed} · ${run.agentCount.toLocaleString()} simulated visitors`;
    } else {
      snapshot?.queues.forEach((q) => queues.set(q.stallId, q.waiting + q.called));
      snapshot?.zones.forEach((z) => zones.set(z.zoneId, z.count));
      watermark = props.offline ? 'LIVE · OFFLINE (last update shown)' : props.stale ? 'LIVE · PAUSED (last update shown)' : 'LIVE · aggregate counts only';
    }
    const synthetic = mode === 'synthetic' && !!run;
    return {
      event, projection, camera, viewport, mode,
      positions: synthetic ? positions.current : null,
      activities: synthetic ? acts.current : null,
      agentCount: synthetic ? run!.agentCount : 0,
      queues, zones, watermark, highlightStallId: props.highlightStallId ?? null,
    };
  }, [event, projection, camera, viewport, mode, run, snapshot, reduced, props.offline, props.stale, props.highlightStallId]);

  const render = useCallback(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    for (const el of [c, glCanvas.current]) {
      if (!el) continue;
      const w = Math.round(viewport.width * dpr);
      const h = Math.round(viewport.height * dpr);
      if (el.width !== w || el.height !== h) { el.width = w; el.height = h; }
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const s = sceneInput();
    const useGl = projection === 'iso' && gl.current && !gl.current.lost;
    if (useGl && gl.current!.draw(s)) {
      ctx.clearRect(0, 0, viewport.width, viewport.height);
      drawOverlay(ctx, s, false);
    } else {
      if (projection === 'iso' && gl.current?.lost && glState !== 'lost') setGlState('lost');
      drawBase(ctx, s);
      drawOverlay(ctx, s, false);
    }
  }, [sceneInput, projection, viewport, glState]);

  // Animation loop: advance by wall-clock delta, draw, and publish time a few times a second.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lastPublish = 0;
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      if (playing && run) {
        const r = advance(run, tRef.current, dt, speed);
        tRef.current = r.t;
        if (r.ended) setPlaying(false);
      }
      render();
      if (now - lastPublish > 200) {
        lastPublish = now;
        setShownT(tRef.current);
        props.onTime?.(tRef.current);
      }
      if (playing) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, run, speed, render]); // eslint-disable-line react-hooks/exhaustive-deps

  function seek(t: number) {
    if (!run) return;
    tRef.current = Math.min(Math.max(0, t), run.durationSeconds);
    setShownT(tRef.current);
    props.onTime?.(tRef.current);
    render();
  }

  function onKey(e: ReactKeyboardEvent) {
    const step = 40;
    const map: Record<string, () => void> = {
      ArrowLeft: () => setCamera((c) => panBy(projection, viewport, c, step, 0)),
      ArrowRight: () => setCamera((c) => panBy(projection, viewport, c, -step, 0)),
      ArrowUp: () => setCamera((c) => panBy(projection, viewport, c, 0, step)),
      ArrowDown: () => setCamera((c) => panBy(projection, viewport, c, 0, -step)),
      '+': () => setCamera((c) => zoomAt(projection, viewport, c, 1.25, viewport.width / 2, viewport.height / 2)),
      '=': () => setCamera((c) => zoomAt(projection, viewport, c, 1.25, viewport.width / 2, viewport.height / 2)),
      '-': () => setCamera((c) => zoomAt(projection, viewport, c, 0.8, viewport.width / 2, viewport.height / 2)),
      '0': () => setCamera(DEFAULT_CAMERA),
    };
    const f = map[e.key];
    if (f) { e.preventDefault(); f(); }
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const rect = canvas.current!.getBoundingClientRect();
    setCamera((c) => zoomAt(projection, viewport, c, e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - rect.left, e.clientY - rect.top));
  }
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
  });

  function onPointerDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: ReactPointerEvent<HTMLCanvasElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    drag.current = { ...d, x: e.clientX, y: e.clientY };
    setCamera((c) => panBy(projection, viewport, c, dx, dy));
  }
  const endDrag = () => { drag.current = null; };

  // Redraw on any static change while paused.
  useEffect(() => { if (!playing) render(); }, [render, playing]);

  const synthetic = mode === 'synthetic';
  const timeLabel = run ? `${formatSimTime(run.startAt, shownT)} (+${formatOffset(shownT)})` : '';
  const queueText = summary ? summary.queues.map((q) => `${stallName(event, q.stallId)} ${q.waiting} waiting`).join(', ') : '';

  return (
    <div className={`scene scene-${mode}`}>
      <div className="scene-toolbar" role="toolbar" aria-label="Venue view controls">
        <fieldset className="seg">
          <legend className="sr-only">View</legend>
          <label><input type="radio" name={`proj-${mode}`} checked={projection === '2d'} onChange={() => setProjection('2d')} /> 2D map</label>
          <label title={glState === 'unavailable' ? 'WebGL is not available in this browser' : undefined}>
            <input type="radio" name={`proj-${mode}`} checked={projection === 'iso'} onChange={() => setProjection('iso')} data-testid={`iso-${mode}`} /> Isometric (WebGL)
          </label>
        </fieldset>
        <div className="seg">
          <button type="button" aria-label="Zoom in" onClick={() => setCamera((c) => zoomAt(projection, viewport, c, 1.25, viewport.width / 2, viewport.height / 2))}>+</button>
          <button type="button" aria-label="Zoom out" onClick={() => setCamera((c) => zoomAt(projection, viewport, c, 0.8, viewport.width / 2, viewport.height / 2))}>−</button>
          <button type="button" onClick={() => setCamera(DEFAULT_CAMERA)}>Reset view</button>
        </div>
        {synthetic && run && (
          <div className="seg">
            <button type="button" className="primary" onClick={() => { if (tRef.current >= run.durationSeconds) seek(0); setPlaying((p) => !p); }} data-testid="play">
              {playing ? 'Pause' : 'Play'}
            </button>
            <label>
              Speed{' '}
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Playback speed">
                {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
              </select>
            </label>
          </div>
        )}
      </div>
      {projection === 'iso' && glState === 'unavailable' && <p role="status" className="fine">WebGL is not available here, so the isometric view is drawn with the 2D renderer.</p>}
      {projection === 'iso' && glState === 'lost' && <p role="status" className="fine">The graphics context was lost; showing the 2D renderer.</p>}
      {reduced && synthetic && <p className="fine">Reduced motion is on: playback starts paused and visitors move tick by tick without tweening.</p>}

      <div ref={wrapRef} className="scene-canvas" style={{ height: viewport.height }}>
        <canvas ref={glCanvas} aria-hidden="true" style={{ width: viewport.width, height: viewport.height, visibility: projection === 'iso' && glState === 'ready' ? 'visible' : 'hidden' }} />
        <canvas
          ref={canvas}
          tabIndex={0}
          role="img"
          aria-label={`${synthetic ? 'Synthetic rehearsal' : 'Live'} venue view of ${event.name}. ${synthetic ? timeLabel + '. ' : ''}${synthetic ? queueText : 'Aggregate counts only'}. Use the arrow keys to pan, plus and minus to zoom, 0 to reset. The same data is in the table below.`}
          onKeyDown={onKey}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          style={{ width: viewport.width, height: viewport.height, touchAction: 'none' }}
          data-testid={`scene-${mode}`}
        />
        {!synthetic && (props.offline || props.stale) && (
          <div className="scene-veil" role="status">
            {props.offline ? 'Offline' : 'Live updates paused'}: showing the last update{props.lastUpdated ? ` from ${props.lastUpdated}` : ''}.
          </div>
        )}
      </div>

      {synthetic && run && (
        <div className="scrubber">
          <label htmlFor="scrub" className="sr-only">Replay time</label>
          <input
            id="scrub"
            type="range"
            min={0}
            max={run.durationSeconds}
            step={run.tickSeconds}
            value={Math.round(shownT / run.tickSeconds) * run.tickSeconds}
            onChange={(e) => { setPlaying(false); seek(Number(e.target.value)); }}
            aria-valuetext={`${timeLabel}. ${queueText}`}
            data-testid="scrubber"
          />
          <output data-testid="scene-time">{timeLabel}</output>
        </div>
      )}

      {synthetic && (
        <ul className="legend" aria-label="Visitor activity colours">
          {ACTIVITIES.map((a, i) => <li key={a}><span className="swatch" style={{ background: ACTIVITY_COLOURS[i] }} aria-hidden="true" />{a}</li>)}
        </ul>
      )}

      <SceneTable event={event} mode={mode} summary={summary} snapshot={snapshot ?? null} timeLabel={timeLabel} />
    </div>
  );
}

/** Keyboard- and screen-reader-readable list paired with the map: the same numbers. */
function SceneTable({ event, mode, summary, snapshot, timeLabel }: { event: FestiEvent; mode: SceneMode; summary: FrameSummary | null; snapshot: Snapshot | null; timeLabel: string }) {
  const queues = mode === 'synthetic' ? summary?.queues ?? [] : snapshot?.queues.map((q) => ({ stallId: q.stallId, waiting: q.waiting + q.called })) ?? [];
  const zones = mode === 'synthetic' ? summary?.zones ?? [] : snapshot?.zones ?? [];
  const tag = mode === 'synthetic' ? 'SYNTHETIC' : 'LIVE';
  return (
    <div className="grid-2 scene-table">
      <table className="data" data-testid={`scene-queues-${mode}`}>
        <caption>Queues <span className={`source-tag source-${mode === 'synthetic' ? 'rehearsal' : 'live'}`}>{tag}</span> {mode === 'synthetic' ? timeLabel : ''}</caption>
        <thead><tr><th scope="col">Stall</th><th scope="col">{mode === 'synthetic' ? 'Waiting' : 'Waiting + called'}</th></tr></thead>
        <tbody>{queues.map((q) => <tr key={q.stallId}><th scope="row">{stallName(event, q.stallId)}</th><td>{q.waiting}</td></tr>)}</tbody>
      </table>
      <table className="data">
        <caption>Zones <span className={`source-tag source-${mode === 'synthetic' ? 'rehearsal' : 'live'}`}>{tag}</span> {mode === 'synthetic' ? 'simulated visitors' : 'opt-in phones only'}</caption>
        <thead><tr><th scope="col">Zone</th><th scope="col">People</th></tr></thead>
        <tbody>{zones.map((z) => <tr key={z.zoneId}><th scope="row">{zoneName(event, z.zoneId)}</th><td>{z.count}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
