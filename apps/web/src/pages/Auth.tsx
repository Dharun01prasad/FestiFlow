/**
 * Sign in and sign up for all three account types. Each role has its own session, so a
 * person can be signed in as a visitor and as a vendor in the same browser.
 */
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ACCOUNT_LIMITS, signUpProblem } from '@festiflow/contracts';
import type { AccountRole } from '@festiflow/contracts';
import { data, getHealth } from '../lib/api.ts';
import { clientFor } from '../lib/auth.ts';
import type { Area } from '../lib/auth.ts';
import { describeError } from '../lib/errors.ts';
import { afterAuth } from '../lib/redirect.ts';
import { linkTo, navigate } from '../lib/router.ts';
import { Icon, Notice } from '../components/ui/index.tsx';

const ROLE_INFO: Record<AccountRole, { title: string; blurb: string; home: string; area: Area }> = {
  visitor: { title: 'Visitor', blurb: 'Keep your passes on any device.', home: '/passes', area: 'visitor' },
  vendor: { title: 'Vendor', blurb: 'Run your stall\'s queue.', home: '/vendor', area: 'vendor' },
  organiser: { title: 'Organiser', blurb: 'Set up events and see every queue.', home: '/organiser', area: 'organiser' },
};

export function roleFrom(v: string | null): AccountRole {
  return v === 'vendor' || v === 'organiser' ? v : 'visitor';
}

export function Auth({ mode, role, next }: { mode: 'signin' | 'signup'; role: AccountRole; next: string | null }) {
  const [form, setForm] = useState({ name: '', email: '', password: '', organisation: '', inviteCode: '', joinExisting: false });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState(false);
  const info = ROLE_INFO[role];
  useEffect(() => { getHealth().then((h) => setLocal(h.mode !== 'aws'), () => {}); }, []);
  useEffect(() => { setError(null); }, [mode, role]);

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const go = (m: 'signin' | 'signup', r: AccountRole) => {
    // Keep `next` only while it still belongs to the chosen role's app.
    const keep = next && afterAuth(r, next) === next ? next : null;
    navigate(`/${m}?as=${r}${keep ? `&next=${encodeURIComponent(keep)}` : ''}`, true);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const client = clientFor(info.area);
    try {
      if (mode === 'signup') {
        const body = {
          role, name: form.name, email: form.email, password: form.password,
          ...(role === 'organiser' && !form.joinExisting ? { organisation: form.organisation } : {}),
          ...(role === 'vendor' || (role === 'organiser' && form.joinExisting) ? { inviteCode: form.inviteCode } : {}),
        };
        const problem = role === 'organiser' && form.joinExisting ? (form.inviteCode.trim() ? signUpProblem({ ...body, organisation: 'Joining' }) : 'Enter the co-organiser code.') : signUpProblem(body);
        if (problem) { setError(problem); return; }
        setBusy(true);
        await data(client.signUp(body));
      } else {
        if (!form.email.trim() || !form.password) { setError('Enter your email and password.'); return; }
        setBusy(true);
        await data(client.signIn({ role, email: form.email, password: form.password }));
      }
      navigate(afterAuth(role, next), true);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-card card">
        <a href="/" className="auth-brand" onClick={linkTo('/')}><span className="brand-mark"><Icon name="snow" size={18} /></span> FestiFlow</a>
        <h1>{mode === 'signin' ? 'Welcome back' : 'Create your account'}</h1>
        <div className="role-switch" role="tablist" aria-label="Account type">
          {(Object.keys(ROLE_INFO) as AccountRole[]).map((r) => (
            <button key={r} role="tab" aria-selected={r === role} className={r === role ? 'active' : ''} onClick={() => go(mode, r)} data-testid={`role-${r}`}>
              {ROLE_INFO[r].title}
            </button>
          ))}
        </div>
        <p className="muted auth-blurb">{info.blurb}</p>

        <form onSubmit={submit} noValidate className="auth-form">
          {mode === 'signup' && (
            <label>Your name
              <input value={form.name} onChange={set('name')} autoComplete="name" maxLength={ACCOUNT_LIMITS.name.max} data-testid="auth-name" />
            </label>
          )}
          <label>Email
            <input type="email" value={form.email} onChange={set('email')} autoComplete="email" inputMode="email" data-testid="auth-email" />
          </label>
          <label>Password
            <input type="password" value={form.password} onChange={set('password')} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} data-testid="auth-password" />
            {mode === 'signup' && <span className="hint">At least {ACCOUNT_LIMITS.password.min} characters.</span>}
          </label>
          {mode === 'signup' && role === 'organiser' && (
            <>
              {!form.joinExisting ? (
                <label>Organisation name
                  <input value={form.organisation} onChange={set('organisation')} placeholder="e.g. Riverside Winter Fair" maxLength={ACCOUNT_LIMITS.organisation.max} data-testid="auth-org" />
                </label>
              ) : (
                <label>Co-organiser code
                  <input value={form.inviteCode} onChange={set('inviteCode')} placeholder="ORG-XXXX-XXXX-XXXX" autoCapitalize="characters" className="mono" />
                </label>
              )}
              <button type="button" className="link-btn" onClick={() => setForm((f) => ({ ...f, joinExisting: !f.joinExisting }))}>
                {form.joinExisting ? 'Create a new organisation instead' : 'Joining an organisation that already uses FestiFlow?'}
              </button>
            </>
          )}
          {mode === 'signup' && role === 'vendor' && (
            <label>Invite code from your organiser
              <input value={form.inviteCode} onChange={set('inviteCode')} placeholder="VEN-XXXX-XXXX-XXXX" autoCapitalize="characters" className="mono" data-testid="auth-invite" />
              <span className="hint">The code links your account to your stall.</span>
            </label>
          )}
          {error && <Notice tone="danger" role="alert">{error}</Notice>}
          <button className="primary lg block" type="submit" disabled={busy} data-testid="auth-submit">
            {busy ? 'Please wait…' : mode === 'signin' ? `Sign in as ${info.title.toLowerCase()}` : 'Create account'}
          </button>
        </form>

        <p className="auth-switch">
          {mode === 'signin' ? <>New to FestiFlow? <a href="#" onClick={(e) => { e.preventDefault(); go('signup', role); }}>Create an account</a></>
            : <>Already have an account? <a href="#" onClick={(e) => { e.preventDefault(); go('signin', role); }}>Sign in</a></>}
        </p>
        {role === 'visitor' && <p className="fine center">You don't need an account to join a queue. <a href="/stalls" onClick={linkTo('/stalls')}>Continue without one</a>.</p>}
        {local && <p className="fine center">Just looking? <a href="/simulation" onClick={linkTo('/simulation')}>Run the simulation</a> to try ready-made demo accounts.</p>}
      </div>
    </div>
  );
}
