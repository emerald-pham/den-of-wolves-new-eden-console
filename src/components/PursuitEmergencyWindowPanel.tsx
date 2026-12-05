import { useState } from 'react';
import { advanceTurn } from '@/lib/sessionService';
import type { EmergencyJumpDestination, PursuitEmergencyWindowAuthority, ShipJumpStates } from '@/types/game';
import { FLEET_SHIP_NAMES, isFleetShipId } from '../../functions/src/shipConfetti';
import EmergencyDestinationList from './EmergencyDestinationList';
import { fleetGroupPartName } from '@/lib/fleetPartName';

interface Props {
  readonly active: boolean;
  readonly window?: PursuitEmergencyWindowAuthority | undefined;
  /** #665: each ship at pursuit 10 and the pursuit each emergency destination leaves it at. */
  readonly destinations?: Readonly<Record<string, readonly EmergencyJumpDestination[]>> | undefined;
  readonly shipFleetGroupIds?: Readonly<Record<string, string>> | undefined;
  /** #645: the ships in play, so each at-risk part is named by its ships. */
  readonly activeVesselIds?: readonly string[] | undefined;
  readonly shipJumpStates?: ShipJumpStates | undefined;
  /** #665 N5: ships with a crew member at an active console aboard, who can jump them. */
  readonly crewedShipIds?: readonly string[] | undefined;
}

interface DecisionAttempt {
  readonly requestId: string;
  readonly expectedTurn: number;
  readonly overridePhaseTimer: true;
  readonly pursuitEmergencyDecision: 'offer' | 'decline';
  readonly expectedPursuitNavigationRevision: number;
}

export default function PursuitEmergencyWindowPanel({
  active, window: decisionWindow, destinations, shipFleetGroupIds, activeVesselIds, shipJumpStates, crewedShipIds,
}: Props) {
  const [attempt, setAttempt] = useState<DecisionAttempt | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmDecline, setConfirmDecline] = useState(false);
  const [notice, setNotice] = useState('');

  if (!active || !decisionWindow) return null;
  const currentWindow = decisionWindow;

  async function decide(decision: 'offer' | 'decline'): Promise<void> {
    if (pending) return;
    const request = attempt?.pursuitEmergencyDecision === decision ? attempt : {
      requestId: globalThis.crypto.randomUUID(),
      expectedTurn: currentWindow.cycle,
      overridePhaseTimer: true as const,
      pursuitEmergencyDecision: decision,
      expectedPursuitNavigationRevision: currentWindow.navigationRevision,
    };
    setAttempt(request);
    setPending(true);
    setNotice('Submitting the facilitator decision…');
    try {
      await advanceTurn(request);
      setAttempt(null);
      setNotice(decision === 'offer'
        ? 'Emergency jump offered to the at-risk fleet groups.'
        : 'Pursuit-limit run ended by facilitator decision.');
      setConfirmDecline(false);
    } catch {
      setNotice('Decision status unconfirmed. Retry the exact same request.');
    } finally {
      setPending(false);
    }
  }

  // #645: each at-risk part by its ships, never by its internal group id.
  const groupNames = currentWindow.groupIds
    .map((id) => fleetGroupPartName(id, shipFleetGroupIds, activeVesselIds)).join(' // ');
  const retryAttempt = attempt !== null;
  // #665: every ship of a named group still at pursuit 10, in printed fleet order.
  const caughtShips = Object.keys(FLEET_SHIP_NAMES).filter((shipId) =>
    isFleetShipId(shipId) && (destinations?.[shipId]?.length ?? 0) > 0 &&
    currentWindow.groupIds.includes(shipFleetGroupIds?.[shipId] ?? ''));

  return (
    <section className="pursuit-emergency-window cic-frame" aria-label="Pursuit emergency decision">
      <h2>Pursuit reached 10 // Cycle {currentWindow.cycle}</h2>
      <p>At-risk groups // {groupNames}</p>
      {caughtShips.map((shipId) => {
        const name = isFleetShipId(shipId) ? FLEET_SHIP_NAMES[shipId] : shipId;
        const used = shipJumpStates?.[shipId]?.emergencyJumpUsed === true;
        return (
          <div className="pursuit-emergency-window__ship" key={shipId} role="group"
            aria-label={`${name} at pursuit 10`}>
            <h3>{name} // still at pursuit 10</h3>
            {used
              ? <p>Emergency jump already used this game.</p>
              : <>
                {crewedShipIds && !crewedShipIds.includes(shipId) && (
                  <p>No crew aboard // take its console or end the pursuit-limit run.</p>
                )}
                <EmergencyDestinationList label={`${name} emergency destinations`} destinations={destinations?.[shipId] ?? []} />
              </>}
          </div>
        );
      })}
      <p role="status">{notice || 'Waiting for facilitator decision.'}</p>
      {currentWindow.status === 'awaiting-gm-decision' && !retryAttempt && (
        <button type="button" disabled={pending} onClick={() => void decide('offer')}>
          Offer emergency jump
        </button>
      )}
      {retryAttempt && (
        <button type="button" disabled={pending} onClick={() => void decide(attempt.pursuitEmergencyDecision)}>
          {attempt.pursuitEmergencyDecision === 'offer'
            ? 'Retry exact emergency offer'
            : 'Retry exact pursuit-limit decision'}
        </button>
      )}
      {confirmDecline ? (
        <button type="button" disabled={pending} onClick={() => void decide('decline')}>
          Are you sure you want to end game?
        </button>
      ) : !retryAttempt && (
        <button type="button" disabled={pending} onClick={() => setConfirmDecline(true)}>
          End pursuit-limit run
        </button>
      )}
    </section>
  );
}
