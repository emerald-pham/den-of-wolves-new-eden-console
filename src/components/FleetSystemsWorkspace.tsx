import { useState } from 'react';
import MaintenanceSystems from './MaintenanceSystems';
import JumpFailureReadout from './JumpFailureReadout';
import JumpDriveConsole from './JumpDriveConsole';
import FleetRoleConsoleTemplate from './FleetRoleConsoleTemplate';
import ShipNavigationWorkspace from './ShipNavigationWorkspace';
import ExplorerRoutePlanner from './ExplorerRoutePlanner';
import AssignedShuttlecraft from './AssignedShuttlecraft';
import PdfEscortWingReference from './PdfEscortWingReference';
import PdfNewsRelayPanel from './PdfNewsRelayPanel';
import type { Ship } from '@/data/ships';
import type { ConsoleRole } from '@/data/roles';
import { EXECUTIVE_SYSTEMS, proceduresForRole } from '@/data/roleProcedures';
import { PDF_ROLE_CONSOLE } from '@/data/pdfConsoles';
import type { DamageDraw, ShipDamageState, ShipNavigationLogs } from '@/types/game';
import { useSessionStore } from '@/store/useSessionStore';
import type { ShipConsoleProjection } from '@/lib/shipStateProjection';
import { capybaraRationSchedule, isSupportedShipPopulation } from '@/data/shipPopulation';
import PresidentWorkspace from './PresidentWorkspace';
import { AegisMaintenanceSystems } from './AegisConsoleWorkspace';
import { RationTableFrame } from './RationTableFrame';
import { emergencyJumpConsoleDestinations } from '@/lib/emergencyJumpConsoleDestinations';
import { systemCondition, useVisitedShipAboard } from '@/lib/aboardShip';
import { shipRoleName } from '@/lib/inlineRoleName';

// Split only explicit rule headings; phrases such as “damaged jumps” stay intact.
function systemEffectRows(effect: string) {
  const parts = effect.split(/(?:^|\s+)(?:If )?(Upgraded|Damaged)(?::\s*|(?= \+)|,\s*)/i);
  const baseline = parts[0]?.trim() ?? '';
  const rules: { label: string; effect: string }[] = [];
  for (let index = 1; index < parts.length; index += 2) {
    rules.push({
      label: parts[index]?.toLowerCase() === 'upgraded' ? 'If Upgraded (By Shepherd)' : 'If Damaged',
      effect: parts[index + 1]?.trim() ?? '',
    });
  }
  return { baseline, rules };
}

export default function FleetSystemsWorkspace({
  ship,
  role,
  fuel,
  galacticCoordinate,
  damage,
  damageDraws,
  navigationLogs,
  knownCoordinates,
  knownSystems,
  consoleLocked = false,
  includeAssignedShuttlecraft = true,
  writable = false,
  shipState,
}: {
  readonly ship: Ship;
  readonly role: ConsoleRole;
  readonly fuel: number;
  readonly galacticCoordinate: string;
  readonly damage?: ShipDamageState | undefined;
  readonly damageDraws?: readonly DamageDraw[] | undefined;
  readonly navigationLogs?: ShipNavigationLogs | undefined;
  readonly knownCoordinates?: readonly string[] | undefined;
  readonly knownSystems?: Readonly<Record<string, string>> | undefined;
  readonly consoleLocked?: boolean | undefined;
  readonly includeAssignedShuttlecraft?: boolean;
  readonly writable?: boolean;
  readonly shipState?: ShipConsoleProjection | undefined;
}) {
  const session = useSessionStore((state) => state.session);
  const me = useSessionStore((state) => state.me);
  const [page, setPage] = useState<'systems' | 'maintenance' | 'navigation'>('systems');
  const executiveMaintenance = ship.id === 'aegis' && role.id === 'executive-officer';
  const maintenance = ship.maintenance;
  const population = shipState?.population ?? session?.shipSurvivors?.[ship.id] ?? ship.initialSurvivors;
  const capybaraPopulationOffTrack = ship.id === 'capybara' &&
    !isSupportedShipPopulation(ship.id, population);
  const capybaraRations = ship.id === 'capybara' && !capybaraPopulationOffTrack
    ? capybaraRationSchedule(population)
    : undefined;
  const displayedRations = capybaraRations ?? maintenance;
  const commandMetrics = ship.printedStatistics;
  const systems = role.id === 'executive-officer' ? EXECUTIVE_SYSTEMS : ship.systems ?? [];
  const maintenanceCycle = shipState ? shipState.maintenanceCycle : session?.maintenanceCycles?.[ship.id];
  const upgrades = shipState ? shipState.upgrades : session?.shipUpgrades?.[ship.id] ?? [];
  const jumpState = shipState ? shipState.jumpState : session?.shipJumpStates?.[ship.id];
  const currentTurn = shipState ? shipState.currentTurn : session?.currentTurn;
  const snapshotCurrent = useSessionStore((state) =>
    state.connection === 'live' && state.sessionSnapshotFreshness === 'server');
  // #645 review N1: a taxi passenger's console ship is in another part; its cards do not read as current.
  const visited = useVisitedShipAboard(ship.id);
  const renderSystem = (system: (typeof systems)[number]) => {
    const { baseline, rules } = systemEffectRows(system.effect);
    const damaged = damage?.damagedSystemIds.includes(system.id) ?? false;
    return <article
      className="aegis-system cic-frame"
      key={system.id}
      aria-label={`${system.name} system // ${visited ? 'unavailable' : damaged ? 'damaged' : 'operational'}`}
      data-damaged={visited ? undefined : String(damaged)}
    >
      <h3>{system.name}</h3>{baseline && <p>{baseline}</p>}
      {system.id === 'jump-drive' && <JumpFailureReadout upgraded={upgrades.includes('jump-drive')} />}
      {system.id === 'jump-drive' && <JumpDriveConsole
        shipId={ship.id}
        shipName={ship.name}
        currentCoordinate={galacticCoordinate}
        fuel={fuel}
        jumpCosts={[commandMetrics.jumpCosts.short, commandMetrics.jumpCosts.medium, commandMetrics.jumpCosts.long]}
        charged={maintenanceCycle?.charges.includes('jump-drive') ?? false}
        damaged={damaged}
        upgraded={upgrades.includes('jump-drive')}
        consoleLocked={consoleLocked}
        integrityLockedUntil={jumpState?.integrityLockedUntil}
        emergencyJumpUsed={jumpState?.emergencyJumpUsed ?? false}
        {...(jumpState?.lastFailureRequestId
          ? { lastFailureRequestId: jumpState.lastFailureRequestId } : {})}
        {...((session?.playerDiscovery?.shipId === ship.id
          ? session.playerDiscovery.pursuitValue
          : session?.pursuitGroups?.[session.shipFleetGroupIds?.[ship.id] ?? '']) !== undefined
          ? { pursuitValue: session?.playerDiscovery?.shipId === ship.id
            ? session.playerDiscovery.pursuitValue
            : session?.pursuitGroups?.[session.shipFleetGroupIds?.[ship.id] ?? ''] }
          : {})}
        pursuitEmergencyWindowStatus={session?.pursuitEmergencyWindow?.status}
        emergencyDestinations={emergencyJumpConsoleDestinations(session, ship.id)?.destinations}
        emergencyDestinationsFromCrewChart={emergencyJumpConsoleDestinations(session, ship.id)?.fromCrewChart === true}
        demoMode={session?.singlePlayerDemo !== undefined}
      />}
      <dl><div className="aegis-system__condition">
        <dt>Condition</dt><dd>{systemCondition(visited, ship.name, damaged)}</dd>
      </div>{rules.map(rule => <div className={rule.label === 'If Damaged' ? 'aegis-system__damaged-rule' : undefined}
        key={rule.label}><dt>{rule.label}</dt><dd>{rule.effect}</dd></div>)}
      </dl>
    </article>;
  };
  const procedures = proceduresForRole(role.id);
  const pdfColonelWritable = writable && me?.role === 'player' &&
    me.activeConsoleRoleId === PDF_ROLE_CONSOLE.roleId &&
    (me.assignedRoleId === PDF_ROLE_CONSOLE.roleId || me.seatId === PDF_ROLE_CONSOLE.roleId) &&
    (!me.assignedRoleId || !me.seatId || me.assignedRoleId === me.seatId);
  return <FleetRoleConsoleTemplate shipId={ship.id} shipName={ship.name} roleName={role.name}
    title={page === 'maintenance' ? 'Maintenance' : page === 'systems' ? 'Ship systems' : 'Navigation'}
    galacticCoordinate={galacticCoordinate} fuel={fuel}
    reactorCapacity={commandMetrics.reactorCapacity}
    jumpCosts={[commandMetrics.jumpCosts.short, commandMetrics.jumpCosts.medium, commandMetrics.jumpCosts.long]}
    jumpDriveUpgraded={upgrades.includes('jump-drive')}
    damage={damage}
    pages={[{ id: 'systems', label: 'Ship systems' },
      ...(executiveMaintenance ? [{ id: 'maintenance' as const, label: 'Maintenance' }] : []),
      { id: 'navigation', label: 'Navigation' }]}
    activePage={page} onPageChange={setPage}>
    {page === 'navigation' ? <>
      <ShipNavigationWorkspace
        shipId={ship.id}
        shipName={ship.name}
        currentCoordinate={galacticCoordinate}
        entries={navigationLogs?.[ship.id]}
        knownCoordinates={knownCoordinates}
        knownSystems={knownSystems}
        consoleLocked={consoleLocked}
      />
      {ship.id === 'quellon' && role.id === 'quellon-explorer' && (
        <ExplorerRoutePlanner
          currentCoordinate={galacticCoordinate}
          knownCoordinates={knownCoordinates}
          knownSystems={knownSystems}
          navigationEntries={navigationLogs?.[ship.id]}
          planKey={session ? `${session.id}:${ship.id}` : undefined}
          readiness={{
            shipName: ship.name,
            fuel,
            jumpCosts: [commandMetrics.jumpCosts.short, commandMetrics.jumpCosts.medium, commandMetrics.jumpCosts.long],
            upgraded: upgrades.includes('jump-drive'),
            charged: (maintenanceCycle?.charges.includes('jump-drive') ?? false) &&
              (currentTurn === undefined || maintenanceCycle?.turn === undefined || maintenanceCycle.turn === currentTurn),
            damaged: damage?.damagedSystemIds.includes('jump-drive') ?? false,
            jumpedThisCycle: currentTurn !== undefined && jumpState?.lastJumpTurn === currentTurn,
            current: snapshotCurrent,
          }}
        />
      )}
    </> : page === 'maintenance' && executiveMaintenance
      ?
        <AegisMaintenanceSystems galacticCoordinate={galacticCoordinate} fuel={fuel}
          damage={damage} damageDraws={damageDraws} consoleLocked={consoleLocked} shipState={shipState} />
      : <>
      {maintenance
      ? <MaintenanceSystems shipId={ship.id} name={ship.name} systems={systems} renderSystem={renderSystem} damageDraws={damageDraws} shipState={shipState} rations={<>
      <RationTableFrame label={`${ship.name} ${ship.id === 'capybara' ? 'active' : 'initial'} ration schedule`}>
      <table aria-label={`${ship.name} ${ship.id === 'capybara' ? 'active' : 'initial'} ration schedule`}>
        <thead><tr><th>Ration</th><th>None</th><th>Minimal</th><th>Short</th><th>Normal</th></tr></thead>
        <tbody><tr><th>Food</th>{displayedRations!.food.map((value, index) => <td key={index}>{value}</td>)}</tr>
          <tr><th>Water</th>{displayedRations!.water.map((value, index) => <td key={index}>{value}</td>)}</tr>
          <tr><th>Bonus</th>{[0, 3, 6, 9].map(value => <td key={value}>+{value}</td>)}</tr></tbody>
      </table></RationTableFrame>
      {capybaraPopulationOffTrack
        ? <p role="alert">Ration schedule unavailable // survivor count is off the printed track.</p>
        : capybaraRations
        ? <p>Active replacement schedule // {capybaraRations.populationBand} survivors.</p>
        : <p>Initial ration schedule. At a starred population threshold, use the facilitator’s replacement schedule.</p>}
      </>} />
      : <div className="aegis-system-grid">{systems.map(renderSystem)}</div>}
      {ship.id === 'refinery-124' && role.id === PDF_ROLE_CONSOLE.roleId && <PdfEscortWingReference
        state={shipState?.pdfEscortWing ?? session?.pdfEscortWing}
        writable={pdfColonelWritable}
      />}
      {ship.id === 'refinery-124' && role.id === PDF_ROLE_CONSOLE.roleId &&
        <PdfNewsRelayPanel enabled={pdfColonelWritable} />}
      {role.id === 'dione-president' && <PresidentWorkspace
        writable={writable && (me?.role === 'gm' || (
          me?.role === 'player' && (session?.presidentialOffices
            ? session.currentMemberIsPresident === true
            : me.activeConsoleRoleId === 'dione-president' &&
              (me.assignedRoleId === 'dione-president' || me.seatId === 'dione-president') &&
              (!me.assignedRoleId || !me.seatId || me.assignedRoleId === me.seatId))
        ))}
        consoleLocked={consoleLocked}
      />}
      {procedures.length > 0 && <section className="console-workspace__section"
      aria-label={`${shipRoleName(ship.name, role.name)} role procedures`}>
      <h3>Role procedures</h3>
      <div className="aegis-system-grid">{procedures.map(procedure => <article className="aegis-system cic-frame" key={procedure.name}>
        <h3>{procedure.name}</h3><p>{procedure.effect}</p>
      </article>)}</div>
    </section>}
      {includeAssignedShuttlecraft && <AssignedShuttlecraft roleId={role.id} />}
    </>}
  </FleetRoleConsoleTemplate>;
}
