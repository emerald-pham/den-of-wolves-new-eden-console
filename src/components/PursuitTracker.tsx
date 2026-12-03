import {
  MAX_PURSUIT,
  authoritativePursuitValue,
  pursuitDistanceForCoordinate,
  pursuitStatusForScore,
} from '@/data/pursuit';
import LiveChangeRegion from './LiveChangeRegion';

interface PursuitTrackerProps {
  readonly currentTurn: number;
  readonly shipId: string;
  readonly shipName: string;
  readonly shipCoordinate: string;
  readonly pursuitDistance?: number;
  readonly pursuitValue?: number;
  readonly redAlertActive?: boolean;
  /**
   * #655: the pursuit emergency window at 10. While it awaits the facilitator they
   * decide whether to offer an emergency jump; once offered, the crew decides
   * whether to take it (Facilitator's Guide, "Jump failures — Emergency jump").
   */
  readonly emergencyWindowStatus?: 'awaiting-gm-decision' | 'offered' | undefined;
}

const TRACK_SEGMENTS = Array.from({ length: MAX_PURSUIT }, (_, index) => index);

type PursuitThreatLevel = 'tracked' | 'closing' | 'critical' | 'terminal';

function pursuitThreatLevelForScore(score: number): PursuitThreatLevel {
  if (score >= MAX_PURSUIT) return 'terminal';
  if (score >= 8) return 'critical';
  if (score >= 7) return 'closing';
  return 'tracked';
}

export default function PursuitTracker({
  currentTurn,
  shipId,
  shipName,
  shipCoordinate,
  pursuitDistance = 0,
  pursuitValue,
  redAlertActive = false,
  emergencyWindowStatus,
}: PursuitTrackerProps) {
  const coordinate = shipCoordinate || '0000';
  const entitledDistance = pursuitDistanceForCoordinate(coordinate, pursuitDistance);
  const authoritativeValue = authoritativePursuitValue(pursuitValue);
  const hasAuthoritativeValue = authoritativeValue !== undefined;
  const pursuitScore = authoritativeValue ?? 0;
  const status = pursuitStatusForScore(pursuitScore);
  const threatLevel = hasAuthoritativeValue ? pursuitThreatLevelForScore(pursuitScore) : 'tracked';
  // Player's Guide, "Pursuit Track": +2 each cycle, -1 for each system of distance
  // from the start, recalculated after each jump. With no progress it gains 2 a cycle.
  const failureCountdown = Math.max(0, Math.ceil((MAX_PURSUIT - pursuitScore) / 2));
  const failureCountdownLabel = `${failureCountdown} cycle${failureCountdown === 1 ? '' : 's'}`;
  const emergencyWindow = hasAuthoritativeValue && pursuitScore >= MAX_PURSUIT ? emergencyWindowStatus : undefined;
  const decisionPending = emergencyWindow === 'awaiting-gm-decision';
  const jumpOffered = emergencyWindow === 'offered';
  const mapDepth = entitledDistance === 0 ? 'Start system' : `-${entitledDistance} pursuit distance`;
  const statusLabel = !hasAuthoritativeValue
    ? currentTurn < 1 ? 'STANDBY // CYCLE 0' : 'AWAITING CIC HANDSHAKE'
    : decisionPending
    ? 'DECISION PENDING // EMERGENCY JUMP'
    : jumpOffered
    ? 'EMERGENCY JUMP OFFERED'
    : status === 'surrounded'
    ? 'SURROUNDED // GAME OVER'
    : status === 'critical'
      ? 'CRITICAL // WOLF FORCES CLOSING'
      : currentTurn < 1
        ? 'STANDBY // CYCLE 0'
        : `TRACKED // ${pursuitScore} OF ${MAX_PURSUIT}`;

  return (
    <section
      className="pursuit-tracker cic-frame"
      aria-label="Pursuit tracker"
      data-ship-id={shipId}
      data-status={status}
      data-threat-level={threatLevel}
      data-red-alert={redAlertActive}
    >
      <header className="pursuit-tracker__header">
        <p className="pursuit-tracker__eyebrow">
          PURSUIT // GROUP-LOCAL{redAlertActive ? ' // RED ALERT ACTIVE' : ''}
        </p>
        <h2>Pursuit</h2>
      </header>

      <p className="pursuit-tracker__countdown" aria-live="polite">
        <span>WOLF PURSUIT TRACK // </span>
        <strong data-pending={!hasAuthoritativeValue || emergencyWindow !== undefined}
          data-awaiting-cic={currentTurn > 0 && !hasAuthoritativeValue}>
          {!hasAuthoritativeValue
            ? 'Awaiting CIC handshake'
            : decisionPending
              ? 'Facilitator deciding'
              : jumpOffered
                ? 'Emergency jump offered'
                : <>{failureCountdown} <small>{failureCountdown === 1 ? 'cycle' : 'cycles'}</small></>}
        </strong>
      </p>
      {jumpOffered && (
        <p className="pursuit-tracker__basis">
          Take it from a Jump Drive console. If pursuit is still 10 when no ship can make one, the game ends.
        </p>
      )}
      {hasAuthoritativeValue && emergencyWindow === undefined && pursuitScore < MAX_PURSUIT && (
        <p className="pursuit-tracker__basis">
          Rises 2 each cycle and drops 1 for each system between your furthest ship and the start system.
          {' '}Without jump progress it reaches 10 in {failureCountdownLabel}.
        </p>
      )}

      <div className="pursuit-tracker__readout">
        <p className="pursuit-tracker__metric">
          <span>Current track // </span>
          <strong>{hasAuthoritativeValue ? pursuitScore : '—'} / {MAX_PURSUIT}</strong>
        </p>
        <p className="pursuit-tracker__metric pursuit-tracker__metric--map">
          <span>Distance from Home Systems // </span>
          <strong>{mapDepth}</strong>
        </p>
      </div>

      <ol
        className="pursuit-tracker__scale"
        aria-label={`${shipName} pursuit countdown`}
        aria-valuemin={0}
        aria-valuemax={MAX_PURSUIT}
        aria-valuenow={pursuitScore}
        aria-valuetext={!hasAuthoritativeValue
          ? 'Awaiting CIC handshake'
          : decisionPending
            ? `${pursuitScore} of ${MAX_PURSUIT}; the facilitator is deciding whether to offer an emergency jump`
            : jumpOffered
              ? `${pursuitScore} of ${MAX_PURSUIT}; the facilitator offered an emergency jump; ` +
                'take it from a Jump Drive console'
              : `${pursuitScore} of ${MAX_PURSUIT}; reaches ${MAX_PURSUIT} in ${failureCountdownLabel} without jump progress`}
        role="progressbar"
      >
        {TRACK_SEGMENTS.map((segment) => (
          <li key={segment} data-active={segment < pursuitScore} aria-hidden="true" />
        ))}
      </ol>

      <LiveChangeRegion
        as="p"
        className={`pursuit-tracker__status pursuit-tracker__status--${status}`}
        changeKey={`${shipId}:${statusLabel}:${coordinate}:${entitledDistance}:${hasAuthoritativeValue ? pursuitScore : 'pending'}:${threatLevel}`}
        message={statusLabel}
        role={null}
      />
    </section>
  );
}
