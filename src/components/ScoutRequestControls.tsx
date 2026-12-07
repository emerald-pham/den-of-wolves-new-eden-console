import './DecisionGuidance.css';
import { useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  isScoutEntitlementHolder,
  isScoutingRequestPhaseAvailable,
  scoutEntitlementDefinition,
  type ScoutEntitlementId,
} from '@/lib/scoutRequestAuthority';
import { fleetPauseNotice } from '@/lib/fleetPause';
import { readerFleetPartShipIds } from '@/lib/fleetPart';
import { useSessionStore } from '@/store/useSessionStore';
import { useCommandClient } from '@/lib/commandClientContext';
import { commandRefusalReasonLine, isFleetPauseRefusal, isShuttleInOtherPartRefusal } from '@/lib/commandErrors';
import { phaseWindowClosedNotice, usePhaseWindowClosed } from '@/lib/phaseWindow';
import ScoutReportController from './ScoutReportController';
import './ScoutRequestControls.css';

interface Props {
  readonly entitlementId: ScoutEntitlementId;
}

const LABELS: Readonly<Record<ScoutEntitlementId, string>> = {
  starlight: 'Starlight',
  hummingbird: 'Hummingbird',
  endeavour: 'Endeavour',
  'comms-officer': 'Comms Officer',
};

const PROCEDURE_GUIDANCE: Readonly<Record<ScoutEntitlementId, string>> = {
  starlight: [
    'Choose a printed system no more than two jumps from AEGIS\'s current position on the printed chart.',
    'A second, distinct request in the same cycle requires Starlight to be fuelled in AEGIS\'s shuttle bay during that cycle.',
  ].join(' '),
  endeavour: 'Choose any printed system on the chart; Endeavour has unlimited range. One request per cycle.',
  'comms-officer': "Choose a printed system no more than one jump from AEGIS's current position on the chart. One request per cycle.",
  hummingbird: [
    'Choose a printed system no more than three jumps from Quellon\'s current position on the printed chart.',
    'Hummingbird allows one request per cycle.',
  ].join(' '),
};

/** #660: the server's own part refusal for a scout craft docked with another part of a split fleet. */
const SCOUT_CRAFT_IN_OTHER_PART = 'Your shuttle is docked with another part of the fleet. ' +
  'It records scouting requests only while docked in your part of the fleet.';

/**
 * #660 round 2 (review N4): the closed line ahead of time. The member scope leaves out a craft docked
 * with another part and one in flight for another part's departure alike, so it names neither.
 */
const SCOUT_CRAFT_WITH_OTHER_PART = 'Your shuttle is with another part of the fleet. ' +
  'It records scouting requests only while it is with your part of the fleet.';

/**
 * #660 (0.6.0 census): whether the member scope shows this scout craft outside the reader's part of
 * a split fleet, as ShuttleConsole reads it. The server refuses a new request from that craft after
 * its exact replay, so only a new request closes. A replacement role's scout has no craft.
 */
function scoutCraftInOtherPart(
  entitlementId: ScoutEntitlementId,
  session: ReturnType<typeof useSessionStore.getState>['session'],
): boolean {
  const scope = session?.memberSessionScope;
  return scoutEntitlementDefinition(entitlementId)?.source === 'craft' && scope !== undefined &&
    readerFleetPartShipIds(session) !== undefined && !scope.craftIds.includes(entitlementId);
}

interface RetryAttempt {
  readonly entitlementId: ScoutEntitlementId;
  readonly targetCoordinate: string;
  readonly requestId: string;
  readonly authorityKey: string;
}

interface StoredScoutDraft {
  readonly version: 1;
  readonly sessionId: string;
  readonly uid: string;
  readonly entitlementId: ScoutEntitlementId;
  readonly targetCoordinate: string;
}

interface RestoredScoutDraft {
  readonly targetCoordinate: string;
  readonly found: boolean;
}

function requestId(): string {
  return window.crypto.randomUUID();
}

function scoutAuthorityKey(
  entitlementId: ScoutEntitlementId,
  session: ReturnType<typeof useSessionStore.getState>['session'],
  me: ReturnType<typeof useSessionStore.getState>['me'],
): string | null {
  if (!session || !me || !isScoutEntitlementHolder(entitlementId, session, me) ||
      typeof session.currentTurn !== 'number' || !Number.isSafeInteger(session.currentTurn)) {
    return null;
  }
  return JSON.stringify([
    entitlementId,
    session.id,
    me.uid,
    me.sessionId,
    session.currentTurn,
    me.role,
    me.assignedRoleId ?? null,
    me.seatId ?? null,
    me.replacementRoleId ?? null,
    me.replacementStatus ?? null,
    me.activeConsoleRoleId ?? null,
  ]);
}

function currentScoutAuthorityKey(entitlementId: ScoutEntitlementId): string | null {
  const { session, me } = useSessionStore.getState();
  return scoutAuthorityKey(entitlementId, session, me);
}

function scoutDraftKey(sessionId: string | undefined, uid: string | undefined, entitlementId: ScoutEntitlementId): string | null {
  return sessionId && uid
    ? `pc10:scout-draft:${encodeURIComponent(sessionId)}:${encodeURIComponent(uid)}:${entitlementId}`
    : null;
}

function restoreScoutDraft(
  key: string | null,
  expected: Readonly<{ sessionId: string | undefined; uid: string | undefined; entitlementId: ScoutEntitlementId }>,
): RestoredScoutDraft {
  const empty: RestoredScoutDraft = { targetCoordinate: '', found: false };
  if (!key || typeof window === 'undefined') return empty;
  try {
    const stored = window.sessionStorage.getItem(key);
    if (!stored) return empty;
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return empty;
    const value = parsed as Record<string, unknown>;
    if (value.version !== 1 || value.sessionId !== expected.sessionId || value.uid !== expected.uid ||
        value.entitlementId !== expected.entitlementId || typeof value.targetCoordinate !== 'string' ||
        !/^\d{0,4}$/.test(value.targetCoordinate)) return empty;

    return {
      targetCoordinate: value.targetCoordinate,
      found: true,
    };
  } catch {
    return empty;
  }
}

function saveScoutDraft(
  key: string | null,
  identity: Readonly<{ sessionId: string | undefined; uid: string | undefined; entitlementId: ScoutEntitlementId }>,
  targetCoordinate: string,
): void {
  if (!key || typeof window === 'undefined' || !identity.sessionId || !identity.uid ||
      !/^\d{0,4}$/.test(targetCoordinate)) return;
  try {
    const draft: StoredScoutDraft = {
      version: 1,
      sessionId: identity.sessionId,
      uid: identity.uid,
      entitlementId: identity.entitlementId,
      targetCoordinate,
    };
    window.sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // Storage is a convenience only; current form state and server authority remain primary.
  }
}

function isDefinitiveInvalidArgument(error: unknown): boolean {
  return typeof error === 'object' && error !== null &&
    'code' in error && error.code === 'functions/invalid-argument';
}

export default function ScoutRequestControls({ entitlementId }: Props) {
  const id = useId();
  const { transport } = useCommandClient();
  const session = useSessionStore((state) => state.session);
  const me = useSessionStore((state) => state.me);
  const connection = useSessionStore((state) => state.connection);
  const freshness = useSessionStore((state) => state.sessionSnapshotFreshness);
  const authorityKey = scoutAuthorityKey(entitlementId, session, me);
  const draftStorageKey = scoutDraftKey(session?.id, me?.uid, entitlementId);
  const draftIdentity = useMemo(
    () => ({ sessionId: session?.id, uid: me?.uid, entitlementId }),
    [session?.id, me?.uid, entitlementId],
  );
  const [initialDraft] = useState(() => restoreScoutDraft(draftStorageKey, draftIdentity));
  const [targetCoordinate, setTargetCoordinate] = useState(initialDraft.targetCoordinate);
  const [retryAttempt, setRetryAttempt] = useState<RetryAttempt | null>(null);
  const [busyAttempt, setBusyAttempt] = useState<RetryAttempt | null>(null);
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const authorized = isScoutEntitlementHolder(entitlementId, session, me);
  const phaseAvailable = isScoutingRequestPhaseAvailable(session);
  const hasLiveSnapshot = connection === 'live' && freshness === 'server';
  const procedureGuidance = PROCEDURE_GUIDANCE[entitlementId];
  const authorityEpoch = useRef(0);
  const previousAuthority = useRef({ authorityKey, draftStorageKey });
  const retry = retryAttempt?.authorityKey === authorityKey ? retryAttempt : null;
  const busy = busyAttempt?.authorityKey === authorityKey;
  const coordinateIsValid = /^\d{4}$/.test(targetCoordinate);
  // #679 round 4: a new request closes with the Coordination deadline on the server clock, though
  // the airspace stays lifted until the cycle advances. The exact retry keeps its timing.
  const coordinationClosed = usePhaseWindowClosed(session?.turnPhase, 'open', phaseAvailable);
  // #660: a pursuit pause (679-A7) and a craft in another part close a new request ahead of the
  // server's refusal, each with its line beside the control; the exact retry replays first.
  const pauseLine = fleetPauseNotice(session);
  const craftInOtherPart = scoutCraftInOtherPart(entitlementId, session);
  const fleetPause = retry === null ? pauseLine : undefined;
  const craftAway = retry === null && craftInOtherPart;
  const newRequestClosed = (coordinationClosed || fleetPause !== undefined || craftAway) && retry === null;
  const closedNoticeIds = [
    coordinationClosed && retry === null ? `${id}-closed` : undefined,
    fleetPause !== undefined ? `${id}-paused` : undefined,
    craftAway ? `${id}-away` : undefined,
  ].filter((noticeId): noticeId is string => noticeId !== undefined);

  useLayoutEffect(() => {
    if (previousAuthority.current.authorityKey === authorityKey &&
        previousAuthority.current.draftStorageKey === draftStorageKey) return;
    const storageKeyChanged = previousAuthority.current.draftStorageKey !== draftStorageKey;
    previousAuthority.current = { authorityKey, draftStorageKey };
    authorityEpoch.current += 1;
    const restored = restoreScoutDraft(draftStorageKey, draftIdentity);
    if (!storageKeyChanged || restored.found) setTargetCoordinate(restored.targetCoordinate);
    setRetryAttempt(null);
    setBusyAttempt(null);
    setError('');
    setConfirmation('');
  }, [authorityKey, draftStorageKey, draftIdentity]);

  if (!authorized) return null;

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy || !authorityKey || !phaseAvailable || !hasLiveSnapshot || newRequestClosed) return;
    const attempt = retry ?? {
      entitlementId,
      targetCoordinate,
      requestId: requestId(),
      authorityKey,
    };
    if (!/^\d{4}$/.test(attempt.targetCoordinate)) return;

    const attemptEpoch = authorityEpoch.current;
    setRetryAttempt(attempt);
    setBusyAttempt(attempt);
    setError('');
    setConfirmation('');
    try {
      const { requestScout } = await import('@/lib/scoutRequestService');
      await requestScout({
        entitlementId: attempt.entitlementId,
        targetCoordinate: attempt.targetCoordinate,
        requestId: attempt.requestId,
      }, transport);
      if (authorityEpoch.current !== attemptEpoch ||
          currentScoutAuthorityKey(entitlementId) !== attempt.authorityKey) return;
      setRetryAttempt((current) => current?.requestId === attempt.requestId &&
        current.authorityKey === attempt.authorityKey ? null : current);
      setConfirmation('Request recorded. Your private scouting report will arrive automatically.');
    } catch (caught) {
      if (authorityEpoch.current !== attemptEpoch ||
          currentScoutAuthorityKey(entitlementId) !== attempt.authorityKey) return;
      // #660: a refusal this console cannot foresee says why, and nothing was recorded. The shared
      // line for a shuttle in another part names no action, so this console says its own (R2-N1).
      const refusal = isShuttleInOtherPartRefusal(caught) ? SCOUT_CRAFT_IN_OTHER_PART : commandRefusalReasonLine(caught);
      if (refusal !== undefined && isFleetPauseRefusal(caught)) {
        // #660 round 2 (review SF2): a server from before 0.6.0 checks the pause before its
        // replay, so the request may be recorded already. Keep it to retry once the pause lifts.
        setError(refusal);
      } else if (isDefinitiveInvalidArgument(caught) || refusal !== undefined) {
        setRetryAttempt((current) => current?.requestId === attempt.requestId &&
          current.authorityKey === attempt.authorityKey ? null : current);
        setError(refusal ?? 'The server rejected this request. Check the printed coordinate, then submit again.');
      } else {
        setError('The request was not confirmed. Retry the same request to preserve its identity.');
      }
    } finally {
      if (authorityEpoch.current === attemptEpoch) {
        setBusyAttempt((current) => current?.requestId === attempt.requestId &&
          current.authorityKey === attempt.authorityKey ? null : current);
      }
    }
  }

  function updateTarget(value: string): void {
    const nextCoordinate = value.slice(0, 4);
    setTargetCoordinate(nextCoordinate);
    saveScoutDraft(draftStorageKey, draftIdentity, nextCoordinate);
    setError('');
    setConfirmation('');
  }

  const label = LABELS[entitlementId];
  const canSubmit = phaseAvailable && hasLiveSnapshot && coordinateIsValid && !busy && !newRequestClosed;
  const retrying = retry !== null;

  return (
    <section className="scout-request" aria-label={`${label} scouting request`}>
      <p className="scout-request__eyebrow">{label} // printed procedure</p>
      <h3>Scouting request</h3>
      <p className="scout-request__description">
        Enter a printed four-digit system coordinate to record a request.
      </p>
      {procedureGuidance && (
        <p className="scout-request__description decision-guidance" id={`${id}-procedure`}>
          {procedureGuidance}
        </p>
      )}
      {phaseAvailable && !coordinationClosed && pauseLine === undefined && !craftInOtherPart && (
        <p className="scout-request__phase">Coordination phase available.</p>
      )}
      {coordinationClosed && retry === null && (
        <p className="scout-request__notice" id={`${id}-closed`} role="note">
          {phaseWindowClosedNotice('open', 'Scouting requests are')}
        </p>
      )}
      {fleetPause !== undefined && (
        <p className="scout-request__notice" id={`${id}-paused`} role="note">{fleetPause}</p>
      )}
      {craftAway && (
        <p className="scout-request__notice" id={`${id}-away`} role="note">{SCOUT_CRAFT_WITH_OTHER_PART}</p>
      )}

      {!phaseAvailable && (
        <p className="scout-request__notice">
          Scouting requests are available during an active Coordination phase.
        </p>
      )}
      {phaseAvailable && !hasLiveSnapshot && (
        <p className="scout-request__notice">
          Reconnect until the live session state returns before recording a request.
        </p>
      )}

      <form className="scout-request__form" onSubmit={(event) => void submit(event)}>
        <label className="scout-request__field" htmlFor={`${id}-coordinate`}>
          <span>Printed system coordinate</span>
          <input
            id={`${id}-coordinate`}
            name="targetCoordinate"
            autoComplete="off"
            inputMode="numeric"
            pattern="[0-9]{4}"
            maxLength={4}
            required
            value={retry?.targetCoordinate ?? targetCoordinate}
            disabled={busy || retrying}
            aria-describedby={procedureGuidance
              ? `${id}-procedure ${id}-help`
              : `${id}-help`}
            onChange={(event) => updateTarget(event.target.value)}
          />
        </label>
        <button className="cic-action-button scout-request__submit" type="submit"
          disabled={!canSubmit}
          aria-describedby={[...closedNoticeIds, `${id}-procedure`, `${id}-help`].join(' ')}>
          {busy ? 'Recording request…' : retrying ? 'Retry same request' : 'Record request'}
        </button>
        <p className="scout-request__help decision-guidance" id={`${id}-help`}>
          Recording uses a scouting request for this cycle. Your private report arrives here automatically; it does not move your craft.
        </p>
      </form>

      {error && <p className="scout-request__notice scout-request__error" role="alert">{error}</p>}
      {confirmation && <p className="scout-request__notice" role="status">{confirmation}</p>}
      <ScoutReportController refreshKey={confirmation} entitlementId={entitlementId} />
    </section>
  );
}
