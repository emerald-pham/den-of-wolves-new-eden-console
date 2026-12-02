import AegisEnrichedWarheadPanel from './AegisEnrichedWarheadPanel';
import AegisConsoleWorkspace from '@/components/AegisConsoleWorkspace';
import FleetSystemsWorkspace from './FleetSystemsWorkspace';
import type { ConsoleRole } from '@/data/roles';
import type { Ship } from '@/data/ships';
import { isImplementedAegisRole } from '@/data/aegisConsoles';
import type { DamageDraw, ShipDamageState, ShipNavigationLogs } from '@/types/game';
import type { ShipConsoleProjection } from '@/lib/shipStateProjection';
import AegisCommandAndControlPanel from './AegisCommandAndControlPanel';
import WolfAttackStatusPanel from './WolfAttackStatusPanel';
import WolfRangeActionPanel from './WolfRangeActionPanel';
import WolfBoardingDefencePanel from './WolfBoardingDefencePanel';
import AegisFighterWingLaunchPanel from './AegisFighterWingLaunchPanel';
import WolfFighterRangeActionPanel from './WolfFighterRangeActionPanel';
import WolfBoardingSpecialChoicePanel from './WolfBoardingSpecialChoicePanel';
import WolfEscortRangeActionPanel from './WolfEscortRangeActionPanel';
import { useSessionStore } from '@/store/useSessionStore';
import { aegisBattleSheetOperator } from '@/lib/aegisBattleSheet';

interface Props {
  readonly ship: Ship;
  readonly role: ConsoleRole | undefined;
  readonly galacticCoordinate: string;
  readonly fuel: number;
  readonly damage?: ShipDamageState | undefined;
  readonly damageDraws?: readonly DamageDraw[] | undefined;
  readonly navigationLogs?: ShipNavigationLogs | undefined;
  readonly knownCoordinates?: readonly string[] | undefined;
  readonly knownSystems?: Readonly<Record<string, string>> | undefined;
  readonly consoleLocked?: boolean;
  readonly writable?: boolean;
  /** Selected public vessel state; legacy props remain for standalone references. */
  readonly shipState?: ShipConsoleProjection | undefined;
}

export default function FleetConsoleWorkspace({
  ship,
  role,
  galacticCoordinate,
  fuel,
  damage,
  damageDraws,
  navigationLogs,
  knownCoordinates,
  knownSystems,
  consoleLocked = false,
  writable = false,
  shipState,
}: Props) {
  const seats = useSessionStore((state) => state.seats);
  if (!role || !ship.roles.some(candidate => candidate.id === role.id)) return null;
  // #628: the Admiral operates the AEGIS Battle Sheet while no Executive Officer is seated.
  const admiralOperatesBattleSheet = ship.workspace === 'aegis' && role.id === 'admiral' &&
    aegisBattleSheetOperator(seats) === 'admiral';
  const projectedCoordinate = shipState ? shipState.galacticCoordinate : galacticCoordinate;
  const projectedFuel = shipState ? shipState.resources?.fuel ?? 0 : fuel;
  const projectedDamage = shipState ? shipState.damage : damage;
  const projectedNavigationLogs = shipState ? shipState.navigationLogs : navigationLogs;
  const projectedConsoleLock = shipState ? shipState.consoleLocked : consoleLocked;
  if (ship.workspace === 'aegis' && role.id === 'executive-officer') {
    return <>
      <FleetSystemsWorkspace
        ship={ship}
        role={role}
        galacticCoordinate={projectedCoordinate}
        fuel={projectedFuel}
        damage={projectedDamage}
        damageDraws={damageDraws}
        navigationLogs={projectedNavigationLogs}
        knownCoordinates={knownCoordinates}
        knownSystems={knownSystems}
        consoleLocked={projectedConsoleLock}
        writable={writable}
        shipState={shipState}
      />
      <AegisEnrichedWarheadPanel consoleLocked={projectedConsoleLock} />
      <AegisCommandAndControlPanel consoleLocked={projectedConsoleLock} />
      {writable && <WolfRangeActionPanel />}
      {writable && <WolfBoardingDefencePanel />}
      {writable && <WolfBoardingSpecialChoicePanel />}
      <WolfAttackStatusPanel />
    </>;
  }
  if (ship.workspace === 'aegis' && isImplementedAegisRole(role.id)) {
    return <>
      <AegisConsoleWorkspace
        roleId={role.id}
        galacticCoordinate={projectedCoordinate}
        fuel={projectedFuel}
        damage={projectedDamage}
        damageDraws={damageDraws}
        navigationLogs={projectedNavigationLogs}
        knownCoordinates={knownCoordinates}
        knownSystems={knownSystems}
        consoleLocked={projectedConsoleLock}
        shipState={shipState}
      />
      {admiralOperatesBattleSheet && <>
        <section className="aegis-cnc-panel cic-frame" aria-labelledby="aegis-battle-sheet-title">
          <header className="aegis-cnc-panel__header"><div><p>Wolf attack // AEGIS defense</p>
            <h3 id="aegis-battle-sheet-title">AEGIS Battle Sheet</h3></div></header>
          <p className="aegis-cnc-panel__guidance">No Executive Officer is seated, so you fire the AEGIS weapons and use Command and Control.</p>
        </section>
        <AegisEnrichedWarheadPanel consoleLocked={projectedConsoleLock} operator="admiral" />
        <AegisCommandAndControlPanel consoleLocked={projectedConsoleLock} operator="admiral" />
        {writable && <WolfRangeActionPanel operator="admiral" />}
      </>}
      {writable && role.id === 'wing-commander' && <AegisFighterWingLaunchPanel />}
      {writable && role.id === 'wing-commander' && (['fighter-wing-alpha', 'fighter-wing-bravo'] as const).flatMap((sourceId) =>
        (['medium-range', 'short-range'] as const).map((range) => <WolfFighterRangeActionPanel
          key={`${sourceId}-${range}`} sourceId={sourceId} range={range} />))}
      {writable && <WolfBoardingDefencePanel />}
      {writable && <WolfBoardingSpecialChoicePanel />}
      <WolfAttackStatusPanel />
    </>;
  }
  return <>
    <FleetSystemsWorkspace
    key={role.id}
    ship={ship}
    role={role}
    galacticCoordinate={projectedCoordinate}
    fuel={projectedFuel}
    damage={projectedDamage}
    damageDraws={damageDraws}
    navigationLogs={projectedNavigationLogs}
    knownCoordinates={knownCoordinates}
    knownSystems={knownSystems}
    consoleLocked={projectedConsoleLock}
    writable={writable}
      shipState={shipState}
    />
    {writable && (role.id === 'refinery-124-pdf-colonel' || role.id === 'dione-engineer') &&
      (['medium-range', 'short-range'] as const).map((range) => <WolfEscortRangeActionPanel key={range}
        sourceId={role.id === 'dione-engineer' ? 'maliades' : 'pdf-escort-fighter-wing'} range={range} />)}
    {writable && <WolfBoardingDefencePanel />}
    {writable && <WolfBoardingSpecialChoicePanel />}
    <WolfAttackStatusPanel />
  </>;
}
