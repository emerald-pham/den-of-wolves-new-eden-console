import { useEffect, useRef, useState } from 'react';
import { useSessionStore } from '@/store/useSessionStore';
import { useResumeGeneration } from '@/lib/useResumeGeneration';
import type { IntelligenceInvestigation, Player, PrivateLoyalty, WolfCultIntelligence } from '@/types/game';
import { inlineRoleName, inlineRoleTitle } from '@/lib/personName';
import FocusDialog from './FocusDialog';
import { findConsoleRole } from '@/data/roles';
import { androidProofAction } from '@/lib/androidProofService';
import { wolfHomingBeaconAction, wolfIntelligenceAction } from '@/lib/wolfActionService';
import { commandFailureMessage, expectReply } from '@/lib/commandClient';
import { useCommandClient } from '@/lib/commandClientContext';
import { captureSessionAuthority, isCurrentSessionAuthority } from '@/lib/sessionMutationAuthority';
import { replacementRoleFor } from '@/data/replacementRoles';
import {
  subscribeConnectedPlayers,
  subscribeIntelligenceInvestigation,
} from '@/lib/firestore';
import { intelligenceInvestigationAction } from '@/lib/intelligenceInvestigationService';
import { loyaltyKindLabel } from '@/lib/loyaltyLabel';
import { readerFleetPartShipIds } from '@/lib/fleetPart';
import { readerFleetAudience } from '@/lib/fleetPartName';

function loyaltyLabel(loyalty: PrivateLoyalty): string {
  return loyaltyKindLabel(loyalty.kind);
}

function isCurrentAndroidCard(
  current: PrivateLoyalty | null,
  dispatched: PrivateLoyalty,
): boolean {
  // The object identity is the assignment cursor. A replacement card with
  // equal-looking fields must not inherit a delayed disclosure result.
  return current === dispatched && current.kind === 'android' && dispatched.kind === 'android';
}

function partnerLabel(loyalty: PrivateLoyalty): string | undefined {
  if (loyalty.kind === 'friend' && loyalty.partnerRoleId) {
    // #645: the partner line uses " // ", so a printed name that carries it reads inline.
    const name = findConsoleRole(loyalty.partnerRoleId)?.name ?? replacementRoleFor(loyalty.partnerRoleId)?.name;
    return name === undefined ? undefined : inlineRoleName(name);
  }
  // #645: no non-Friend card names a partner today; if one ever carries a partner, it reads as
  // neutral text, never the partner's account uid.
  return loyalty.kind === 'friend' || !loyalty.partnerUid ? undefined : 'another crew member';
}

/**
 * #645: the other Wolf agent as the Cult card names them, by the name and role the server recorded
 * at delivery, never by an account id. An older card that recorded neither asks for a re-send.
 */
function wolfCultAgentLabel(intelligence: WolfCultIntelligence): string {
  const name = intelligence.agentDisplayName ?? null;
  // Review 645 N5: the line already reads "Other Wolf agent // …", so the role reads inline (the shared formatter).
  const role = inlineRoleTitle(intelligence.agentRoleId ?? null);
  if (name && role) return `${name} (${role})`;
  return name ?? role ?? 'ask a facilitator to send your Wolf intel again';
}

function isEndgameEvaluationPhase(phase: unknown): boolean {
  return phase === 'success' || phase === 'failure' || phase === 'debrief' || phase === 'closed';
}

/** The current browser's private setup card; never accepts another player's id. */
export default function PrivateLoyaltyPanel() {
  const loyalty = useSessionStore((state) => state.privateLoyalty);
  const commands = useCommandClient();
  const wolfCultIntelligence = useSessionStore((state) => state.wolfCultIntelligence);
  const setPrivateLoyalty = useSessionStore((state) => state.setPrivateLoyalty);
  const sessionId = useSessionStore((state) => state.session?.id);
  // #645: the investigation's reach in member words, the whole fleet or the agent's part of it.
  const fleetSplit = useSessionStore((state) => readerFleetPartShipIds(state.session) !== undefined);
  const sessionPhase = useSessionStore((state) => state.session?.phase);
  const currentCycle = useSessionStore((state) => state.session?.currentTurn);
  const endgameEvaluation = useSessionStore((state) =>
    isEndgameEvaluationPhase(state.session?.phase));
  const me = useSessionStore((state) => state.me);
  const resumeGeneration = useResumeGeneration();
  const identity = JSON.stringify([
    sessionId, me?.uid, me?.role, me?.activeConsoleRoleId, me?.replacementRoleId,
    me?.replacementStatus, me?.fleetGroupId,
  ]);
  const [feedback, setFeedback] = useState<{
    identity: string; card: PrivateLoyalty; pending: boolean; error: string;
  } | null>(null);
  const [wolfMessage, setWolfMessage] = useState('');
  const [wolfPending, setWolfPending] = useState(false);
  const [wolfResult, setWolfResult] = useState<{
    identity: string; loyaltyKind: string; requestId: string; text: string;
  } | null>(null);
  const [dismissedResultKey, setDismissedResultKey] = useState<string | null>(null);
  const resultReviewRef = useRef<HTMLButtonElement | null>(null);
  const [wolfError, setWolfError] = useState('');
  const [investigationTargets, setInvestigationTargets] = useState<readonly Player[]>([]);
  const [investigationTargetUid, setInvestigationTargetUid] = useState('');
  const [investigation, setInvestigation] = useState<IntelligenceInvestigation | null>(null);
  const [investigationPending, setInvestigationPending] = useState(false);
  const [investigationError, setInvestigationError] = useState('');
  const currentFeedback = feedback?.identity === identity && feedback.card === loyalty ? feedback : null;
  const pending = currentFeedback?.pending ?? false;
  const error = currentFeedback?.error ?? '';
  const privateReader = Boolean(sessionId && me?.role === 'player' && me.uid &&
    me.sessionId === sessionId && me.replacementStatus == null);
  const currentWolfResult = privateReader && wolfResult?.identity === identity &&
    wolfResult.loyaltyKind === loyalty?.kind ? wolfResult : null;
  const currentInvestigation = privateReader && investigation && investigation.sessionId === sessionId &&
    investigation.investigatorUid === me?.uid ? investigation : null;
  const currentWolfCultIntelligence = privateReader && wolfCultIntelligence &&
    wolfCultIntelligence.sessionId === sessionId && wolfCultIntelligence.recipientUid === me?.uid
    ? wolfCultIntelligence : null;
  const privateResultKey = currentWolfResult || currentInvestigation || currentWolfCultIntelligence
    ? [
      identity,
      currentWolfResult ? `wolf:${currentWolfResult.requestId}` : '',
      currentInvestigation ? `investigation:${currentInvestigation.requestId}:${currentInvestigation.revision}` : '',
      currentWolfCultIntelligence ? `cult:${currentWolfCultIntelligence.revision}` : '',
    ].join('|')
    : null;
  const privateResultReviewAvailable = privateResultKey !== null && !endgameEvaluation;
  const wolfActionAvailable = sessionPhase === 'active' && Number.isSafeInteger(currentCycle) &&
    (currentCycle as number) >= 1;
  useEffect(() => { setFeedback(null); }, [identity, loyalty]);
  useEffect(() => {
    setWolfMessage('');
    setWolfPending(false);
    setWolfResult(null);
    setWolfError('');
  }, [identity, loyalty?.kind]);
  useEffect(() => {
    setInvestigationTargets([]);
    setInvestigationTargetUid('');
    setInvestigation(null);
    setInvestigationPending(false);
    setInvestigationError('');
  }, [loyalty?.kind, me?.fleetGroupId, me?.replacementStatus, me?.role, me?.sessionId, me?.uid, sessionId]);
  // Reopens on each accepted resume: rules end these listeners while the
  // member is expired. A chosen target and pending result reset only on an
  // identity change.
  useEffect(() => {
    if (loyalty?.kind !== 'intelligence-agent' || !sessionId || !me?.uid ||
        me.role !== 'player' || me.sessionId !== sessionId || me.replacementStatus != null) return;
    const stopInvestigation = subscribeIntelligenceInvestigation(
      sessionId, me.uid, setInvestigation,
    );
    const stopTargets = subscribeConnectedPlayers(sessionId, (players) => {
      const next = players
        .filter((player) => player.role === 'player' && player.uid !== me.uid)
        .sort((left, right) => left.displayName.localeCompare(right.displayName));
      setInvestigationTargets(next);
      setInvestigationTargetUid((current) =>
        next.some((player) => player.uid === current) ? current : next[0]?.uid ?? '');
    });
    return () => {
      stopTargets();
      stopInvestigation();
    };
  }, [loyalty?.kind, me?.fleetGroupId, me?.replacementStatus, me?.role, me?.sessionId, me?.uid, resumeGeneration,
    sessionId]);
  if (!loyalty || !privateReader) return null;

  const discloseAndroidProof = async () => {
    if (endgameEvaluation || pending || loyalty.kind !== 'android' || loyalty.proofRevealed) return;
    const state = useSessionStore.getState();
    if (isEndgameEvaluationPhase(state.session?.phase)) return;
    const checkpoint = captureSessionAuthority(state.session?.id ?? '', state.me?.uid);
    const dispatchedCard = loyalty;
    if (!checkpoint || !isCurrentSessionAuthority(checkpoint)) return;
    setFeedback({ identity, card: dispatchedCard, pending: true, error: '' });
    try {
      const result = await expectReply(commands.send(androidProofAction()));
      const current = useSessionStore.getState();
      if (result?.disclosed && isCurrentSessionAuthority(checkpoint) &&
          isCurrentAndroidCard(current.privateLoyalty, dispatchedCard)) {
        setPrivateLoyalty({ ...dispatchedCard, proofRevealed: true });
      }
    } catch (cause) {
      const current = useSessionStore.getState();
      if (isCurrentSessionAuthority(checkpoint) &&
          isCurrentAndroidCard(current.privateLoyalty, dispatchedCard)) {
        setFeedback((currentFeedback) => currentFeedback?.identity === identity &&
          currentFeedback.card === dispatchedCard
          ? { ...currentFeedback, error: commandFailureMessage(cause) }
          : currentFeedback);
      }
    } finally {
      setFeedback((currentFeedback) => currentFeedback?.identity === identity &&
        currentFeedback.card === dispatchedCard
        ? { ...currentFeedback, pending: false }
        : currentFeedback);
    }
  };

  const sendWolfIntelligence = async () => {
    if (wolfPending || !wolfActionAvailable ||
        (loyalty.kind !== 'wolf-agent' && loyalty.kind !== 'wolf-cult')) return;
    const state = useSessionStore.getState();
    const checkpoint = captureSessionAuthority(state.session?.id ?? '', state.me?.uid);
    const dispatchedCard = loyalty;
    if (!checkpoint || !isCurrentSessionAuthority(checkpoint)) return;
    setWolfPending(true);
    setWolfResult(null);
    setWolfError('');
    try {
      const result = await expectReply(commands.send(wolfIntelligenceAction(wolfMessage)));
      const current = useSessionStore.getState();
      if (result && isCurrentSessionAuthority(checkpoint) && current.privateLoyalty === dispatchedCard &&
          (dispatchedCard.kind === 'wolf-agent' || dispatchedCard.kind === 'wolf-cult')) {
        setPrivateLoyalty({ ...dispatchedCard, suspicion: result.suspicion });
        setWolfMessage('');
        setWolfResult({
          identity,
          loyaltyKind: dispatchedCard.kind,
          requestId: result.requestId,
          text: `Handler message sent privately. Suspicion // ${result.suspicion}.`,
        });
      }
    } catch (cause) {
      const current = useSessionStore.getState();
      if (isCurrentSessionAuthority(checkpoint) && current.privateLoyalty === dispatchedCard) {
        setWolfError(commandFailureMessage(cause));
      }
    } finally {
      if (isCurrentSessionAuthority(checkpoint)) setWolfPending(false);
    }
  };

  const deployHomingBeacon = async () => {
    if (wolfPending || !wolfActionAvailable ||
        (loyalty.kind !== 'wolf-agent' && loyalty.kind !== 'wolf-cult')) return;
    const state = useSessionStore.getState();
    const checkpoint = captureSessionAuthority(state.session?.id ?? '', state.me?.uid);
    const dispatchedCard = loyalty;
    if (!checkpoint || !isCurrentSessionAuthority(checkpoint)) return;
    setWolfPending(true);
    setWolfResult(null);
    setWolfError('');
    try {
      const result = await expectReply(commands.send(wolfHomingBeaconAction()));
      const current = useSessionStore.getState();
      if (result && isCurrentSessionAuthority(checkpoint) && current.privateLoyalty === dispatchedCard &&
          (dispatchedCard.kind === 'wolf-agent' || dispatchedCard.kind === 'wolf-cult')) {
        setPrivateLoyalty({ ...dispatchedCard, suspicion: result.suspicion });
        setWolfResult({
          identity,
          loyaltyKind: dispatchedCard.kind,
          requestId: result.requestId,
          text: `Homing beacon scheduled at ${result.coordinate}. Pressure becomes eligible after ` +
            `cycle ${result.dueCycle} starts. Suspicion // ${result.suspicion}.`,
        });
      }
    } catch (cause) {
      const current = useSessionStore.getState();
      if (isCurrentSessionAuthority(checkpoint) && current.privateLoyalty === dispatchedCard) {
        setWolfError(commandFailureMessage(cause));
      }
    } finally {
      if (isCurrentSessionAuthority(checkpoint)) setWolfPending(false);
    }
  };

  const runInvestigation = async () => {
    if (investigationPending || !wolfActionAvailable || loyalty.kind !== 'intelligence-agent' ||
        !investigationTargetUid || investigation?.cycle === currentCycle) return;
    const state = useSessionStore.getState();
    const checkpoint = captureSessionAuthority(state.session?.id ?? '', state.me?.uid);
    const dispatchedCard = loyalty;
    if (!checkpoint || !isCurrentSessionAuthority(checkpoint)) return;
    setInvestigationPending(true);
    setInvestigationError('');
    try {
      const result = await expectReply(commands.send(intelligenceInvestigationAction(investigationTargetUid)));
      const current = useSessionStore.getState();
      if (result && isCurrentSessionAuthority(checkpoint) && current.privateLoyalty === dispatchedCard &&
          dispatchedCard.kind === 'intelligence-agent') {
        setInvestigation(result);
        if (typeof result.suspicion === 'number') {
          setPrivateLoyalty({ ...dispatchedCard, suspicion: result.suspicion });
        }
      }
    } catch (cause) {
      const current = useSessionStore.getState();
      if (isCurrentSessionAuthority(checkpoint) && current.privateLoyalty === dispatchedCard) {
        setInvestigationError(commandFailureMessage(cause));
      }
    } finally {
      if (isCurrentSessionAuthority(checkpoint)) setInvestigationPending(false);
    }
  };

  return (
    <div className="private-loyalty-flow" data-private-loyalty-flow="true">
      <section className="private-loyalty-panel cic-frame" aria-label="Private loyalty card">
        <p className="private-loyalty-panel__eyebrow">Private setup // your loyalty card</p>
        <h2>{loyaltyLabel(loyalty)}</h2>
        <p className="private-loyalty-panel__suspicion">
          Suspicion // {loyalty.suspicion === null ? 'unassigned' : loyalty.suspicion}
        </p>
        {partnerLabel(loyalty) && (
          <p className="private-loyalty-panel__partner">
            {loyalty.kind === 'friend' ? 'Friend trust // partner role' : 'Partner assignment'} // {partnerLabel(loyalty)}
          </p>
        )}
        {privateResultReviewAvailable && (
          <button
            ref={resultReviewRef}
            className="cic-text-button private-loyalty-panel__review-result"
            type="button"
            onClick={() => setDismissedResultKey(null)}
          >
            Review private result
          </button>
        )}
        {loyalty.kind === 'android' && (loyalty.proofRevealed ? (
          <p className="private-loyalty-panel__proof" role="status">
            Android proof disclosed to the fleet.
          </p>
        ) : (
          <div className="private-loyalty-panel__proof">
            <p>Show your Android card only when you choose to prove your loyalty to the fleet.</p>
            <button
              className="cic-action-button"
              type="button"
              disabled={endgameEvaluation || pending}
              onClick={() => void discloseAndroidProof()}
            >
              {pending ? 'Disclosing…' : 'Disclose Android proof'}
            </button>
            {endgameEvaluation && (
              <p className="private-loyalty-panel__proof-status" role="status">
                Endgame evaluation active // Android proof disclosure is frozen.
              </p>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
        ))}
        {(loyalty.kind === 'wolf-agent' || loyalty.kind === 'wolf-cult') && (
          <section className="private-loyalty-panel__wolf-action" aria-label="Private Wolf action">
            <p className="eyebrow">Private Wolf action</p>
            <h3>Deploy homing beacon</h3>
            <p>Schedule Wolf pressure at your fleet’s current system for after the next cycle starts.</p>
            <button
              className="cic-action-button"
              type="button"
              disabled={wolfPending || !wolfActionAvailable}
              onClick={() => void deployHomingBeacon()}
            >
              {wolfPending ? 'Committing…' : 'Deploy homing beacon'}
            </button>
            <h3>Send intelligence</h3>
            <label htmlFor="wolf-intelligence-message">Short handler message</label>
            <textarea
              id="wolf-intelligence-message"
              maxLength={240}
              rows={3}
              value={wolfMessage}
              disabled={wolfPending || !wolfActionAvailable}
              onChange={(event) => setWolfMessage(event.target.value)}
            />
            <button
              className="cic-action-button"
              type="button"
              disabled={wolfPending || !wolfActionAvailable || !wolfMessage.trim()}
              onClick={() => void sendWolfIntelligence()}
            >
              {wolfPending ? 'Sending…' : 'Send private intelligence'}
            </button>
            {!wolfActionAvailable && (
              <p className="private-loyalty-panel__proof-status" role="status">
                Private Wolf actions are available during active cycles.
              </p>
            )}
            {currentWolfResult && <p role="status">{currentWolfResult.text}</p>}
            {wolfError && <p role="alert">{wolfError}</p>}
          </section>
        )}
        {loyalty.kind === 'intelligence-agent' && (
          <section
            className="private-loyalty-panel__wolf-action private-loyalty-panel__investigation"
            aria-labelledby="intelligence-investigation-title"
          >
            <p className="eyebrow">Private Intelligence Bureau action</p>
            <h3 id="intelligence-investigation-title">Investigate a player</h3>
            <p>One investigation per cycle // result is approximately 80% accurate.</p>
            <label htmlFor="intelligence-investigation-target">Investigation target</label>
            <select
              id="intelligence-investigation-target"
              value={investigationTargetUid}
              disabled={investigationPending || !wolfActionAvailable ||
                investigation?.cycle === currentCycle || investigationTargets.length === 0}
              onChange={(event) => setInvestigationTargetUid(event.target.value)}
            >
              {investigationTargets.map((player) => (
                <option value={player.uid} key={player.uid}>{player.displayName}</option>
              ))}
            </select>
            <button
              className="cic-action-button"
              type="button"
              disabled={investigationPending || !wolfActionAvailable ||
                investigation?.cycle === currentCycle || !investigationTargetUid}
              onClick={() => void runInvestigation()}
            >
              {investigationPending ? 'Investigating…' : 'Run private investigation'}
            </button>
            {!wolfActionAvailable && (
              <p className="private-loyalty-panel__proof-status" role="status">
                Investigations are available during active cycles.
              </p>
            )}
            {wolfActionAvailable && investigationTargets.length === 0 && (
              <p className="private-loyalty-panel__proof-status" role="status">
                No other connected players are available in {readerFleetAudience(fleetSplit)}.
              </p>
            )}
            {currentInvestigation && (
              <p className="private-loyalty-panel__proof-status" role="status">
                Cycle {currentInvestigation.cycle} // {currentInvestigation.targetDisplayName} //{' '}
                {currentInvestigation.reportedWolf ? 'WOLF AGENT' : 'NOT WOLF AGENT'}
              </p>
            )}
            {investigationError && <p role="alert">{investigationError}</p>}
          </section>
        )}
        {loyalty.kind === 'wolf-cult' && currentWolfCultIntelligence && (
          <section className="role-brief__rules role-brief__rules--wolf-cult-intelligence" aria-labelledby="wolf-cult-intelligence-title">
            <p className="eyebrow">{currentWolfCultIntelligence.label}</p>
            <h3 id="wolf-cult-intelligence-title">Wolf Cult intelligence</h3>
            <p>Active Wolf fortress // {currentWolfCultIntelligence.fortressCoordinate}</p>
            <p>Abandoned supplies // {currentWolfCultIntelligence.suppliesCoordinate}</p>
            <p className="role-brief__wolf-cult-agent">Other Wolf agent // {wolfCultAgentLabel(currentWolfCultIntelligence)}</p>
            <p>Code word // {currentWolfCultIntelligence.codeWord}</p>
          </section>
        )}
        <p className="private-loyalty-panel__note">
          This card belongs to this device identity only. Do not read it aloud on an open channel.
        </p>
      </section>
      <FocusDialog
        open={privateResultReviewAvailable && dismissedResultKey !== privateResultKey}
        title="Private result"
        description="This result is visible only to the current player identity on this device."
        dialogKey={privateResultKey}
        restoreRef={resultReviewRef}
        onClose={() => setDismissedResultKey(privateResultKey)}
      >
        {currentWolfResult && <p>{currentWolfResult.text}</p>}
        {currentInvestigation && (
          <section>
            <h3>Intelligence Bureau result</h3>
            <p>
              Cycle {currentInvestigation.cycle} // {currentInvestigation.targetDisplayName} //{' '}
              {currentInvestigation.reportedWolf ? 'WOLF AGENT' : 'NOT WOLF AGENT'}
            </p>
          </section>
        )}
        {currentWolfCultIntelligence && (
          <section>
            <h3>Wolf Cult intelligence</h3>
            <p>Active Wolf fortress // {currentWolfCultIntelligence.fortressCoordinate}</p>
            <p>Abandoned supplies // {currentWolfCultIntelligence.suppliesCoordinate}</p>
            <p>Other Wolf agent // {wolfCultAgentLabel(currentWolfCultIntelligence)}</p>
            <p>Code word // {currentWolfCultIntelligence.codeWord}</p>
          </section>
        )}
      </FocusDialog>
    </div>
  );
}
