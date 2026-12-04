import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { loginGmAccess } from '@/lib/sessionService';
import { normalizeCommandError } from '@/lib/commandErrors';
import { selectGmAccessAuthenticated, useSessionStore } from '@/store/useSessionStore';

const LocalGmAccess = import.meta.env.DEV && import.meta.env.VITE_LOCAL_GM_ACCESS === '1'
  ? lazy(() => import('./LocalGmAccess')) : null;

/**
 * GM access sign-in on the held cycle briefing. The hold covers Settings, so a facilitator
 * whose GM access lapsed, or who joined before signing in, signs in here; the clear control
 * then appears in place of this notice.
 */
export default function CycleBriefingGmAccess({stationHeld = false}: {readonly stationHeld?: boolean}) {
  const authorized = useSessionStore(selectGmAccessAuthenticated);
  const [open, setOpen] = useState(false);
  // The field is uncontrolled so the typed password never reaches its markup `value` attribute,
  // and it is cleared after any answer, a refusal included (#666 N8).
  const passwordField = useRef<HTMLInputElement>(null);
  const [hasPassword, setHasPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const panelId = useId();
  const inputId = useId();
  const stationLine = useRef<HTMLParagraphElement>(null);
  const showStationLine = authorized && stationHeld;
  // The line replaces the form the reader was in: keep focus on the hold, not the page body.
  useEffect(() => {
    const active = document.activeElement;
    if (showStationLine && (!active || active === document.body)) stationLine.current?.focus();
  }, [showStationLine]);
  function clearPassword(): void {
    if (passwordField.current) passwordField.current.value = '';
    setHasPassword(false);
  }
  async function signIn(): Promise<void> {
    const password = passwordField.current?.value ?? '';
    if (busy || password.trim().length === 0) return;
    setBusy(true);
    setError('');
    try {
      await loginGmAccess(password);
    } catch (cause) {
      setError(normalizeCommandError(cause).message);
    } finally {
      clearPassword();
      setBusy(false);
    }
  }
  // A device seated or cast at a core station plays it, so GM access never gives it the clear
  // control (#666 N10): say so instead of leaving the sign-in looking as if nothing happened.
  if (showStationLine) return <div className="turn-interstitial-gm-access">
    <p ref={stationLine} tabIndex={-1} role="status">
      GM access authorized. This device holds a station, so it cannot clear the briefing: clear it from a facilitator device.
    </p>
  </div>;
  return <div className="turn-interstitial-gm-access">
    <button type="button" className="cic-text-button" aria-expanded={open} aria-controls={panelId}
      onClick={() => setOpen((value) => !value)}>
      Facilitator GM access
    </button>
    {open && <div id={panelId}>
      {LocalGmAccess && <Suspense fallback={null}><LocalGmAccess /></Suspense>}
      <form onSubmit={(event) => { event.preventDefault(); void signIn(); }}>
        <label htmlFor={inputId}>GM access password</label>
        <input ref={passwordField} id={inputId} type="password" disabled={busy} maxLength={128}
          autoComplete="current-password" onChange={(event) => setHasPassword(event.target.value.trim().length > 0)} />
        <button className="cic-action-button" type="submit" disabled={busy || !hasPassword}>
          {busy ? 'Authorizing…' : 'Authorize GM access'}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
    </div>}
  </div>;
}
