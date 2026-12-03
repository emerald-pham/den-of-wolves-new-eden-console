import {
  MAX_PURSUIT,
  authoritativePursuitValue,
  pursuitDistanceForCoordinate,
  pursuitStatusForScore,
} from '@/data/pursuit';
import LiveChangeRegion from './LiveChangeRegion';
import type { PursuitGroupChange } from '@/types/game';

interface PursuitTrackerProps {
  readonly currentTurn: number;
  readonly shipId: string;
  readonly shipName: string;
  readonly shipCoordinate: string;
  readonly pursuitDistance?: number;
  readonly pursuitValue?: number;
  /** Table parity C1: the reader's own part's last recalculation. */
  readonly pursuitChange?: PursuitGroupChange;
  readonly redAlertActive?: boolean;
}

const CHANGE_CAUSES: Record<PursuitGroupChange['cause'], string> = {
  cycle: 'cycle start',
  jump: 'ship movement',
  split: 'fleet split',
};

function systems(count: number): string {
  return `${count} ${count === 1 ? 'system' : 'systems'}`;
}

/**
 * Table parity C1 (Player's Guide, Pursuit Track): +2 at each cycle start, and the change in the part's
 * distance from 0000, as the assistant facilitator would read the track's arithmetic out.
 */
export function pursuitChangeReceipt(change: PursuitGroupChange): string {
  const parts = [`Last change // ${CHANGE_CAUSES[change.cause]}: ${change.scoreBefore} → ${change.scoreAfter}.`];
  if (change.hold === 'ion-nebula') parts.push('No rise: your whole part of the fleet is in the Ion Nebula.');
  if (change.hold === 'no-ship-in-play') parts.push('No change: no ship of your part of the fleet is still in play.');
  if (change.cycleRise === 2) parts.push('+2 for the new cycle.');
  const gained = change.distanceAfter - change.distanceBefore;
  if (gained > 0 && change.levelFivePlanet) {
    parts.push(`Your part of the fleet now counts ${systems(change.distanceAfter)} from 0000, up from ` +
      `${change.distanceBefore}, but a jump into the Level 5 Planet never lowers the track.`);
  } else if (gained > 0) {
    parts.push(`−${gained}: your part of the fleet now counts ${systems(change.distanceAfter)} from 0000, ` +
      `up from ${change.distanceBefore}.`);
  } else if (gained < 0) {
    parts.push(`+${-gained}: your part of the fleet now counts ${systems(change.distanceAfter)} from 0000, ` +
      `down from ${change.distanceBefore}${change.shipLeftPlay
        ? ', because a ship that counted toward it has left play.' : '.'}`);
  }
  const counted = change.levelFivePlanet ? 0 : -gained;
  const unclamped = change.scoreBefore + (change.hold ? 0 : change.cycleRise + counted);
  if (!change.hold && unclamped !== change.scoreAfter) {
    parts.push(`The track stops at ${change.scoreAfter}.`);
  }
  return parts.join(' ');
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
  pursuitChange,
  redAlertActive = false,
}: PursuitTrackerProps) {
  const coordinate = shipCoordinate || '0000';
  const entitledDistance = pursuitDistanceForCoordinate(coordinate, pursuitDistance);
  const authoritativeValue = authoritativePursuitValue(pursuitValue);
  const hasAuthoritativeValue = authoritativeValue !== undefined;
  const pursuitScore = authoritativeValue ?? 0;
  const status = pursuitStatusForScore(pursuitScore);
  const threatLevel = hasAuthoritativeValue ? pursuitThreatLevelForScore(pursuitScore) : 'tracked';
  const failureCountdown = MAX_PURSUIT - pursuitScore;
  const failureCountdownLabel = `${failureCountdown} cycle${failureCountdown === 1 ? '' : 's'}`;
  const mapDepth = entitledDistance === 0 ? 'Start system' : `-${entitledDistance} pursuit distance`;
  const statusLabel = !hasAuthoritativeValue
    ? currentTurn < 1 ? 'STANDBY // CYCLE 0' : 'AWAITING CIC HANDSHAKE'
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
        <strong data-pending={!hasAuthoritativeValue} data-awaiting-cic={currentTurn > 0 && !hasAuthoritativeValue}>
          {hasAuthoritativeValue
            ? <>{failureCountdown} <small>{failureCountdown === 1 ? 'cycle' : 'cycles'}</small></>
            : 'Awaiting CIC handshake'}
        </strong>
      </p>

      <div className="pursuit-tracker__readout">
        <p className="pursuit-tracker__metric">
          <span>Current track // </span>
          <strong>{hasAuthoritativeValue ? pursuitScore : '—'} / {MAX_PURSUIT}</strong>
        </p>
        <p className="pursuit-tracker__metric pursuit-tracker__metric--map">
          <span>Distance from Home Systems // </span>
          <strong>{mapDepth}</strong>
        </p>
        {hasAuthoritativeValue && pursuitChange && pursuitChange.scoreAfter === pursuitScore && (
          <p className="pursuit-tracker__receipt" role="note" aria-label="Last pursuit change">
            {pursuitChangeReceipt(pursuitChange)}
          </p>
        )}
      </div>

      <ol
        className="pursuit-tracker__scale"
        aria-label={`${shipName} pursuit countdown`}
        aria-valuemin={0}
        aria-valuemax={MAX_PURSUIT}
        aria-valuenow={pursuitScore}
        aria-valuetext={hasAuthoritativeValue
          ? `${pursuitScore} of ${MAX_PURSUIT}; ${failureCountdownLabel} to failure`
          : 'Awaiting CIC handshake'}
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
