import { useEffect, useState } from 'react';
import { useConsoleStationEntry } from '@/lib/useConsoleStationEntry';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import ShuttleConsoleTemplate from '@/components/ShuttleConsoleTemplate';
import { activeFleetShipIds, DEFAULT_ACTIVE_ROLE_IDS, findConsoleRole } from '@/data/roles';
import { findShip } from '@/data/ships';
import { PERMISSIONED_DISMANTLING_CRAFT_IDS, SHUTTLECRAFT, dockingForShuttle, isShuttleEnabled } from '@/data/shuttles';
import { isJointEngineeringRoleId } from '@/data/rolePresets';
import { consoleRoleRoute } from '@/lib/consoleRole';
import { releaseConsoleRole } from '@/lib/sessionService';
import { selectIsGm, useSessionStore } from '@/store/useSessionStore';
import { awaitsFleetPlacement } from '@/lib/fleetPart';
import HeldPressPage from '@/routes/HeldPressPage';
import { useAwayFromConsoleShip } from '@/lib/aboardShip';
import { shipRoleName } from '@/lib/inlineRoleName';

function dismantlingConnection(
  connection: 'idle' | 'connecting' | 'live' | 'offline',
  freshness: 'unknown' | 'cache' | 'server',
): 'live' | 'connecting' | 'offline' {
  if (connection === 'live' && freshness === 'server') return 'live';
  if (connection === 'connecting' || connection === 'live') return 'connecting';
  return 'offline';
}

export default function ShuttleConsole({ shuttleId: providedShuttleId }: { shuttleId?: string }) {
  const navigate = useNavigate();
  const { shuttleId: routeShuttleId } = useParams();
  const shuttleId = providedShuttleId ?? routeShuttleId ?? '';
  const session = useSessionStore((state) => state.session);
  const me = useSessionStore((state) => state.me);
  const mode = useSessionStore((state) => state.mode);
  const connection = useSessionStore((state) => state.connection);
  const sessionSnapshotFreshness = useSessionStore((state) => state.sessionSnapshotFreshness);
  const isGm = useSessionStore(selectIsGm);
  const [releasingPress, setReleasingPress] = useState(false);
  const shuttle = SHUTTLECRAFT.find((item) => item.id === shuttleId);
  const activeRoles = session?.activeRoleIds ?? DEFAULT_ACTIVE_ROLE_IDS;
  const captainRole = findConsoleRole(shuttle?.captainRoleId);
  const docking = dockingForShuttle(session ?? {}, shuttleId);
  // #645 round 2: a taxi passenger's craft is their console ship's, in another part of the fleet. Unless the
  // member session names it among their own part's craft, it holds none of its docking, fuel or record.
  const awayFromCraft = useAwayFromConsoleShip(captainRole?.shipId, shuttle?.shortName ?? '');
  const away = session?.memberSessionScope?.craftIds.includes(shuttleId) === true ? undefined : awayFromCraft;
  const isPressShuttle = shuttleId === 'snn-press-shuttle';
  // #645 review N4: the Press's shuttle alias holds a member awaiting placement exactly as #/press does.
  const pressHeldForPlacement = isPressShuttle && !isGm && awaitsFleetPlacement(session, me);
  const shuttleEnabled = shuttle
    ? isPressShuttle ? session?.pressEnabled !== false : isShuttleEnabled(shuttle, activeRoles)
    : false;
  const control = session?.shuttleControl?.[shuttleId];
  const permissionedDismantlingCraftId = PERMISSIONED_DISMANTLING_CRAFT_IDS
    .find((craftId) => craftId === shuttleId);
  const permissionedDismantlingHost = docking?.shipId ? findShip(docking.shipId) : undefined;
  const permissionedDismantlingConnection = dismantlingConnection(connection, sessionSnapshotFreshness);
  const permissionedDismantlingCanAct = Boolean(
    !isGm && permissionedDismantlingCraftId && shuttleEnabled && mode === 'console' &&
    session?.phase === 'active' && me?.role === 'player' && me.sessionId === session.id &&
    me.replacementStatus == null &&
    connection === 'live' && sessionSnapshotFreshness === 'server' &&
    control?.holderUid === me.uid && docking?.shipId && permissionedDismantlingHost,
  );
  const permissionedDismantling = permissionedDismantlingCraftId && mode === 'console' &&
    !isGm && me?.role === 'player'
    ? {
        sessionId: session?.id ?? '',
        currentPlayerUid: me.uid,
        craftId: permissionedDismantlingCraftId,
        ...(docking?.shipId ? { targetShipId: docking.shipId } : {}),
        targetSystems: permissionedDismantlingHost?.systems ?? [],
        damagedSystemIds: permissionedDismantlingHost
          ? session?.shipDamage?.[permissionedDismantlingHost.id]?.damagedSystemIds ?? []
          : [],
        connection: permissionedDismantlingConnection,
        canAct: permissionedDismantlingCanAct,
      }
    : undefined;
  const hasPlayerAuthority = isGm || me?.replacementStatus == null;
  const isControlHolder = hasPlayerAuthority && control?.holderUid === me?.uid;
  const isPrintedOwner = hasPlayerAuthority && control?.ownerUid === me?.uid;
  const canClaimCaptainRole = Boolean(
    session && me && shuttle && (mode === 'console' || mode === 'press') &&
    hasPlayerAuthority &&
    shuttleEnabled &&
    (!isPressShuttle || !isGm) && !pressHeldForPlacement && !isControlHolder &&
    (isGm || !me.activeConsoleRoleId || me.activeConsoleRoleId === shuttle.captainRoleId),
  );

  // Leaving this console ends the station entry it started (client review
  // finding 3); a StrictMode remount does not (#618).
  const enterStation = useConsoleStationEntry();
  useEffect(() => {
    if (!shuttle || !canClaimCaptainRole) return;
    enterStation(shuttle.captainRoleId);
  }, [canClaimCaptainRole, enterStation, shuttle]);

  if (!session || !me) return <Navigate to="/" replace />;
  if (!isGm && me.replacementStatus != null) return <Navigate to="/console" replace />;
  if (!isGm && me.activeConsoleRoleId && me.activeConsoleRoleId !== shuttle?.captainRoleId &&
      !isControlHolder && !isPrintedOwner) {
    return <Navigate to={consoleRoleRoute(me.activeConsoleRoleId)} replace />;
  }
  if (isPressShuttle && session.pressEnabled === false) {
    return <Navigate to="/console" replace />;
  }
  if (pressHeldForPlacement) return <HeldPressPage sessionName={session.name} />;
  if (
    !shuttle || (mode !== 'console' && mode !== 'press') ||
    (!shuttleEnabled &&
      me.activeConsoleRoleId !== shuttle.captainRoleId)
  ) {
    return <Navigate to="/console" replace />;
  }

  async function releasePressAndReturn(): Promise<void> {
    if (releasingPress) return;
    setReleasingPress(true);
    try {
      await releaseConsoleRole();
      navigate('/console', { replace: true });
    } catch {
      setReleasingPress(false);
    }
  }

  // #596 (risk review S4b): only this cycle's boarding defence reaches the craft's console.
  const boardingNotice = session.shuttleBoardingDefence?.[shuttle.id];
  const activeShips = activeFleetShipIds(activeRoles, session.activeVesselIds);
  const ownerShipAvailable = captainRole && activeShips.includes(captainRole.shipId) &&
    (captainRole.shipId !== 'dione' || session.dioneEnabled !== false) &&
    (captainRole.shipId !== 'capybara' || session.capybaraEnabled !== false);
  const holderReturn = isControlHolder && me.activeConsoleRoleId &&
    me.activeConsoleRoleId !== shuttle.captainRoleId
    ? { to: consoleRoleRoute(me.activeConsoleRoleId), label: 'Back to assigned console' }
    : undefined;
  const ownerParent = holderReturn ?? (captainRole && isJointEngineeringRoleId(captainRole.id)
    ? {
        to: consoleRoleRoute(captainRole.id),
        label: 'Back to Joint Engineering Union',
      }
    : !isGm && captainRole && !isPressShuttle && ownerShipAvailable
    ? {
        to: consoleRoleRoute(captainRole.id),
        label: `Back to ${shipRoleName(findShip(captainRole.shipId)?.name ?? captainRole.shipId, captainRole.name)} console`,
      }
    : !isGm && !isPressShuttle
    ? { to: '/console', label: 'Back to role selection' }
    : undefined);
  // #671: the Press return keeps the Press, so its holder reaches Roles and
  // the private brief link; giving the Press up is its own, plainly named control.
  const returnTo = isPressShuttle && !isGm
    ? { to: '/console', label: 'Back to Independent Stations' }
    : ownerParent;
  const release = isPressShuttle && !isGm && me.activeConsoleRoleId === shuttle.captainRoleId
    ? {
        label: releasingPress ? 'Releasing the Press…' : 'Release the Press',
        onClick: () => void releasePressAndReturn(),
        busy: releasingPress,
      }
    : undefined;
  return <ShuttleConsoleTemplate shuttle={shuttle} captainName={captainRole?.name ?? 'Captain'}
    canLeave={isGm} docking={docking} fuelled={session.shuttleFuelled?.[shuttle.id] === true} away={away}
    returnTo={returnTo} release={release} control={control} permissionedDismantling={permissionedDismantling}
    boardingNotice={boardingNotice?.turn === session.currentTurn ? boardingNotice : undefined} />;
}
