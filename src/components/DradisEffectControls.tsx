import { useState } from 'react';
import { SHIPS } from '@/data/ships';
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
/**
 * While the fleet is split, the ships of the part holding the DRADIS perspective
 * ship, which is the part a contact reaches (#655). Undefined for one fleet.
 */
export function dradisContactPartShipNames(
  shipFleetGroupIds: Readonly<Record<string, string>> | undefined,
  activeVesselIds: readonly string[] | undefined,
  viewerShipId: string | undefined,
): readonly string[] | undefined {
  if (!shipFleetGroupIds) return undefined;
  const inPlay = Object.entries(shipFleetGroupIds)
    .filter(([shipId]) => !activeVesselIds || activeVesselIds.includes(shipId));
  if (new Set(inPlay.map(([, groupId]) => groupId)).size < 2) return undefined;
  const groupId = viewerShipId ? shipFleetGroupIds[viewerShipId] : undefined;
  if (!groupId) return [];
  return SHIPS.filter((ship) => inPlay.some(([shipId, group]) => shipId === ship.id && group === groupId))
    .map((ship) => ship.name);
}

function shipList(names: readonly string[]): string {
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`;
}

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
  const shipFleetGroupIds = useSessionStore((state) => state.session?.shipFleetGroupIds);
  const activeVesselIds = useSessionStore((state) => state.session?.activeVesselIds);
  const partShipNames = dradisContactPartShipNames(shipFleetGroupIds, activeVesselIds, viewerShipId);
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
      {partShipNames && (
        <p className="dradis-effect-controls__status" role="status">
          {partShipNames.length > 0
            ? `Fleet split // a contact reaches only the part of the fleet with the ${shipList(partShipNames)}.`
            : 'Fleet split // choose a DRADIS perspective ship in the part of the fleet the contact should reach.'}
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
