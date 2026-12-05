import { findShip } from '@/data/ships';
import { dockingForShuttle, SHUTTLECRAFT } from '@/data/shuttles';
import { replacementRoleFor } from '@/data/replacementRoles';

/** Why a console DRADIS has no ship at its centre: a short form beside Zoom, and the full sentence expanded. */
export interface DradisNoShipReason {
  readonly compact: string;
  readonly expanded: string;
}

export type ConsoleDradisViewer =
  | { readonly shipId: string; readonly reason?: undefined }
  | { readonly shipId?: undefined; readonly reason: DradisNoShipReason };

const NO_SHIP: DradisNoShipReason = {
  compact: 'No local fix. This console has no ship.',
  expanded: 'Local fix unavailable. This console has no ship of its own.',
};
const UNION: DradisNoShipReason = {
  compact: NO_SHIP.compact,
  expanded: 'Local fix unavailable. The Joint Engineering Union console has no ship of its own.',
};

function routeSegment(pathname: string, prefix: string): string | undefined {
  return pathname.startsWith(prefix) ? pathname.slice(prefix.length).split('/')[0] : undefined;
}

/**
 * #645 (plot-views re-check O4): the ship a console's DRADIS stands on. A ship console stands on its ship; a
 * shuttle console, the Press included, on the ship its craft is docked with; a replacement role's console on
 * its vessel. A console with no ship under it (a craft in flight, the union console) gets no ship and the
 * reason, never a default ship it would then name. Screens that are not consoles keep the AEGIS-centred
 * plot behind them.
 */
export function consoleDradisViewer(
  pathname: string,
  session: Parameters<typeof dockingForShuttle>[0] | null | undefined,
): ConsoleDradisViewer {
  const shipRoute = routeSegment(pathname, '/ships/');
  if (shipRoute !== undefined) {
    const ship = findShip(shipRoute);
    return ship ? { shipId: ship.id } : { reason: NO_SHIP };
  }
  const shuttleId = pathname === '/press' ? 'snn-press-shuttle' : routeSegment(pathname, '/shuttles/');
  if (shuttleId !== undefined) {
    const host = findShip(dockingForShuttle(session ?? {}, shuttleId)?.shipId);
    if (host) return { shipId: host.id };
    const name = SHUTTLECRAFT.find((craft) => craft.id === shuttleId)?.shortName;
    return { reason: {
      compact: 'No local fix. This shuttle is not docked.',
      expanded: `Local fix unavailable. The ${name ?? 'shuttle'} is not docked with a ship.`,
    } };
  }
  if (pathname.startsWith('/union/')) return { reason: UNION };
  const replacementRoleId = routeSegment(pathname, '/replacement/');
  if (replacementRoleId !== undefined) {
    const ship = findShip(replacementRoleFor(replacementRoleId)?.vesselId);
    return ship ? { shipId: ship.id } : { reason: NO_SHIP };
  }
  return { shipId: 'aegis' };
}
