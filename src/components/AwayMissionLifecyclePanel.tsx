import { useId, useMemo, useState, type ReactNode } from 'react';
import './AwayMissionLifecyclePanel.css';
import { caughtErrorMessage } from '@/lib/commandClient';
import { fleetGroupReaderName } from '@/lib/fleetPartName';
import { personName, vesselName } from '@/lib/personName';
import { useSessionStore } from '@/store/useSessionStore';

interface PublicOpportunity {
  readonly id: string;
  readonly label: string;
}

interface PrivateMissionCard {
  readonly id: string;
  readonly value: number;
  readonly status: 'remaining' | 'discarded' | 'assigned';
  readonly opportunityId: string | null;
}

interface PrivateMissionState {
  readonly assignmentCommitted?: boolean;
  readonly missionId: string;
  readonly participantUid: string;
  readonly revision: number;
  readonly phase: string;
  readonly cards: readonly PrivateMissionCard[];
  readonly reclamatorSalvage?: Readonly<{
    opportunityId: string;
    choices: readonly Readonly<{ cardId: string; resource: 'food' | 'water' | 'materials' }>[];
  }> | null;
}

interface PublicMissionState {
  readonly explorationAppliedOpportunityIds?: readonly string[];
  readonly missionId: string;
  readonly groupId: string;
  readonly siteCode: string;
  readonly revision: number;
  readonly phase: string;
  readonly status: 'active' | 'resolved' | 'complete';
  readonly overrun: boolean;
  readonly missionLeaderUid: string;
  readonly participantCount: number;
  readonly opportunities: readonly PublicOpportunity[];
  readonly requestCounts: readonly Readonly<{ participantUid: string; count: number }>[];
  readonly outcomes: readonly Readonly<{
    opportunityId: string;
    total: number;
    outcome: string;
  }>[] | null;
  readonly rewards: readonly Readonly<{
    opportunityId: string;
    resources: Readonly<Record<string, number>>;
  }>[] | null;
  readonly specialRewards?: readonly Readonly<{
    opportunityId: string;
    resources: Readonly<Record<string, number>>;
  }>[] | null;
  readonly custody: Readonly<{ status: string; holderUid: string; shipId: string | null }>;
  readonly legalDropOffShipIds: readonly string[];
}

export interface AwayMissionLifecycleActions {
  readonly requestExtraCards: (count: number) => Promise<unknown>;
  readonly distributeExtraCard: (participantUid: string, opportunityId: string) => Promise<unknown>;
  readonly openDiscards: () => Promise<unknown>;
  readonly discardCard: (cardId: string) => Promise<unknown>;
  readonly reclamatorSalvage?: (
    opportunityId: string,
    choices: readonly Readonly<{ cardId: string; resource: 'food' | 'water' | 'materials' }>[],
  ) => Promise<unknown>;
  readonly assignCards: (placements: readonly Readonly<{ cardId: string; opportunityId: string }>[]) => Promise<unknown>;
  readonly addFacilitatorCards: () => Promise<unknown>;
  readonly resolve: () => Promise<unknown>;
  readonly exploreSystems?: (opportunityId: string, targetCoordinates: readonly string[]) => Promise<unknown>;
  readonly dropOff: (shipId: string) => Promise<unknown>;
  readonly facilitatorDropOff?: (shipId: string) => Promise<unknown>;
}

export interface AwayMissionLifecyclePanelProps {
  readonly actorUid: string;
  readonly isGm: boolean;
  readonly isMissionLeader: boolean;
  /** Server-projected role/craft eligibility for showing the special action. */
  readonly canUseReclamator?: boolean;
  readonly publicState: PublicMissionState;
  readonly privateState: PrivateMissionState | null;
  readonly actions: AwayMissionLifecycleActions;
  /** Safe, actor-scoped selections retained only while this panel is unmounted. */
  readonly initialAssignmentPlacements?: Readonly<Record<string, string>>;
  readonly onAssignmentPlacementsChange?: (placements: Readonly<Record<string, string>>) => void;
  /**
   * Facilitator only: ships in play that may take the rewards because no ship
   * the Mission Leader could choose is still in play (#598). Empty otherwise.
   */
  readonly facilitatorDropOffShipIds?: readonly string[];
  /** Facilitator-only content shown inside this mission's frame. */
  readonly children?: ReactNode;
}

export default function AwayMissionLifecyclePanel({
  actorUid,
  isGm,
  isMissionLeader,
  canUseReclamator = false,
  publicState,
  privateState,
  actions,
  initialAssignmentPlacements = {},
  onAssignmentPlacementsChange,
  facilitatorDropOffShipIds = [],
  children,
}: AwayMissionLifecyclePanelProps) {
  const id = useId();
  // #645: the mission's part of the fleet, named for this reader and never by its group id.
  const session = useSessionStore((state) => state.session);
  const readerGroupId = useSessionStore((state) => state.me?.fleetGroupId);
  const partName = fleetGroupReaderName(publicState.groupId, session, { isGm, fleetGroupId: readerGroupId });
  // #645 F2: people by the seat they hold (a member reads the seats of their own part), never by uid.
  const seats = useSessionStore((state) => state.seats);
  const nameOf = (uid: string, fallback?: string) => personName(uid, { readerUid: isGm ? null : actorUid, seats, fallback });
  // A participant the reader cannot name still reads apart from the others, so a choice stays possible.
  const participantName = (uid: string) => nameOf(uid,
    `Crew member ${publicState.requestCounts.findIndex(({ participantUid }) => participantUid === uid) + 1}`);
  const missionTitle = `Away mission // system ${publicState.siteCode}`;
  const leaderLine = !isGm && publicState.missionLeaderUid === actorUid
    ? 'You are the Mission Leader' : `Mission Leader // ${nameOf(publicState.missionLeaderUid)}`;
  const [extraCount, setExtraCount] = useState(1);
  const [recipientUid, setRecipientUid] = useState('');
  const [distributionOpportunity, setDistributionOpportunity] = useState('');
  const [placements, setPlacements] = useState<Record<string, string>>(() => ({ ...initialAssignmentPlacements }));
  const [reclamatorChoices, setReclamatorChoices] = useState<Record<string, 'food' | 'water' | 'materials'>>({});
  const [reclamatorOpportunityId, setReclamatorOpportunityId] = useState('');
  const [dropOffShipId, setDropOffShipId] = useState('');
  const [facilitatorShipId, setFacilitatorShipId] = useState('');
  const [explorationTargets, setExplorationTargets] = useState<Record<string, readonly [string, string]>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const ownPrivateState = !isGm && privateState?.participantUid === actorUid &&
    privateState.missionId === publicState.missionId ? privateState : null;
  const remainingCards = useMemo(
    () => ownPrivateState?.cards.filter(({ status }) => status === 'remaining') ?? [],
    [ownPrivateState],
  );
  const usedOpportunityIds = useMemo(() => new Set(
    Object.entries(placements).filter(([, opportunityId]) => opportunityId).map(([, opportunityId]) => opportunityId),
  ), [placements]);
  const requestOptions = isMissionLeader ? publicState.requestCounts : [];
  const legalDropOffIds = isMissionLeader ? publicState.legalDropOffShipIds : [];

  const run = async (operation: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await operation();
    } catch (error) {
      setMessage(caughtErrorMessage(error, 'The away mission action could not be completed.'));
    } finally {
      setBusy(false);
    }
  };

  const submitAssignments = () => {
    const assigned = remainingCards.flatMap((card) => {
      const opportunityId = placements[card.id];
      return opportunityId ? [{ cardId: card.id, opportunityId }] : [];
    });
    if (assigned.length !== remainingCards.length) {
      setMessage('Choose one opportunity for each remaining card before submitting.');
      return;
    }
    void run(() => actions.assignCards(assigned));
  };

  const chosenDropOffShipId = dropOffShipId || legalDropOffIds[0] || '';
  const facilitatorShipIds = isGm && actions.facilitatorDropOff ? facilitatorDropOffShipIds : [];
  const chosenFacilitatorShipId = facilitatorShipIds.includes(facilitatorShipId)
    ? facilitatorShipId : facilitatorShipIds[0] ?? '';
  const privateDiscardComplete = ownPrivateState?.cards.some(({ status }) => status === 'discarded') === true;
  const assignmentPhase = ownPrivateState?.assignmentCommitted !== true &&
    (publicState.phase === 'assignment-ready' || publicState.phase === 'assigning');

  return (
    <section className="away-mission-lifecycle cic-frame" aria-label={missionTitle}>


      <header className="away-mission-lifecycle__header">
        <div>
          <h2 className="gm-console__section-title">{missionTitle}</h2>
          <p className="gm-console__hint">
            {partName} // {leaderLine}
            {publicState.overrun ? ' // continuing after Team Phase' : ''}
          </p>
        </div>
        <p className="gm-console__status" role="status">{publicState.status} // {publicState.phase}</p>
      </header>

      <div className="away-mission-lifecycle__grid" aria-label="Mission opportunities">
        {publicState.opportunities.map((opportunity) => (
          <article className="away-mission-lifecycle__opportunity" key={opportunity.id}>
            <h3>{opportunity.id}</h3>
            <p>{opportunity.label}</p>
            {publicState.outcomes?.find(({ opportunityId }) => opportunityId === opportunity.id) && (
              <p className="away-mission-lifecycle__result">
                {publicState.outcomes.find(({ opportunityId }) => opportunityId === opportunity.id)?.outcome.replace('-', ' ')}
                {' // total '}{publicState.outcomes.find(({ opportunityId }) => opportunityId === opportunity.id)?.total}
              </p>
            )}
            {publicState.rewards?.find(({ opportunityId }) => opportunityId === opportunity.id) && (
              <p>
                Reward // {Object.entries(publicState.rewards.find(({ opportunityId }) => opportunityId === opportunity.id)!.resources)
                  .map(([resource, amount]) => `${resource} ${amount}`).join(' // ') || 'printed effect'}
              </p>
            )}
            {isGm && actions.exploreSystems && publicState.status === 'resolved' &&
              ((publicState.siteCode === 'D' && opportunity.id === 'D-3') ||
                (publicState.siteCode === 'E' && opportunity.id === 'E-3')) &&
              publicState.outcomes?.some(result => result.opportunityId === opportunity.id &&
                ['success', 'critical-success'].includes(result.outcome)) &&
              !publicState.explorationAppliedOpportunityIds?.includes(opportunity.id) && (
                <fieldset disabled={busy} className="away-mission-lifecycle__actions">
                  <legend>Explore two {publicState.siteCode === 'E' ? 'Wolf ' : ''}systems</legend>
                  <p>Enter two distinct coordinates on the locked chart. Knowledge goes to this mission's participants.</p>
                  {[0, 1].map(index => (
                    <label key={index}>
                      {index === 0 ? 'First' : 'Second'} system coordinate
                      <input aria-label={`${index === 0 ? 'First' : 'Second'} system coordinate for ${opportunity.id}`}
                        inputMode="numeric" maxLength={4} value={explorationTargets[opportunity.id]?.[index] ?? ''}
                        onChange={event => setExplorationTargets(current => {
                          const pair: [string, string] = [...(current[opportunity.id] ?? ['', ''])];
                          pair[index] = event.target.value;
                          return { ...current, [opportunity.id]: pair };
                        })} />
                    </label>
                  ))}
                  <button type="button" aria-label={`Apply exploration reward ${opportunity.id}`}
                    disabled={busy || !explorationTargets[opportunity.id]?.every(coordinate => /^\d{4}$/.test(coordinate)) ||
                      new Set(explorationTargets[opportunity.id]).size !== 2}
                    onClick={() => void run(() => actions.exploreSystems!(opportunity.id, explorationTargets[opportunity.id]!))}>
                    Apply exploration reward
                  </button>
                </fieldset>
              )}
          </article>
        ))}
      </div>

      {publicState.specialRewards?.map((reward) => (
        <p className="away-mission-lifecycle__result" key={`reclamator-${reward.opportunityId}`}>
          {`Reclamator salvage // ${reward.opportunityId} // ${Object.entries(reward.resources)
            .map(([resource, amount]) => `${resource} ${amount}`).join(' // ')}`}
        </p>
      ))}

      {ownPrivateState && (
        <section className="away-mission-lifecycle__private" aria-label="Your private mission cards">
          <h3>Your private hand</h3>
          {privateDiscardComplete && <p className="gm-console__status" role="status">Private discard recorded.</p>}
          {ownPrivateState.reclamatorSalvage && (
            <p className="gm-console__status" role="status">
              Warrior Reclamator // {ownPrivateState.reclamatorSalvage.opportunityId} // per-card choices saved privately.
            </p>
          )}
          {ownPrivateState.cards.length === 0 && <p className="away-mission-lifecycle__muted">No private cards remain.</p>}
          <div className="away-mission-lifecycle__grid">
            {ownPrivateState.cards.map((card) => (
              <article className="away-mission-lifecycle__card" key={card.id} aria-label={`Private card ${card.id}`}>
                <strong>{card.id}</strong><span> // value {card.value}</span>
                {card.status === 'discarded' && <p className="away-mission-lifecycle__muted">Discarded privately</p>}
                {card.status === 'assigned' && <p className="away-mission-lifecycle__muted">Assigned face down</p>}
                {publicState.phase === 'discarding' && !privateDiscardComplete && card.status === 'remaining' && (
                  <button type="button" onClick={() => void run(() => actions.discardCard(card.id))} disabled={busy}>
                    Discard {card.id} secretly
                  </button>
                )}
                {assignmentPhase && card.status === 'remaining' && (
                  <label>
                    Opportunity for {card.id}
                    <select
                      value={placements[card.id] ?? ''}
                      onChange={(event) => {
                        const next = { ...placements, [card.id]: event.target.value };
                        setPlacements(next);
                        onAssignmentPlacementsChange?.(next);
                      }}
                      disabled={busy}
                    >
                      <option value="">Choose an opportunity</option>
                      {publicState.opportunities.map((opportunity) => (
                        <option
                          key={opportunity.id}
                          value={opportunity.id}
                          disabled={usedOpportunityIds.has(opportunity.id) && placements[card.id] !== opportunity.id}
                        >
                          {opportunity.id} // {opportunity.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </article>
            ))}
          </div>
          {assignmentPhase && (<>
            <p className="away-mission-lifecycle__muted" id={`${id}-assignment-help`}>Assign every remaining card to a different opportunity. Your submitted cards stay face down. When the rest of the team finishes, the console automatically adds facilitator cards and resolves the mission outcomes.</p>
            <button type="button" onClick={submitAssignments} disabled={busy} aria-describedby={`${id}-assignment-help`}>
              Submit mission assignments
            </button>
          </>)}
          {ownPrivateState.assignmentCommitted === true && publicState.status === 'active' && (
            <p role="status" aria-label="Your mission assignment">Your assignment is committed // waiting for the team</p>
          )}
          {publicState.phase === 'discarding' && canUseReclamator && !ownPrivateState.reclamatorSalvage &&
            remainingCards.length > 0 && (
              <section className="away-mission-lifecycle__reclamator" aria-label="Warrior Reclamator salvage">
                <h4>Warrior Reclamator // one salvage opportunity</h4>
                <p className="away-mission-lifecycle__muted">Gain one material plus your choice of one food or water for every card. Using this action consumes the entire hand.</p>
                <label>
                  Reclamator salvage opportunity
                  <select value={reclamatorOpportunityId} onChange={(event) => setReclamatorOpportunityId(event.target.value)}>
                    <option value="">Choose one opportunity</option>
                    {publicState.opportunities.map(({ id }) => <option key={id} value={id}>{id}</option>)}
                  </select>
                </label>
                <div className="away-mission-lifecycle__grid">
                  {remainingCards.map((card) => (
                    <label className="away-mission-lifecycle__card" key={`reclamator-${card.id}`}>
                      Resource for {card.id}
                      <select
                        value={reclamatorChoices[card.id] ?? ''}
                        onChange={(event) => {
                          const resource = event.target.value as 'food' | 'water' | 'materials' | '';
                          setReclamatorChoices((current) => {
                            const next = { ...current };
                            if (resource) next[card.id] = resource;
                            else delete next[card.id];
                            return next;
                          });
                        }}
                      >
                        <option value="">Choose a resource</option>
                        <option value="food">Food</option>
                        <option value="water">Water</option>
                        </select>
                    </label>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={busy || !reclamatorOpportunityId || remainingCards.some(({ id }) => !reclamatorChoices[id]) ||
                    !actions.reclamatorSalvage}
                  onClick={() => {
                    if (!actions.reclamatorSalvage) return;
                    const choices = remainingCards.map(({ id }) => ({ cardId: id, resource: reclamatorChoices[id]! }));
                    void run(() => actions.reclamatorSalvage!(reclamatorOpportunityId, choices));
                  }}
                >
                  Salvage entire hand with Warrior Reclamator
                </button>
              </section>
            )}
          {publicState.phase === 'awaiting-card-selection' && (
            <div className="away-mission-lifecycle__actions">
              <label>
                Extra cards to request
                <input type="number" min={1} max={publicState.opportunities.length} value={extraCount}
                  onChange={(event) => setExtraCount(Number(event.target.value))} />
              </label>
              <button type="button" onClick={() => void run(() => actions.requestExtraCards(extraCount))} disabled={busy}>
                Request extra cards privately
              </button>
            </div>
          )}
        </section>
      )}

      {isMissionLeader && requestOptions.length > 0 && (
        <section aria-label="Blind extra card requests">
          <h3>Private requests // counts only</h3>
          <ul>
            {requestOptions.map(({ participantUid, count }) => (
              <li key={participantUid}>{participantName(participantUid)} // requested {count} extra card{count === 1 ? '' : 's'}</li>
            ))}
          </ul>
          {publicState.phase === 'awaiting-card-selection' && (
            <div className="away-mission-lifecycle__actions">
              <label>
                Participant for extra card
                <select value={recipientUid} onChange={(event) => setRecipientUid(event.target.value)}>
                  <option value="">Choose participant</option>
                  {requestOptions.map(({ participantUid }) => <option key={participantUid} value={participantUid}>{participantName(participantUid)}</option>)}
                </select>
              </label>
              <label>
                Opportunity for blind extra card
                <select value={distributionOpportunity} onChange={(event) => setDistributionOpportunity(event.target.value)}>
                  <option value="">Choose opportunity</option>
                  {publicState.opportunities.map(({ id }) => <option key={id} value={id}>{id}</option>)}
                </select>
              </label>
              <button type="button" disabled={busy || !recipientUid || !distributionOpportunity}
                onClick={() => void run(() => actions.distributeExtraCard(recipientUid, distributionOpportunity))}>
                Distribute one card blindly
              </button>
            </div>
          )}
        </section>
      )}

      {isGm && publicState.status === 'active' && publicState.phase === 'awaiting-card-selection' && (
        <button type="button" onClick={() => void run(actions.openDiscards)} disabled={busy}>
          Open private discards
        </button>
      )}
      {isGm && publicState.status === 'active' && publicState.phase === 'assignments-complete' && (
        <button type="button" onClick={() => void run(actions.addFacilitatorCards)} disabled={busy}>
          Add facilitator cards
        </button>
      )}
      {isGm && publicState.status === 'active' && publicState.phase === 'facilitator-cards-added' && (
        <button type="button" onClick={() => void run(actions.resolve)} disabled={busy}>
          Resolve away mission
        </button>
      )}

      {publicState.status === 'resolved' && isMissionLeader && legalDropOffIds.length > 0 && (
        <section aria-label="Mission reward custody">
          <p className="gm-console__status">Mission Leader custody // held by {nameOf(publicState.custody.holderUid)}</p>
          <div className="away-mission-lifecycle__actions">
            <label>
              Ship for reward drop-off
              <select value={chosenDropOffShipId} onChange={(event) => setDropOffShipId(event.target.value)}>
                {legalDropOffIds.map((shipId) => <option key={shipId} value={shipId}>{vesselName(shipId)}</option>)}
              </select>
            </label>
            <button type="button" aria-label="Drop mission rewards at selected ship" disabled={busy || !chosenDropOffShipId}
              onClick={() => void run(() => actions.dropOff(chosenDropOffShipId))}>
              Drop mission rewards at selected ship
            </button>
          </div>
        </section>
      )}

      {publicState.status === 'resolved' && facilitatorShipIds.length > 0 && (
        <section aria-label="Facilitator reward delivery">
          <p className="gm-console__status">
            No ship the Mission Leader can reach is still in play // Choose a ship in play for the rewards.
          </p>
          <div className="away-mission-lifecycle__actions">
            <label>
              Ship in play for the rewards
              <select value={chosenFacilitatorShipId} onChange={(event) => setFacilitatorShipId(event.target.value)}>
                {facilitatorShipIds.map((shipId) => <option key={shipId} value={shipId}>{vesselName(shipId)}</option>)}
              </select>
            </label>
            <button type="button" disabled={busy || !chosenFacilitatorShipId}
              onClick={() => void run(() => actions.facilitatorDropOff!(chosenFacilitatorShipId))}>
              Deliver mission rewards to selected ship
            </button>
          </div>
        </section>
      )}

      {publicState.status === 'complete' && publicState.custody.shipId && (
        <p className="gm-console__status" role="status" aria-label="Mission reward delivery">
          Mission rewards delivered to {vesselName(publicState.custody.shipId)} // custody complete
        </p>
      )}
      {children}
      {message && <p className="gm-console__status" role="alert">{message}</p>}
    </section>
  );
}
