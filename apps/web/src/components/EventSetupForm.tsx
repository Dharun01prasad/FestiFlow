/**
 * Organiser event setup: details and timing, staff, the venue layout, stalls and counters,
 * walking times and the optional location anchor. Validated with the same parser the API
 * uses, so "Save" only fails for server-side reasons (version conflict, guests still waiting).
 */
import { useMemo, useState } from 'react';
import { SETUP_LIMITS } from '@festiflow/contracts';
import type { FestiEvent, SessionPrincipal, StaffCode, StallKind, ZoneKind } from '@festiflow/contracts';
import { api, data } from '../lib/api.ts';
import { describeError, errorCode } from '../lib/errors.ts';
import {
  autoWalkSeconds, clampArea, guestRoutes, newId, overlappingAreas, problem, toSetup, walkKey, walkSeconds,
} from '../lib/eventSetup.ts';
import type { AreaForm, SetupForm, StallForm } from '../lib/eventSetup.ts';
import { VenueEditor } from './VenueEditor.tsx';

const AREA_KINDS: Array<{ id: ZoneKind; label: string }> = [
  { id: 'queue', label: 'Queue area' },
  { id: 'activity', label: 'Warm place to wait' },
  { id: 'stage', label: 'Stage' },
  { id: 'entrance', label: 'Entrance' },
  { id: 'path', label: 'Walkway' },
];

function timezones(): string[] {
  const f = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf;
  try { return f ? f('timeZone') : []; } catch { return []; }
}

const minutes = (s: number) => Math.round((s / 60) * 100) / 100;
const fromMinutes = (m: number) => Math.round(m * 60);

export type SaveResult =
  | { kind: 'created'; event: FestiEvent; staffCodes: StaffCode[]; principal: SessionPrincipal }
  | { kind: 'updated'; event: FestiEvent; staffCodes: StaffCode[] };

export function EventSetupForm({ initial, existing, onSaved, onCancel }: {
  initial: SetupForm;
  existing: FestiEvent | null;
  onSaved: (r: SaveResult) => void;
  onCancel?: () => void;
}) {
  const [form, setForm] = useState<SetupForm>(initial);
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ message: string; conflict: boolean } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [geoMsg, setGeoMsg] = useState<string | null>(null);
  const tzs = useMemo(timezones, []);

  const update = (f: (s: SetupForm) => SetupForm) => { setForm(f); setDirty(true); };
  const issue = problem(form);
  const openCounters = form.stalls.filter((s) => s.kind === 'queue').reduce((n, s) => n + Math.min(s.openCounters, s.counters), 0);
  const overlaps = overlappingAreas(form);
  const area = form.areas.find((a) => a.id === selected) ?? null;

  function setArea(a: AreaForm) { update((f) => ({ ...f, areas: f.areas.map((x) => (x.id === a.id ? a : x)) })); }
  function addArea() {
    const a: AreaForm = clampArea({ id: newId(), name: `Area ${form.areas.length + 1}`, kind: 'queue', sheltered: false, x: 25, y: 15, w: 10, h: 8 });
    update((f) => ({ ...f, areas: [...f.areas, a] }));
    setSelected(a.id);
  }
  function removeArea(id: string) {
    update((f) => ({ ...f, areas: f.areas.filter((a) => a.id !== id) }));
    setSelected(null);
  }
  function setStall(id: string, patch: Partial<StallForm>) {
    update((f) => ({ ...f, stalls: f.stalls.map((s) => {
      if (s.id !== id) return s;
      const n = { ...s, ...patch };
      if (n.kind === 'queue') {
        n.counters = Math.max(1, Math.min(SETUP_LIMITS.lanesPerStall, n.counters || 1));
        n.openCounters = Math.max(0, Math.min(n.counters, n.openCounters));
      }
      return n;
    }) }));
  }
  function addStall(kind: StallKind) {
    const used = new Set(form.stalls.map((s) => s.ticketPrefix));
    const prefix = 'ABCDEFGHJKLMNPQRSTUVWXYZ'.split('').find((c) => !used.has(c)) ?? 'Z';
    const zone = form.areas.find((a) => a.kind === kind) ?? form.areas[0];
    const s: StallForm = { id: newId(), name: kind === 'queue' ? 'New stall' : 'Warm place', ticketPrefix: prefix, kind, zoneId: zone?.id ?? '', counters: kind === 'queue' ? 1 : 0, openCounters: kind === 'queue' ? 1 : 0, serviceSeconds: 120, laneIds: [] };
    update((f) => ({ ...f, stalls: [...f.stalls, s] }));
  }

  function useMyLocation() {
    if (!('geolocation' in navigator) || !window.isSecureContext) {
      setGeoMsg('This browser only shares location on https:// or localhost pages. Type the coordinates instead.');
      return;
    }
    setGeoMsg('Finding your location…');
    navigator.geolocation.getCurrentPosition(
      (p) => {
        update((f) => ({ ...f, geo: { originLat: round6(p.coords.latitude), originLng: round6(p.coords.longitude), rotationDeg: f.geo?.rotationDeg ?? 0 } }));
        setGeoMsg(`Set from this device (accuracy about ${Math.round(p.coords.accuracy)} m). Only the venue anchor is saved.`);
      },
      (e) => setGeoMsg(e.code === e.PERMISSION_DENIED ? 'Location permission was denied. Type the coordinates instead.' : 'Location is not available right now. Type the coordinates instead.'),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  async function save() {
    if (issue) return;
    setSaving(true);
    setError(null);
    try {
      const body = toSetup(form);
      if (existing) {
        const r = await data(api.updateEvent(existing.id, body, existing.version));
        setDirty(false);
        onSaved({ kind: 'updated', event: r.event, staffCodes: r.staffCodes });
      } else {
        const r = await data(api.createEvent(body));
        setDirty(false);
        onSaved({ kind: 'created', event: r.event, staffCodes: r.staffCodes, principal: r.principal });
      }
    } catch (e) {
      setError({ message: describeError(e), conflict: errorCode(e) === 'VERSION_CONFLICT' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="setup">
      <section className="card setup-head">
        <div>
          <h2>{existing ? `Edit ${existing.name}` : 'Set up a new event'}</h2>
          <p className="fine">{existing ? `Version ${existing.version}. Changes apply to guests on their next refresh. Stalls with guests waiting can't be removed.` : 'Describe your venue, stalls and staff. You get printable join codes and staff codes when you save.'}</p>
        </div>
      </section>

      <div className="setup-grid">
        <section className="card setup-map" aria-labelledby="h-layout">
          <div className="section-head">
            <h3 id="h-layout">Venue layout</h3>
            <button type="button" onClick={addArea}>+ Add area</button>
          </div>
          <VenueEditor areas={form.areas} stalls={form.stalls} selected={selected} onSelect={setSelected} onChange={setArea} />
          {overlaps.length > 0 && (
            <p className="warn" role="status">Overlapping areas: {overlaps.map(([a, b]) => `${a.name} and ${b.name}`).join('; ')}. A phone standing in an overlap can't be placed in one area.</p>
          )}
          {area ? (
            <fieldset className="area-panel" aria-label={`Selected area: ${area.name}`}>
              <legend>Selected area</legend>
              <div className="row-2">
                <label>Name<input value={area.name} maxLength={80} onChange={(e) => setArea({ ...area, name: e.target.value })} /></label>
                <label>Type
                  <select value={area.kind} onChange={(e) => setArea({ ...area, kind: e.target.value as ZoneKind, sheltered: e.target.value === 'activity' ? true : area.sheltered })}>
                    {AREA_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                  </select>
                </label>
              </div>
              <div className="row-4">
                {(['x', 'y', 'w', 'h'] as const).map((k) => (
                  <label key={k}>{{ x: 'From left (m)', y: 'From bottom (m)', w: 'Width (m)', h: 'Depth (m)' }[k]}
                    <input type="number" min={k === 'w' || k === 'h' ? 1 : 0} max={k === 'x' || k === 'w' ? 60 : 40} value={area[k]} onChange={(e) => setArea(clampArea({ ...area, [k]: Number(e.target.value) }))} />
                  </label>
                ))}
              </div>
              <label className="check"><input type="checkbox" checked={area.sheltered} onChange={(e) => setArea({ ...area, sheltered: e.target.checked })} /> Indoors or under cover</label>
              <button type="button" className="danger" disabled={form.stalls.some((s) => s.zoneId === area.id)} onClick={() => removeArea(area.id)}>
                {form.stalls.some((s) => s.zoneId === area.id) ? 'Move its stalls before deleting' : 'Delete area'}
              </button>
            </fieldset>
          ) : <p className="fine">Select an area to rename it, change its type, or type exact sizes.</p>}
        </section>

        <div className="setup-side">
          <section className="card" aria-labelledby="h-details">
            <h3 id="h-details">Event details</h3>
            <label>Event name<input value={form.name} maxLength={80} placeholder="e.g. Riverside Lantern Fair" onChange={(e) => update((f) => ({ ...f, name: e.target.value }))} data-testid="setup-name" /></label>
            <div className="row-2">
              <label>Starts<input type="datetime-local" value={form.startsLocal} onChange={(e) => update((f) => ({ ...f, startsLocal: e.target.value }))} /></label>
              <label>Ends<input type="datetime-local" value={form.endsLocal} onChange={(e) => update((f) => ({ ...f, endsLocal: e.target.value }))} /></label>
            </div>
            <label>Time zone
              {tzs.length ? (
                <select value={form.timezone} onChange={(e) => update((f) => ({ ...f, timezone: e.target.value }))}>
                  {!tzs.includes(form.timezone) && <option value={form.timezone}>{form.timezone}</option>}
                  {tzs.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              ) : <input value={form.timezone} onChange={(e) => update((f) => ({ ...f, timezone: e.target.value }))} />}
            </label>
          </section>

          <section className="card" aria-labelledby="h-staff">
            <h3 id="h-staff">Staff and timing</h3>
            <div className="row-3">
              <label>Trained staff<input type="number" min={0} max={500} value={form.trainedWorkers} onChange={(e) => update((f) => ({ ...f, trainedWorkers: Math.round(Number(e.target.value)) }))} data-testid="setup-staff" /></label>
              <label>Call window (min)<input type="number" min={0.5} max={30} step={0.5} value={minutes(form.callWindowSeconds)} onChange={(e) => update((f) => ({ ...f, callWindowSeconds: fromMinutes(Number(e.target.value)) }))} /></label>
              <label>Walk-back buffer (min)<input type="number" min={0} max={15} step={0.5} value={minutes(form.returnBufferSeconds)} onChange={(e) => update((f) => ({ ...f, returnBufferSeconds: fromMinutes(Number(e.target.value)) }))} /></label>
            </div>
            <p className="fine">
              <strong>{openCounters}</strong> open counter{openCounters === 1 ? '' : 's'} need {openCounters} of your {form.trainedWorkers} trained staff.
              The organiser cockpit compares moving the others between queues.
              A called guest has the call window to reach the counter; the buffer is extra time added to every walk back.
            </p>
          </section>
        </div>
      </div>

      <section className="card" aria-labelledby="h-stalls">
        <div className="section-head">
          <h3 id="h-stalls">Stalls</h3>
          <span>
            <button type="button" onClick={() => addStall('queue')} data-testid="add-queue-stall">+ Queue stall</button>{' '}
            <button type="button" onClick={() => addStall('activity')}>+ Warm place to wait</button>
          </span>
        </div>
        <p className="fine">A queue stall hands out tickets. A warm place to wait (an activity) is where guests can go while they wait; FestiFlow tells them when to head back. Guests are pointed to the <strong>first</strong> warm place in this list, so keep it in its own area.</p>
        <div className="table-scroll">
          <table className="data setup-table">
            <thead>
              <tr><th scope="col">Name</th><th scope="col">Prefix</th><th scope="col">Type</th><th scope="col">Area</th><th scope="col">Counters</th><th scope="col">Open now</th><th scope="col">Min per guest</th><th scope="col"><span className="sr-only">Remove</span></th></tr>
            </thead>
            <tbody>
              {form.stalls.map((s, i) => (
                <tr key={s.id}>
                  <td><input aria-label={`Stall ${i + 1} name`} value={s.name} maxLength={80} onChange={(e) => setStall(s.id, { name: e.target.value })} data-testid={`stall-name-${i}`} /></td>
                  <td><input aria-label={`${s.name} ticket prefix`} className="prefix" value={s.ticketPrefix} maxLength={3} onChange={(e) => setStall(s.id, { ticketPrefix: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') })} data-testid={`stall-prefix-${i}`} /></td>
                  <td>
                    <select aria-label={`${s.name} type`} value={s.kind} onChange={(e) => setStall(s.id, e.target.value === 'queue' ? { kind: 'queue', counters: Math.max(1, s.counters), openCounters: Math.max(1, s.openCounters) } : { kind: 'activity' })}>
                      <option value="queue">Queue</option><option value="activity">Warm place</option>
                    </select>
                  </td>
                  <td>
                    <select aria-label={`${s.name} area`} value={s.zoneId} onChange={(e) => setStall(s.id, { zoneId: e.target.value })}>
                      {form.areas.map((a) => <option key={a.id} value={a.id}>{a.name || 'Unnamed area'}</option>)}
                    </select>
                  </td>
                  {s.kind === 'queue' ? (
                    <>
                      <td><input aria-label={`${s.name} counters`} type="number" min={1} max={SETUP_LIMITS.lanesPerStall} value={s.counters} onChange={(e) => setStall(s.id, { counters: Math.round(Number(e.target.value)) })} /></td>
                      <td><input aria-label={`${s.name} counters open now`} type="number" min={0} max={s.counters} value={s.openCounters} onChange={(e) => setStall(s.id, { openCounters: Math.round(Number(e.target.value)) })} /></td>
                      <td><input aria-label={`${s.name} minutes per guest`} type="number" min={0.25} max={60} step={0.25} value={minutes(s.serviceSeconds)} onChange={(e) => setStall(s.id, { serviceSeconds: Math.max(10, fromMinutes(Number(e.target.value))) })} /></td>
                    </>
                  ) : <td colSpan={3} className="muted">No counters</td>}
                  <td><button type="button" className="danger icon" aria-label={`Remove ${s.name}`} onClick={() => update((f) => ({ ...f, stalls: f.stalls.filter((x) => x.id !== s.id) }))}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="setup-grid">
        <section className="card" aria-labelledby="h-walk">
          <h3 id="h-walk">Walking times</h3>
          <p className="fine">Used to tell guests whether they have time to go somewhere warm and back. Estimated from the map at a slow crowd pace (0.8 m/s, 30% detour); type a value to override it.</p>
          {guestRoutes(form).length === 0 ? <p className="muted">Add a queue stall and a warm place to wait to see the routes guests walk.</p> : (
            <table className="data">
              <thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col">Seconds</th><th scope="col"><span className="sr-only">Reset</span></th></tr></thead>
              <tbody>
                {guestRoutes(form).map(({ from, to }) => {
                  const w = walkSeconds(form, from, to);
                  const key = walkKey(from.id, to.id);
                  return (
                    <tr key={key}>
                      <td>{from.name}</td><td>{to.name}</td>
                      <td><input aria-label={`Walking seconds from ${from.name} to ${to.name}`} type="number" min={0} max={3600} value={w.seconds} onChange={(e) => update((f) => ({ ...f, walkOverrides: { ...f.walkOverrides, [key]: Math.max(0, Math.round(Number(e.target.value))) } }))} />{w.auto && <small className="muted"> auto</small>}</td>
                      <td>{!w.auto && <button type="button" onClick={() => update((f) => { const o = { ...f.walkOverrides }; delete o[key]; return { ...f, walkOverrides: o }; })}>Auto ({autoWalkSeconds(from, to)} s)</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        <section className="card" aria-labelledby="h-geo">
          <h3 id="h-geo">Location (optional)</h3>
          <p className="fine">
            Lets guests who opt in see which area they are in, worked out <strong>on their phone</strong>; only the area name is ever sent, never coordinates.
            Stand at the <strong>bottom-left corner</strong> of your map and press the button, or type the coordinates. Without a location, every queue feature still works.
          </p>
          <div className="row-3">
            <label>Latitude<input type="number" step="0.000001" min={-90} max={90} value={form.geo?.originLat ?? ''} placeholder="12.971600" onChange={(e) => update((f) => ({ ...f, geo: e.target.value === '' ? null : { originLat: Number(e.target.value), originLng: f.geo?.originLng ?? 0, rotationDeg: f.geo?.rotationDeg ?? 0 } }))} /></label>
            <label>Longitude<input type="number" step="0.000001" min={-180} max={180} value={form.geo?.originLng ?? ''} placeholder="77.594600" onChange={(e) => update((f) => ({ ...f, geo: e.target.value === '' ? null : { originLat: f.geo?.originLat ?? 0, originLng: Number(e.target.value), rotationDeg: f.geo?.rotationDeg ?? 0 } }))} /></label>
            <label>Map "up" faces (°)<input type="number" min={0} max={360} value={form.geo?.rotationDeg ?? 0} disabled={!form.geo} onChange={(e) => update((f) => (f.geo ? { ...f, geo: { ...f.geo, rotationDeg: Number(e.target.value) } } : f))} /></label>
          </div>
          <p className="fine">Compass bearing of the top of your map: 0 = north, 90 = east, 180 = south, 270 = west.</p>
          <button type="button" onClick={useMyLocation}>Use this device's location</button>{' '}
          {form.geo && <button type="button" onClick={() => update((f) => ({ ...f, geo: null }))}>Remove location</button>}{' '}
          {form.geo && <a href={`https://www.openstreetmap.org/?mlat=${form.geo.originLat}&mlon=${form.geo.originLng}#map=19/${form.geo.originLat}/${form.geo.originLng}`} target="_blank" rel="noreferrer noopener">Check on OpenStreetMap ↗</a>}
          {geoMsg && <p role="status" className="fine">{geoMsg}</p>}
          <p className="fine">Phone GPS is often 5-20 m off, so small areas (under about 10 m) will be unreliable. Readings worse than 50 m are ignored.</p>
        </section>
      </div>

      <div className="save-bar" role="region" aria-label="Save">
        <div>
          {issue ? <p className="error" role="status" data-testid="setup-problem">Fix before saving: {issue}</p>
            : <p className="ok" role="status">{dirty ? 'Ready to save.' : existing ? 'No unsaved changes.' : 'Ready to save.'}</p>}
          {error && (
            <p role="alert" className="error">
              {error.message}{error.conflict && <> <button type="button" onClick={() => window.location.reload()}>Reload</button></>}
            </p>
          )}
        </div>
        <span>
          {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}{' '}
          <button type="button" className="primary" onClick={save} disabled={!!issue || saving || (!!existing && !dirty)} data-testid="setup-save">
            {saving ? 'Saving…' : existing ? 'Save changes' : 'Create event'}
          </button>
        </span>
      </div>
    </div>
  );
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}
