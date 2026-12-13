import { useEffect, useId, useState } from 'react';
import { dismantlingRewardFor, SHUTTLECRAFT, type ShuttleDismantlingReward } from '@/data/shuttles';
import { caughtErrorMessage, commandOutcomeUnknown } from '@/lib/commandClient';
import { useCommandClient } from '@/lib/commandClientContext';
import {
  permissionedDismantlingApplyAction,
  permissionedDismantlingConsentAction,
  permissionedDismantlingDeclineAction,
  permissionedDismantlingProposeAction,
  permissionedDismantlingRevokeAction,
  subscribePermissionedDismantlingInbox,
  type DismantlingProposalCommand,
  type PermissionedDismantlingInbox,
  type ScrapDismantlingInbox,
} from '@/lib/permissionedDismantlingService';
import { shipSystemName, vesselName } from '@/lib/personName';
import { fleetPauseNotice } from '@/lib/fleetPause';
import { liftedCoordinationOpen, phaseWindowClosedNotice, usePhaseWindowClosed } from '@/lib/phaseWindow';
import { parseMacawRepairLedger } from '@/lib/macawRepairLedger';
import { sessionServerNow } from '@/lib/useServerClock';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession } from '@/types/game';
import './PermissionedDismantlingPanel.css';

type CraftId = DismantlingProposalCommand['craftId'];
type Connection = 'live' | 'connecting' | 'offline';

type ProposerProps = {
  readonly mode: 'proposer';
  readonly sessionId: string;
  readonly currentPlayerUid: string;
  readonly craftId: CraftId;
  readonly targetShipId?: string;
  readonly targetSystems: readonly { readonly id: string; readonly name: string }[];
  readonly damagedSystemIds: readonly string[];
  readonly connection: Connection;
  readonly canAct: boolean;
};

type TargetProps = {
  readonly mode: 'target';
  readonly sessionId: string;
  readonly targetShipId: string;
  /** When this player sent the request (Macaw on its Capybara host), they cannot decide it. */
  readonly currentPlayerUid?: string;
  readonly connection?: Connection;
  readonly canAct?: boolean;
};

type Props = ProposerProps | TargetProps;

function actionId(): string {
  return globalThis.crypto.randomUUID();
}

function proposalStorageKey(sessionId: string, uid: string, craftId: CraftId): string {
  return `permissioned-dismantling:v1:${sessionId}:${uid}:${craftId}`;
}

function readStoredProposal(
  sessionId: string,
  uid: string,
  craftId: CraftId,
): DismantlingProposalCommand | null {
  try {
    const raw = sessionStorage.getItem(proposalStorageKey(sessionId, uid, craftId));
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    if (Object.keys(record).length !== 4 ||
        Object.keys(record).some((key) => !['proposalId', 'craftId', 'targetShipId', 'targetConsoleId'].includes(key)) ||
        record.craftId !== craftId || typeof record.proposalId !== 'string' ||
        typeof record.targetShipId !== 'string' || typeof record.targetConsoleId !== 'string') return null;
    return record as unknown as DismantlingProposalCommand;
  } catch {
    return null;
  }
}

function saveProposal(sessionId: string, uid: string, command: DismantlingProposalCommand): void {
  try {
    sessionStorage.setItem(proposalStorageKey(sessionId, uid, command.craftId), JSON.stringify(command));
  } catch {
    // The server's stable proposal ID remains authoritative if browser storage is unavailable.
  }
}

function clearStoredProposal(sessionId: string, uid: string, craftId: CraftId): void {
  try {
    sessionStorage.removeItem(proposalStorageKey(sessionId, uid, craftId));
  } catch {
    // Removing local retry state is best-effort; the server never trusts it for authority.
  }
}

/** Normalised guidance for a server error; a client-side refusal keeps its own client copy. */
function errorMessage(error: unknown): string {
  return caughtErrorMessage(error, 'The dismantling request could not be completed.');
}

/** Player-facing copy derived from the craft's typed dismantling reward. */
interface DismantlingCopy {
  readonly craftName: string;
  readonly holderLabel: string;
  readonly reward: ShuttleDismantlingReward | undefined;
  readonly resourceLabel: string;
  readonly gainLabel: string;
  readonly destinationGainLabel: string;
}

function dismantlingCopy(craftId: CraftId): DismantlingCopy {
  const craft = SHUTTLECRAFT.find((shuttle) => shuttle.id === craftId);
  const reward = dismantlingRewardFor(craftId);
  const scrap = reward?.resource === 'scrap';
  const amount = reward?.amount ?? 0;
  const resourceLabel = scrap ? 'Scrap' : 'materials';
  const gainLabel = scrap ? `${amount} Scrap to the Capybara` : `${amount} materials`;
  // Scrap-reward craft are named; engineering craft share one printed rule.
  const craftName = scrap ? craft?.shortName ?? craftId : 'engineering craft';
  return {
    craftName,
    holderLabel: `${craftName} holder`,
    reward,
    resourceLabel,
    gainLabel,
    destinationGainLabel: scrap ? `${amount} Scrap to the Capybara` : `${amount} materials to this ship`,
  };
}

/** Narrow an inbox by the reward its craft's typed config grants. */
function isScrapDismantlingInbox(inbox: PermissionedDismantlingInbox): inbox is ScrapDismantlingInbox {
  return dismantlingRewardFor(inbox.craftId)?.resource === 'scrap';
}

function inboxRewardSummary(inbox: PermissionedDismantlingInbox): string {
  return isScrapDismantlingInbox(inbox)
    ? `${inbox.scrapGain} Scrap // Capybara balance ${inbox.scrapAfter ?? 'pending'}`
    : `${inbox.materialGain} materials // target balance ${inbox.materialsAfter ?? 'pending'}`;
}

/**
 * 0.6.3 (#691 review N4): Macaw dismantles against the allowance its repairs use, as the server
 * checks it at apply (`recordMacawSalvageUse`): each console once and two consoles on one ship each
 * cycle, and a second ship only when fuelled, two at most. The reason a request or apply would be
 * refused, in the server's order, or undefined when the allowance admits it.
 */
const MACAW_ALLOWANCE_COPY = {
  consoleUsed: 'Macaw has already repaired or dismantled this console this cycle. Choose another console.',
  shipFull: 'Macaw has already used both of its consoles on this ship this cycle. Its allowance resets next cycle.',
  needsFuel: 'Macaw has already worked on another ship this cycle. ' +
    'Dismantling on a second ship needs fuel from Team Phase maintenance.',
  shipsUsed: 'Macaw has already worked on two ships this cycle. Its allowance resets next cycle.',
} as const;

function macawAllowanceRefusal(
  session: GameSession | undefined,
  shipId: string | undefined,
  consoleId: string | undefined,
): string | undefined {
  if (!session || !shipId) return undefined;
  const ledger = parseMacawRepairLedger(session.macawRepairs);
  // A ledger from an earlier cycle is spent; an unreadable one is left to the server to refuse.
  if (!ledger || ledger.cycle !== session.currentTurn) return undefined;
  const host = ledger.hosts.find((entry) => entry.shipId === shipId);
  if (host) {
    if (consoleId && host.systemIds.includes(consoleId)) return MACAW_ALLOWANCE_COPY.consoleUsed;
    return host.systemIds.length >= 2 ? MACAW_ALLOWANCE_COPY.shipFull : undefined;
  }
  const shipsUsed = ledger.totalHostsUsed ?? ledger.hosts.length;
  if (shipsUsed === 1 && session.shuttleFuelled?.macaw !== true) return MACAW_ALLOWANCE_COPY.needsFuel;
  return shipsUsed >= 2 ? MACAW_ALLOWANCE_COPY.shipsUsed : undefined;
}

function connectionMessage(connection: Connection): string {
  if (connection === 'offline') return 'OFFLINE // reconnect before changing dismantling state.';
  if (connection === 'connecting') return 'CONNECTING // wait for a live facilitator connection.';
  return 'LIVE // server-verified player session.';
}

function useDismantlingInbox(
  sessionId: string,
  targetShipId: string | undefined,
  enabled: boolean,
) {
  const [inbox, setInbox] = useState<PermissionedDismantlingInbox | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setInbox(null);
    setError(null);
    if (!enabled || !targetShipId) return undefined;
    try {
      return subscribePermissionedDismantlingInbox(sessionId, targetShipId, {
        onInbox: setInbox,
        onError: setError,
      });
    } catch (reason) {
      setInbox(null);
      setError(errorMessage(reason));
      return undefined;
    }
  }, [sessionId, targetShipId, enabled]);

  return { inbox, error };
}

function ProposerPanel(props: ProposerProps) {
  const id = useId();
  const [targetConsoleId, setTargetConsoleId] = useState('');
  const [command, setCommand] = useState<DismantlingProposalCommand | null>(() =>
    readStoredProposal(props.sessionId, props.currentPlayerUid, props.craftId));
  const [replyStatus, setReplyStatus] = useState<'idle' | 'pending' | 'stale' | 'submitted' | 'applied'>('idle');
  // #679 round 13 (R1012-N1): whether the last request outcome is unknown. A request restored after
  // a reload has no known outcome; a reply or a confirmed refusal settles it.
  const [requestOutcomeUnknown, setRequestOutcomeUnknown] = useState(() =>
    readStoredProposal(props.sessionId, props.currentPlayerUid, props.craftId) !== null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const commands = useCommandClient();
  const targetShipId = command?.targetShipId ?? props.targetShipId;
  const subscriptionEnabled = Boolean(command && targetShipId && props.connection === 'live' && props.canAct);
  const { inbox: latestInbox, error: inboxError } = useDismantlingInbox(
    props.sessionId, targetShipId, subscriptionEnabled,
  );
  const inbox = latestInbox?.proposalId === command?.proposalId ? latestInbox : null;
  const damaged = new Set(props.damagedSystemIds);
  const eligibleSystems = props.targetSystems.filter((system) => !damaged.has(system.id));
  // #679 rounds 10-12: the server refuses a new request and its apply, for every craft, while a
  // pursuit emergency holds the fleet, so both close with the server's line beside them. The exact
  // retry of a request whose outcome is unknown stays open, as the server replays it before it checks
  // the pause; after a reply or a confirmed refusal it closes (round 13).
  const session = useSessionStore((state) => state.session);
  const fleetPause = fleetPauseNotice(session);
  const disabledBeforePause = !props.canAct || props.connection !== 'live' || !targetShipId ||
    eligibleSystems.length === 0 || busy;
  const disabled = disabledBeforePause || fleetPause !== undefined;
  // #691: a new Macaw request the allowance would refuse closes with its reason; the exact retry of a
  // sent request is the server's to replay. A consented apply closes the same way.
  const macawSession = props.craftId === 'macaw' ? session as GameSession | undefined : undefined;
  const proposalAllowance = command ? undefined
    : macawAllowanceRefusal(macawSession, targetShipId, targetConsoleId || undefined);
  const applyAllowance = inbox?.status === 'consented'
    ? macawAllowanceRefusal(macawSession, inbox.targetShipId, inbox.targetConsoleId) : undefined;
  const allowanceReason = inbox?.status === 'consented' ? applyAllowance : proposalAllowance;
  // Only a request whose last outcome is unknown keeps its exact retry open during the pause.
  const requestDisabled = command && requestOutcomeUnknown ? disabledBeforePause
    : disabled || proposalAllowance !== undefined;
  const copy = dismantlingCopy(props.craftId);
  // #645: the proposer reads the target console by its printed name, never its id.
  const consoleName = (consoleId: string) =>
    props.targetSystems.find((system) => system.id === consoleId)?.name ?? 'the requested console';
  const scrapReward = copy.reward?.resource === 'scrap';
  // #679: Macaw dismantles only in a live Coordination window, as the server decides it: a hold
  // with time left keeps it open; a spent hold, a passed deadline or an unreadable clock closes it.
  const applyTimed = props.craftId === 'macaw';
  const turnPhase = session?.turnPhase;
  const deadlinePassed = usePhaseWindowClosed(turnPhase, 'open', applyTimed);
  const cycle = session?.currentTurn;
  const cycleCurrent = typeof cycle === 'number' && Number.isSafeInteger(cycle) && cycle >= 1 &&
    turnPhase?.turn === cycle;
  const applyWindowOpen = !applyTimed || (!deadlinePassed && cycleCurrent &&
    liftedCoordinationOpen(turnPhase, sessionServerNow()));
  // #679 R89-S1: in Team Phase, or while a Wolf attack keeps Coordination restricted, the window is
  // still ahead in this cycle, and the consent carries the cycle, so the note says when it opens.
  const applyWindowAhead = applyTimed && !applyWindowOpen && !deadlinePassed && cycleCurrent &&
    turnPhase?.airspace.state === 'restricted';
  const applyClosedNotice = applyWindowOpen ? null : applyWindowAhead
    ? 'Macaw dismantling opens during Coordination Phase.'
    : phaseWindowClosedNotice('open', 'Macaw dismantling is');

  async function submitProposal(): Promise<void> {
    if (requestDisabled) return;
    const selectedCommand = command ?? {
      proposalId: actionId(),
      craftId: props.craftId,
      targetShipId: targetShipId!,
      targetConsoleId,
    };
    if (!selectedCommand.targetConsoleId || !eligibleSystems.some((system) => system.id === selectedCommand.targetConsoleId)) {
      setFeedback('Choose one undamaged target console before requesting permission.');
      return;
    }
    setCommand(selectedCommand);
    saveProposal(props.sessionId, props.currentPlayerUid, selectedCommand);
    setFeedback(null);
    setBusy(true);
    try {
      const outcome = await commands.send(permissionedDismantlingProposeAction(selectedCommand));
      if (outcome.kind === 'dropped') return;
      if (outcome.kind === 'error') {
        setRequestOutcomeUnknown(commandOutcomeUnknown(outcome.error));
        setFeedback(outcome.error.message);
        return;
      }
      setRequestOutcomeUnknown(false);
      const result = outcome.reply;
      if (result.status === 'stale') {
        setReplyStatus('stale');
        setFeedback('The current shuttle control changed. Refresh before making a new request.');
      } else {
        setReplyStatus('submitted');
        setFeedback(`Request sent at target revision ${result.targetRevision}; waiting for the ${vesselName(selectedCommand.targetShipId)} player.`);
      }
    } catch (error) {
      // The client refused to build the request, so nothing was sent.
      setRequestOutcomeUnknown(false);
      setFeedback(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function applyConsent(): Promise<void> {
    if (!inbox || inbox.status !== 'consented' || !props.canAct || !applyWindowOpen || fleetPause || applyAllowance ||
        busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const outcome = await commands.send(permissionedDismantlingApplyAction(inbox));
      if (outcome.kind === 'dropped') return;
      if (outcome.kind === 'error') {
        setFeedback(outcome.error.message);
        return;
      }
      const result = outcome.reply;
      setReplyStatus('applied');
      setFeedback(scrapReward
        ? `Applied // ${consoleName(result.targetConsoleId)} damaged // ${result.scrapGain} Scrap // Capybara now has ${result.scrapAfter}.`
        : `Applied // ${consoleName(result.targetConsoleId)} damaged // ${result.materialGain} materials // target now has ${result.materialsAfter}.`);
    } catch (error) {
      setFeedback(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function resetProposal(): void {
    clearStoredProposal(props.sessionId, props.currentPlayerUid, props.craftId);
    setCommand(null);
    setReplyStatus('idle');
    setFeedback(null);
    setTargetConsoleId('');
  }

  return (
    <section className="permissioned-dismantling cic-frame" aria-label="Permissioned dismantling proposal">
      <p className="permissioned-dismantling__eyebrow">
        {copy.craftName.toUpperCase()} // EXACT TARGET CONSENT
      </p>
      <h3>Permissioned dismantling</h3>
      {scrapReward ? <>
        <p className="permissioned-dismantling__rule">
          Instead of repairing, damage one undamaged console on this docked ship for {copy.gainLabel}. It uses {copy.craftName}’s repair allowance for this Coordination window.
        </p>
        <p className="permissioned-dismantling__rule">
          Another player on that ship must approve this exact request, not you, even when {copy.craftName} is docked at the Capybara.
        </p>
      </> : (
        <p className="permissioned-dismantling__rule">
          Damage one undamaged console on this docked ship for {copy.gainLabel} only after its player approves this exact request.
        </p>
      )}
      <p className="permissioned-dismantling__connection" role="status">{connectionMessage(props.connection)}</p>
      {!targetShipId ? <p>No target ship is docked. Dock this craft before requesting permission.</p> : <>
        <label className="permissioned-dismantling__field">
          Undamaged target console
          <select value={command?.targetConsoleId ?? targetConsoleId}
            onChange={(event) => setTargetConsoleId(event.target.value)}
            disabled={Boolean(command) || disabled}>
            <option value="">Choose a console</option>
            {props.targetSystems.map((system) => (
              <option key={system.id} value={system.id} disabled={damaged.has(system.id)}>
                {system.name}{damaged.has(system.id) ? ' // already damaged' : ''}
              </option>
            ))}
          </select>
        </label>
        <p className="permissioned-dismantling__guidance" id={`${id}-proposal-help`}>The target-ship player acts next: they grant or decline permission. Sending a request does not damage the console or add {copy.resourceLabel}.</p>
        {fleetPause && <p className="permissioned-dismantling__guidance" id={`${id}-fleet-pause`} role="status">{fleetPause}</p>}
        {allowanceReason && <p className="permissioned-dismantling__guidance" id={`${id}-macaw-allowance`} role="status">
          {allowanceReason}
        </p>}
        <div className="permissioned-dismantling__actions">
          {(!inbox || inbox.status === 'pending') ? (
            <button className="cic-action-button" type="button" aria-describedby={[`${id}-proposal-help`,
              ...(fleetPause ? [`${id}-fleet-pause`] : []), ...(proposalAllowance ? [`${id}-macaw-allowance`] : [])].join(' ')}
              onClick={() => void submitProposal()}
              disabled={requestDisabled || (!command && !targetConsoleId)}>
              {busy ? 'Sending permission request…' : command ? 'Retry the same permission request' : 'Request target-player permission'}
            </button>
          ) : null}
          {inbox?.status === 'consented' && (
            <button className="cic-action-button" type="button" onClick={() => void applyConsent()}
              // 0.6.4 (#691 review N6): every reason it is closed for, joined as the request button joins them.
              aria-describedby={[...(fleetPause ? [`${id}-fleet-pause`] : []),
                ...(applyAllowance ? [`${id}-macaw-allowance`] : []),
                ...(applyClosedNotice && !fleetPause ? [`${id}-apply-window`] : [])].join(' ') || undefined}
              disabled={!props.canAct || !applyWindowOpen || fleetPause !== undefined || applyAllowance !== undefined || busy}>
              {busy ? 'Applying approved dismantling…' : 'Apply consented dismantling'}
            </button>
          )}
          {(replyStatus === 'stale' || inbox?.status === 'applied' || inbox?.status === 'declined' || inbox?.status === 'revoked') && (
            <button className="cic-text-button" type="button" onClick={resetProposal} disabled={busy}>
              {inbox?.status === 'revoked' || inbox?.status === 'declined' ? 'Start a new permission request' : 'Start another request'}
            </button>
          )}
        </div>
        {inbox?.status === 'pending' && <p className="permissioned-dismantling__status" role="status">
          Awaiting the {vesselName(targetShipId)} player’s approval for {consoleName(inbox.targetConsoleId)} // target revision {inbox.targetRevision}.
        </p>}
        {inbox?.status === 'consented' && <p className="permissioned-dismantling__status" role="status">
          Consent received from the target ship // apply this exact request to finish it.
        </p>}
        {inbox?.status === 'consented' && applyClosedNotice && !fleetPause && (
          <p className="permissioned-dismantling__guidance" id={`${id}-apply-window`} role="status">
            {applyClosedNotice}
          </p>
        )}
        {inbox?.status === 'revoked' && <p className="permissioned-dismantling__status" role="alert">
          The target player revoked consent. The damage and resource stores are unchanged.
        </p>}
        {inbox?.status === 'declined' && <p className="permissioned-dismantling__status" role="alert">
          The target player declined this request. The damage and resource stores are unchanged.
        </p>}
        {inbox?.status === 'applied' && <p className="permissioned-dismantling__status" role="status">
          Applied // {consoleName(inbox.targetConsoleId)} damaged // {inboxRewardSummary(inbox)}.
        </p>}
      </>}
      {feedback && <p className="permissioned-dismantling__feedback" role={replyStatus === 'stale' ? 'alert' : 'status'}>{feedback}</p>}
      {(inboxError || (!props.canAct && props.connection === 'live')) && (
        <p className="permissioned-dismantling__guidance" role="status">
          {inboxError ?? 'A live facilitator connection and current shuttle authority are required.'}
        </p>
      )}
      {replyStatus === 'submitted' && !inbox && <p className="permissioned-dismantling__status" role="status">
        Request recorded // waiting for the target-ship decision.
      </p>}
    </section>
  );
}

function TargetPanel(props: TargetProps) {
  const id = useId();
  const connection = props.connection ?? 'live';
  const canAct = props.canAct ?? true;
  const { inbox, error } = useDismantlingInbox(
    props.sessionId, props.targetShipId, canAct && connection === 'live',
  );
  const [consentId, setConsentId] = useState<string | null>(null);
  // #679 round 13 (R1012-N1): whether the last consent outcome is unknown.
  const [consentOutcomeUnknown, setConsentOutcomeUnknown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const commands = useCommandClient();

  useEffect(() => {
    setConsentId(null);
    setConsentOutcomeUnknown(false);
    setFeedback(null);
  }, [inbox?.proposalId]);
  const ownRequest = Boolean(inbox && props.currentPlayerUid && inbox.proposerUid === props.currentPlayerUid);
  const copy = inbox ? dismantlingCopy(inbox.craftId) : undefined;
  const holderLabel = copy?.reward?.resource === 'scrap' ? copy.holderLabel : 'craft holder';
  // #645: the target player reads the craft and their own ship's console by printed names, never ids.
  const consoleName = (consoleId: string) => shipSystemName(props.targetShipId, consoleId);
  // #679 rounds 10-12: the server refuses consent, for every craft, while a pursuit emergency holds
  // the fleet, so Grant closes with the server's line; declining stays open, as the server allows it.
  // The exact retry of a consent whose outcome is unknown stays open, as the server replays it
  // before the pause; after a confirmed refusal it closes (round 13).
  const session = useSessionStore((state) => state.session);
  const consentPause = inbox ? fleetPauseNotice(session) : undefined;
  const grantPaused = consentPause !== undefined && !(consentId && consentOutcomeUnknown);

  async function grantConsent(): Promise<void> {
    if (!inbox || inbox.status !== 'pending' || !canAct || grantPaused || busy) return;
    const stableConsentId = consentId ?? actionId();
    setConsentId(stableConsentId);
    setBusy(true);
    setFeedback(null);
    try {
      const outcome = await commands.send(permissionedDismantlingConsentAction({ inbox, consentId: stableConsentId }));
      if (outcome.kind === 'error') {
        setConsentOutcomeUnknown(commandOutcomeUnknown(outcome.error));
        setFeedback(outcome.error.message);
      } else if (outcome.kind === 'reply') {
        setConsentOutcomeUnknown(false);
        setFeedback('Consent recorded // the original proposer may apply this exact request.');
      }
    } catch (reason) {
      setConsentOutcomeUnknown(false);
      setFeedback(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function declineRequest(): Promise<void> {
    if (!inbox || inbox.status !== 'pending' || !canAct || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const outcome = await commands.send(permissionedDismantlingDeclineAction({ inbox }));
      // The server-verified inbox projection confirms the terminal decision.
      if (outcome.kind === 'error') setFeedback(outcome.error.message);
    } catch (reason) {
      setFeedback(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function revokeConsent(): Promise<void> {
    if (!inbox || inbox.status !== 'consented' || !canAct || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const outcome = await commands.send(permissionedDismantlingRevokeAction({ inbox }));
      if (outcome.kind === 'error') setFeedback(outcome.error.message);
      else if (outcome.kind === 'reply') setFeedback('Consent revoked // this request can no longer damage the target console.');
    } catch (reason) {
      setFeedback(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="permissioned-dismantling permissioned-dismantling--target cic-frame"
      aria-label="Permissioned dismantling request">
      <p className="permissioned-dismantling__eyebrow">
        TARGET SHIP // {copy?.reward?.resource === 'scrap' ? copy.craftName.toUpperCase() : 'ENGINEERING'} CONSENT
      </p>
      <h3>Permissioned dismantling request</h3>
      <p className="permissioned-dismantling__connection" role="status">{connectionMessage(connection)}</p>
      {inbox?.status === 'pending' && <p className="permissioned-dismantling__request">
        {vesselName(inbox.craftId)} // {consoleName(inbox.targetConsoleId)} // +{copy?.gainLabel} // target revision {inbox.targetRevision}
      </p>}
      {inbox?.status === 'pending' && ownRequest ? (
        <p className="permissioned-dismantling__status" role="status">
          You sent this request. Another Capybara player assigned to this ship must approve or decline it.
        </p>
      ) : null}
      {inbox?.status === 'pending' && !ownRequest ? <>
        <p>Only this target-ship player can approve or decline. The proposal applies only to the console and current state shown above.</p>
        <p className="permissioned-dismantling__guidance" id={`${id}-consent-help`}>Granting permission does not damage the console yet. The {holderLabel} acts next: applying permission damages the selected console and adds {copy?.destinationGainLabel}.</p>
        <p className="permissioned-dismantling__guidance" id={`${id}-decline-help`}>Declining ends this request. The craft holder must send a new proposal to ask again.</p>
        {consentPause && <p className="permissioned-dismantling__guidance" id={`${id}-fleet-pause`} role="status">{consentPause}</p>}
        <button className="cic-action-button" type="button" onClick={() => void grantConsent()}
          aria-describedby={consentPause ? `${id}-consent-help ${id}-fleet-pause` : `${id}-consent-help`}
          disabled={!canAct || busy || grantPaused ||
            Boolean(consentId && feedback?.startsWith('Consent recorded'))}>
          {busy ? 'Recording consent…' : consentId ? 'Retry this consent decision' : 'Grant permission'}
        </button>
        <button className="cic-text-button" type="button" aria-describedby={`${id}-decline-help`} onClick={() => void declineRequest()}
          disabled={!canAct || busy}>
          {busy ? 'Declining request…' : 'Decline request'}
        </button>
      </> : null}
      {inbox?.status === 'consented' && <>
        <p className="permissioned-dismantling__status" role="status">Consent recorded // waiting for the {copy?.reward?.resource === 'scrap' ? copy.craftName : 'engineering-craft'} holder to apply.</p>
        {!ownRequest && <button className="cic-text-button" type="button" onClick={() => void revokeConsent()} disabled={!canAct || busy}>
          {busy ? 'Revoking consent…' : 'Revoke consent'}
        </button>}
      </>}
      {inbox?.status === 'revoked' && <p className="permissioned-dismantling__status" role="alert">
        The previous consent was revoked. The craft holder must submit a new request.
      </p>}
      {inbox?.status === 'declined' && <p className="permissioned-dismantling__status" role="alert">
        Request declined // the craft holder must submit a new request.
      </p>}
      {inbox?.status === 'applied' && <p className="permissioned-dismantling__status" role="status">
        Applied // {consoleName(inbox.targetConsoleId)} damaged // {isScrapDismantlingInbox(inbox)
          ? `${inbox.scrapGain} Scrap added to the Capybara (balance ${inbox.scrapAfter ?? 'pending'})`
          : `${inbox.materialGain} materials added to the ship`}.
      </p>}
      {!inbox && !error && canAct && connection === 'live' && (
        <p className="permissioned-dismantling__status" role="status">No permissioned dismantling request is pending for this ship.</p>
      )}
      {(!canAct || connection !== 'live') && <p className="permissioned-dismantling__guidance" role="status">
        A live facilitator connection and current target-ship player authority are required to read or decide.
      </p>}
      {(error || feedback) && <p className="permissioned-dismantling__feedback" role={error ? 'alert' : 'status'}>{error ?? feedback}</p>}
    </section>
  );
}

export default function PermissionedDismantlingPanel(props: Props) {
  return props.mode === 'proposer'
    ? <ProposerPanel {...props} />
    : <TargetPanel {...props} />;
}
