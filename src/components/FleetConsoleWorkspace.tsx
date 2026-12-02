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
import { useEffect, useState } from 'react';
import { useSessionStore } from '@/store/useSessionStore';
import { aegisBattleSheetOperator } from '@/lib/aegisBattleSheet';
import { subscribeWolfAttackMemberView } from '@/lib/firestore';
import { useResumeGeneration } from '@/lib/useResumeGeneration';
import type { WolfAttackMemberView } from '@/types/game';
import AegisBattleSheetNotice from './AegisBattleSheetNotice';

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
  const sessionId = useSessionStore((state) => state.session?.id);
  const resumeGeneration = useResumeGeneration();
  const [attackView, setAttackView] = useState<WolfAttackMemberView | null>(null);
  const admiralConsole = ship.workspace === 'aegis' && role?.id === 'admiral';
  // #628 review R3: follow the operator the server publishes, not the seat records.
  // Reopens on each accepted resume: rules end this listener while the member is expired.
  useEffect(() => {
    setAttackView(null);
    if (!admiralConsole || !sessionId) return;
    return subscribeWolfAttackMemberView(sessionId, setAttackView);
  }, [admiralConsole, sessionId, resumeGeneration]);
  if (!role || !ship.roles.some(candidate => candidate.id === role.id)) return null;
  // #628: the Admiral operates the AEGIS Battle Sheet while no Executive Officer is seated.
  const admiralOperatesBattleSheet = admiralConsole && attackView?.sessionId === sessionId &&
    aegisBattleSheetOperator(attackView) === 'admiral';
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
        <AegisBattleSheetNotice />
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
