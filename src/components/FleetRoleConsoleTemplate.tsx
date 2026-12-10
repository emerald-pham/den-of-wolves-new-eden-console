import type { ReactNode } from 'react';
import RoleConsoleTemplate from './RoleConsoleTemplate';
import type { ShipDamageState } from '@/types/game';
import { useVisitedShipAboard } from '@/lib/aboardShip';
import { shipRoleName } from '@/lib/inlineRoleName';

interface Props<Page extends string> {
  /** The console's own ship; with it, a taxi passenger's telemetry names the ship they are aboard (#645). */
  readonly shipId?: string;
  readonly shipName: string;
  readonly roleName: string;
  readonly title: string;
  readonly galacticCoordinate: string;
  readonly fuel: number;
  readonly reactorCapacity: number;
  readonly jumpCosts: readonly number[];
  readonly jumpDriveUpgraded?: boolean | undefined;
  readonly damage?: ShipDamageState | undefined;
  readonly telemetry?: ReactNode;
  readonly children: ReactNode;
  readonly pages?: readonly { readonly id: Page; readonly label: string }[];
  readonly activePage?: Page;
  readonly onPageChange?: (page: Page) => void;
}

/** Fleet-wide command chrome derived from the AEGIS Admiral console. */
export default function FleetRoleConsoleTemplate<Page extends string>({
  shipId,
  shipName,
  roleName,
  title,
  galacticCoordinate,
  fuel,
  reactorCapacity,
  jumpCosts,
  jumpDriveUpgraded = false,
  damage,
  telemetry,
  children,
  pages,
  activePage,
  onPageChange,
}: Props<Page>) {
  const [printedShort = 0, printedMedium = 0, printedLong = 0] = jumpCosts;
  const reduction = jumpDriveUpgraded ? 1 : 0;
  const short = Math.max(0, printedShort - reduction);
  const medium = Math.max(0, printedMedium - reduction);
  const long = Math.max(0, printedLong - reduction);
  const navigation = pages && activePage !== undefined && onPageChange
    ? { pages, activePage, onPageChange }
    : {};
  // #645: a taxi passenger stands aboard a ship of another part. Their part does not hold this console's
  // ship, so where they are is that ship, and this ship's fuel and damage are not theirs to read. A reader
  // aboard no ship (0.6.1) reads no position at all.
  const visited = useVisitedShipAboard(shipId);
  return (
    <RoleConsoleTemplate
      label={`${shipRoleName(shipName, roleName)} console`}
      eyebrow={`${shipName} command console // ${roleName}`}
      title={title}
      telemetry={<>
        {visited?.ship && <div><dt>Aboard</dt><dd>{visited.ship.name}</dd></div>}
        <div><dt>Galactic coordinates</dt><dd>{visited ? visited.coordinate ?? 'Unavailable' : galacticCoordinate}</dd></div>
        <div><dt>Fuel in stores</dt><dd>{visited ? 'Unavailable' : fuel}</dd></div>
        <div><dt>Reactor capacity</dt><dd>{reactorCapacity} consoles</dd></div>
        <div>
          <dt>Damage state</dt>
          <dd>{visited ? 'Unavailable' : damage?.destroyed
            ? 'Destroyed'
            : `${damage?.damagedSystemIds.length ?? 0} systems`}</dd>
        </div>
        {telemetry}
      </>}
      {...navigation}
    >
      <div className="console-workspace__status">
        {visited && <p className="console-workspace__aboard" role="status">
          {visited.ship
            ? `You are aboard the ${visited.ship.name}. The ${shipName} is in another part of the fleet, so its fuel and damage are unavailable here.`
            // #645 (0.6.1): a reader aboard no ship of their own knows no position to show in its place.
            : `The ${shipName} is in another part of the fleet, so its position, fuel and damage are unavailable here.`}
        </p>}
        <p>Jump requirement // Short {short} // Medium {medium} // Long {long}</p>
        <p>{jumpDriveUpgraded
          ? 'Jump costs reflect the installed drive upgrade // −1 fuel per jump'
          : 'Jump costs use the printed ship requirements // Charge and damage are shown in ship state'}</p>
      </div>
      {children}
    </RoleConsoleTemplate>
  );
}
