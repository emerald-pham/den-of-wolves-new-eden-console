import { useRef, useState } from 'react';
import { dismissUnrestAlert } from '@/lib/sessionService';
import { useSessionStore } from '@/store/useSessionStore';
import { useDialogFocus } from '@/hooks/useDialogFocus';

export default function UnrestAlert() {
  const session = useSessionStore((state) => state.session);
  const gmInstance = useSessionStore((state) => state.gmInstance);
  const [dismissing, setDismissing] = useState(false);
  const dialogRef = useRef<HTMLElement | null>(null);
  const alert = gmInstance
    ? Object.values(session?.unrestAlerts ?? {}).find((candidate) =>
        candidate.targetGmInstanceIds.includes(gmInstance.id))
    : undefined;

  // An alert arrives unasked: it opens with its title on screen and, closed, leaves the page where it was (#617).
  useDialogFocus({ open: alert !== undefined, dialogRef, dialogKey: alert?.shipId ?? null, keepPlace: true });

  if (!alert) return null;

  async function dismiss(): Promise<void> {
    if (!alert || dismissing) return;
    setDismissing(true);
    try {
      await dismissUnrestAlert(alert.shipId);
    } catch {
      // The shared communications notice explains the failure; keep this alert retryable.
    } finally {
      setDismissing(false);
    }
  }

  return (
    <div className="unrest-alert">
      <section
        ref={dialogRef}
        className="unrest-alert__panel"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="unrest-alert-title"
      >
        <p>Immediate command attention required</p>
        <h2 id="unrest-alert-title">Unrest threshold exceeded</h2>
        <p>
          {alert.shipName} has exceeded the maximum unrest dial rating of 7.
          Shipboard stability is no longer measurable.
        </p>
        <button type="button" disabled={dismissing} onClick={() => void dismiss()}>
          {dismissing ? 'Acknowledging' : 'Dismiss unrest alert'}
        </button>
      </section>
    </div>
  );
}
