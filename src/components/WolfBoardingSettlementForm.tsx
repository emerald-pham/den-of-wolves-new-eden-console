import { useState } from 'react';
import { SHUTTLECRAFT } from '@/data/shuttles';
import { vesselName } from '@/lib/personName';
import type { WolfBoardingSettlementResult } from '@/lib/sessionService';
import type { WolfBoardingSettlementHolder, WolfBoardingSettlementTarget } from '@/types/game';

interface Props {
  readonly targets: readonly WolfBoardingSettlementTarget[];
  readonly disabled: boolean;
  /** A settlement is in flight: the button says so until the callable answers. */
  readonly pending?: boolean;
  readonly onSettle: (reason: string, results: readonly WolfBoardingSettlementResult[]) => Promise<void>;
}

/** A docked craft by its short printed name ("Philia"), as the crew calls it at the table. */
const craftName = (craftId: string) => SHUTTLECRAFT.find((craft) => craft.id === craftId)?.shortName ?? vesselName(craftId);
/** A holder by the name the table uses: the ship's, or the craft's short printed name. */
const settlementHolderName = (holder: Readonly<{ kind: 'ship' | 'craft'; id: string }>) =>
  holder.kind === 'ship' ? vesselName(holder.id) : craftName(holder.id);

type Draft = Readonly<{ survivors: string; after: Readonly<Record<string, string>>; militia: boolean }>;

const wholeNumber = (value: string, max: number): number | null => {
  if (!/^\d{1,2}$/.test(value.trim())) return null;
  const parsed = Number(value.trim());
  return parsed <= max ? parsed : null;
};

/** A holder's entry, when it is a whole number inside the bounds the server reads. */
const holderAfter = (value: string, holder: WolfBoardingSettlementHolder): number | null => {
  const parsed = wholeNumber(value, 99);
  return parsed !== null && parsed >= holder.min && parsed <= holder.max ? parsed : null;
};

/** Each holder starts at every committed team back aboard, where that reads. */
const initialDraft = (target: WolfBoardingSettlementTarget): Draft => ({ survivors: '', militia: false,
  after: Object.fromEntries(target.holders.map((holder) =>
    [holder.id, holder.allReturned === null ? '' : String(holder.allReturned)])) });

/** A holder's Security Teams before and after, as the ARE YOU SURE? preview says it. */
const teamsChange = (holder: WolfBoardingSettlementHolder, after: number) => holder.allReturned === null
  ? `Security Teams set to ${after}` : `Security Teams ${holder.allReturned} to ${after}`;

/**
 * #596 (596-A9): the facilitator's table settlement of a boarding held on a record no facilitator control corrects.
 * The facilitator resolves the boarding at the battle table, then enters its result for every boarded ship: the
 * surviving boarding parties and each holder's Security Teams after the boarding. Round 2 (review MF2, MF3): each
 * holder shows its teams aboard now, its committed teams and the change, starts at every committed team back aboard,
 * and must be entered within the bounds the server reads; the result is sent only on a second ARE YOU SURE? click.
 */
export default function WolfBoardingSettlementForm({ targets, disabled, pending = false, onSettle }: Props) {
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>(() => Object.fromEntries(targets.map(
    (target) => [target.targetShipId, initialDraft(target)])));
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const draft = (target: WolfBoardingSettlementTarget): Draft => drafts[target.targetShipId] ?? initialDraft(target);
  const update = (target: WolfBoardingSettlementTarget, change: Partial<Draft>) => {
    setConfirming(false);
    setDrafts((current) => ({ ...current,
      [target.targetShipId]: { ...(current[target.targetShipId] ?? initialDraft(target)), ...change } }));
  };
  const results = targets.map((target): WolfBoardingSettlementResult | null => {
    const entry = draft(target);
    const survivingBoardingParties = wholeNumber(entry.survivors, target.boardingParties);
    const after = target.holders.map((holder) => holderAfter(entry.after[holder.id] ?? '', holder));
    if (survivingBoardingParties === null || after.some((teams) => teams === null)) return null;
    return { targetShipId: target.targetShipId, survivingBoardingParties, securityTeams: after[0]!,
      craftSecurityTeams: Object.fromEntries(target.holders.slice(1).map((holder, index) => [holder.id, after[index + 1]!])),
      militiaLeaderKilled: entry.militia };
  });
  const ready = results.every((result) => result !== null) && reason.trim().length > 0 && reason.trim().length <= 300;
  const preview = ready ? targets.map((target, index) => {
    const result = results[index]!;
    const changes = target.holders.map((holder, holderIndex) => {
      const after = holderIndex === 0 ? result.securityTeams : result.craftSecurityTeams[holder.id]!;
      return holderIndex === 0 ? teamsChange(holder, after) : `${settlementHolderName(holder)} ${teamsChange(holder, after)}`;
    });
    return `${vesselName(target.targetShipId)}: ${result.survivingBoardingParties} damage, ${changes.join(', ')}` +
      (result.militiaLeaderKilled ? ', the Rosal Militia Leader died on the front line' : '');
  }).join('; ') : '';
  return <fieldset className="gm-wolf-preparation__field gm-wolf-boarding-settlement" aria-label="Settle boarding at the table">
    <legend>Settle boarding at the table</legend>
    <p>Resolve this boarding at the battle table, then enter its result. The attack resolves from it; no boarding
      dice are drawn.</p>
    {targets.map((target) => {
      const ship = vesselName(target.targetShipId);
      const entry = draft(target);
      const id = `wolf-boarding-settlement-${target.targetShipId}`;
      return <fieldset key={target.targetShipId}
        className="gm-wolf-preparation__field gm-wolf-boarding-settlement__ship">
        <legend>{ship} // {target.boardingParties} boarding parties</legend>
        <label htmlFor={`${id}-survivors`}>{ship} surviving boarding parties</label>
        <input id={`${id}-survivors`} type="number" inputMode="numeric" min={0} max={target.boardingParties} step={1}
          value={entry.survivors} disabled={disabled}
          onChange={(event) => update(target, { survivors: event.target.value })} />
        {target.holders.map((holder) => {
          const name = settlementHolderName(holder);
          const holderId = `${id}-${holder.kind === 'ship' ? 'teams' : holder.id}`;
          const value = entry.after[holder.id] ?? '';
          const after = holderAfter(value, holder);
          const lost = after !== null && holder.allReturned !== null ? holder.allReturned - after : null;
          const change = after === null ? `Enter ${holder.min} to ${holder.max}`
            : lost === null ? `${after} after the boarding // change cannot be read`
              : `${holder.allReturned} to ${after} // ${lost === 0 ? 'none' : lost} lost`;
          return <div key={holder.id} role="group" aria-label={`${name} Security Teams`}
            className="gm-wolf-boarding-settlement__holder">
            <p>{`${holder.teamsNow === null ? 'Aboard now: record unreadable' : `Aboard now ${holder.teamsNow}`} // ${
              holder.committed === null ? 'committed: record unreadable' : `committed ${holder.committed}`}${
              holder.allReturned === null ? '' : ` // ${holder.allReturned} before the boarding`}`}</p>
            <label htmlFor={holderId}>{name} Security Teams after the boarding</label>
            <input id={holderId} type="number" inputMode="numeric" min={holder.min} max={holder.max} step={1}
              value={value} disabled={disabled} aria-describedby={`${holderId}-bounds ${holderId}-change`}
              aria-invalid={value.trim() !== '' && after === null}
              onChange={(event) => update(target, { after: { ...entry.after, [holder.id]: event.target.value } })} />
            <p id={`${holderId}-bounds`}>{`Allowed ${holder.min} to ${holder.max}${
              holder.bounded ? '' : holder.allReturned !== null
                // #596 round 3 (R2-N1): only the Militia choice is unreadable, so the top bound stands.
                ? ' // the Militia choice cannot be read, so the lowest count allows every loss on the front line'
                : ' // not bounded: its record cannot be read'}`}</p>
            <p id={`${holderId}-change`}>{change}</p>
          </div>;
        })}
        <label>
          <input type="checkbox" checked={entry.militia} disabled={disabled}
            onChange={(event) => update(target, { militia: event.target.checked })} />
          {' '}The Rosal Militia Leader died on the front line at the {ship}
        </label>
      </fieldset>;
    })}
    <label htmlFor="wolf-boarding-settlement-reason">Settlement reason</label>
    <textarea id="wolf-boarding-settlement-reason" rows={2} maxLength={300} value={reason} disabled={disabled}
      onChange={(event) => { setConfirming(false); setReason(event.target.value); }} />
    <div className="gm-turn-control__actions">
      <button className={`cic-action-button${confirming ? ' cic-action-button--confirm' : ''}`} type="button"
        disabled={disabled || !ready}
        onBlur={() => setConfirming(false)}
        onKeyDown={(event) => { if (event.key === 'Escape') setConfirming(false); }}
        onClick={() => {
          if (!ready) return;
          if (!confirming) { setConfirming(true); return; }
          setConfirming(false);
          void onSettle(reason.trim(), results as WolfBoardingSettlementResult[]);
        }}>
        {pending ? 'Settling boarding…' : confirming ? `ARE YOU SURE? // ${preview}` : 'Settle boarding'}
      </button>
    </div>
  </fieldset>;
}
