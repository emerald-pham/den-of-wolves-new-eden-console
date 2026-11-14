import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import SiteAccessGate from '../components/SiteAccessGate';
import type { SiteAccess } from '../lib/siteAccess';
import '../index.css';
import '../routes/arrival.css';

/** Loaded only while locked; the reload after the unlock drops these styles. */
export function mountCastingSiteGate(root: HTMLElement, access: SiteAccess, reload: () => void): void {
  const container = document.createElement('div');
  root.hidden = true;
  root.before(container);
  createRoot(container).render(
    <StrictMode>
      <SiteAccessGate access={{ ...access, unlocked: false }} onUnlock={reload} />
    </StrictMode>,
  );
}
