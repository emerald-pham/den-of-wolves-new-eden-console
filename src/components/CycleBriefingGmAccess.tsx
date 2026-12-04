import { lazy, Suspense, useId, useState } from 'react';
import { loginGmAccess } from '@/lib/sessionService';
import { normalizeCommandError } from '@/lib/commandErrors';

const LocalGmAccess = import.meta.env.DEV && import.meta.env.VITE_LOCAL_GM_ACCESS === '1'
  ? lazy(() => import('./LocalGmAccess')) : null;

/**
 * GM access sign-in on the held cycle briefing. The hold covers Settings, so a facilitator
 * whose GM access lapsed, or who joined before signing in, signs in here; the clear control
 * then appears in place of this notice.
 */
export default function CycleBriefingGmAccess() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const panelId = useId();
  const inputId = useId();
  async function signIn(): Promise<void> {
    if (busy || password.trim().length === 0) return;
    setBusy(true);
    setError('');
    try {
      await loginGmAccess(password);
      setPassword('');
    } catch (cause) {
      setError(normalizeCommandError(cause).message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="turn-interstitial-gm-access">
    <button type="button" className="cic-text-button" aria-expanded={open} aria-controls={panelId}
      onClick={() => setOpen((value) => !value)}>
      Facilitator GM access
    </button>
    {open && <div id={panelId}>
      {LocalGmAccess && <Suspense fallback={null}><LocalGmAccess /></Suspense>}
      <form onSubmit={(event) => { event.preventDefault(); void signIn(); }}>
        <label htmlFor={inputId}>GM access password</label>
        <input id={inputId} type="password" value={password} disabled={busy} maxLength={128}
          autoComplete="current-password" onChange={(event) => setPassword(event.target.value)} />
        <button className="cic-action-button" type="submit" disabled={busy || password.trim().length === 0}>
          {busy ? 'Authorizing…' : 'Authorize GM access'}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
    </div>}
  </div>;
}
