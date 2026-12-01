import { useEffect, useMemo, useRef, useState } from 'react';
import AwayMissionLifecyclePanel from './AwayMissionLifecyclePanel';
import { createCurrentAwayMissionLifecycleActions, type AwayMissionPublicState } from '@/lib/awayMissionLifecycleService';
import { selectIsGm, useSessionStore } from '@/store/useSessionStore';
import { AWAY_MISSION_LIFECYCLE_WORKSPACE_STYLES } from './AwayMissionLifecycleWorkspace';
import { missionOverrunForCurrentPhase } from '@/lib/awayMissionPresentation';
import { useCommandClient } from '@/lib/commandClientContext';
import type { GameSession, AwayMissionHandPointer } from '@/types/game';
import { awayMissionSecretRollRead, facilitatorDropOffShipsRead, hasCommittedSecretRoll, type AwayMissionSecretRoll } from '@/lib/awayMissionSecretRoll';

/**
 * `serverDeliveryCheck` names when this console cannot decide the delivery
 * itself: the leader's frozen drop-off ships are still in play, and only the
 * server knows whether they have all moved away from the mission's system
 * (#620). Its value changes whenever one of those ships moves, so the read
 * repeats.
 */
type FacilitatorMissionView = Readonly<{ state: AwayMissionPublicState; facilitatorDropOffShipIds: readonly string[];
  serverDeliveryCheck: string | null }>;

/**
 * #598, #605: the ships in play a facilitator may deliver a resolved mission
 * to, only when the Mission Leader has no ship to choose: the mission froze
 * none at resolution, or every ship in the leader's own projection has left the
 * fleet's play. The server makes the same choice, and also lets the
 * facilitator deliver when the leader's ships have moved away from the
 * mission's system, which this console cannot see: for that it asks the
 * server (`serverDeliveryCheck`).
 */
function facilitatorDropOffShipIds(
  state: AwayMissionPublicState, leaderChoices: readonly string[], session: GameSession | null,
): readonly string[] {
  const closures = session?.shipActionClosures ?? {};
  if (state.status !== 'resolved' || leaderChoices.some((shipId) => !closures[shipId])) return [];
  const inPlay = (session?.activeVesselIds ?? []).filter((shipId) =>
    !closures[shipId] && session?.shipDamage?.[shipId]?.destroyed !== true);
  // Another group's ship stays allowed (an owner policy question); the mission's own group comes first.
  const ownGroup = (shipId: string) => session?.shipFleetGroupIds?.[shipId] === state.groupId;
  return [...inPlay.filter(ownGroup), ...inPlay.filter((shipId) => !ownGroup(shipId))];
}

function currentMissions(pointers: readonly AwayMissionHandPointer[], session: GameSession | null): readonly FacilitatorMissionView[] {
  const grouped = new Map<string, AwayMissionHandPointer[]>();
  for (const pointer of pointers) grouped.set(pointer.missionId, [...(grouped.get(pointer.missionId) ?? []), pointer]);
  return [...grouped.values()].flatMap((group) => {
    const first = group[0]?.lifecyclePublicState;
    if (!first || group.length !== first.participantCount ||
        new Set(group.map(({ participantUid }) => participantUid)).size !== group.length ||
        group.some((pointer) => pointer.sourceCycle !== group[0]?.sourceCycle || !pointer.lifecyclePublicState || pointer.revision !== first.revision ||
          pointer.phase !== first.phase || pointer.lifecyclePublicState.revision !== first.revision ||
          pointer.lifecyclePublicState.missionId !== first.missionId || pointer.lifecyclePublicState.phase !== first.phase)) return [];
    const leaderChoices = group.find(({ participantUid }) => participantUid === first.missionLeaderUid)
      ?.lifecyclePublicState?.legalDropOffShipIds ?? [];
    const localShipIds = facilitatorDropOffShipIds(first, leaderChoices, session);
    const serverDeliveryCheck = first.status === 'resolved' && first.custody.status === 'mission-leader' &&
      localShipIds.length === 0 && leaderChoices.length > 0
      ? JSON.stringify([first.missionId, first.revision, leaderChoices.map((shipId) => session?.shipGalacticCoordinates?.[shipId] ?? null)])
      : null;
    return [{ state: missionOverrunForCurrentPhase(first, group[0]?.sourceCycle, session),
      facilitatorDropOffShipIds: localShipIds, serverDeliveryCheck }];
  });
}
/** The server's delivery list while `check` holds; null (no delivery offered) until it answers, or on any failure. */
function useServerDeliveryShipIds(check: string | null, missionId: string): readonly string[] | null {
  const commands = useCommandClient();
  const instanceId = useSessionStore((s) => s.gmInstance?.id);
  const [answer, setAnswer] = useState<Readonly<{ check: string; shipIds: readonly string[] }> | null>(null);
  useEffect(() => {
    if (!check || !instanceId) return undefined;
    let current = true;
    void commands.read(facilitatorDropOffShipsRead(missionId, instanceId)).then((outcome) => {
      if (current) setAnswer(outcome.kind === 'reply' ? { check, shipIds: outcome.reply } : null);
    }, () => { if (current) setAnswer(null); });
    return () => { current = false; };
  }, [check, missionId, instanceId, commands]);
  return check && answer?.check === check ? answer.shipIds : null;
}

/** Presentation only: the mission's own fleet group first, as for the console's own list. */
function ownGroupFirst(shipIds: readonly string[], state: AwayMissionPublicState, session: GameSession | null): readonly string[] {
  const ownGroup = (shipId: string) => session?.shipFleetGroupIds?.[shipId] === state.groupId;
  return [...shipIds.filter(ownGroup), ...shipIds.filter((shipId) => !ownGroup(shipId))];
}

function FacilitatorMission({ state, sessionId, actorUid, deliveryShipIds: localShipIds, serverDeliveryCheck }: Readonly<{
  state: AwayMissionPublicState; sessionId: string; actorUid: string; deliveryShipIds: readonly string[];
  serverDeliveryCheck: string | null;
}>) {
  const current = useRef(state);
  current.current = state;
  const session = useSessionStore((s) => s.session);
  const serverShipIds = useServerDeliveryShipIds(serverDeliveryCheck, state.missionId);
  const deliveryShipIds = serverDeliveryCheck ? ownGroupFirst(serverShipIds ?? [], state, session) : localShipIds;
  const { transport } = useCommandClient();
  const actions = useMemo(() => createCurrentAwayMissionLifecycleActions(() => current.current, sessionId, actorUid, transport),
    [sessionId, actorUid, transport]);
  return <AwayMissionLifecyclePanel actorUid={actorUid} isGm isMissionLeader={false}
    publicState={state} privateState={null} actions={actions} facilitatorDropOffShipIds={deliveryShipIds}>
    {hasCommittedSecretRoll(state) && <FacilitatorSecretRoll missionId={state.missionId} />}
  </AwayMissionLifecyclePanel>;
}
/** Card K's committed d6 stays off this console until the facilitator asks for it. */
function FacilitatorSecretRoll({ missionId }: Readonly<{ missionId: string }>) {
  const commands = useCommandClient();
  const instanceId = useSessionStore((s) => s.gmInstance?.id);
  const [rolls, setRolls] = useState<readonly AwayMissionSecretRoll[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const show = async () => {
    if (!instanceId || busy) return;
    setBusy(true);
    setError(null);
    const outcome = await commands.read(awayMissionSecretRollRead(missionId, instanceId));
    setBusy(false);
    if (outcome.kind === 'reply') setRolls(outcome.reply);
    else setError(outcome.error.message);
  };
  return <section className="away-mission-lifecycle__result" aria-label="Facilitator secret roll">
    <h3>Secret roll // facilitator only</h3>
    {rolls === null
      ? <button type="button" onClick={() => void show()} disabled={busy || !instanceId}>Show secret roll</button>
      : <p role="status">{rolls.length === 0
        ? 'No secret roll was committed: no card reached this opportunity.'
        : rolls.map(({ opportunityId, roll, difficulty, criticalThreshold }) =>
          `${opportunityId} // d6 roll ${roll} // difficulty ${difficulty} // critical ${criticalThreshold}`).join(' | ')}</p>}
    {error && <p className="gm-console__status" role="alert">{error}</p>}
  </section>;
}
export default function GmAwayMissionLifecycleWorkspace() {
  const isGm = useSessionStore(selectIsGm);
  const session = useSessionStore((s) => s.session);
  const me = useSessionStore((s) => s.me);
  const connection = useSessionStore((s) => s.connection);
  const freshness = useSessionStore((s) => s.sessionSnapshotFreshness);
  const pointers = useSessionStore((s) => s.gmAwayMissionHandPointers);
  const missions = useMemo(() => currentMissions(pointers, session), [pointers, session]);
  if (!isGm || !session || !me || session.phase !== 'active' || me.sessionId !== session.id ||
      connection !== 'live' || freshness !== 'server' || missions.length === 0) return null;
  return <section className="away-mission-lifecycle-workspace" aria-label="Facilitator away mission workspace">
    <style>{AWAY_MISSION_LIFECYCLE_WORKSPACE_STYLES}</style>
    {missions.map(({ state, facilitatorDropOffShipIds: deliveryShipIds, serverDeliveryCheck }) => <FacilitatorMission
      key={state.missionId} state={state} sessionId={session.id} actorUid={me.uid} deliveryShipIds={deliveryShipIds}
      serverDeliveryCheck={serverDeliveryCheck} />)}
  </section>;
}
