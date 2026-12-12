import { Component, lazy, Suspense, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { HashRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import Landing from '@/routes/Landing';
import RoleSelect from '@/routes/RoleSelect';
import NotFound from '@/routes/NotFound';
import ShipRoleSelect from '@/routes/ShipRoleSelect';
import JointEngineeringConsole from '@/routes/JointEngineeringConsole';
import {
  CONNECT_RETRY_INTERVAL_MS,
  connectAutomatically,
  logoutGmAccess,
  reconcileGmAuthority,
  refreshPresence,
} from '@/lib/sessionService';
import AppHeader from '@/components/AppHeader';
import WolfHackingRuntime from '@/components/WolfHackingRuntime';
import ShipPlot from '@/components/ShipPlot';
import { useFleetGroupNavigation } from '@/lib/useFleetGroupNavigation';
import ScreenFade from '@/components/ScreenFade';
import CommunicationError from '@/components/CommunicationError';
import { commandErrorForDisplay } from '@/lib/commandErrors';
import PopulationAlert from '@/components/PopulationAlert';
import UnrestAlert from '@/components/UnrestAlert';
import TurnStartAnnouncement from '@/components/TurnStartAnnouncement';
import DebriefMode from '@/components/DebriefMode';
import TurnPhaseCoordinator from '@/components/TurnPhaseCoordinator';
import FleetPauseBanner from '@/components/FleetPauseBanner';
import SessionWaiverGate from '@/components/SessionWaiverGate';
import MotionSafetyGate from '@/components/MotionSafetyGate';
import SiteAccessGate from '@/components/SiteAccessGate';
import { GM_ACCESS_TIMEOUT_MS, selectHasLiveServerSnapshot, useSessionStore } from '@/store/useSessionStore';
import { useMotionPreference, useMotionSafetyGatePending } from '@/lib/motionPreference';
import { startVersionUpgradeMonitor } from '@/lib/versionUpgrade';
import { markServiceWorkerUpdateAvailable } from '@/pwa';
import { consoleDradisViewer } from '@/lib/consoleDradisViewer';
import { awaitsFleetPlacement } from '@/lib/fleetPart';
import PrivateLoyaltyPanel from '@/components/PrivateLoyaltyPanel';
import EndgameDialog from '@/components/EndgameDialog';
import EscapeState from '@/routes/EscapeState';
import ReplacementRoleWorkspace from '@/routes/ReplacementRoleWorkspace';
import { isSessionRoute, restoreSessionRoute } from '@/lib/sessionRoute';
import { deliberateStationChoicePending, isStationPath, resetDeliberateStationChoice } from '@/lib/stationReselect';
import { shouldLoadAwayMissionDiscardPanel } from '@/lib/awayMissionVisibility';
import { createSessionListener, playerAuthorityKey, type PendingStationRelease } from '@/lib/sessionListener';
import { OUTSTANDING_RESUME_RETRY_MS, outstandingResumeRetryDelayMs } from '@/lib/resumeRetryBackoff';
import { onServerReachability } from '@/lib/serverReachability';
import { hasEndedRole } from '../functions/src/endedRole';

export { stationRoleFromPath } from '@/lib/sessionListener';

const GM_RECONCILE_INTERVAL_MS = 5_000;
const PRESENCE_HEARTBEAT_INTERVAL_MS = 10_000;
/**
 * While the listeners are live but a resume is still outstanding, retry it at
 * this slower pace: ten attempts a minute stays within the server's resume
 * rate limit, unlike the 2 s offline retry.
 */
const GmConsole = lazy(() => import('@/routes/GmConsole'));
const RoleBrief = lazy(() => import('@/routes/RoleBrief'));
const SessionMode = lazy(() => import('@/routes/SessionMode'));
const ShuttleConsole = lazy(() => import('@/routes/ShuttleConsole'));
const AwayMissionDiscardPanel = lazy(() => import('@/components/AwayMissionDiscardPanel'));
const FleetGroupWorkspace = lazy(() => import('@/components/FleetGroupWorkspace'));
const PresidentOffice = lazy(() => import('@/routes/PresidentOffice'));
const ElectionWorkspace = lazy(() => import('@/routes/ElectionWorkspace'));
const CrisisReportPanel = lazy(() => import('@/components/CrisisReportPanel'));
const ShipConsole = lazy(() => import('@/routes/ShipConsole'));
const hasConsoleDradis = (path: string): boolean =>
  path === '/press' || path.startsWith('/ships/') || path.startsWith('/union/') ||
  path.startsWith('/shuttles/') || path.startsWith('/replacement/');

class DeferredModuleBoundary extends Component<
  Readonly<{ children: ReactNode; fallback: ReactNode }>, { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function DeferredRouteNotice({ label, failed = false }: Readonly<{ label: string; failed?: boolean }>) {
  return (
    <main className="session-mode">
      <div className="session-mode__panel cic-frame">
        <Link className="session-mode__back cic-text-button" to="/console">
          Back to stations
        </Link>
        <p role={failed ? 'alert' : 'status'}>
          {failed ? `Could not open ${label}. Reload the console to try again.` : `Opening ${label}…`}
        </p>
        {failed && <button type="button" className="cic-action-button" onClick={() => window.location.reload()}>
          Reload console
        </button>}
      </div>
    </main>
  );
}

function DeferredRoute({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return <DeferredModuleBoundary key={label} fallback={<DeferredRouteNotice label={label} failed />}>
    <Suspense fallback={<DeferredRouteNotice label={label} />}>{children}</Suspense>
  </DeferredModuleBoundary>;
}

function DeferredShipConsole({ observer = false }: Readonly<{ observer?: boolean }>) {
  return <DeferredRoute label="ship console"><ShipConsole observer={observer} /></DeferredRoute>;
}

function AppRoutes() {
  const { reducedMotion } = useMotionPreference();
  const appRoot = useRef<HTMLDivElement>(null);
  const briefingHeld = useSessionStore((state) => state.session?.turnPhase?.timerPause?.reason === 'turn-interstitial');
  // The held cycle briefing paints over the board, header, routed screen, the facilitator's
  // sabotage alert and the corner notices (all below it). Keep them out of keyboard and
  // screen-reader reach too; the hold and the waiver, alerts and dialogs above it stay usable.
  // A corner notice region created while held is caught as it is added.
  useLayoutEffect(() => {
    const root = appRoot.current;
    if (!root || !briefingHeld) return;
    const hidden = new Set<HTMLElement>();
    const hide = () => {
      for (const element of [
        ...root.querySelectorAll<HTMLElement>(':scope > .ship-plot, :scope > .app-header, :scope > .screen-fade, :scope > .wolf-hacking-alert'),
        ...document.body.querySelectorAll<HTMLElement>(':scope > .cic-notice-region'),
      ]) {
        if (hidden.has(element)) continue;
        element.setAttribute('inert', '');
        hidden.add(element);
      }
    };
    hide();
    const observer = new MutationObserver(hide);
    observer.observe(root, {childList: true});
    observer.observe(document.body, {childList: true});
    return () => {
      observer.disconnect();
      for (const element of hidden) element.removeAttribute('inert');
    };
  });
  const location = useLocation();
  const navigate = useNavigate();
  const session = useSessionStore((state) => state.session);
  const me = useSessionStore((state) => state.me);
  const requiresLocalDradis = me?.role === 'player' && session?.phase === 'active';
  const localDradisNavigation = useFleetGroupNavigation(requiresLocalDradis);
  // #645 N8: an ended role gets no plot, so its console DRADIS says why.
  const dradisPositionsWithheld = requiresLocalDradis && !!me &&
    hasEndedRole({ replacementStatus: me.replacementStatus, replacementRoleId: me.replacementRoleId });
  const communicationError = useSessionStore((state) => state.communicationError);
  const sessionId = session?.id;
  const sessionClosed = session?.phase === 'closed';
  const playerUid = me?.uid;
  const playerRole = me?.role;
  const gmInstanceId = useSessionStore((state) => state.gmInstance?.id);
  const awayMissionPointerCount = useSessionStore((state) => state.awayMissionHandPointers.length);
  const gmAwayMissionPointerCount = useSessionStore((state) => state.gmAwayMissionHandPointers.length);
  const showAwayMissionDiscardPanel = shouldLoadAwayMissionDiscardPanel(
    sessionId,
    playerRole,
    awayMissionPointerCount,
    gmAwayMissionPointerCount,
  );
  const playerAuthority = playerAuthorityKey(me);
  const identityHydrationRevision = useSessionStore((state) => state.identityHydrationRevision);
  const escapeLocked = me?.role === 'player' && me.escapeState !== undefined;
  const playerListenerGeneration = useRef(0);
  const playerListenerIdentity = useRef('');
  const appRoutesMounted = useRef(false);
  const currentPath = useRef(location.pathname);
  const pendingStationRelease = useRef<PendingStationRelease | null>(null);
  currentPath.current = location.pathname;
  const gmAccessAuthenticatedAt = useSessionStore((state) => state.gmAccessAuthenticatedAt);
  const lastRoute = useSessionStore((state) => state.lastRoute);
  const setLastRoute = useSessionStore((state) => state.setLastRoute);
  // #645 O4: the ship the console DRADIS stands on, or none and why (never a default ship).
  const dradisViewer = consoleDradisViewer(location.pathname, session);
  // #645 (from #654): a member held for placement sees the closed Press card on the Press route and its shuttle
  // alias (review N4), not a console.
  const dradisAboard = hasConsoleDradis(location.pathname) &&
    !((location.pathname === '/press' || location.pathname === '/shuttles/snn-press-shuttle') &&
      awaitsFleetPlacement(session, me));

  useEffect(() => {
    appRoutesMounted.current = true;
    return () => { appRoutesMounted.current = false; };
  }, []);

  useEffect(() => {
    if (session && isSessionRoute(location.pathname)) {
      setLastRoute(location.pathname);
    }
  }, [location.pathname, session, setLastRoute]);

  useEffect(() => {
    if (communicationError?.kind !== 'station-selection-required') return;
    if (location.pathname === '/console') {
      resetDeliberateStationChoice();
      return;
    }
    // Only a station route can be the abandoned one; Brief, Roles, GM and
    // Escape open under the notice (batch-2 client review finding 1).
    if (!isStationPath(location.pathname)) return;
    // A station chosen on the chooser is a deliberate reselect (#461 story 8).
    if (deliberateStationChoicePending()) return;
    navigate('/console', { replace: true });
  }, [communicationError?.kind, location.pathname, navigate]);

  useEffect(() => {
    // A closed session is retained history: its frozen debrief arrived with
    // the resume reply and no live listener may reopen operational reads.
    if (!sessionId || !playerUid || sessionClosed) return;
    let active = true;
    const identity = `${sessionId}:${playerUid}`;
    const listenerGeneration = playerListenerIdentity.current === identity
      ? playerListenerGeneration.current
      : ++playerListenerGeneration.current;
    playerListenerIdentity.current = identity;
    const listener = createSessionListener({
      sessionId,
      playerUid,
      gmInstanceId,
      listenerAuthorityKey: playerAuthority,
      isCurrent: () => active && appRoutesMounted.current &&
        playerListenerGeneration.current === listenerGeneration,
      pendingStationRelease,
      currentPath,
    });
    let unsubscribe: () => void = () => undefined;
    void import('@/lib/firestore').then(({
      sessionSnapshotAuthorityFor,
      subscribeSessionState,
      subscribeLoyaltyCensus,
    }) => {
      if (!active) return;
      unsubscribe = subscribeSessionState(sessionId, playerUid, {
        sessionReadAudience: playerRole === 'gm' ? 'gm' : 'member',
        sessionSnapshotAuthority: sessionSnapshotAuthorityFor(sessionId, playerUid),
        ...listener.handlers(subscribeLoyaltyCensus),
      });
    });
    return () => {
      active = false;
      playerListenerGeneration.current += 1;
      listener.dispose();
      unsubscribe();
    };
  }, [gmInstanceId, identityHydrationRevision, playerAuthority, playerRole, playerUid, sessionClosed, sessionId]);

  useEffect(() => {
    if (gmAccessAuthenticatedAt === null) return;
    const expire = () => {
      const state = useSessionStore.getState();
      if (state.gmAccessAuthenticatedAt !== gmAccessAuthenticatedAt) return;
      state.clearGmAccess();
      void logoutGmAccess().catch(() => undefined);
    };
    const remaining = gmAccessAuthenticatedAt + GM_ACCESS_TIMEOUT_MS - Date.now();
    if (remaining <= 0) {
      expire();
      return;
    }
    const timeout = window.setTimeout(expire, remaining);
    return () => window.clearTimeout(timeout);
  }, [gmAccessAuthenticatedAt]);

  const restoreRoute = restoreSessionRoute(lastRoute);
  const home =
    session && me ? (
      <Navigate to={restoreRoute} replace />
    ) : (
      <Landing />
    );

  return (
    <div
      ref={appRoot}
      data-motion={reducedMotion ? 'reduce' : 'full'}
      data-escape-locked={escapeLocked ? 'true' : undefined}
    >
      <ShipPlot
        hostile={false}
        aboard={dradisAboard}
        viewerId={dradisViewer.shipId}
        {...(dradisViewer.reason ? { noShipReason: dradisViewer.reason } : {})}
        requireLocalAuthority={requiresLocalDradis}
        positionsWithheld={dradisPositionsWithheld}
        localNavigation={localDradisNavigation}
        capybaraEnabled={session?.capybaraEnabled !== false}
        dioneEnabled={session?.dioneEnabled !== false}
        shipGalacticCoordinates={session?.shipGalacticCoordinates}
        shipDamage={session?.shipDamage}
        shipJumpTransitions={session?.shipJumpTransitions}
        activeRoleIds={session?.activeRoleIds}
        activeVesselIds={session?.activeVesselIds}
        ambientSession={session ?? undefined}
        turnPhase={session?.turnPhase}
      />
      <AppHeader />
      <WolfHackingRuntime />
      <EndgameDialog />
      <CommunicationError />
      <UnrestAlert />
      <PopulationAlert />
      <ScreenFade>
        {(screen) => (
          <>
            <PrivateLoyaltyPanel />
            {/* #655 B1: notices at the top of every route sit below the fixed header and, on a
                ship route, clear of the DRADIS plot (see .app-top-flow). Empty, it takes no room. */}
            <div className="app-top-flow">
              <FleetPauseBanner />
              {session && me && (
                <DeferredModuleBoundary key={`${session.id}:${me.uid}`} fallback={(
                  <aside className="crisis-report deferred-crisis-notice cic-frame" aria-label="Crisis report unavailable">
                    <p role="alert">Crisis report could not open. Reload the console to try again.</p>
                    <button type="button" className="cic-action-button" onClick={() => window.location.reload()}>
                      Reload console
                    </button>
                  </aside>
                )}>
                  <Suspense fallback={null}><CrisisReportPanel /></Suspense>
                </DeferredModuleBoundary>
              )}
              <Suspense fallback={null}><FleetGroupWorkspace /></Suspense>
            </div>
            {showAwayMissionDiscardPanel && (
              <Suspense fallback={null}>
                <AwayMissionDiscardPanel />
              </Suspense>
            )}
            {/* An escaping player may read Roles; every other route stays on the escape screen. */}
            {escapeLocked && screen.pathname !== '/console' ? <EscapeState /> : <Routes location={screen}>
              <Route path="/" element={home} />
              <Route path="/roles" element={<RoleSelect />} />
              <Route path="/brief" element={
                <Suspense fallback={
                  <main className="role-brief-screen">
                    <article className="role-brief cic-frame">
                      <Link className="session-mode__back cic-text-button" to="/console">
                        Back to stations
                      </Link>
                      <p role="status">Opening private briefing…</p>
                    </article>
                  </main>
                }>
                  <RoleBrief />
                </Suspense>
              } />
              <Route path="/escape" element={<EscapeState />} />
              <Route path="/gm" element={(
                <Suspense fallback={(
                  <main className="session-mode">
                    <div className="session-mode__panel cic-frame">
                      <Link className="session-mode__back cic-text-button" to="/console">
                        Back to stations
                      </Link>
                      <p role="status">Opening GM console…</p>
                    </div>
                  </main>
                )}>
                  <GmConsole />
                </Suspense>
              )} />
              <Route path="/console" element={(
                <Suspense fallback={<main className="session-mode"><p role="status">Opening stations…</p></main>}>
                  <SessionMode mode="console" />
                </Suspense>
              )} />
              <Route path="/press" element={(
                <Suspense fallback={(
                  <main className="session-mode">
                    <div className="session-mode__panel cic-frame">
                      <Link className="session-mode__back cic-text-button" to="/console">
                        Back to stations
                      </Link>
                      <p role="status">Opening Press…</p>
                    </div>
                  </main>
                )}>
                  <SessionMode mode="press" />
                </Suspense>
              )} />
              <Route path="/president" element={(
                <DeferredRoute label="President's office">
                  <PresidentOffice />
                </DeferredRoute>
              )} />
              <Route path="/election" element={(
                <DeferredRoute label="presidential election">
                  <ElectionWorkspace />
                </DeferredRoute>
              )} />
              <Route path="/shuttles/:shuttleId" element={(
                <Suspense fallback={<main className="session-mode"><p role="status">Opening shuttle console…</p></main>}>
                  <ShuttleConsole />
                </Suspense>
              )} />
              <Route path="/ships/:shipId/roles" element={<ShipRoleSelect />} />
              <Route path="/ships/:shipId/roles/:roleId" element={<DeferredShipConsole />} />
              <Route path="/ships/:shipId/observer" element={<DeferredShipConsole observer />} />
              <Route path="/ships/:shipId" element={<DeferredShipConsole />} />
              <Route path="/union/roles/:roleId" element={<JointEngineeringConsole />} />
              <Route path="/replacement/:roleId" element={<ReplacementRoleWorkspace />} />
              <Route path="*" element={<NotFound />} />
            </Routes>}
          </>
        )}
      </ScreenFade>
      <TurnStartAnnouncement />
      <DebriefMode />
      <TurnPhaseCoordinator />
      <SessionWaiverGate />
    </div>
  );
}

/**
 * HashRouter, not BrowserRouter: deep links keep working on any purely static
 * host with no rewrite rules, which is what both Firebase Hosting's default
 * config and GitHub Pages give you.
 */
export default function App() {
  // The site gate is outermost: while locked nothing else mounts, so no route,
  // connection or prompt runs, and the hash is kept for the deep link.
  return (
    <SiteAccessGate>
      <MotionSafetyGate>
        <AppRuntime />
      </MotionSafetyGate>
    </SiteAccessGate>
  );
}

function AppRuntime() {
  const motionSafetyPending = useMotionSafetyGatePending();

  // The status light starts red and only goes yellow once this resolves, so a
  // misconfigured or unreachable Firebase shows as red rather than as a page
  // that looks fine and silently does nothing.
  useEffect(() => {
    if (motionSafetyPending) return;
    // Slow mobile connections must not accumulate another request on every tick.
    // Keep independent leases so a slow GM check cannot delay presence renewal.
    const pending = new Set<() => Promise<void>>();
    const run = (check: () => Promise<void>) => {
      if (pending.has(check)) return;
      pending.add(check);
      void check().catch(() => undefined).finally(() => pending.delete(check));
    };
    const markAuthorityOffline = () => {
      const store = useSessionStore.getState();
      store.setSessionSnapshotFreshness('cache');
      store.setConnection('offline');
    };
    // Live listeners can report a fresh server snapshot before a failed
    // reconnect is retried. Listener freshness is not a resume: only an
    // accepted resumeSession reply reclaims the seat, reports a lost station
    // and reconciles the outbox. A connect attempt for a remembered session
    // that did not end live and server-fresh keeps the retry going, whether or
    // not the listeners turn the light green, at the slower
    // OUTSTANDING_RESUME_RETRY_MS pace so a rate-limited resume is not
    // hammered; listener flicker alone does not schedule another resume.
    // Attempts that go unanswered back that pace off to 16, 32, then 64 s,
    // because an abandoned resume may still be queued on the shared session
    // document; a fast failure leaves no call open and keeps the pace. An
    // accepted resume resets it (#666 bounded-resume review S1).
    let resumeOutstanding = false;
    let lastReconnectAt = 0;
    let unansweredStreak = 0;
    let retryPaceMs = OUTSTANDING_RESUME_RETRY_MS;
    // A silent outage fires no online event, and once it outlasts the presence
    // lease only a resume restores the view. So the first answer from the
    // server after it could not be reached (a heartbeat that failed without a
    // reply, or was still open at the next heartbeat) starts one resume at the
    // next tick instead of waiting out the backed-off pace, keeping the streak.
    // Answers while the server stays reachable change nothing, so a server
    // that answers heartbeats but not resumes keeps the back-off (#666 BF1).
    // A slow or overloaded server can still look silent (a heartbeat open past
    // the next tick, or refused with a transient code), so an answer starts at
    // most one resume per back-off step; the next waits for the paced resume
    // (#666 BF1 re-check SR1).
    let serverSilent = false;
    let resumeOnAnswer = false;
    let answerResumeSpent = false;
    const serverAnswered = () => {
      if (!serverSilent) return;
      serverSilent = false;
      if (!answerResumeSpent) resumeOnAnswer = true;
    };
    // Closed history is read-only (client review finding 2): no presence
    // renewal, no GM reconcile, and no resume once the server returned it.
    const closedHistory = (state: ReturnType<typeof useSessionStore.getState>) =>
      state.session?.phase === 'closed';
    // A remembered session whose live view has not come back (an outstanding
    // resume, or a listener stuck on cached data after an accepted one) is
    // still recovering: presence renewal continues so the seat is kept (#461).
    const recovering = (state: ReturnType<typeof useSessionStore.getState>) =>
      resumeOutstanding || (state.session !== null && !selectHasLiveServerSnapshot(state));
    // A heartbeat sent before the latest accepted resume says nothing about
    // the session that resume restored (client review finding 6).
    let lastResumeAcceptedAt = 0;
    // A rate-limited resume is sent again at the hold's retry time, when its wait notice ends, rather than at the next
    // paced retry up to a pace later (#692).
    let rateLimitRetry = 0;
    const retryAtRateLimitEnd = (retryAtMs: number) => {
      window.clearTimeout(rateLimitRetry);
      rateLimitRetry = window.setTimeout(() => {
        rateLimitRetry = 0;
        const state = useSessionStore.getState();
        if (!state.session || (closedHistory(state) && state.sessionSnapshotFreshness === 'server')) return;
        if (!resumeOutstanding && state.connection === 'live') return;
        run(reconnect);
      }, Math.max(0, retryAtMs - Date.now()));
    };
    const renewPresence = () => {
      const sentAt = Date.now();
      return refreshPresence(undefined, {
        resumeOutstanding: recovering(useSessionStore.getState()),
      }).catch(() => {
        if (sentAt >= lastResumeAcceptedAt) markAuthorityOffline();
      });
    };
    const reconnect = async () => {
      lastReconnectAt = Date.now();
      resumeOnAnswer = false;
      let resumeAccepted = false;
      let resumeUnresolved = false;
      let resumeUnanswered = false;
      await connectAutomatically({
        onResumeAccepted: () => {
          resumeAccepted = true;
          lastResumeAcceptedAt = Date.now();
        },
        onResumeUnresolved: (reason) => {
          resumeUnresolved = true;
          resumeUnanswered = reason === 'unanswered';
        },
        onRateLimitHold: retryAtRateLimitEnd,
      });
      const state = useSessionStore.getState();
      // An accepted resume ends the retry even if a listener reports a cached
      // snapshot for a moment as its reply lands. A resume that failed or went
      // unanswered stays outstanding even while the listeners keep the view
      // live: the attempt no longer marks that view offline (#666 S3).
      resumeOutstanding = state.session !== null && !resumeAccepted &&
        (resumeUnresolved || !selectHasLiveServerSnapshot(state));
      if (resumeAccepted || state.session === null) {
        unansweredStreak = 0;
        answerResumeSpent = false;
      } else if (resumeUnanswered) unansweredStreak += 1;
      retryPaceMs = outstandingResumeRetryDelayMs(unansweredStreak, Math.random());
    };
    const stopVersionMonitor = startVersionUpgradeMonitor({
      reconnect: () => run(reconnect),
      onUpdateAvailable: markServiceWorkerUpdateAvailable,
    });
    // Some session-service failures mark the connection offline without going
    // through the browser's offline event. A server snapshot is no longer a
    // current authority proof once the Firebase connection is down.
    // No facilitator claim survives closure, however the close arrives.
    const stopClosedGmClaim = useSessionStore.subscribe((state) => {
      if (closedHistory(state) && state.gmInstance?.sessionId === state.session?.id) state.setGmInstance(null);
    });
    const stopOfflineAuthorityWatch = useSessionStore.subscribe((state) => {
      if (state.connection === 'offline' && state.sessionSnapshotFreshness === 'server') {
        state.setSessionSnapshotFreshness('cache');
      }
    });
    const stopServerReachability = onServerReachability((answered) => {
      if (answered) serverAnswered();
      else serverSilent = true;
    });
    // A live server snapshot after the server could not be reached is an answer too.
    const stopServerSnapshotWatch = useSessionStore.subscribe((state, previous) => {
      if (selectHasLiveServerSnapshot(state) && !selectHasLiveServerSnapshot(previous)) serverAnswered();
    });
    run(reconnect);

    // Registered before the retry so a heartbeat tick that coincides with a
    // retry tick runs first, before a reconnect attempt changes the connection.
    // An outstanding resume must not stop presence renewal: without it the
    // server expires this device after 45 s and releases its seat.
    const heartbeat = window.setInterval(() => {
      const state = useSessionStore.getState();
      if (closedHistory(state)) return;
      if ((state.connection === 'live' || recovering(state)) && state.session && state.me) {
        // The last heartbeat is still open a full interval later: no reply came.
        if (pending.has(renewPresence)) serverSilent = true;
        run(renewPresence);
      }
    }, PRESENCE_HEARTBEAT_INTERVAL_MS);
    // A resume wait line says the console reconnects by itself; once no resume is owed (the
    // session ended or closed) that is no longer true, so it goes (#692 review R3).
    const clearOwedResumeNotice = (state: ReturnType<typeof useSessionStore.getState>) => {
      if (state.communicationError && commandErrorForDisplay(state.communicationError).reconnectsAutomatically) {
        state.setCommunicationError(null);
      }
    };
    const retry = window.setInterval(() => {
      const state = useSessionStore.getState();
      // Every automatic retry for a remembered session uses one pace (#461);
      // coming back online or to the tab still reconnects at once.
      if (state.session) {
        // Closed history the server already returned needs no further resume.
        if (closedHistory(state) && state.sessionSnapshotFreshness === 'server') {
          clearOwedResumeNotice(state);
          return;
        }
        if (!resumeOutstanding && state.connection === 'live') {
          resumeOnAnswer = false;
          answerResumeSpent = false;
        } else if (!pending.has(reconnect)) {
          const paced = Date.now() - lastReconnectAt >= retryPaceMs;
          if (paced || resumeOnAnswer) {
            answerResumeSpent = !paced;
            run(reconnect);
          }
        }
      } else {
        clearOwedResumeNotice(state);
        if (state.connection !== 'live') run(reconnect);
      }
    }, CONNECT_RETRY_INTERVAL_MS);
    const reconcileGm = window.setInterval(() => {
      const state = useSessionStore.getState();
      if (state.connection === 'live' && state.gmInstance && !closedHistory(state)) {
        run(reconcileGmAuthority);
      }
    }, GM_RECONCILE_INTERVAL_MS);

    const markOffline = markAuthorityOffline;
    const reconnectNow = () => {
      run(reconnect);
    };
    const reconnectWhenVisible = () => {
      if (document.visibilityState === 'visible') run(reconnect);
    };

    window.addEventListener('offline', markOffline);
    window.addEventListener('online', reconnectNow);
    document.addEventListener('visibilitychange', reconnectWhenVisible);

    return () => {
      window.clearTimeout(rateLimitRetry);
      window.clearInterval(retry);
      window.clearInterval(reconcileGm);
      window.clearInterval(heartbeat);
      stopVersionMonitor();
      stopOfflineAuthorityWatch();
      stopClosedGmClaim();
      stopServerReachability();
      stopServerSnapshotWatch();
      window.removeEventListener('offline', markOffline);
      window.removeEventListener('online', reconnectNow);
      document.removeEventListener('visibilitychange', reconnectWhenVisible);
    };
  }, [motionSafetyPending]);

  return (
    <HashRouter>
      <AppRoutes />
    </HashRouter>
  );
}
