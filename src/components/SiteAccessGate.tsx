import { useState, type FormEvent, type ReactNode } from 'react';
import { currentSiteAccess, unlockSite, type SiteAccess } from '@/lib/siteAccess';
import './SiteAccessGate.css';

export interface SiteAccessGateProps {
  readonly children?: ReactNode;
  /** The page's site access; read from this browser once when omitted. */
  readonly access?: SiteAccess & { readonly unlocked: boolean };
  readonly onUnlock?: () => void;
}

/**
 * The entry screen every page shows until this browser has a site unlock.
 * Deliberately superficial compliance, not a security boundary: see
 * src/lib/siteAccess.ts. Nothing behind it mounts while locked, so a deep link
 * keeps its hash and continues to that route once the gate opens.
 */
export default function SiteAccessGate({ children, access: providedAccess, onUnlock }: SiteAccessGateProps) {
  const [access] = useState(() => providedAccess ?? currentSiteAccess());
  const [unlocked, setUnlocked] = useState(access.unlocked);
  const [password, setPassword] = useState('');
  // Counts misses; each one remounts the message so every miss is announced.
  const [misses, setMisses] = useState(0);
  const incorrect = misses > 0;

  if (unlocked) return <>{children}</>;

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!unlockSite(password, access)) {
      setMisses((count) => count + 1);
      return;
    }
    setUnlocked(true);
    onUnlock?.();
  }

  return (
    <main className="landing site-access">
      <h1 className="landing__title">
        <span className="landing__title-line">Den of Wolves: New Eden</span>
        <span className="landing__title-sub">Unofficial Companion Console</span>
      </h1>
      <form className="landing__actions site-access__form cic-frame" onSubmit={onSubmit} noValidate>
        <label className="landing__label" htmlFor="site-password">Site password</label>
        <input
          id="site-password"
          className="landing__code site-access__field"
          type="password"
          autoComplete="current-password"
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby={incorrect ? 'site-access-error site-access-help' : 'site-access-help'}
          aria-invalid={incorrect}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {incorrect && (
          <p key={misses} id="site-access-error" className="landing__error site-access__error" role="alert">
            Incorrect site password
          </p>
        )}
        <button type="submit" className="landing__button">Unlock</button>
        <p id="site-access-help" className="site-access__help">Ask your GM for the site password.</p>
      </form>
    </main>
  );
}
