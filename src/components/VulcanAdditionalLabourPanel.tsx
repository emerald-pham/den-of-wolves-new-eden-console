import { useId, useMemo, useState } from 'react';
import { SHIPS } from '@/data/ships';
import { VULCAN_ADDITIONAL_LABOUR_CONSOLES, VULCAN_LABOUR_TARGETS } from '@/data/vulcanLabour';
import { vulcanLabourAction } from '@/lib/vulcanLabourService';
import { commandOutcomeUnknown } from '@/lib/commandClient';
import { useCommandClient } from '@/lib/commandClientContext';
import { phaseWindowClosedNotice, usePhaseWindowClosed } from '@/lib/phaseWindow';
import { useSessionStore } from '@/store/useSessionStore';
import { vesselName } from '@/lib/personName';

/** Player-facing Vulcan action surface. The callable remains the authority. */
export default function VulcanAdditionalLabourPanel() {
  const session = useSessionStore((state) => state.session);
  const me = useSessionStore((state) => state.me);
  const commands = useCommandClient();
  const closedNoticeId = useId();
  const [targetShipId, setTargetShipId] = useState('');
  const [targetConsoleId, setTargetConsoleId] = useState('');
  const [productionScrap, setProductionScrap] = useState(false);
  const [productionOreAmount, setProductionOreAmount] = useState(1);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  // The order whose outcome is unknown: resending it unchanged is its exact retry.
  const [uncertainOrder, setUncertainOrder] = useState<string | null>(null);

  const sourceState = session?.smallShipStates?.vulcan;
  const sourceCharges = sourceState?.cycle.charges.filter((id) =>
    (VULCAN_ADDITIONAL_LABOUR_CONSOLES as readonly string[]).includes(id)) ?? [];
  const activeShipIds = session?.activeVesselIds ?? session?.setup?.activeVesselIds ?? SHIPS.map((ship) => ship.id);
  const targetShips = SHIPS.filter((ship) => activeShipIds.includes(ship.id));
  const effectiveTargetShipId = targetShipId || targetShips[0]?.id || '';
  const selectedTargets = VULCAN_LABOUR_TARGETS[effectiveTargetShipId] ?? [];
  const effectiveTargetConsoleId = targetConsoleId || selectedTargets[0]?.id || '';
  const targetCycle = session?.maintenanceCycles?.[effectiveTargetShipId];
  const targetDamage = session?.shipDamage?.[effectiveTargetShipId];
  const targetAlreadyCharged = targetCycle?.charges.includes(effectiveTargetConsoleId) ?? false;
  const damaged = effectiveTargetConsoleId !== 'jump-drive' && (targetDamage?.damagedSystemIds.includes(effectiveTargetConsoleId) ?? false);
  const targetName = useMemo(
    () => targetShips.find((ship) => ship.id === effectiveTargetShipId)?.name ?? effectiveTargetShipId,
    [effectiveTargetShipId, targetShips],
  );
  const coordination = session?.turnPhase === undefined || session.turnPhase.airspace.state === 'lifted';
  const ready = sourceState?.cycle.step === 5 && sourceState.cycle.turn === session?.currentTurn && sourceCharges.length > 0;
  const fuelRefinery = effectiveTargetConsoleId === 'fuel-refinery' || effectiveTargetConsoleId === 'fuel-refinery-ii';
  const refineryMax = session?.shipUpgrades?.[effectiveTargetShipId]?.includes(effectiveTargetConsoleId) ? 15 : 10;
  const targetOre = session?.shipResources?.[effectiveTargetShipId]?.ore ?? 0;
  const invalidOreAmount = fuelRefinery && (!Number.isInteger(productionOreAmount) ||
    productionOreAmount < 1 || productionOreAmount > refineryMax || productionOreAmount > targetOre);
  const order = sourceState ? {
    sourceConsoleId: sourceCharges[0]!,
    targetShipId: effectiveTargetShipId,
    targetConsoleId: effectiveTargetConsoleId,
    expectedRevision: sourceState.cycle.revision,
    targetExpectedRevision: targetCycle?.revision ?? 0,
    ...(effectiveTargetShipId === 'capybara' && effectiveTargetConsoleId === 'scrap-refinery' ? { productionScrap } : {}),
    ...(fuelRefinery ? { productionOreAmount } : {}),
  } : undefined;
  // #679 round 4: a player's new order closes with the Coordination deadline on the server clock,
  // though the airspace stays lifted until the cycle advances. The facilitator's order keeps its
  // timing, and the exact retry of an order whose outcome is unknown stays open.
  const coordinationClosed = usePhaseWindowClosed(session?.turnPhase, 'open', Boolean(session) && me?.role !== 'gm');
  const exactRetry = order !== undefined && uncertainOrder === JSON.stringify(order);
  const newOrderClosed = coordinationClosed && !exactRetry;

  if (!session) return null;

  const chooseShip = (nextShipId: string) => {
    setTargetShipId(nextShipId);
    setTargetConsoleId(VULCAN_LABOUR_TARGETS[nextShipId]?.[0]?.id ?? '');
    setProductionScrap(false);
    setProductionOreAmount(1);
  };
  const submit = async () => {
    if (!order || !effectiveTargetShipId || !effectiveTargetConsoleId || pending || newOrderClosed) return;
    setPending(true);
    setError('');
    setStatus('');
    try {
      const outcome = await commands.send(vulcanLabourAction(order));
      if (outcome.kind === 'dropped') return;
      if (outcome.kind === 'error') {
        setUncertainOrder(commandOutcomeUnknown(outcome.error) ? JSON.stringify(order) : null);
        setError(outcome.error.message);
        return;
      }
      setUncertainOrder(null);
      setStatus(outcome.reply.message ?? 'Additional Labour committed.');
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="role-brief__rules vulcan-labour-panel" aria-labelledby="vulcan-labour-title">
      <h2 id="vulcan-labour-title">Additional Labour</h2>
      <p>During Coordination, spend one charged console to charge one permitted console on another active ship.</p>
      <p role="status">Remaining uses this cycle: {sourceCharges.length} // {sourceState?.hostShipId ? `docked with ${vesselName(sourceState.hostShipId)}` : 'dock the Vulcan first'}</p>
      {!sourceState && <p role="status">Vulcan state is unavailable. Reconnect to the session.</p>}
      {sourceState && sourceState.cycle.step !== 5 && <p role="status">Finish Vulcan maintenance before using Additional Labour.</p>}
      {sourceState && sourceState.cycle.step === 5 && sourceState.cycle.turn !== session.currentTurn && <p role="status">The charged consoles belong to another cycle.</p>}
      {ready && targetShips.length === 0 && <p role="status">No active fleet ship can receive a console charge.</p>}
      {ready && targetShips.length > 0 && (
        <fieldset className="maintenance-controls" disabled={pending || !coordination}>
          <legend>Choose one external console</legend>
          <label>Ship
            <select aria-label="Additional Labour target ship" value={effectiveTargetShipId} onChange={(event) => chooseShip(event.target.value)}>
              <option value="" disabled>Choose a ship</option>
              {targetShips.map((ship) => <option key={ship.id} value={ship.id}>{ship.name}</option>)}
            </select>
          </label>
          <label>Console
            <select aria-label="Additional Labour target console" value={effectiveTargetConsoleId} onChange={(event) => {
              setTargetConsoleId(event.target.value);
              setProductionOreAmount(1);
            }}>
              {selectedTargets.map((target) => <option key={target.id} value={target.id}>{target.name}</option>)}
            </select>
          </label>
          {effectiveTargetShipId === 'capybara' && effectiveTargetConsoleId === 'scrap-refinery' && (
            <label>Scrap Refinery choice
              <select aria-label="Scrap Refinery choice" value={productionScrap ? 'convert' : 'generate'} onChange={(event) => setProductionScrap(event.target.value === 'convert')}>
                <option value="generate">Generate 1 Scrap</option>
                <option value="convert">Spend 1 Scrap for 3 materials</option>
              </select>
            </label>
          )}
          {fuelRefinery && <label>Ore to refine
            <input type="number" min={1} max={refineryMax} aria-label="Additional Labour ore to refine"
              value={productionOreAmount} onChange={(event) => setProductionOreAmount(Number(event.target.value))} />
            {' '}of {Math.min(targetOre, refineryMax)} available
          </label>}
          <button className="cic-action-button" type="button" disabled={!coordination || newOrderClosed || !effectiveTargetConsoleId || targetAlreadyCharged || damaged || invalidOreAmount || pending}
            aria-describedby={coordination && newOrderClosed ? closedNoticeId : undefined} onClick={() => void submit()}>
            {pending ? 'Charging…' : exactRetry ? 'Retry same order' : `Use Additional Labour // ${sourceCharges.length} left`}
          </button>
          {!coordination && <p role="status">Additional Labour is available during Coordination Phase.</p>}
          {coordination && newOrderClosed &&
            <p id={closedNoticeId} role="note">{phaseWindowClosedNotice('open', 'Additional Labour is')}</p>}
          {targetAlreadyCharged && <p role="status">That console is already charged this cycle.</p>}
          {damaged && <p role="status">That console is damaged and cannot be charged.</p>}
          {status && <p role="status">{status}</p>}
          {error && <p role="alert">{error}</p>}
          <p role="status">Target: {targetName} // If another action changes the session first, refresh before trying again.</p>
        </fieldset>
      )}
    </section>
  );
}
