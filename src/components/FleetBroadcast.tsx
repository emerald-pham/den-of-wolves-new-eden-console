import { useEffect, useRef, useState } from 'react';
import { ADMIRAL_ALERT_PREFIX, DEFAULT_FLEET_ALERT_MESSAGE } from '@/lib/fleetAlertMessage';
import { fleetTickerState } from '@/lib/fleetTickerState';
import type { FleetTickerMessage as AuthoritativeFleetTickerMessage } from '@/types/game';
import { phaseForSession, turnPhaseReadout } from '@/lib/turnPhase';
import { useSessionStore } from '@/store/useSessionStore';
import FleetTicker, { type FleetTickerProps } from './FleetTicker';

type BulletinSource = 'AEGIS' | 'AIRSPACE CONTROL' | 'SNN';

const FINALE_CREDITS =
  'CREDITS // BASED ON THE ORIGINAL MEGAGAME DEN OF WOLVES BY JOHN MIZON (SOUTH WEST MEGAGAMES) // NEW EDEN GAME DESIGN: JOHN KEYWORTH (KIWI GAME DESIGN) // WEB APP LEAD: EMERALD FLEUR PHAM';

function sourceBulletin(source: BulletinSource, text: string): string {
  const prefix = `${source} // `;
  return text.startsWith(prefix) ? text : `${prefix}${text}`;
}

function formatAdmiralAlert(text: string): string {
  const uppercaseText = text.toUpperCase();
  return uppercaseText.startsWith(ADMIRAL_ALERT_PREFIX)
    ? uppercaseText
    : `${ADMIRAL_ALERT_PREFIX}${uppercaseText}`;
}

function displayFleetTickerMessage(
  message: AuthoritativeFleetTickerMessage,
  pressText?: string,
) {
  return {
    id: message.id,
    text: message.text,
    source: message.source,
    priority: message.priority,
    tone: message.tone,
    gap: message.gap,
    ...(message.sourceId === undefined ? {} : { sourceId: message.sourceId }),
    ...(pressText ? { pressText } : {}),
    ...(message.passCount === undefined ? {} : { passes: message.passCount }),
    ...(message.expiresAt === undefined ? {} : { expiresAt: message.expiresAt }),
    serverAuthoritative: true as const,
  };
}

function standingAirspaceFallback(
  message: AuthoritativeFleetTickerMessage,
) {
  const isStandingState = message.source === 'automatic' &&
    message.passCount === 1 &&
    (/^airspace:[1-9]\d*:(?:restricted|lifted)$/.test(message.sourceId ?? '') ||
      /^wolf-attack(?:-airspace-reopened)?:[1-9]\d*$/.test(message.sourceId ?? ''));
  if (!isStandingState) return undefined;
  const { passes: _finitePasses, ...standing } = displayFleetTickerMessage(message);
  void _finitePasses;
  return {
    ...standing,
    id: `${message.id}:standing`,
    priority: 30,
  };
}

// Browsers fire longer setTimeout delays at once; re-arm until the deadline.
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/** Re-render once the device clock reaches a running lifted window's deadline. */
function useOpenWindowDeadline(phase: ReturnType<typeof phaseForSession>): void {
  const [checks, setChecks] = useState(0);
  const endsAt = phase?.airspace.state === 'lifted' && !phase.timerPause
    ? Date.parse(phase.openAirspaceEndsAt)
    : Number.NaN;
  useEffect(() => {
    const remaining = endsAt - Date.now();
    if (!(remaining > 0)) return undefined;
    const timeout = window.setTimeout(
      () => setChecks((count) => count + 1),
      Math.min(remaining, MAX_TIMER_DELAY_MS),
    );
    return () => window.clearTimeout(timeout);
  }, [endsAt, checks]);
}

const NARROW_TICKER_QUERY = '(max-width: 48rem)';

function readNarrowViewport(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia(NARROW_TICKER_QUERY).matches;
  }
  return window.innerWidth <= 768;
}

function useNarrowViewport(): boolean {
  const [narrow, setNarrow] = useState(readNarrowViewport);

  useEffect(() => {
    const update = () => setNarrow(readNarrowViewport());
    const media = typeof window.matchMedia === 'function'
      ? window.matchMedia(NARROW_TICKER_QUERY)
      : undefined;
    update();
    media?.addEventListener?.('change', update);
    window.addEventListener('resize', update);
    return () => {
      media?.removeEventListener?.('change', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  return narrow;
}

function FleetBroadcastSurface(tickerProps: FleetTickerProps) {
  const hasTickerProps = Boolean(tickerProps.message || tickerProps.fallback ||
    tickerProps.queue?.length);
  const narrow = useNarrowViewport();
  const [surfaceHeight, setSurfaceHeight] = useState<number | null>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const hadTickerRef = useRef(false);
  if (hasTickerProps) hadTickerRef.current = true;

  useEffect(() => {
    if (!narrow) {
      setSurfaceHeight(null);
    }
  }, [narrow]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !narrow) return undefined;
    const measure = () => {
      const height = surface.getBoundingClientRect().height;
      if (height > 0) setSurfaceHeight(height);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(surface);
    return () => observer.disconnect();
  }, [narrow]);

  // The page's scroll padding reads the pinned ticker's height, so keyboard
  // focus and in-page scrolling stop below the ticker, never under it.
  useEffect(() => {
    if (surfaceHeight === null) return undefined;
    const root = document.documentElement;
    root.style.setProperty('--fleet-broadcast-height', `${surfaceHeight}px`);
    return () => { root.style.removeProperty('--fleet-broadcast-height'); };
  }, [surfaceHeight]);

  // WebKit does not scroll a partly visible text field into view when the
  // keyboard focuses it, so one could stay under the pinned ticker. Reveal
  // any control the ticker covers with the same scroll padding.
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !narrow) return undefined;
    const reveal = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || target.closest('.app-header, .fleet-broadcast')) return;
      const ticker = surface.getBoundingClientRect();
      const box = target.getBoundingClientRect();
      if (box.top < ticker.bottom && box.bottom > ticker.top) target.scrollIntoView({ block: 'nearest' });
    };
    document.addEventListener('focusin', reveal);
    return () => document.removeEventListener('focusin', reveal);
  }, [narrow]);

  const reserveStyle = narrow && surfaceHeight !== null
    ? { height: `${surfaceHeight}px` }
    : undefined;

  return <>
    {(hasTickerProps || hadTickerRef.current) && (
      <div className="fleet-broadcast__reserve" aria-hidden="true" style={reserveStyle} />
    )}
    <div ref={surfaceRef} className="fleet-broadcast"
      data-empty={hasTickerProps ? 'false' : 'true'}>
      <div className="fleet-broadcast__ticker">
        <FleetTicker {...tickerProps} />
      </div>
    </div>
  </>;
}

export default function FleetBroadcast() {
  const session = useSessionStore((state) => state.session);
  const me = useSessionStore((state) => state.me);
  const alert = session?.fleetRedAlert;
  const debriefMode = session?.debriefMode ?? { active: false, revision: 0 };
  const phase = phaseForSession(session);
  useOpenWindowDeadline(phase);
  const emergencyPauseBulletin = session && phase?.timerPause
    ? {
        id: `${session.id}:emergency-timer:${phase.turn}:${phase.timerPause.pausedAt}`,
        text: sourceBulletin(
          'AIRSPACE CONTROL',
          phase.timerPause.reason === 'empty-session'
            ? 'FLEET CLOCKS ON HOLD // RESUMES WHEN CREW RECONNECT'
            : 'EMERGENCY TIMER PAUSED // ALL FLEET CLOCKS ON HOLD // FACILITATOR RESUME REQUIRED',
        ),
        tone: phase.timerPause.reason === 'empty-session' ? 'normal' as const : 'danger' as const,
        gap: 'long' as const,
      }
    : undefined;
  if (!session || !me) return null;
  // Keep the shared instrument present while a server projection is arriving.
  // This status never reconstructs dismissed news or guesses an airspace state.
  const awaitingDispatch = {
    id: `${session.id}:awaiting-fleet-dispatch`,
    text: sourceBulletin('AIRSPACE CONTROL', 'AWAITING DISPATCH'),
    tone: 'normal' as const,
    gap: 'long' as const,
  };
  const authoritativeTicker = fleetTickerState(session.fleetTicker);
  if (session.fleetTicker && authoritativeTicker.revision > 0) {
    // A lifted window past its running deadline is closed, as the status line reads it.
    const airspaceState = phase?.airspace.state === 'lifted' &&
        turnPhaseReadout(phase)?.kind === 'complete'
      ? 'restricted'
      : phase?.airspace.state;
    const isCurrentAirspace = (entry: AuthoritativeFleetTickerMessage): boolean => {
      if (entry.source !== 'automatic') return true;
      const cycle = session.currentTurn ?? 0;
      if (entry.sourceId === 'turn-zero-atc') return cycle === 0;
      const match = /^airspace:([1-9]\d*):(restricted|lifted)$/.exec(entry.sourceId ?? '');
      // A Wolf attack's reopened OPEN is the same ATC status as airspace:N:lifted.
      const reopened = /^wolf-attack-airspace-reopened:([1-9]\d*)$/.exec(entry.sourceId ?? '');
      const [entryCycle, entryState] = match ? [match[1], match[2]]
        : reopened ? [reopened[1], 'lifted'] : [];
      if (!entryCycle) return true;
      return Number(entryCycle) === cycle && (!airspaceState || airspaceState === entryState);
    };
    const streamMessage = authoritativeTicker.current && isCurrentAirspace(authoritativeTicker.current)
      ? displayFleetTickerMessage(authoritativeTicker.current) : undefined;
    const queue = authoritativeTicker.queued.filter(isCurrentAirspace)
      .map((entry) => displayFleetTickerMessage(entry));
    const visibleMessage = streamMessage ?? queue[0];
    const visibleQueue = streamMessage ? queue : queue.slice(1);
    if (visibleMessage) {
      const visibleAuthority = streamMessage
        ? authoritativeTicker.current
        : authoritativeTicker.queued.find((entry) => entry.id === visibleMessage.id);
      const standingFallback = visibleAuthority
        ? standingAirspaceFallback(visibleAuthority)
        : undefined;
      return <FleetBroadcastSurface
        message={visibleMessage}
        {...(visibleQueue.length > 0 ? { queue: visibleQueue } : {})}
        fallback={visibleQueue[0] ?? standingFallback ?? awaitingDispatch}
      />;
    }
    return <FleetBroadcastSurface message={awaitingDispatch} />;
  }
  // Only explicit active emergency/alert/finale state may bypass a pending
  // stream. Historical ordinary news and inactive alerts must not replay.
  if (debriefMode.active) {
    return <FleetBroadcastSurface message={{
      id: `${session.id}:finale-credits:${debriefMode.revision}`,
      text: FINALE_CREDITS,
      tone: 'normal',
    }} />;
  }
  if (emergencyPauseBulletin) {
    return <FleetBroadcastSurface message={emergencyPauseBulletin} />;
  }
  if (!alert?.active) {
    return <FleetBroadcastSurface message={awaitingDispatch} />;
  }
  return <FleetBroadcastSurface message={{
    id: `${session.id}:red-alert:${alert.revision}`,
    text: formatAdmiralAlert(alert.text ?? DEFAULT_FLEET_ALERT_MESSAGE),
    tone: 'danger',
  }} fallback={awaitingDispatch} />;
}
