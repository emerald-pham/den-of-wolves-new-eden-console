import { useState } from 'react';
import { triggerDradisContact } from '@/lib/sessionService';
import { selectIsGm, useSessionStore } from '@/store/useSessionStore';

interface DradisEffectDefinition {
  readonly id: string;
  readonly label: string;
  readonly pendingLabel: string;
  /** Receives the expanded DRADIS perspective ship (#648). */
  readonly trigger: (viewerShipId?: string) => Promise<void>;
}

/** One registry feeds every expanded DRADIS surface. Add future effects here. */
const DRADIS_EFFECTS: readonly DradisEffectDefinition[] = [
  {
    id: 'unknown-contact',
    label: 'Trigger unknown contact',
    pendingLabel: 'Triggering contact…',
    trigger: triggerDradisContact,
  },
];

export default function DradisEffectControls({ expanded, viewerShipId }: {
  expanded: boolean;
  /** The DRADIS perspective ship; on a split fleet an effect reaches only its part (#648). */
  viewerShipId?: string | undefined;
}) {
  const isGm = useSessionStore(selectIsGm);
  const connection = useSessionStore((state) => state.connection);
  const phase = useSessionStore((state) => state.session?.phase);
  const [pendingEffect, setPendingEffect] = useState<string | null>(null);
  const gameplayFrozen = ['success', 'failure', 'debrief', 'closed'].includes(phase ?? '');

  if (!expanded || !isGm) return null;

  const run = async (effect: DradisEffectDefinition) => {
    if (connection !== 'live' || gameplayFrozen || pendingEffect !== null) return;
    setPendingEffect(effect.id);
    try {
      await effect.trigger(viewerShipId);
    } catch {
      // The session service publishes the actionable communications error.
    } finally {
      setPendingEffect(null);
    }
  };

  return (
    <section className="dradis-effect-controls" aria-label="GM DRADIS effects">
      <p className="dradis-effect-controls__title">GM DRADIS effects</p>
      {gameplayFrozen && (
        <p className="dradis-effect-controls__status" role="status">
          Endgame evaluation // gameplay effects frozen.
        </p>
      )}
      {DRADIS_EFFECTS.map((effect) => (
        <button
          className="cic-text-button dradis-effect-controls__trigger"
          type="button"
          key={effect.id}
          disabled={connection !== 'live' || gameplayFrozen || pendingEffect !== null}
          onClick={() => void run(effect)}
        >
          {pendingEffect === effect.id ? effect.pendingLabel : effect.label}
        </button>
      ))}
    </section>
  );
}
