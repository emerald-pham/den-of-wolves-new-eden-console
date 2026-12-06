import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ancientStationReactorViewRead,
  contributeAncientStationReactorAction,
  type AncientStationReactorView,
} from '@/lib/ancientStationReactorService';
import { commandOutcomeUnknown } from '@/lib/commandClient';
import { useCommandClient } from '@/lib/commandClientContext';
import { selectHasLiveServerSnapshot, useSessionStore } from '@/store/useSessionStore';

type LiberatedView = Exclude<AncientStationReactorView, Readonly<{ status: 'unavailable' }>>;

/**
 * The liberated Ancient Space Station, as its fleet group's ship crew sees it:
 * the committed charge against the printed 18 and this ship's own Reactor.
 * The server shows nothing to anyone else, so this renders nothing then.
 */
export default function AncientStationReactorPanel() {
  const sessionId = useSessionStore((state) => state.session?.id);
  const phase = useSessionStore((state) => state.session?.phase);
  const uid = useSessionStore((state) => state.me?.uid);
  // A reload renders the cached session first; read again once it is live.
  const live = useSessionStore(selectHasLiveServerSnapshot);
  const commands = useCommandClient();
  const [view, setView] = useState<LiberatedView | null>(null);
  const [pending, setPending] = useState(false);
  const [retryable, setRetryable] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const sequence = useRef(0);

  const refresh = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const outcome = await commands.read(ancientStationReactorViewRead());
      if (current !== sequence.current) return;
      setView(outcome.kind === 'reply' && outcome.reply.status !== 'unavailable' ? outcome.reply : null);
    } catch {
      if (current === sequence.current) setView(null);
    }
  }, [commands]);

  useEffect(() => {
    setStatus('');
    setError('');
    setRetryable(false);
    void refresh();
    return () => { sequence.current += 1; };
  }, [sessionId, uid, phase, live, refresh]);

  if (!view) return null;

  async function commit(shipId: string, expectedRevision: number): Promise<void> {
    setPending(true);
    setError('');
    setStatus('');
    try {
      const outcome = await commands.send(contributeAncientStationReactorAction(shipId, expectedRevision));
      if (outcome.kind === 'dropped') return;
      if (outcome.kind === 'error') {
        const unknown = commandOutcomeUnknown(outcome.error);
        setRetryable(unknown);
        setError(unknown
          ? 'The Reactor commitment may already be committed. Retry the same commitment to confirm it.'
          : outcome.error.message);
        return;
      }
      setRetryable(false);
      const result = outcome.reply;
      setStatus(result.activated
        ? `New Eden Station is active. Station charge ${result.chargeCapacity} of ${result.requiredCapacity}.`
        : `Reactor committed // Station charge ${result.chargeCapacity} of ${result.requiredCapacity}.`);
      await refresh();
    } finally {
      setPending(false);
    }
  }

  const canCommit = view.status === 'liberated' && view.shipAtStation && !view.shipCommitted && view.shipCapacity > 0;
  return <section className="console-workspace__section" aria-label="Ancient Space Station Reactor">
    <p className="console-workspace__eyebrow">Ancient Space Station // liberated</p>
    <h3>{view.status === 'active' ? 'New Eden Station' : 'Power the Station'}</h3>
    <p>Station charge {view.chargeCapacity} of {view.requiredCapacity}</p>
    {view.status === 'liberated' && <p>
      Cannibalising a ship gives the Station its Reactor charge. Once it holds {view.requiredCapacity} charge,
      the Station’s defences activate and it becomes New Eden Station.
    </p>}
    {view.status === 'liberated' && !view.shipAtStation &&
      <p>This ship must be at the Station to commit its Reactor.</p>}
    {view.shipCommitted && <p>This ship&apos;s Reactor is committed to the Station.</p>}
    {view.shipCommitted && <p>
      The ship was cannibalised for its Reactor and can no longer move, jump or use its consoles.
    </p>}
    {view.status === 'liberated' && view.shipAtStation && !view.shipCommitted && view.shipCapacity === 0 &&
      <p>This ship&apos;s Reactor has no charge to give.</p>}
    {(canCommit || retryable) && <div className="console-workspace__actions">
      <button className="cic-action-button" type="button" disabled={pending}
        onClick={() => void commit(view.shipId, view.revision)}>
        {pending ? 'Committing Reactor…' : retryable ? 'Retry the same Reactor commitment'
          : `Cannibalise this ship's Reactor (${view.shipCapacity} charge)`}
      </button>
    </div>}
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
  </section>;
}
