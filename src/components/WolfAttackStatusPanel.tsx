import { useEffect, useState, type ReactNode } from 'react';
import { subscribeWolfAttackMemberView } from '@/lib/firestore';
import { useSessionStore } from '@/store/useSessionStore';
import { useResumeGeneration } from '@/lib/useResumeGeneration';
import { readerFleetPartShipIds } from '@/lib/fleetPart';
import type { WolfAttackMemberView } from '@/types/game';
import { WolfContactList, WolfLockedDiceList } from './WolfContactBoard';
import './WolfAttackStatusPanel.css';
import { wolfAttackResultsInOrder } from '@/lib/wolfAttackResultOrder';
import { clockTime } from '@/lib/clockTime';
import { wolfAttackSourceLabel } from '@/lib/wolfAttackSourceLabels';
import { findVessel } from '@/data/ships';

const STEP_LABELS: Record<WolfAttackMemberView['currentStep'], string> = {
  targeting: 'Targeting',
  'long-range': 'Long Range',
  'medium-range': 'Medium Range',
  'short-range': 'Short Range',
  boarding: 'Boarding Action',
  resolved: 'Attack complete',
};

/** A server time reads as a clock time; the ISO instant stays in `dateTime` for machines (ticket 617). */
function serverClockTime(time: string): ReactNode {
  return <time dateTime={time}>{clockTime(time)}</time>;
}

/**
 * The records the server commits with the resolution itself, all stamped with its commit time
 * (functions/src/index.ts, Wolf attack resolution). Aftermath lines come later; lapse lines may not.
 */
const RESOLUTION_SOURCES: ReadonlySet<string> = new Set(['wolf-boarding', 'wolf-attack-damage', 'gorgoneion-force-field']);

/** When the resolution committed, from the view's own resolution records; none means no time is shown. */
function resolutionTime(results: WolfAttackMemberView['results']): string | null {
  const times = results.filter(({ sourceId }) => RESOLUTION_SOURCES.has(sourceId)).map(({ serverTime }) => serverTime)
    .filter((time) => Number.isFinite(Date.parse(time)));
  return times.length ? times.reduce((latest, time) => Date.parse(time) > Date.parse(latest) ? time : latest) : null;
}

/** A result's target by name: a fleet ship by its name, otherwise the server's published reference ("Wolf contact 3"). */
function resultTarget(result: WolfAttackMemberView['results'][number]): string {
  return findVessel(result.targetId ?? undefined)?.name ?? result.contactReference;
}

function formatOutcome(outcome: WolfAttackMemberView['results'][number]['outcome']): string {
  const values: string[] = [];
  if (typeof outcome.damage === 'number') values.push(`${outcome.damage} damage`);
  if (outcome.destroyed === true) values.push('destroyed');
  if (typeof outcome.populationLoss === 'number' && outcome.populationLoss > 0) {
    values.push(`${outcome.populationLoss} population lost`);
  }
  if (typeof outcome.casualtiesPrevented === 'number' && outcome.casualtiesPrevented > 0) {
    values.push(`${outcome.casualtiesPrevented} ${outcome.casualtiesPrevented === 1 ? 'casualty' : 'casualties'} prevented`);
  }
  if (typeof outcome.foodSpent === 'number' && outcome.foodSpent > 0) values.push(`${outcome.foodSpent} food spent`);
  if (typeof outcome.waterSpent === 'number' && outcome.waterSpent > 0) values.push(`${outcome.waterSpent} water spent`);
  if (typeof outcome.materialsGained === 'number' && outcome.materialsGained > 0) {
    values.push(`${outcome.materialsGained} ${outcome.materialsGained === 1 ? 'material' : 'materials'} recovered`);
  }
  if (typeof outcome.scrapGained === 'number' && outcome.scrapGained > 0) {
    values.push(`${outcome.scrapGained} Scrap collected`);
  }
  if (typeof outcome.survivingBoardingParties === 'number') {
    values.push(`${outcome.survivingBoardingParties} boarding parties remain`);
  }
  return values.length ? values.join(' // ') : 'Committed effect recorded';
}

const RELEASED_SOURCE_LABELS: Readonly<Record<string, string>> = {
  'aegis-missile-launchers': 'Missile launchers',
  'aegis-point-defence-lasers': 'Point-defence lasers',
};

/** Table parity C3: a facilitator range release that left locked AEGIS hits unassigned. */
function releasedHitsLine(result: WolfAttackMemberView['results'][number]): string | null {
  const label = RELEASED_SOURCE_LABELS[result.sourceId];
  if (!label || result.targetId !== null || result.contactReference !== 'No Battle Sheet operator') return null;
  return `${label}: ${result.effect}. Nobody held the AEGIS Battle Sheet to choose targets, ` +
    'so the facilitator released the range. These hits dealt no damage.';
}

/**
 * Table parity (A4): the AEGIS Battle Sheet goes to the battle table with the AEGIS
 * (Player's Guide, "Wolf Attacks"; AEGIS Battle Sheet), so a part without it fights
 * without the sheet. It names only what the reader's own part already shows.
 */
const AEGIS_WITH_OTHER_PART = 'AEGIS is not with your part of the fleet, so this attack has no AEGIS Battle Sheet: ' +
  'no AEGIS weapons, Command and Control or Battle Sheet boarding re-rolls.';

/** Pure renderer so the solo review scene can supply synthetic attack states without transport. */
export function WolfAttackStatusView({ view, aegisWithOtherPart = false }: Readonly<{
  view: WolfAttackMemberView;
  /** The reader's part of a split fleet does not hold the AEGIS. */
  aegisWithOtherPart?: boolean;
}>) {
  const results = wolfAttackResultsInOrder(view);
  // #617: a resolved attack shows when its resolution committed (or no time), never the stale deadline.
  const headlineTime = view.currentStep === 'resolved' ? resolutionTime(results) : undefined;
  return (
    <section className="wolf-attack-status cic-frame" aria-label="Wolf attack status">
      <header className="wolf-attack-status__header">
        <div>
          <p className="eyebrow">Fleet alert // cycle {view.turn}</p>
          <h2>Wolf attack</h2>
        </div>
        <span className="wolf-attack-status__phase">{STEP_LABELS[view.currentStep]}</span>
      </header>
      <p className="wolf-attack-status__deadline">
        {headlineTime === undefined ? <>Current deadline{' // '}{serverClockTime(view.deadlineAt)}</>
          : <>Resolution committed{headlineTime && <>{' // '}{serverClockTime(headlineTime)}</>}</>}
      </p>
      {aegisWithOtherPart && <p className="wolf-attack-status__threats">{AEGIS_WITH_OTHER_PART}</p>}
      {view.contacts && view.contacts.length > 0 && <>
        <h3 className="wolf-attack-status__subhead">Wolf ships on the battle table</h3>
        <WolfContactList contacts={view.contacts}
          range={view.currentStep.endsWith('-range') ? view.currentStep : null} />
      </>}
      {/* Batch D risk review 4, D4-4: a range passed with nothing to roll locks no dice, so no heading. */}
      {view.lockedDice?.some(({ dice }) => dice.length > 0) && <>
        <h3 className="wolf-attack-status__subhead">Dice rolled at each range</h3>
        <WolfLockedDiceList lockedDice={view.lockedDice} />
      </>}
      {view.remainingThreatCount !== undefined && view.returningThreatCount !== undefined &&
        <p className="wolf-attack-status__threats" aria-label="Remaining Wolf threat count">
          {view.remainingThreatCount} remaining hostile ship{view.remainingThreatCount === 1 ? '' : 's'}
          {' // '}{view.returningThreatCount} returning next attack
        </p>}
      {results.length > 0 ? (
        <ol className="wolf-attack-status__results" aria-label="Committed attack results">
          {results.map((result, index) => (
            <li key={`${result.range}-${result.sourceId}-${result.targetId}-${index}`}>
              <strong>{result.range === 'boarding' ? 'Boarding' : result.range === 'targeting' ? 'Targeting'
                : `${result.range} range`}</strong>
              {releasedHitsLine(result) ? <span>{releasedHitsLine(result)}</span>
                // #596 (596-A3, review S3): a boarding choice lost because its holder's fleet link lapsed.
                : result.sourceId.startsWith('boarding-lapse-') || result.sourceId.startsWith('targeting-lapse-')
                  ? <span>{result.effect}</span>
                // #596: AEGIS's own crew reads why its weapons did or did not fire at this range.
                : result.sourceId === 'aegis-weapons' ? <>
                  <span>{result.effect}</span>
                  <span>{formatOutcome(result.outcome)}</span>
                </> : <>
                <span>{wolfAttackSourceLabel(result.sourceId)} → {resultTarget(result)}</span>
                <span>{formatOutcome(result.outcome)}</span>
              </>}
              <small>Committed {serverClockTime(result.serverTime)}</small>
            </li>
          ))}
        </ol>
      ) : (
        <p className="wolf-attack-status__pending" aria-live="polite">
          Attack progress is server recorded. Results appear here when a step commits.
        </p>
      )}
    </section>
  );
}

export default function WolfAttackStatusPanel({
  sessionId: suppliedSessionId,
  subscribe = subscribeWolfAttackMemberView,
}: Readonly<{
  sessionId?: string;
  subscribe?: typeof subscribeWolfAttackMemberView;
}> = {}) {
  const storedSessionId = useSessionStore((state) => state.session?.id);
  const session = useSessionStore((state) => state.session);
  const sessionId = suppliedSessionId ?? storedSessionId;
  const [view, setView] = useState<WolfAttackMemberView | null>(null);
  const resumeGeneration = useResumeGeneration();

  useEffect(() => {
    setView(null);
  }, [sessionId, subscribe]);

  // Reopens on each accepted resume: rules end this listener while the member is expired.
  useEffect(() => {
    if (!sessionId) return;
    return subscribe(sessionId, setView);
  }, [sessionId, subscribe, resumeGeneration]);

  if (!view) return null;
  const partShipIds = readerFleetPartShipIds(session);
  const aegisWithOtherPart = !!partShipIds && (session?.activeVesselIds ?? []).includes('aegis') &&
    !partShipIds.includes('aegis');
  return <WolfAttackStatusView view={view} aegisWithOtherPart={aegisWithOtherPart} />;
}
