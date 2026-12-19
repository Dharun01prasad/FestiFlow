import { useEffect, useState } from 'react';
import { isSeededEvent } from '@festiflow/contracts';
import type { Role, SessionPrincipal } from '@festiflow/contracts';
import { api, data, getHealth } from '../lib/api.ts';
import { describeError, errorCode } from '../lib/errors.ts';

const SAMPLES: Record<string, Array<{ code: string; label: string }>> = {
  vendor: [{ code: 'demo-vendor-cocoa', label: 'Cocoa vendor' }, { code: 'demo-vendor-photos', label: 'Photo vendor' }],
  organiser: [{ code: 'demo-organiser', label: 'Organiser' }],
};

/**
 * Staff session gate. Resumes an existing session cookie; otherwise asks for a
 * staff code. Sample codes are offered only when the API reports local mode.
 * The role always comes from the server, never from this page.
 */
export function useStaffSession(role: Exclude<Role, 'guest'>) {
  const [principal, setPrincipal] = useState<SessionPrincipal | null>(null);
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    api.me().then((r) => {
      const wanted = new URLSearchParams(window.location.search).get('event');
      if (r.data.principal.role === role && (!wanted || wanted === r.data.principal.eventId)) setPrincipal(r.data.principal);
    }).catch(() => {}).finally(() => setChecked(true));
  }, [role]);
  return { principal, setPrincipal, checked };
}

export function StaffSignIn({ role, onSignedIn }: { role: Exclude<Role, 'guest'>; onSignedIn: (p: SessionPrincipal) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [local, setLocal] = useState(false);
  useEffect(() => { getHealth().then((h) => setLocal(h.mode !== 'aws'), () => {}); }, []);
  const wanted = new URLSearchParams(window.location.search).get('event');
  const samplesApply = local && (!wanted || isSeededEvent(wanted));

  async function submit(c: string) {
    setError(null);
    try {
      const eventId = new URLSearchParams(window.location.search).get('event') ?? undefined;
      const { principal } = await data(api.staffSession({ code: c, ...(eventId ? { eventId } : {}) }));
      if (principal.role !== role) { setError(`That code is for a ${principal.role}, not a ${role}.`); return; }
      onSignedIn(principal);
    } catch (e) {
      setError(errorCode(e) === 'FORBIDDEN' && !local ? 'Staff sign-in uses the organiser identity provider in live mode (not configured in this build).' : describeError(e));
    }
  }

  return (
    <section className="card sign-in">
      <h2>{role === 'vendor' ? 'Vendor desk' : 'Organiser cockpit'}</h2>
      <p className="fine">{role === 'vendor' ? 'Type the staff code your organiser gave you for your stall.' : 'Type your organiser code. You get one when you set up an event.'}</p>
      <form onSubmit={(e) => { e.preventDefault(); void submit(code); }}>
        <label htmlFor="staff-code">Staff code</label>
        <input id="staff-code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" placeholder={role === 'vendor' ? 'VEN-XXXX-XXXX-XXXX' : 'ORG-XXXX-XXXX-XXXX'} required />
        <button className="primary" type="submit">Sign in</button>
      </form>
      {error && <p role="alert" className="error">{error}</p>}
      {samplesApply && (
        <div className="samples">
          <p className="fine">Sample market (local only){role === 'organiser' ? '. Sign in as its organiser, then choose New event to set up your own.' : ''}</p>
          {SAMPLES[role]!.map((s) => <button key={s.code} onClick={() => void submit(s.code)}>{s.label}</button>)}
        </div>
      )}
    </section>
  );
}
