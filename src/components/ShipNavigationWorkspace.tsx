import ShipNavigationLog from './ShipNavigationLog';
import ShipNavigationMap from './ShipNavigationMap';
import { lazy, Suspense } from 'react';
import { useSessionStore } from '@/store/useSessionStore';
import { readerFleetPartShipIds } from '@/lib/fleetPart';
import { visitedShipAboard } from '@/lib/aboardShip';
import type { ShipNavigationLogEntry } from '@/types/game';

const FleetGroupContext = lazy(() => import('./FleetGroupContext'));

interface Props {
  readonly shipId: string;
  readonly shipName: string;
  readonly currentCoordinate: string;
  readonly entries?: readonly ShipNavigationLogEntry[] | undefined;
  readonly knownCoordinates?: readonly string[] | undefined;
  readonly knownSystems?: Readonly<Record<string, string>> | undefined;
  readonly consoleLocked?: boolean | undefined;
}

export default function ShipNavigationWorkspace({
  shipId: consoleShipId,
  shipName: consoleShipName,
  currentCoordinate: consoleCoordinate,
  entries: consoleEntries = [],
  knownCoordinates: consoleKnownCoordinates,
  knownSystems: consoleKnownSystems,
  consoleLocked = false,
}: Props) {
  const me = useSessionStore((state) => state.me);
  const fleetGroupId = me?.fleetGroupId;
  const discovery = useSessionStore((state) => state.session?.playerDiscovery);
  const session = useSessionStore((state) => state.session);
  const partShipIds = readerFleetPartShipIds(session);
  // #645 SP-O2: a taxi passenger's own ship is in another part of the fleet. The server names the
  // ship they are aboard instead, so the chart and log are that ship's, and the console says why.
  const visited = visitedShipAboard(me, discovery, consoleShipId, session);
  const aboardShip = visited?.ship;
  // #645 (0.6.1): a reader aboard no ship of their own holds neither this ship's chart nor a ship of their own.
  if (visited && !aboardShip) {
    return <div className="ship-navigation-workspace" data-console-locked={String(consoleLocked)}>
      <p className="ship-navigation-workspace__aboard" role="status">
        The {consoleShipName} is in another part of the fleet, so its chart and ship log are not shown here.
      </p>
    </div>;
  }
  const shipId = aboardShip?.id ?? consoleShipId;
  const shipName = aboardShip?.name ?? consoleShipName;
  const currentCoordinate = aboardShip ? discovery?.currentCoordinate ?? '' : consoleCoordinate;
  const entries = aboardShip ? discovery?.navigationLogs ?? [] : consoleEntries;
  const knownCoordinates = aboardShip ? discovery?.knownCoordinates : consoleKnownCoordinates;
  const knownSystems = aboardShip ? discovery?.knownSystems : consoleKnownSystems;
  const groupContext = fleetGroupId && discovery?.groupId === fleetGroupId &&
    discovery.fleetGroupVesselIds?.includes(shipId)
    ? discovery
    : undefined;

  return (
    <div className="ship-navigation-workspace" data-console-locked={String(consoleLocked)}>
      {aboardShip && (
        <p className="ship-navigation-workspace__aboard" role="status">
          You are aboard the {aboardShip.name}, so this chart and ship log show the {aboardShip.name}. The{' '}
          {consoleShipName} is in another part of the fleet.
        </p>
      )}
      {groupContext && (
        <Suspense fallback={null}>
          <FleetGroupContext
            groupId={groupContext.groupId}
            currentCoordinate={currentCoordinate}
            vesselIds={groupContext.fleetGroupVesselIds}
            {...(partShipIds ? { partShipIds } : {})}
            {...(groupContext.pursuitValue === undefined
              ? {}
              : { pursuitValue: groupContext.pursuitValue })}
          />
        </Suspense>
      )}
      <ShipNavigationMap
        shipId={shipId}
        shipName={shipName}
        currentCoordinate={currentCoordinate}
        navigationEntries={entries}
        {...(knownCoordinates ? { knownCoordinates } : {})}
        {...(knownSystems ? { knownSystems } : {})}
      />
      <ShipNavigationLog shipName={shipName} entries={entries} />
    </div>
  );
}
