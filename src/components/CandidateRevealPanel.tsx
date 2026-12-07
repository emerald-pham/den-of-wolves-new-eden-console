import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { GameSession, NewEdenCandidateCode, Player } from '@/types/game';
import CandidatePreparationPanel from './CandidatePreparationPanel';
import { hasEndedRole } from '../../functions/src/endedRole';

const preparationRequirements: Record<NewEdenCandidateCode, string> = {
  N: 'Repair needs 10 materials, an Engineering Shuttle, and five different Endeavour Research Lab upgrades or science devices with four crosses each. Passage needs 5 Strytium per ship.',
  O: 'Additional in-range scout missions improve each ship’s chance on a long jump. The exact scouting total and each ship’s result stay facilitator-private.',
  P: 'Resolve the Station’s combat requirement, then bring power worth at least 18 consoles from Reactor ships.',
};

function acknowledgementKey(sessionId: string, uid: string, cycle: number): string {
  return `dow:ring-left-behind:${sessionId}:${uid}:${cycle}`;
}

/** #583: the player's own left-behind Ring result, shown privately until they acknowledge it. */
function RingLeftBehindNotice({ sessionId, uid, cycle }: { readonly sessionId: string; readonly uid: string; readonly cycle: number }) {
  const key = acknowledgementKey(sessionId, uid, cycle);
  const [acknowledged, setAcknowledged] = useState(() => {
    try { return localStorage.getItem(key) === 'acknowledged'; } catch { return false; }
  });
  if (acknowledged) return null;
  function acknowledge() {
    try { localStorage.setItem(key, 'acknowledged'); } catch { /* The notice still closes for this view. */ }
    setAcknowledged(true);
  }
  return (
    <section className="candidate-reveal-panel cic-frame" aria-label="Left behind at the Ancient Jump Ring">
      <p className="ship-resources__eyebrow">Left behind at the Ancient Jump Ring</p>
      <p>Your ship stayed behind when the Ring was sabotaged from the far side. Its New Eden actions are over,
        and its result stays in the debrief. Ask the facilitator what your crew does next.</p>
      <Link className="cic-action-button" to="/roles">Return to Roles</Link>
      <button className="cic-action-button" type="button" onClick={acknowledge}>Acknowledge</button>
    </section>
  );
}

export default function CandidateRevealPanel({
  session,
  player,
  sessionSnapshotFreshness,
  observer = false,
}: {
  readonly session: Pick<GameSession, 'phase' | 'currentTurn' | 'currentGroupCandidateReveals'> | null;
  readonly player: Pick<Player, 'role' | 'fleetGroupId'> &
    Partial<Pick<Player, 'uid' | 'sessionId' | 'candidateDisposition' | 'replacementRoleId' | 'replacementStatus'>> | null;
  readonly sessionSnapshotFreshness: 'unknown' | 'cache' | 'server';
  readonly observer?: boolean;
}) {
  const candidateReveals = session?.currentGroupCandidateReveals;
  if (observer || sessionSnapshotFreshness !== 'server' || session?.phase !== 'active' ||
      player?.role !== 'player' || !player.fleetGroupId) return null;

  const entitledReveals = candidateReveals?.groupId === player.fleetGroupId
    ? candidateReveals.candidateReveals
    : [];
  const showCycleSixEncouragement = session.currentTurn === 6;
  const disposition = player.candidateDisposition;
  const leftBehind = disposition?.code === 'N' && disposition.outcome === 'left-behind' && player.uid && player.sessionId
    ? <RingLeftBehindNotice sessionId={player.sessionId} uid={player.uid} cycle={disposition.cycle} /> : null;
  if (entitledReveals.length === 0 && !showCycleSixEncouragement) return leftBehind;
  // #645 R2-S2: an ended role no longer serves a part, so its candidates and plan prompt are not theirs.
  if (hasEndedRole(player)) return leftBehind;

  return (
    <>
      {leftBehind}
      {entitledReveals.length > 0 && (
        <section className="candidate-reveal-panel cic-frame" aria-label="Candidate discoveries">
          <p className="ship-resources__eyebrow">Candidate discoveries</p>
          <ul>
            {entitledReveals.map(({ code, title }) => (
              <li key={code}><strong>{code}</strong><span>{title}</span></li>
            ))}
          </ul>
          <section aria-label="Candidate preparation requirements">
            <p className="ship-resources__eyebrow">Preparation requirements</p>
            <ul>
              {entitledReveals.map(({ code, title }) => (
                <li key={code}>
                  <strong>{code} // {title}</strong>
                  <span>{preparationRequirements[code]}</span>
                </li>
              ))}
            </ul>
          </section>
          <CandidatePreparationPanel planPrompt={!showCycleSixEncouragement} />
        </section>
      )}
      {showCycleSixEncouragement && (
        <section className="candidate-reveal-panel cic-frame" aria-label="Cycle 6 plan encouragement">
          <p className="ship-resources__eyebrow">New Eden planning</p>
          <p>Cycle 6 // Agree a New Eden plan with your fleet and identify who acts next.</p>
        </section>
      )}
    </>
  );
}
