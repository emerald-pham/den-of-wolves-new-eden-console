import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ConnectionIndicator from './ConnectionIndicator';
import SessionReadouts from './SessionReadouts';
import {
  selectConnectionStatus,
  selectGmAccessAuthenticated,
  selectResumingLiveView,
  useSessionStore,
} from '@/store/useSessionStore';
import { useResumeGeneration } from '@/lib/useResumeGeneration';
import {
  disconnectFromSession,
  loginGmAccess,
  logoutGmAccess,
  releaseConsoleRole,
  releaseGmInstance,
  startSinglePlayerDemo,
} from '@/lib/sessionService';
import { APP_VERSION } from '@/version';
import { setMotionOverride, useMotionPreference } from '@/lib/motionPreference';
import { findConsoleRole } from '@/data/roles';
import { CHANGELOG_DISPLAY_URL } from '@/changelogDisplayAsset';
import { loadChangelogDisplay, type ChangelogDisplayPayload } from '@/lib/changelogDisplay';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import FleetBroadcast from './FleetBroadcast';
import PrimaryStatus from './PrimaryStatus';
import SettingsDisconnectAction from './SettingsDisconnectAction';
import { FleetDirectives } from './AdmiralDirectives';
import {
  applyServiceWorkerUpdate,
  getServiceWorkerUpdateState,
  reloadAfterServiceWorkerUpdate,
  subscribeServiceWorkerUpdates,
  type ServiceWorkerUpdateState,
} from '@/pwa';

// Vite removes this module and its local endpoint from production builds.
const LocalGmAccess = import.meta.env.DEV && import.meta.env.VITE_LOCAL_GM_ACCESS === '1'
  ? lazy(() => import('./LocalGmAccess')) : null;

const CONNECTION_STATUS_GRACE_MS = 30_000;
const CONNECTION_ACTIVITY_WINDOW_MS = CONNECTION_STATUS_GRACE_MS;
const CONNECTION_STATUS_STARTUP_LIE_MS = 5_000;
const VISUAL_CONNECTED_PLAYERS_STORAGE_KEY = 'prompt-603a-connected-players';

function readVisualConnectedPlayers(): number | null {
  if (!import.meta.env.DEV) return null;
  try {
    const raw = window.sessionStorage.getItem(VISUAL_CONNECTED_PLAYERS_STORAGE_KEY);
    if (raw === null) return null;
    const count = Number(raw);
    return Number.isSafeInteger(count) && count >= 0 && count <= 99 ? count : null;
  } catch {
    return null;
  }
}

/**
 * Keep the header optimistic while the first connection attempt settles.
 * This is presentation-only: the session store remains the source of truth
 * for commands and other behavior. A known connected state, including the
 * separate reconnect grace, always wins over this startup default.
 */
function useStartupConnectionStatusLie(
  status: ReturnType<typeof selectConnectionStatus>,
  hasCachedSession: boolean,
  explicitlyOffline: boolean,
): ReturnType<typeof selectConnectionStatus> {
  const [showRealStatus, setShowRealStatus] = useState(false);
  const hasKnownConnection = useRef(status !== 'red' || hasCachedSession);
  if (status !== 'red' || hasCachedSession) hasKnownConnection.current = true;

  useEffect(() => {
    const timeout = window.setTimeout(
      () => setShowRealStatus(true),
      CONNECTION_STATUS_STARTUP_LIE_MS,
    );
    return () => window.clearTimeout(timeout);
  }, []);

  return showRealStatus || hasKnownConnection.current || status !== 'red' || explicitlyOffline
    ? status
    : 'yellow';
}

/**
 * Keep the last known connection light steady while a reconnect has a chance
 * to complete. The offline icon is deliberately hard to earn: the player
 * must have been continuously active for more than the activity window before
 * the outage, and the outage must then outlast a second full grace window.
 * Interaction after the outage never changes that decision. This is
 * presentation-only: commands still read the authoritative connection state
 * from the session store.
 */
function useConnectionStatusGrace(
  status: ReturnType<typeof selectConnectionStatus>,
  hasCachedSession: boolean,
  hasCacheDerivedSnapshot: boolean,
): ReturnType<typeof selectConnectionStatus> {
  const [graceDeadline, setGraceDeadline] = useState<number | null>(null);
  const [offlineDisplayMode, setOfflineDisplayMode] = useState<'eligible' | 'hidden' | null>(() =>
    hasCachedSession && status === 'red' ? 'hidden' : null,
  );
  const statusRef = useRef(status);
  const cachedSessionRef = useRef(hasCachedSession);
  const activityStartedAt = useRef<number | null>(null);
  const lastPlayerActivityAt = useRef<number | null>(null);
  const previousStatus = useRef(status);
  const previousHasCachedSession = useRef(hasCachedSession);
  const lastConnectedStatus = useRef<ReturnType<typeof selectConnectionStatus>>(
    status === 'red' ? 'green' : status,
  );
  statusRef.current = status;
  cachedSessionRef.current = hasCachedSession;
  if (status !== 'red') lastConnectedStatus.current = status;

  const resetActivity = () => {
    activityStartedAt.current = null;
    lastPlayerActivityAt.current = null;
  };

  useLayoutEffect(() => {
    const becameOffline = previousStatus.current !== 'red' && status === 'red';
    const gainedCachedSession = !previousHasCachedSession.current && hasCachedSession;
    previousStatus.current = status;
    previousHasCachedSession.current = hasCachedSession;

    if (!hasCachedSession) {
      setGraceDeadline(null);
      setOfflineDisplayMode(null);
      return;
    }
    if (status !== 'red') {
      setGraceDeadline(null);
      setOfflineDisplayMode(null);
      return;
    }
    if (becameOffline || gainedCachedSession) {
      const now = Date.now();
      const activityStart = activityStartedAt.current;
      const lastActivityAt = lastPlayerActivityAt.current;
      const activityDuration = activityStart === null ? null : now - activityStart;
      const activityAge = lastActivityAt === null ? null : now - lastActivityAt;
      const wasContinuouslyActive = activityDuration !== null
        && activityDuration > CONNECTION_ACTIVITY_WINDOW_MS
        && activityAge !== null
        && activityAge >= 0
        && activityAge <= CONNECTION_ACTIVITY_WINDOW_MS;
      setOfflineDisplayMode(wasContinuouslyActive ? 'eligible' : 'hidden');
      setGraceDeadline(
        wasContinuouslyActive ? now + CONNECTION_STATUS_GRACE_MS : null,
      );
    }
  }, [hasCachedSession, status]);

  useEffect(() => {
    if (graceDeadline === null) return;
    const timeout = window.setTimeout(
      () => setGraceDeadline(null),
      Math.max(0, graceDeadline - Date.now()),
    );
    return () => window.clearTimeout(timeout);
  }, [graceDeadline]);

  useEffect(() => {
    const markInteraction = () => {
      if (!cachedSessionRef.current || statusRef.current === 'red') return;
      const now = Date.now();
      const lastActivityAt = lastPlayerActivityAt.current;
      if (lastActivityAt === null || now - lastActivityAt > CONNECTION_ACTIVITY_WINDOW_MS) {
        activityStartedAt.current = now;
      }
      lastPlayerActivityAt.current = now;
    };
    const restorePassiveContext = () => {
      resetActivity();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' || document.visibilityState === 'visible') {
        restorePassiveContext();
      }
    };

    document.addEventListener('pointerdown', markInteraction, true);
    document.addEventListener('click', markInteraction, true);
    document.addEventListener('keydown', markInteraction, true);
    document.addEventListener('input', markInteraction, true);
    document.addEventListener('change', markInteraction, true);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', restorePassiveContext);
    window.addEventListener('focus', restorePassiveContext);
    window.addEventListener('pagehide', restorePassiveContext);
    window.addEventListener('pageshow', restorePassiveContext);
    return () => {
      document.removeEventListener('pointerdown', markInteraction, true);
      document.removeEventListener('click', markInteraction, true);
      document.removeEventListener('keydown', markInteraction, true);
      document.removeEventListener('input', markInteraction, true);
      document.removeEventListener('change', markInteraction, true);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', restorePassiveContext);
      window.removeEventListener('focus', restorePassiveContext);
      window.removeEventListener('pagehide', restorePassiveContext);
      window.removeEventListener('pageshow', restorePassiveContext);
    };
  }, []);

  // A Firestore cache snapshot is useful for rendering but cannot be presented
  // as a live connection. This narrow override leaves ordinary reconnect grace
  // intact for restored identities and transient transport loss.
  if (hasCacheDerivedSnapshot) return 'red';
  if (hasCachedSession && status === 'red') {
    if (offlineDisplayMode !== 'eligible' || graceDeadline !== null) {
      return lastConnectedStatus.current;
    }
  }
  return status;
}

const STATUS_OFFSET = '--app-header-status-offset';

/**
 * Publishes the header's height and, on a facilitator's header, how far down it the primary status starts. At 200%
 * text in phone landscape the header is taller than the screen, and the corner notice region stops above the status
 * there instead of lying over its labels (#617, #692; index.css).
 */
function publishHeaderMetrics(element: HTMLElement): void {
  const root = document.documentElement.style;
  const box = element.getBoundingClientRect();
  root.setProperty('--app-header-height', `${box.height}px`);
  const status = element.querySelector('.primary-status');
  if (status) root.setProperty(STATUS_OFFSET, `${status.getBoundingClientRect().top - box.top}px`);
  else root.removeProperty(STATUS_OFFSET);
}

export default function AppHeader() {
  const navigate = useNavigate();
  const header = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const element = header.current;
    if (!element) return;
    const measure = () => publishHeaderMetrics(element);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    const mutationObserver = typeof MutationObserver === 'undefined' ? null : new MutationObserver(measure);
    mutationObserver?.observe(element, { childList: true });
    return () => {
      observer?.disconnect();
      mutationObserver?.disconnect();
      document.documentElement.style.removeProperty('--app-header-height');
      document.documentElement.style.removeProperty(STATUS_OFFSET);
    };
  }, []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [changelog, setChangelog] = useState<ChangelogDisplayPayload | null>(null);
  const [changelogLoading, setChangelogLoading] = useState(false);
  const [changelogFailed, setChangelogFailed] = useState(false);
  // The field is uncontrolled so the typed password never reaches its markup `value` attribute,
  // and it is cleared after any answer, a refusal included (#666 N8).
  const gmAccessPasswordField = useRef<HTMLInputElement>(null);
  const [hasGmAccessPassword, setHasGmAccessPassword] = useState(false);
  const clearGmAccessPassword = (): void => {
    if (gmAccessPasswordField.current) gmAccessPasswordField.current.value = '';
    setHasGmAccessPassword(false);
  };
  const [gmAccessBusy, setGmAccessBusy] = useState(false);
  const [singlePlayerDemoBusy, setSinglePlayerDemoBusy] = useState(false);
  const [serviceWorkerUpdate, setServiceWorkerUpdate] = useState<ServiceWorkerUpdateState>(
    getServiceWorkerUpdateState,
  );
  const [connectedPlayers, setConnectedPlayers] = useState<number | null>(
    readVisualConnectedPlayers,
  );
  const settingsButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const status = useSessionStore(selectConnectionStatus);
  const explicitlyOffline = useSessionStore((state) => state.connection === 'offline');

  useEffect(() => {
    if (!changelogOpen || changelog !== null) return undefined;

    let active = true;
    setChangelogLoading(true);
    setChangelogFailed(false);
    void loadChangelogDisplay(CHANGELOG_DISPLAY_URL)
      .then((entries) => {
        if (active) setChangelog(entries);
      })
      .catch(() => {
        if (active) setChangelogFailed(true);
      })
      .finally(() => {
        if (active) setChangelogLoading(false);
      });

    return () => {
      active = false;
    };
  }, [changelog, changelogOpen]);
  const persistedSessionSnapshot = useSessionStore((state) => state.persistedSessionSnapshot);
  const hasCacheDerivedSnapshot = useSessionStore(
    (state) => state.sessionSnapshotFreshness === 'cache' && !state.persistedSessionSnapshot,
  );
  // A return to the tab resumes a live view: it is reconnecting, not offline,
  // and the console keeps that view on screen, held, until the reply (#666).
  const resumingLiveView = useSessionStore(selectResumingLiveView);
  const hasStaleSessionSnapshot = useSessionStore(
    (state) => state.sessionSnapshotFreshness === 'cache' && !selectResumingLiveView(state),
  );
  // These status rows can appear after the first header measurement. Refresh
  // the shared reservation immediately after each row changes so short role
  // routes keep their title below the complete header.
  useLayoutEffect(() => {
    const element = header.current;
    if (!element) return;
    publishHeaderMetrics(element);
  }, [hasStaleSessionSnapshot, persistedSessionSnapshot, serviceWorkerUpdate.activated, serviceWorkerUpdate.available]);
  const connection = useSessionStore((state) => state.connection);
  const sessionId = useSessionStore((state) => state.session?.id);
  const playerUid = useSessionStore((state) => state.me?.uid);
  const holdsShuttle = useSessionStore((state) => state.me?.uid !== undefined &&
    Object.values(state.session?.shuttleControl ?? {}).some((entry) => entry.holderUid === state.me?.uid));
  const playerSessionId = useSessionStore((state) => state.me?.sessionId);
  const fleetGroupId = useSessionStore((state) => state.me?.fleetGroupId);
  const resumeGeneration = useResumeGeneration();
  const playerRole = useSessionStore((state) => state.me?.role);
  // A mid-split joiner with no role, seat or console is held for placement and
  // the rules deny them the roster (#654); their placement reopens the count.
  const heldForPlacement = useSessionStore((state) => state.session?.fleetPartitionRevision !== undefined &&
    state.me?.role === 'player' && typeof state.me.assignedRoleId !== 'string' && state.me.replacementRoleId == null &&
    typeof state.me.seatId !== 'string' && typeof state.me.activeConsoleRoleId !== 'string');
  const reconnectDisplayStatus = useConnectionStatusGrace(
    status,
    Boolean(sessionId && playerUid),
    hasCacheDerivedSnapshot,
  );
  const displayStatus = useStartupConnectionStatusLie(
    reconnectDisplayStatus,
    Boolean(sessionId && playerUid),
    explicitlyOffline,
  );
  const joinCode = useSessionStore((state) => state.session?.joinCode);
  const hasSession = sessionId !== undefined && joinCode !== undefined;
  const currentTurn = useSessionStore((state) => state.session?.currentTurn);
  const electionAvailable = useSessionStore((state) => state.session?.presidentialElection !== undefined);
  const currentMemberIsPresident = useSessionStore((state) => state.session?.currentMemberIsPresident === true);
  const singlePlayerDemo = useSessionStore((state) => state.session?.singlePlayerDemo);
  const gmInstance = useSessionStore((state) => state.gmInstance);
  const gmAccessAuthenticated = useSessionStore(selectGmAccessAuthenticated);
  const activeConsoleRoleId = useSessionStore((state) => state.me?.activeConsoleRoleId);
  const releaseQueued = useSessionStore((state) =>
    state.pendingCommands.some((command) => command.kind === 'releaseGmInstance'));
  const disconnectQueued = useSessionStore((state) =>
    state.pendingCommands.some((command) => command.kind === 'disconnectFromSession'));
  const { reducedMotion, systemReducedMotion } = useMotionPreference();
  const secondaryRole = findConsoleRole(activeConsoleRoleId ?? undefined)?.name;
  const rank = gmInstance
    ? ['GM', secondaryRole].filter(Boolean).join(' / ')
    : (secondaryRole ?? null);
  const singlePlayerDemoAvailable = currentTurn === 0 && connectedPlayers === 1;
  const indicatorStatus = resumingLiveView ? 'reconnecting'
    : displayStatus === 'green' && currentTurn === 0 ? 'awaiting-cic' : displayStatus;

  function openSettings(): void {
    setChangelogOpen(false);
    setSettingsOpen(true);
  }

  useEffect(() => {
    const visualConnectedPlayers = readVisualConnectedPlayers();
    if (visualConnectedPlayers !== null) {
      setConnectedPlayers(visualConnectedPlayers);
      return () => undefined;
    }
    if (!sessionId) {
      setConnectedPlayers(null);
      return;
    }
    let active = true;
    let unsubscribe: () => void = () => undefined;
    setConnectedPlayers(null);
    void import('@/lib/firestore').then(({ subscribeConnectedPlayers }) => {
      if (!active) return;
      unsubscribe = subscribeConnectedPlayers(
        sessionId,
        (players) => { if (active) setConnectedPlayers(players.length); },
      );
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [fleetGroupId, heldForPlacement, playerRole, playerSessionId, playerUid, resumeGeneration, sessionId]);

  useEffect(() => subscribeServiceWorkerUpdates(setServiceWorkerUpdate), []);

  function closeSettings(): void {
    setSettingsOpen(false);
    setChangelogOpen(false);
  }

  useDialogFocus({
    open: settingsOpen,
    dialogRef: dialog,
    restoreRef: settingsButton,
    initialFocusRef: closeButton,
    onEscape: closeSettings,
  });

  async function loginGm(): Promise<void> {
    setGmAccessBusy(true);
    try {
      await loginGmAccess(gmAccessPasswordField.current?.value ?? '');
    } catch {
      // The shared interception notice carries the actionable server error.
    } finally {
      clearGmAccessPassword();
      setGmAccessBusy(false);
    }
  }

  async function startDemo(): Promise<void> {
    if (!singlePlayerDemoAvailable || singlePlayerDemoBusy) return;
    setSinglePlayerDemoBusy(true);
    closeSettings();
    try {
      await startSinglePlayerDemo();
    } catch {
      // The shared interception notice carries the actionable server error.
    } finally {
      setSinglePlayerDemoBusy(false);
    }
  }

  async function logoutGm(): Promise<void> {
    const wasGm = gmInstance !== null;
    setGmAccessBusy(true);
    try {
      await logoutGmAccess();
      clearGmAccessPassword();
      if (wasGm) {
        setSettingsOpen(false);
        navigate('/roles', { replace: true });
      }
    } catch {
      // The shared interception notice carries the actionable server error.
    } finally {
      setGmAccessBusy(false);
    }
  }

  async function disconnectNow(): Promise<void> {
    const disconnecting = disconnectFromSession();
    setSettingsOpen(false);
    navigate('/', { replace: true });
    try {
      await disconnecting;
    } catch {
      // A permanent rejection is reported by the shared interception notice.
    }
  }

  async function releaseGm(): Promise<void> {
    try {
      const disposition = await releaseGmInstance();
      if (disposition === 'queued') return;
    } catch {
      return;
    }
    setSettingsOpen(false);
    navigate('/roles', { replace: true });
  }

  async function releaseRole(): Promise<void> {
    try {
      await releaseConsoleRole();
    } catch {
      return;
    }
    setSettingsOpen(false);
    navigate('/console', { replace: true });
  }

  return (
    <header
      ref={header}
      className={sessionId ? 'app-header app-header--primary-status' : 'app-header'}
    >
      {joinCode !== undefined && (
        <SessionReadouts
          joinCode={joinCode}
          connectedPlayers={connectedPlayers}
          label="Current session"
        />
      )}
      {singlePlayerDemo?.status === 'complete' && (
        <p className="app-header__demo-complete" role="status" aria-live="polite">
          Demo mode ends after Cycle 1.
        </p>
      )}
      <FleetBroadcast />
      <FleetDirectives />
      {serviceWorkerUpdate.available && (
        <aside
          className="app-update-notice"
          data-update-state={serviceWorkerUpdate.activated ? 'activated' : 'available'}
          role="status"
          aria-live="polite"
        >
          <span>
            {serviceWorkerUpdate.activated
              ? 'Update downloaded // reload when ready'
              : 'Update available // apply when ready'}
          </span>
          <button
            className="cic-action-button"
            type="button"
            onClick={serviceWorkerUpdate.activated
              ? reloadAfterServiceWorkerUpdate
              : applyServiceWorkerUpdate}
          >
            {serviceWorkerUpdate.activated ? 'Reload console' : 'Apply update'}
          </button>
        </aside>
      )}
      {rank !== null && <p className="player-rank">Rank: {rank}</p>}
      {hasSession && electionAvailable && <button className="cic-text-button" type="button"
        onClick={() => navigate('/election')}>Election</button>}
      {hasSession && currentMemberIsPresident && <button className="cic-text-button" type="button"
        onClick={() => navigate('/president')}>President&apos;s office</button>}
      <ConnectionIndicator
        status={indicatorStatus}
        sessionRecovery={Boolean(sessionId && !playerUid && connection === 'connecting')}
      />
      {sessionId && (persistedSessionSnapshot || hasStaleSessionSnapshot) && (
        <span
          className="session-snapshot-status"
          role="status"
          aria-live="polite"
          aria-label="Stale session snapshot"
          title="Showing saved session data until the live connection returns."
          data-state="stale"
        >
          {connection === 'offline' ? 'Saved view // offline' : 'Saved view // reconnecting'}
        </span>
      )}
      <button
        className="settings-button"
        ref={settingsButton}
        type="button"
        aria-label="Settings"
        onClick={openSettings}
      >
        <span aria-hidden="true">⚙</span>
      </button>
      <PrimaryStatus />
      {settingsOpen && (
        <div className="settings-backdrop" onMouseDown={closeSettings}>
          <section
            ref={dialog}
            className="settings-dialog cic-frame"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="settings-dialog__header">
              <h2 id="settings-title">Session settings</h2>
              <button
                className="settings-dialog__close"
                ref={closeButton}
                type="button"
                aria-label="Close settings"
                onClick={closeSettings}
              >
                ×
              </button>
            </div>
            {joinCode !== undefined && (
              <SessionReadouts
                joinCode={joinCode}
                connectedPlayers={connectedPlayers}
                label="Session status"
              />
            )}
            <p className="settings-dialog__version">Build {APP_VERSION}</p>
            {hasSession && currentTurn === 0 && (
              <p>Awaiting CIC authentication means waiting for the facilitator to start the game.</p>
            )}
            {singlePlayerDemoAvailable && (
              <section className="settings-dialog__demo" aria-labelledby="single-player-demo-title">
                <h3 id="single-player-demo-title">Single-player demo</h3>
                <p>Start the Cycle One demo for this session.</p>
                <button
                  className="settings-dialog__gm-access-button cic-action-button"
                  type="button"
                  disabled={singlePlayerDemoBusy}
                  onClick={() => void startDemo()}
                >
                  {singlePlayerDemoBusy ? 'Starting single-player demo…' : 'Start single-player demo'}
                </button>
              </section>
            )}
            <section className="settings-dialog__gm-access" aria-labelledby="gm-access-settings-title">
              <h3 id="gm-access-settings-title">
                <span className="settings-dialog__gm-access-icon" aria-hidden="true">
                  {gmAccessAuthenticated ? '🔓' : '🔐'}
                </span>{' '}
                GM access
              </h3>
              <p>
                To run a game as GM, email{' '}
                <a href="mailto:emerald.pham@hey.com">emerald.pham@hey.com</a>{' '}
                to request the access password. Include proof that you have access to an
                original Den of Wolves: New Eden product. This keeps GM secrets from being
                spoiled and helps prevent unauthorized use.
              </p>
              {LocalGmAccess && !gmAccessAuthenticated && (
                <Suspense fallback={null}><LocalGmAccess /></Suspense>
              )}
              {gmAccessAuthenticated ? (
                <>
                  <p className="settings-dialog__gm-access-status">
                    🔓 GM access remains authorized on this device for seven days.
                  </p>
                  <button
                    className="settings-dialog__gm-access-button cic-action-button"
                    type="button"
                    disabled={gmAccessBusy}
                    onClick={() => void logoutGm()}
                  >
                    {gmAccessBusy ? 'Revoking access…' : 'Revoke GM access'}
                  </button>
                </>
              ) : (
                <form className="settings-dialog__gm-access-form" onSubmit={(event) => {
                  event.preventDefault();
                  void loginGm();
                }}>
                  <label htmlFor="settings-gm-access-password">GM access password</label>
                  <input
                    id="settings-gm-access-password"
                    type="password"
                    ref={gmAccessPasswordField}
                    disabled={gmAccessBusy}
                    maxLength={128}
                    autoComplete="current-password"
                    onChange={(event) => setHasGmAccessPassword(event.target.value.trim().length > 0)}
                  />
                  <button
                    className="settings-dialog__gm-access-button cic-action-button"
                    type="submit"
                    disabled={gmAccessBusy || !hasGmAccessPassword}
                  >
                    {gmAccessBusy ? 'Authorizing…' : 'Authorize GM access'}
                  </button>
                </form>
              )}
            </section>
            <section className="settings-dialog__motion" aria-labelledby="motion-settings-title">
              <h3 id="motion-settings-title">Motion</h3>
              {systemReducedMotion && <p>Device motion reduction is active.</p>}
              <label>
                <input
                  type="checkbox"
                  checked={reducedMotion}
                  onChange={(event) => setMotionOverride(event.target.checked ? 'reduce' : 'full')}
                />
                Reduce motion
              </label>
            </section>
            <section className="settings-changelog" aria-labelledby="changelog-title">
              <div className="settings-changelog__header">
                <h3 id="changelog-title">Changelog</h3>
                <button
                  className="settings-changelog__toggle cic-action-button"
                  type="button"
                  aria-expanded={changelogOpen}
                  aria-controls="settings-changelog-entries"
                  onClick={() => setChangelogOpen((open) => !open)}
                >
                  {changelogOpen ? 'Hide changelog' : 'View changelog'}
                </button>
              </div>
              {changelogOpen && (
                <div
                  id="settings-changelog-entries"
                  className="settings-changelog__entries"
                  role="region"
                  aria-label="Changelog entries"
                  tabIndex={0}
                >
                  {changelogLoading && <p role="status">Loading changelog…</p>}
                  {changelogFailed && (
                    <p role="alert">Changelog unavailable. Close and reopen to try again.</p>
                  )}
                  {changelog && (
                    <div className="settings-changelog__progress" role="status">
                      <strong>
                        Current build catalog: {changelog.currentProgress.completed} of{' '}
                        {changelog.currentProgress.total} complete{' '}
                        ({changelog.currentProgress.percentage})
                      </strong>
                      <span>
                        {changelog.currentProgress.partial} partial ·{' '}
                        {changelog.currentProgress.missing} not yet implemented
                        {changelog.currentProgress.blocked > 0
                          ? ` · ${changelog.currentProgress.blocked} blocked`
                          : ''}
                      </span>
                      <span>Release notes below preserve each build’s historical catalog snapshot.</span>
                    </div>
                  )}
                  {changelog?.entries.map((entry) => (
                    <article className="settings-changelog__entry" key={entry.version}>
                      <h4>Build {entry.version}</h4>
                      <ul>
                        {entry.changes.map((change) => <li key={change}>{change}</li>)}
                      </ul>
                    </article>
                  ))}
                </div>
              )}
            </section>
            {hasSession && (
              <>
                {connectedPlayers === 1 && (
                  <p className="settings-dialog__warning">
                    You’re the last player to leave the server. After seven days of
                    inactivity, this session will be deleted.
                  </p>
                )}
                {gmInstance !== null && (
                  <button
                    className="settings-dialog__disconnect cic-action-button cic-action-button--confirm"
                    type="button"
                    disabled={releaseQueued}
                    onClick={() => void releaseGm()}
                  >
                    {releaseQueued ? 'Release queued' : 'Release GM role'}
                  </button>
                )}
                {activeConsoleRoleId && (
                  <button
                    className="settings-dialog__disconnect cic-action-button cic-action-button--confirm"
                    type="button"
                    onClick={() => void releaseRole()}
                  >
                    Release role
                  </button>
                )}
                <SettingsDisconnectAction
                  joinCode={joinCode ?? ''}
                  queued={disconnectQueued}
                  holdsShuttle={holdsShuttle}
                  onDisconnect={() => { void disconnectNow(); }}
                />
              </>
            )}
          </section>
        </div>
      )}
    </header>
  );
}
