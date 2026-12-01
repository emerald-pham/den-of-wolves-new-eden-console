import { useMemo, useRef, useState } from 'react';
import AwayMissionLifecyclePanel from './AwayMissionLifecyclePanel';
import { createCurrentAwayMissionLifecycleActions, type AwayMissionPublicState } from '@/lib/awayMissionLifecycleService';
import { selectIsGm, useSessionStore } from '@/store/useSessionStore';
import { AWAY_MISSION_LIFECYCLE_WORKSPACE_STYLES } from './AwayMissionLifecycleWorkspace';
import { missionOverrunForCurrentPhase } from '@/lib/awayMissionPresentation';
import { useCommandClient } from '@/lib/commandClientContext';
import type { GameSession, AwayMissionHandPointer } from '@/types/game';
import { awayMissionSecretRollRead, hasCommittedSecretRoll, type AwayMissionSecretRoll } from '@/lib/awayMissionSecretRoll';

type FacilitatorMissionView = Readonly<{ state: AwayMissionPublicState; facilitatorDropOffShipIds: readonly string[] }>;

/**
 * #598, #605: the ships in play a facilitator may deliver a resolved mission
 * to, only when the Mission Leader has no ship to choose: the mission froze
 * none at resolution, or every ship in the leader's own projection has left the
 * fleet's play. The server makes the same choice, and also lets the
 * facilitator deliver when the leader's ships have moved away from the
 * mission's system, which this console cannot see.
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
    return [{ state: missionOverrunForCurrentPhase(first, group[0]?.sourceCycle, session),
      facilitatorDropOffShipIds: facilitatorDropOffShipIds(first, leaderChoices, session) }];
  });
}
function FacilitatorMission({ state, sessionId, actorUid, deliveryShipIds }: Readonly<{
  state: AwayMissionPublicState; sessionId: string; actorUid: string; deliveryShipIds: readonly string[];
}>) {
  const current = useRef(state);
  current.current = state;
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
    {missions.map(({ state, facilitatorDropOffShipIds: deliveryShipIds }) => <FacilitatorMission key={state.missionId}
      state={state} sessionId={session.id} actorUid={me.uid} deliveryShipIds={deliveryShipIds} />)}
  </section>;
}
