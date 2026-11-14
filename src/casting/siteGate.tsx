import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import SiteAccessGate from '../components/SiteAccessGate';
import type { SiteAccess } from '../lib/siteAccess';
import '../index.css';
import '../routes/arrival.css';
import './siteGate.css';

/**
 * Loaded only while locked; the reload after the unlock drops these styles.
 * Returns a function that removes the gate and shows the casting root again.
 */
export function mountCastingSiteGate(root: HTMLElement, access: SiteAccess, onUnlock: () => void): () => void {
  const container = document.createElement('div');
  container.className = 'casting-site-gate';
  root.hidden = true;
  root.before(container);
  const gate = createRoot(container);
  gate.render(
    <StrictMode>
      <SiteAccessGate access={{ ...access, unlocked: false }} onUnlock={onUnlock} />
    </StrictMode>,
  );
  return () => {
    // Unmount after the gate's own submit handler has finished.
    queueMicrotask(() => {
      gate.unmount();
      container.remove();
    });
    root.hidden = false;
  };
}
