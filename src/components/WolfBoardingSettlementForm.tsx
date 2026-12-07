import { useState } from 'react';
import { SHUTTLECRAFT } from '@/data/shuttles';
import { vesselName } from '@/lib/personName';
import type { WolfBoardingSettlementResult } from '@/lib/sessionService';
import type { WolfBoardingSettlementTarget } from '@/types/game';

interface Props {
  readonly targets: readonly WolfBoardingSettlementTarget[];
  readonly disabled: boolean;
  readonly onSettle: (reason: string, results: readonly WolfBoardingSettlementResult[]) => Promise<void>;
}

/** A docked craft by its short printed name ("Philia"), as the crew calls it at the table. */
const craftName = (craftId: string) => SHUTTLECRAFT.find((craft) => craft.id === craftId)?.shortName ?? vesselName(craftId);

type Draft = Readonly<{ survivors: string; teams: string; craft: Readonly<Record<string, string>>; militia: boolean }>;

const wholeNumber = (value: string, max: number): number | null => {
  if (!/^\d{1,2}$/.test(value.trim())) return null;
  const parsed = Number(value.trim());
  return parsed <= max ? parsed : null;
};

/**
 * #596 (596-A9): the facilitator's table settlement of a boarding held on a record no facilitator control corrects.
 * The facilitator resolves the boarding at the battle table, then enters its result for every boarded ship: the
 * surviving boarding parties, and each holder's Security Teams after the boarding. A craft left blank is unchanged.
 */
export default function WolfBoardingSettlementForm({ targets, disabled, onSettle }: Props) {
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>(() => Object.fromEntries(targets.map(
    (target) => [target.targetShipId, { survivors: '', teams: '', craft: {}, militia: false }])));
  const [reason, setReason] = useState('');
  const draft = (shipId: string): Draft => drafts[shipId] ?? { survivors: '', teams: '', craft: {}, militia: false };
  const update = (shipId: string, change: Partial<Draft>) =>
    setDrafts((current) => ({ ...current, [shipId]: { ...draft(shipId), ...current[shipId], ...change } }));
  const results = targets.map((target): WolfBoardingSettlementResult | null => {
    const entry = draft(target.targetShipId);
    const survivingBoardingParties = wholeNumber(entry.survivors, target.boardingParties);
    const securityTeams = wholeNumber(entry.teams, 99);
    const craft: Array<readonly [string, number]> = [];
    for (const craftId of target.craftIds) {
      const value = entry.craft[craftId]?.trim() ?? '';
      if (!value) continue;
      const teams = wholeNumber(value, 99);
      if (teams === null) return null;
      craft.push([craftId, teams]);
    }
    if (survivingBoardingParties === null || securityTeams === null) return null;
    return { targetShipId: target.targetShipId, survivingBoardingParties, securityTeams,
      craftSecurityTeams: Object.fromEntries(craft), militiaLeaderKilled: entry.militia };
  });
  const ready = results.every((result) => result !== null) && reason.trim().length > 0 && reason.trim().length <= 300;
  return <fieldset className="gm-wolf-preparation__field gm-wolf-boarding-settlement" aria-label="Settle boarding at the table">
    <legend>Settle boarding at the table</legend>
    <p>Resolve this boarding at the battle table, then enter its result. The attack resolves from it; no boarding
      dice are drawn.</p>
    {targets.map((target) => {
      const ship = vesselName(target.targetShipId);
      const entry = draft(target.targetShipId);
      const id = `wolf-boarding-settlement-${target.targetShipId}`;
      return <fieldset key={target.targetShipId}
        className="gm-wolf-preparation__field gm-wolf-boarding-settlement__ship">
        <legend>{ship} // {target.boardingParties} boarding parties</legend>
        <label htmlFor={`${id}-survivors`}>{ship} surviving boarding parties</label>
        <input id={`${id}-survivors`} type="number" inputMode="numeric" min={0} max={target.boardingParties} step={1}
          value={entry.survivors} disabled={disabled}
          onChange={(event) => update(target.targetShipId, { survivors: event.target.value })} />
        <label htmlFor={`${id}-teams`}>{ship} Security Teams after the boarding</label>
        <input id={`${id}-teams`} type="number" inputMode="numeric" min={0} max={99} step={1}
          value={entry.teams} disabled={disabled}
          onChange={(event) => update(target.targetShipId, { teams: event.target.value })} />
        {target.craftIds.map((craftId) => <div key={craftId} className="gm-wolf-boarding-settlement__craft">
          <label htmlFor={`${id}-${craftId}`}>{craftName(craftId)} Security Teams after the boarding</label>
          <input id={`${id}-${craftId}`} type="number" inputMode="numeric" min={0} max={99} step={1}
            value={entry.craft[craftId] ?? ''} disabled={disabled} aria-describedby={`${id}-craft-note`}
            onChange={(event) => update(target.targetShipId,
              { craft: { ...entry.craft, [craftId]: event.target.value } })} />
        </div>)}
        {target.craftIds.length > 0 &&
          <p id={`${id}-craft-note`}>Leave a docked craft blank to keep its Security Teams as they are.</p>}
        <label>
          <input type="checkbox" checked={entry.militia} disabled={disabled}
            onChange={(event) => update(target.targetShipId, { militia: event.target.checked })} />
          {' '}The Rosal Militia Leader died on the front line at the {ship}
        </label>
      </fieldset>;
    })}
    <label htmlFor="wolf-boarding-settlement-reason">Settlement reason</label>
    <textarea id="wolf-boarding-settlement-reason" rows={2} maxLength={300} value={reason} disabled={disabled}
      onChange={(event) => setReason(event.target.value)} />
    <div className="gm-turn-control__actions">
      <button className="cic-action-button" type="button" disabled={disabled || !ready}
        onClick={() => {
          if (!ready) return;
          void onSettle(reason.trim(), results as WolfBoardingSettlementResult[]);
        }}>
        Settle boarding
      </button>
    </div>
  </fieldset>;
}
