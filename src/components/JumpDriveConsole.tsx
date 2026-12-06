import './DecisionGuidance.css';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useSessionServerClock } from '@/lib/useServerClock';
import { phaseWindowClosedNotice, usePhaseWindowClosed } from '@/lib/phaseWindow';
import { useSessionStore } from '@/store/useSessionStore';
import {
  createJumpShipAttempt,
  isJumpShipOutcomeUncertain,
  jumpShip,
  type JumpShipAttempt,
  type JumpShipReply,
} from '@/lib/sessionService';
import {
  adjustCoordinateDigit,
  coordinateDigits,
  formatJumpLockout,
} from '@/lib/jumpDrive';
import { useConsoleAccess } from '@/lib/consoleAccess';
import { DemoJumpUnavailableToast } from './DemoJumpUnavailableToast';
import EmergencyDestinationList from './EmergencyDestinationList';
import type { EmergencyJumpDestination } from '@/types/game';
import { awayFromConsoleShip, useVisitedShipAboard } from '@/lib/aboardShip';

interface Props {
  readonly shipId: string;
  readonly shipName: string;
  readonly currentCoordinate: string;
  readonly fuel: number;
  readonly jumpCosts: readonly number[];
  readonly charged: boolean;
  readonly damaged: boolean;
  readonly upgraded: boolean;
  readonly consoleLocked?: boolean | undefined;
  readonly integrityLockedUntil?: string | undefined;
  readonly emergencyJumpUsed?: boolean | undefined;
  readonly lastFailureRequestId?: string | undefined;
  readonly pursuitValue?: number | undefined;
  readonly pursuitEmergencyWindowStatus?: 'awaiting-gm-decision' | 'offered' | undefined;
  /**
   * #665: while this ship is at pursuit 10, each reachable system and the pursuit an
   * emergency jump there would leave it at. Present after another ship of its part jumped
   * and lowered the part's pursuit, because this ship is still in the caught system.
   */
  readonly emergencyDestinations?: readonly EmergencyJumpDestination[] | undefined;
  /** #665 N7: the list is the crew's own, so unexplored systems show the usual reduction. */
  readonly emergencyDestinationsFromCrewChart?: boolean;
  readonly presentationOnly?: boolean | undefined;
  readonly demoMode?: boolean | undefined;
}

const DIGITS = [0, 1, 2, 3] as const;

function replyNotice(reply: JumpShipReply, blind: boolean): string {
  if (reply.status === 'jumped') {
    return `${blind ? 'BLIND JUMP COMPLETE' : 'JUMP COMPLETE'} // ${reply.origin} → ${reply.destination} // ${reply.length?.toUpperCase() ?? 'FTL'} // ${reply.fuelCost ?? 0} FUEL BURNED${reply.ramScoopOreGain ? ` // RAM SCOOP +${reply.ramScoopOreGain} ORE` : ''}`;
  }
  if (reply.status === 'integrity-lockout') {
    return 'COORDINATE REJECTED // DRIVE INTEGRITY LOCKED FOR ONE HOUR';
  }
  if (reply.status === 'integrity-locked') {
    return 'JUMP DRIVE INTEGRITY LOCKED // WAIT FOR REESTABLISHMENT';
  }
  if (reply.status === 'fuel-shortage') {
    return `JUMP FAILED // STATIONARY // ${reply.availableFuel ?? 0} FUEL AVAILABLE; ${reply.requiredFuel ?? 0} REQUIRED`;
  }
  if (reply.status === 'not-charged') {
    return 'JUMP DENIED // CHARGE THE JUMP DRIVE DURING THIS CYCLE';
  }
  if (reply.status === 'drive-failure') {
    return 'JUMP FAILED // SHIP REMAINS IN PLACE // FACILITATOR ADJUDICATION AVAILABLE';
  }
  if (reply.status === 'stale') {
    return 'JUMP NOT COMMITTED // LIVE SHIP STATE CHANGED; RECONNECT BEFORE A NEW ATTEMPT';
  }
  return 'JUMP ABORTED // DRIVE INTEGRITY FAILURE';
}

/**
 * #645 review N1: a taxi passenger's console ship is in another part of the fleet. Its coordinate, charge and
 * fuel are not in their session, and the server refuses its jump, so the card offers no jump from a default
 * coordinate: it says the controls are unavailable where they stand and what brings them back.
 */
export default function JumpDriveConsole(props: Props) {
  const visited = useVisitedShipAboard(props.shipId);
  if (!visited) return <JumpDriveControls {...props} />;
  return (
    <section className="jump-drive" aria-label={`${props.shipName} Jump Drive control`}>
      <header className="jump-drive__header">
        <div>
          <p className="jump-drive__eyebrow">FTL navigation // coordinate lock</p>
          <h4>Jump Drive control</h4>
        </div>
        <strong className="jump-drive__mode">UNAVAILABLE</strong>
      </header>
      <p className="jump-drive__notice jump-drive__away">Jump controls unavailable {awayFromConsoleShip(visited, props.shipName)}</p>
    </section>
  );
}

function JumpDriveControls({
  shipId,
  shipName,
  currentCoordinate,
  fuel,
  jumpCosts,
  charged,
  damaged,
  upgraded,
  consoleLocked = false,
  integrityLockedUntil,
  emergencyJumpUsed = false,
  lastFailureRequestId,
  pursuitValue,
  pursuitEmergencyWindowStatus,
  emergencyDestinations,
  emergencyDestinationsFromCrewChart = false,
  presentationOnly = false,
  demoMode = false,
}: Props) {
  const id = useId();
  const access = useConsoleAccess();
  const [destination, setDestination] = useState(() => coordinateDigits(currentCoordinate).join(''));
  const [blindMode, setBlindMode] = useState(false);
  const [scrambledDigits, setScrambledDigits] = useState('0000');
  const [reducedMotion, setReducedMotion] = useState(() => typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [locked, setLocked] = useState(false);
  const [power, setPower] = useState(0);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [localLockoutUntil, setLocalLockoutUntil] = useState<string | undefined>();
  const [attempt, setAttempt] = useState<JumpShipAttempt | null>(null);
  const attemptRef = useRef<JumpShipAttempt | null>(null);
  const launchRef = useRef<HTMLButtonElement>(null);
  const emergencyLaunchRef = useRef<HTMLButtonElement>(null);
  const coordinateLockRef = useRef<HTMLButtonElement>(null);
  const recoveryFocusRef = useRef<{ source: HTMLButtonElement; emergency: boolean } | null>(null);
  // The same server-time floor as the attack deadline (617-A1); the server still owns the lockout.
  const serverNow = useSessionServerClock();
  const [clock, setClock] = useState(serverNow);

  function updateAttempt(value: JumpShipAttempt | null): void {
    attemptRef.current = value;
    setAttempt(value);
  }

  const effectiveLockout = integrityLockedUntil ?? localLockoutUntil;
  const lockoutActive = Boolean(
    effectiveLockout && Date.parse(effectiveLockout) > clock,
  );
  const lockoutReadout = useMemo(
    () => effectiveLockout ? formatJumpLockout(effectiveLockout, clock) : '',
    [clock, effectiveLockout],
  );

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updatePreference = () => setReducedMotion(preference.matches);
    preference.addEventListener('change', updatePreference);
    return () => preference.removeEventListener('change', updatePreference);
  }, []);

  useEffect(() => {
    if (attemptRef.current?.shipId === shipId) return;
    attemptRef.current = null;
    setDestination(coordinateDigits(currentCoordinate).join(''));
    setBlindMode(false);
    setLocked(false);
    setPower(0);
    setAttempt(null);
  }, [currentCoordinate, shipId]);

  useEffect(() => {
    setLocalLockoutUntil(undefined);
  }, [integrityLockedUntil]);

  useEffect(() => {
    if (!lockoutActive || !effectiveLockout) return;
    const timer = window.setTimeout(() => setClock(serverNow()), 1_000);
    return () => window.clearTimeout(timer);
  }, [effectiveLockout, lockoutActive, clock, serverNow]);

  const scrambleActive = pending && blindMode && attempt?.blind === true && !reducedMotion;
  useEffect(() => {
    if (!scrambleActive) return;
    let cancelled = false;
    const timers: number[] = [];
    const scheduleBeat = () => {
      for (const index of DIGITS) {
        // These random delays and numerals are display-only; the callable owns
        // the destination draw and receives no value from this animation.
        const staggerMs = index * 75 + Math.floor(Math.random() * 50);
        timers.push(window.setTimeout(() => {
          if (cancelled) return;
          const digit = Math.floor(Math.random() * 10).toString();
          setScrambledDigits((current) => `${current.slice(0, index)}${digit}${current.slice(index + 1)}`);
        }, staggerMs));
      }
      timers.push(window.setTimeout(scheduleBeat, 500));
    };
    scheduleBeat();
    return () => {
      cancelled = true;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [attempt?.blind, attempt?.requestId, blindMode, pending, reducedMotion, scrambleActive]);

  const blocked = !presentationOnly && (!access.writable || consoleLocked);
  // #617 rounds 4 and 5: a player's ordinary jump, and a player's failure-based emergency jump,
  // close with the Coordination window on the server clock (#679), though the airspace stays lifted
  // until the cycle advances. The facilitator's jump, the facilitator-offered pursuit emergency jump
  // and an exact retry of an earlier attempt keep their timing. Cycle 0 has no window to close.
  const session = useSessionStore((state) => state.session);
  const me = useSessionStore((state) => state.me);
  const coordinationClosed = usePhaseWindowClosed(session?.turnPhase, 'open',
    !presentationOnly && Boolean(session) && me?.role !== 'gm' && session?.currentTurn !== 0);
  const ordinaryClosed = coordinationClosed && attempt === null;
  const exactEmergencyRetry = attempt?.emergency === true;
  // #665: this ship's own pursuit decides. Its server-owned destination list is present
  // only while it is still at 10, even after another ship of its part jumped.
  const shipAtPursuitLimit = (pursuitValue !== undefined && pursuitValue >= 10) ||
    (emergencyDestinations?.length ?? 0) > 0;
  const pursuitEmergencyOffered = shipAtPursuitLimit && pursuitEmergencyWindowStatus === 'offered';
  const lockedDestinationPursuit = locked && !blindMode
    ? emergencyDestinations?.find(({ coordinate }) => coordinate === destination)?.pursuitValue : undefined;
  const showEmergencyDestinations = !blindMode && !emergencyJumpUsed && pursuitEmergencyWindowStatus !== undefined &&
    (emergencyDestinations?.length ?? 0) > 0;
  const emergencyAvailable = !blindMode && (exactEmergencyRetry || (!emergencyJumpUsed &&
    (pursuitEmergencyOffered || Boolean(lastFailureRequestId))));
  const emergencyRefusedAsUsed = emergencyJumpUsed && !exactEmergencyRetry &&
    (pursuitEmergencyOffered || pursuitEmergencyWindowStatus === 'awaiting-gm-decision' || Boolean(lastFailureRequestId));
  // #659 N3: while the offer stands the server refuses a new ordinary or blind jump.
  // An uncertain earlier request may still be confirmed with the same request id.
  const ordinaryRefusedByOffer = pursuitEmergencyOffered && attempt === null;
  const emergencyClosed = coordinationClosed && !pursuitEmergencyOffered && !exactEmergencyRetry;
  // #617 round 6: the shared notice shows only while a new jump is closed; beside the offered pursuit
  // emergency jump or a pending retry, the jumps left open, it would name the wrong jump.
  const windowClosedNoticeShown = ordinaryClosed && !ordinaryRefusedByOffer;
  // #617 round 7: a window-closed emergency jump always says why beside itself, in its own words.
  const emergencyClosedNoticeShown = emergencyClosed && emergencyAvailable && !blindMode;
  const emergencyCause = exactEmergencyRetry ? '' : pursuitEmergencyOffered
    ? ' The facilitator offered it because the pursuit track reached 10.'
    : lastFailureRequestId ? ' It is open because this ship\u2019s last jump failed.' : '';
  const disabled = blocked || pending || (lockoutActive && !attempt);
  const editingDisabled = presentationOnly ? pending : blocked || pending || attempt !== null ||
    (lockoutActive && !emergencyAvailable);
  const powerDisabled = presentationOnly || disabled || attempt !== null || !locked || !charged;
  useLayoutEffect(() => {
    if (pending || !recoveryFocusRef.current) return;
    const recovery = recoveryFocusRef.current;
    recoveryFocusRef.current = null;
    if (presentationOnly || blocked) return;
    const focused = document.activeElement;
    if (focused && focused !== document.body && focused !== document.documentElement && focused !== recovery.source) return;
    // Native browsers blur the disabled submit button during an async request.
    // Restore its enabled retry, or the coordinate lock after a blind denial,
    // without taking focus away from another control the user chose.
    const launch = recovery.emergency && emergencyAvailable ? emergencyLaunchRef.current : launchRef.current;
    const target = launch && !launch.disabled ? launch : coordinateLockRef.current;
    if (target && !target.disabled) target.focus();
  }, [pending, attempt, locked, blocked, presentationOnly, emergencyAvailable]);
  const [printedShort = 0, printedMedium = 0, printedLong = 0] = jumpCosts;
  const upgradeReduction = upgraded ? 1 : 0;
  const short = Math.max(0, printedShort - upgradeReduction);
  const medium = Math.max(0, printedMedium - upgradeReduction);
  const long = Math.max(0, printedLong - upgradeReduction);

  function adjustDigit(index: number, delta: -1 | 1): void {
    if (editingDisabled || locked) return;
    setDestination((value) => adjustCoordinateDigit(value, index, delta));
    setNotice('');
  }

  async function submitJump(emergency = false): Promise<void> {
    if (presentationOnly || blocked || pending || !locked ||
        (emergency ? !emergencyAvailable || blindMode || emergencyClosed
          : disabled || ordinaryRefusedByOffer || ordinaryClosed || (!attempt && (power < 100 || !charged)))) return;
    let request = attempt;
    if (!request) {
      try {
        request = createJumpShipAttempt(shipId, blindMode && !emergency ? undefined : destination, emergency
          ? { emergency: true, ...(lastFailureRequestId ? { failureRequestId: lastFailureRequestId } : {}) }
          : blindMode ? { blind: true } : {});
        updateAttempt(request);
      } catch {
        setNotice('JUMP REQUEST REJECTED // RECONNECT TO THE LIVE SHIP STATE');
        return;
      }
    }
    const source = emergency ? emergencyLaunchRef.current : launchRef.current;
    if (source && document.activeElement === source) recoveryFocusRef.current = { source, emergency };
    setPending(true);
    setNotice('JUMP DRIVE // COMMITTING DESTINATION LOCK');
    try {
      const reply = await jumpShip(request);
      updateAttempt(null);
      setNotice(replyNotice(reply, request.blind === true));
      if (request.blind === true) {
        setPower(0);
        if (typeof reply.destination === 'string') {
          setDestination(reply.destination);
          setBlindMode(false);
          setLocked(true);
        } else {
          setLocked(false);
        }
      }
      if (reply.status === 'integrity-lockout' || reply.status === 'integrity-locked') {
        setLocalLockoutUntil(reply.integrityLockedUntil);
        setPower(0);
      }
      if (reply.status === 'jumped') setPower(0);
    } catch (cause) {
      if (isJumpShipOutcomeUncertain(cause)) {
        setNotice('JUMP STATUS UNCONFIRMED // RETRY TO CHECK THE SAME REQUEST');
      } else {
        updateAttempt(null);
        if (request.blind === true) {
          setPower(0);
          setLocked(false);
        }
        setNotice('JUMP REQUEST REJECTED // AUTHORITY OR DRIVE CONDITIONS CHANGED');
      }
    } finally {
      setPending(false);
    }
  }

  if (demoMode) {
    return (
      <section className="jump-drive" aria-label={`${shipName} Jump Drive control`} data-mode="demo">
        <header className="jump-drive__header">
          <div>
            <p className="jump-drive__eyebrow">FTL navigation // Cycle One demo</p>
            <h4>Jump Drive control</h4>
          </div>
          <strong className="jump-drive__mode">DEMO MODE</strong>
        </header>
        <DemoJumpUnavailableToast open />
      </section>
    );
  }

  return (
    <section className="jump-drive" aria-label={`${shipName} Jump Drive control`} data-power={power}>
      <header className="jump-drive__header">
        <div>
          <p className="jump-drive__eyebrow">FTL navigation // coordinate lock</p>
          <h4>Jump Drive control</h4>
        </div>
        <strong className="jump-drive__mode">{pending ? blindMode ? 'BLIND JUMP' : 'JUMPING' : lockoutActive && !emergencyAvailable ? 'INTEGRITY LOCK' : locked ? blindMode ? 'BLIND LOCKED' : 'DESTINATION LOCKED' : blindMode ? 'BLIND MODE' : 'STANDBY'}</strong>
      </header>

      {presentationOnly && (
        <p className="jump-drive__notice" role="status">
          PRESENTATION PREVIEW // LOCAL CONTROLS ONLY // JUMP COMMANDS ARE DISABLED
        </p>
      )}

      {pursuitEmergencyWindowStatus === 'awaiting-gm-decision' && !exactEmergencyRetry && (
        <p className="jump-drive__notice" role="status" aria-label="Pursuit emergency decision">
          Pursuit emergency // the pursuit track reached 10 and Wolf forces surround this part of the fleet.
          {' '}The facilitator decides whether to offer an emergency jump. If the facilitator declines, the game ends in failure.
        </p>
      )}

      <p className="jump-drive__blind-help decision-guidance" id={`${id}-sequence-help`}>{blindMode
        ? 'Arm blind jump, then raise power to 100%. Arming does not launch the ship.'
        : 'Lock the destination, then raise power to 100%. Locking does not launch the ship.'}{' '}Charge the drive during maintenance before a normal jump; the power rail does not supply that charge.</p>
      <div className="jump-drive__coordinates">
        <div className="jump-drive__readout">
          <span className="jump-drive__label">{blindMode ? 'Blind-jump display' : 'Destination coordinates'}</span>
          <span
            className="jump-drive__value"
            aria-label={blindMode
              ? pending ? 'Blind destination pending server selection' : 'Blind destination hidden until server resolution'
              : 'Locked destination coordinates'}
            aria-live="polite"
            aria-atomic="true"
          >{blindMode ? (
            <>
              <span className="jump-drive__sr-only">BLIND // DESTINATION HIDDEN</span>
              {scrambleActive
                ? <span className="jump-drive__blind-digits" data-blind-digit-readout aria-hidden="true">{scrambledDigits}</span>
                : <span className="jump-drive__blind-digits" aria-hidden="true">BLIND</span>}
            </>
          ) : destination}</span>
        </div>
        {!blindMode && <div className="jump-drive__digit-bank" role="group" aria-label="Coordinate digit controls">
          {DIGITS.map((index) => (
            <div className="jump-drive__digit" key={index}>
              <button
                type="button"
                aria-label={`Increase coordinate digit ${index + 1}`}
                disabled={editingDisabled || locked}
                onClick={() => adjustDigit(index, 1)}
              >+</button>
              <span aria-label={`Coordinate digit ${index + 1} value`}>{destination[index]}</span>
              <button
                type="button"
                aria-label={`Decrease coordinate digit ${index + 1}`}
                disabled={editingDisabled || locked}
                onClick={() => adjustDigit(index, -1)}
              >−</button>
            </div>
          ))}
        </div>}
      </div>

      <button
        className="cic-action-button jump-drive__blind-toggle"
        type="button"
        aria-pressed={blindMode}
        disabled={editingDisabled || attempt !== null}
        onClick={() => {
          const enable = !blindMode;
          setBlindMode(enable);
          setLocked(false);
          setPower(0);
          setNotice('');
          if (!enable) setDestination(coordinateDigits(currentCoordinate).join(''));
        }}
      >{blindMode ? 'Disable blind jump' : 'Enable blind jump'}</button>

      {blindMode && <p className="jump-drive__blind-help">
        The server selects one connected system. Its coordinates stay hidden until the result is confirmed.
      </p>}

      <button
        aria-describedby={`${id}-sequence-help`}
        ref={coordinateLockRef}
        className="cic-action-button jump-drive__lock"
        type="button"
        disabled={editingDisabled || attempt !== null || (!blindMode && !locked && !destination.match(/^\d{4}$/))}
        onClick={() => {
          setLocked((value) => !value);
          setPower(0);
          setNotice('');
        }}
      >{locked ? blindMode ? 'Disarm blind jump' : 'Unlock destination coordinates' : blindMode ? 'Arm blind jump' : 'Lock destination coordinates'}</button>

      <div className="jump-drive__power-module" data-active={String(locked && power > 0)}>
        <div className="jump-drive__speed-bank" aria-hidden="true">
          {Array.from({ length: 14 }, (_, index) => (
            <span key={index} style={{ '--speed-index': index } as CSSProperties} />
          ))}
        </div>
        <label className="jump-drive__power-label" htmlFor={`${shipId}-jump-power`}>
          <span>Power the jump drive</span>
          <strong>{power}%</strong>
        </label>
        <input
          id={`${shipId}-jump-power`}
          className="jump-drive__power-rail"
          type="range"
          min="0"
          max="100"
          step="1"
          value={power}
          disabled={powerDisabled}
          aria-label="Jump drive power"
          aria-describedby={`${id}-sequence-help`}
          onChange={(event) => setPower(Number(event.target.value))}
        />
        <div className="jump-drive__power-scale" aria-hidden="true"><span>CHARGE</span><span>IGNITION</span><span>JUMP</span></div>
      </div>

      <div className="jump-drive__telemetry" aria-label="Jump drive telemetry">
        <span>Drive charge // {charged ? 'READY' : 'NOT CHARGED'}</span>
        <span>Fuel // {fuel}</span>
        <span>Cost bands // S {short} // M {medium} // L {long}</span>
        <span>Condition // {damaged ? 'DAMAGED' : 'NOMINAL'}{upgraded ? ' // UPGRADED' : ''}</span>
      </div>

      {lockoutActive && !emergencyAvailable && (
        <p className="jump-drive__lockout" role="status" aria-label="Jump Drive integrity locked">
          JUMP DRIVE INTEGRITY LOCKED // {lockoutReadout}
        </p>
      )}
      {notice && (!lockoutActive || emergencyAvailable) && <p className="jump-drive__notice" role="status">{notice}</p>}

      <p className="jump-drive__blind-help decision-guidance" id={`${id}-route-help`}>{blindMode
        ? 'The server chooses a connected system; its coordinates remain hidden until the result is confirmed.'
        : 'Use a printed system reachable by a short, medium or long jump; the cost bands above show the fuel required. An invalid route causes a one-hour integrity lock. Confirm the destination before launch.'}</p>
      {ordinaryRefusedByOffer && (
        <p className="jump-drive__blind-help decision-guidance" id={`${id}-offered-refusal`} role="note"
          aria-label="Ordinary jump refused">
          Ordinary jump refused // the facilitator offered an emergency jump, so ordinary and blind jumps are refused
          {' '}until pursuit drops below 10; only the offered emergency jump can launch.
        </p>
      )}
      {windowClosedNoticeShown && (
        <p className="jump-drive__blind-help decision-guidance" id={`${id}-window-closed`} role="note">
          {phaseWindowClosedNotice('open', 'Jumps are')}
        </p>
      )}
      <button
        aria-describedby={`${id}-sequence-help ${id}-route-help${ordinaryRefusedByOffer ? ` ${id}-offered-refusal` : ''}${windowClosedNoticeShown ? ` ${id}-window-closed` : ''}`}
        ref={launchRef}
        className="cic-action-button jump-drive__launch"
        type="button"
        disabled={presentationOnly || disabled || !locked || attempt?.emergency === true || ordinaryRefusedByOffer ||
          ordinaryClosed || (!attempt && (power < 100 || !charged))}
        onClick={() => void submitJump()}
      >{pending ? blindMode ? 'Blind jumping…' : 'Jumping…' : attempt?.emergency ? 'Emergency jump pending' : attempt ? attempt.blind ? 'Retry blind-jump confirmation' : 'Retry jump confirmation' : blindMode ? 'Blind jump' : `Jump to ${destination}`}</button>
      {emergencyRefusedAsUsed && (
        <p className="jump-drive__blind-help decision-guidance" role="note" aria-label="Emergency jump">
          Emergency jump // this ship has already used its one emergency jump this game.
        </p>
      )}
      {emergencyAvailable && !blindMode && (
        <p className="jump-drive__blind-help decision-guidance" id={`${id}-emergency-help`}>
          Emergency jump // once per game for this ship; no drive charge is needed. Lock a system a short, medium or
          {' '}long jump away. It spends all {fuel} fuel aboard, damages the jump drive, then damages half of the
          {' '}ship{'\u2019'}s other undamaged consoles, rounded up, by damage card draw.{emergencyCause}
        </p>
      )}
      {showEmergencyDestinations && (
        <div className="jump-drive__emergency-pursuit decision-guidance" role="group"
          aria-label="Pursuit after an emergency jump">
          <p>
            Pursuit after an emergency jump // this ship is still at pursuit 10. Each system shows the pursuit
            {' '}this ship would be at after an emergency jump there.
            {emergencyDestinationsFromCrewChart && ' Unexplored systems show the usual reduction.'}
          </p>
          {lockedDestinationPursuit !== undefined && (
            <p className="jump-drive__emergency-pursuit-locked">
              Locked destination {destination} // pursuit {lockedDestinationPursuit}
            </p>
          )}
          <EmergencyDestinationList label="Emergency destinations by resulting pursuit"
            destinations={emergencyDestinations ?? []} />
        </div>
      )}
      {emergencyAvailable && !blindMode && <button
        aria-describedby={`${id}-emergency-help${emergencyClosedNoticeShown ? ` ${id}-emergency-window-closed` : ''}`}
        ref={emergencyLaunchRef}
        className="cic-action-button jump-drive__launch jump-drive__emergency"
        type="button"
        disabled={presentationOnly || blocked || pending || !locked || emergencyClosed ||
          (attempt !== null && !attempt.emergency)}
        onClick={() => void submitJump(true)}
      >{attempt?.emergency ? 'Retry emergency jump confirmation' : `Emergency jump to ${destination}`}</button>}
      {emergencyClosedNoticeShown && (
        <p className="jump-drive__blind-help decision-guidance" id={`${id}-emergency-window-closed`} role="note">
          {phaseWindowClosedNotice('open', 'An emergency jump after a failed jump is')}
        </p>
      )}
    </section>
  );
}
