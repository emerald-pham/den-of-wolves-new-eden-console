import { useCallback, useEffect, useRef, useState } from 'react';
import Intrusion from './Intrusion';
import { useMotionPreference } from '@/lib/motionPreference';
import { phaseForSession } from '@/lib/turnPhase';
import { selectGmAccessAuthenticated, selectIsGm, useSessionStore } from '@/store/useSessionStore';
import type { GameSession } from '@/types/game';
import { DradisAirspaceTimer } from './TurnPhaseTimer';
import LiveChangeRegion from './LiveChangeRegion';
import { clearTurnAdvanceInterstitial, type ClearCycleBriefingRequest } from '@/lib/turnInterstitialService';
import { useCommandClient } from '@/lib/commandClientContext';
import CycleBriefingClearanceView, { CycleBriefingHoldNotice } from './CycleBriefingClearanceView';
import { TeamStartFormalAnnouncementsView } from './TeamStartFormalAnnouncementsView';

export const TURN_START_SLIDE_MS = 2_400;
export const TURN_START_EXIT_MS = 320;
export const TURN_START_EXIT_FADE_MS = 2_000;
export const TURN_ONE_CLOSING_SLIDE_MS = 3_000;
export const TURN_ONE_NARRATIVE_SLIDE_MS = 4_000;
export const TURN_ONE_TRAITORS_SLIDE_MS = 4_800;

type TurnStartTransmission = {
  readonly sessionId: string;
  readonly turn: number;
  readonly survivorPopulation: number;
  readonly revision: number;
  readonly localReplayToken?: number;
  readonly heldAt?: string;
  readonly formalAnnouncements: NonNullable<GameSession['turnStartAnnouncement']>['formalAnnouncements'];
  readonly formalOnly?: boolean;
};

/** A focused element outside the page body and outside inert content. */
function isLiveFocus(element: Element | null): boolean {
  return Boolean(element && element !== document.body && element !== document.documentElement &&
    element.isConnected && !element.closest('[inert]'));
}

/** Focus inside a dialog that is still usable above the hold, such as the code of conduct. */
function isLiveDialogFocus(element: Element | null): boolean {
  return isLiveFocus(element) && Boolean(element?.closest('[role="dialog"], [role="alertdialog"]'));
}

/** A modal dialog still usable above the hold, such as the code of conduct, outside the hold itself. */
function liveModalOutside(layout: Element | null): boolean {
  return [...document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]')]
    .some((modal) => modal.isConnected && !modal.closest('[inert]') && !layout?.contains(modal));
}

/** Inside the viewport and, where the browser can tell, not covered by the header or the ticker. */
function isOnScreen(element: HTMLElement): boolean {
  const box = element.getBoundingClientRect();
  if (box.height <= 0 || box.top < 0 || box.bottom > innerHeight) return false;
  const hit = document.elementFromPoint?.(box.left + box.width / 2, box.top + box.height / 2);
  return hit === undefined || element.contains(hit);
}

/**
 * Give focus to the routed screen's heading, as a landmark, when nothing else can take it: the
 * first heading on screen, so the page does not jump; otherwise the first heading, brought into view.
 * Panels above the routed screen can then mount, unmount and mount again as the connection settles
 * (the fleet workspace hides while the snapshot is not live, issue 666). The page body is pinned at
 * full height, so follow DOM changes as well as resizes: whenever the heading leaves the screen, in
 * either direction, bring it back, until the reader acts or scrolls, focus moves, or the heading has
 * stayed put for a few seconds.
 */
function focusConsoleLandmark(): void {
  const candidates = [...document.querySelectorAll<HTMLElement>('main h1, main h2'), ...document.querySelectorAll<HTMLElement>('main')]
    .filter(isLiveFocus);
  const landmark = candidates.find((element) => element.matches('h1, h2') && isOnScreen(element)) ?? candidates[0];
  if (!landmark) return;
  if (!landmark.hasAttribute('tabindex')) landmark.setAttribute('tabindex', '-1');
  landmark.focus({preventScroll: true});
  const top = () => landmark.getBoundingClientRect().top;
  // Where the follow last saw or put the page: the page scroll and the heading's place in the document.
  let seen = {y: NaN, at: NaN};
  const look = () => { seen = {y: scrollY, at: top() + scrollY}; };
  const laidOutAgain = () => Math.abs(top() + scrollY - seen.at) > 1;
  let settled: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    if (document.activeElement !== landmark) return stop();
    const moved = Number.isNaN(seen.at) || laidOutAgain();
    if (!isOnScreen(landmark)) landmark.scrollIntoView?.({block: 'center'});
    look();
    if (moved) { clearTimeout(settled); settled = setTimeout(stop, 3000); }
  };
  // A scroll the follow did not make, with the layout unchanged, is the reader's (find-in-page, a
  // screen reader, a scrollbar drag): the page is theirs from then on.
  const scrolled = () => {
    if (laidOutAgain()) check();
    else if (Math.abs(scrollY - seen.y) > 1) stop();
  };
  const inputs = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
  const mutations = typeof MutationObserver === 'undefined' ? null : new MutationObserver(check);
  const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check);
  const longest = setTimeout(stop, 15000);
  function stop(): void {
    mutations?.disconnect(); resizes?.disconnect(); clearTimeout(settled); clearTimeout(longest);
    for (const input of inputs) removeEventListener(input, stop, true);
    removeEventListener('scroll', scrolled);
  }
  mutations?.observe(document.body, {childList: true, subtree: true});
  resizes?.observe(document.body);
  for (const input of inputs) addEventListener(input, stop, true);
  addEventListener('scroll', scrolled);
  check();
}

/** As claimGmInstance refuses: a member seated or cast at a core station plays it, not the facilitator. */
function holdsCoreStation(me: { readonly seatId?: string | null; readonly assignedRoleId?: string | null } | null): boolean {
  return [me?.seatId, me?.assignedRoleId].some((station) =>
    typeof station === 'string' && station.trim().length > 0 && station !== 'press-officer');
}

function currentAnnouncement(session: GameSession | null | undefined): TurnStartTransmission | null {
  const announcement = session?.turnStartAnnouncement;
  if (
    !session || !announcement || session.currentTurn !== announcement.turn ||
    !Number.isSafeInteger(announcement.turn) || announcement.turn < 1 ||
    !Number.isSafeInteger(announcement.survivorPopulation) || announcement.survivorPopulation < 0
  ) return null;
  return {
    sessionId: session.id,
    turn: announcement.turn,
    survivorPopulation: announcement.survivorPopulation,
    revision: announcement.revision ?? 0,
    formalAnnouncements: announcement.formalAnnouncements,
    ...(announcement.formalOnly ? { formalOnly: true } : {}),
    ...(session.turnPhase?.timerPause?.reason === 'turn-interstitial'
      ? { heldAt: session.turnPhase.timerPause.pausedAt } : {}),
  };
}

function slideDuration(isFirstTurn: boolean, slide: number): number {
  if (isFirstTurn && slide >= 6) return TURN_ONE_CLOSING_SLIDE_MS;
  if (isFirstTurn && slide === 5) return TURN_ONE_TRAITORS_SLIDE_MS;
  if (isFirstTurn && slide >= 2 && slide <= 4) return TURN_ONE_NARRATIVE_SLIDE_MS;
  return TURN_START_SLIDE_MS;
}

function FleetTransmission({
  transmission,
  onComplete,
}: {
  readonly transmission: TurnStartTransmission;
  readonly onComplete: (completed: TurnStartTransmission) => void;
}) {
  const [slide, setSlide] = useState(0);
  const [slideMotion, setSlideMotion] = useState<'in' | 'out'>('in');
  const [populationLossShown, setPopulationLossShown] = useState(false);
  const [transmissionState, setTransmissionState] = useState<'active' | 'exiting'>('active');
  const { reducedMotion } = useMotionPreference();
  const phase = phaseForSession(useSessionStore((state) => state.session));
  const isFirstTurn = transmission.turn === 1;
  const regularSlideCount = isFirstTurn ? 7 : 4;
  const formalAnnouncements = transmission.formalAnnouncements ?? [];
  const slideCount = transmission.formalOnly ? formalAnnouncements.length : regularSlideCount + formalAnnouncements.length;
  const isFormalSlide = transmission.formalOnly || slide >= regularSlideCount;
  const formalIndex = transmission.formalOnly ? slide : slide - regularSlideCount;
  const isPopulationSlide = !transmission.formalOnly && (!isFirstTurn ? slide === 2 : slide === 6);
  const showsPopulationLoss = isPopulationSlide && populationLossShown;
  const survivorPopulation = new Intl.NumberFormat('en-US').format(
    showsPopulationLoss ? Math.max(0, transmission.survivorPopulation - 1) : transmission.survivorPopulation,
  );
  const transitionLabel = `CYCLE ${transmission.turn - 1} → CYCLE ${transmission.turn}`;
  const sequenceLabel = `${String(slide + 1).padStart(2, '0')} / ${String(slideCount).padStart(2, '0')}`;

  useEffect(() => {
    const duration = slideDuration(isFirstTurn, slide);
    const isLastSlide = slide === slideCount - 1;
    const transitionTimer = window.setTimeout(() => {
      if (isLastSlide) {
        if (transmission.heldAt) return;
        setTransmissionState('exiting');
        return;
      }
      setSlideMotion('out');
    }, isLastSlide ? duration : duration - TURN_START_EXIT_MS);
    const nextSlideTimer = isLastSlide ? undefined : window.setTimeout(() => {
      setSlide(slide + 1);
      setSlideMotion('in');
    }, duration);
    return () => {
      window.clearTimeout(transitionTimer);
      if (nextSlideTimer !== undefined) window.clearTimeout(nextSlideTimer);
    };
  }, [isFirstTurn, onComplete, slide, slideCount, transmission]);

  useEffect(() => {
    if (transmissionState !== 'exiting') return undefined;
    const completionTimer = window.setTimeout(
      () => onComplete(transmission),
      reducedMotion ? 0 : TURN_START_EXIT_FADE_MS,
    );
    return () => window.clearTimeout(completionTimer);
  }, [onComplete, reducedMotion, transmission, transmissionState]);

  useEffect(() => {
    if (!isPopulationSlide) return;
    setPopulationLossShown(false);
    const timer = window.setTimeout(
      () => setPopulationLossShown(true),
      slideDuration(isFirstTurn, slide) / 2,
    );
    return () => window.clearTimeout(timer);
  }, [isFirstTurn, isPopulationSlide, slide]);

  const message = isFormalSlide ? (
    <TeamStartFormalAnnouncementsView announcements={formalAnnouncements[formalIndex]
      ? [formalAnnouncements[formalIndex]!] : []} />
  ) : !isFirstTurn ? (
    slide === 0
      ? <p className="turn-start-announcement__turn">CYCLE {transmission.turn}</p>
      : slide === 1
        ? <p className="turn-start-announcement__message">AIRSPACE CLOSED</p>
        : slide === 2
        ? <p className="turn-start-announcement__population">{survivorPopulation} SURVIVORS</p>
        : <p className="turn-start-announcement__survive">OBJECTIVE // SURVIVE.</p>
  ) : slide === 0 ? (
    <p className="turn-start-announcement__message">FLEET LINK AUTHORIZED</p>
  ) : slide === 1 ? (
    <p className="turn-start-announcement__turn">CYCLE {transmission.turn}</p>
  ) : slide === 2 ? (
    <p className="turn-start-announcement__message">THE WOLVES DESTROYED YOUR HOMES.</p>
  ) : slide === 3 ? (
    <p className="turn-start-announcement__message">THE FLEET IS ALL THAT REMAINS.</p>
  ) : slide === 4 ? (
    <p className="turn-start-announcement__message">THE WOLVES ARE PURSUING YOU THRU THE VOID.</p>
  ) : slide === 5 ? (
    <p className="turn-start-announcement__message">
      THERE ARE <span className="turn-start-announcement__traitors">TRAITORS</span> AMONG US; THAT&apos;S KIND OF SUS.
    </p>
  ) : slide === 6 ? (
    <p className="turn-start-announcement__population">{survivorPopulation} SURVIVORS</p>
  ) : null;

  return (
    <>
      <Intrusion
        variant="fleet"
        state={transmissionState}
        overlines={['FLEET TRANSMISSION // CYCLE INITIALIZATION', 'FLEET STATUS // STAND BY']}
      >
        <div
          className="turn-start-announcement__console cic-frame"
          data-slide={slide}
          data-slide-count={slideCount}
        >
          <div className="turn-start-announcement__header">
            <span className="turn-start-announcement__transition">{transitionLabel}</span>
            <span className="turn-start-announcement__sequence">TRANSMISSION {sequenceLabel}</span>
          </div>
          <div className="turn-start-announcement__ticks cic-ticks" aria-hidden="true" />
          <div
            className="turn-start-announcement__slide"
            data-motion={slideMotion}
            key={slide}
          >
            {message}
          </div>
          <div className="turn-start-announcement__readouts">
            <span className="turn-start-announcement__readout">
              <span className="turn-start-announcement__readout-label">FLEET SURVIVORS</span>
              <strong className="turn-start-announcement__readout-value">{survivorPopulation}</strong>
            </span>
            <span className="turn-start-announcement__readout">
              <span className="turn-start-announcement__readout-label">WOLF PURSUIT</span>
              <strong className="turn-start-announcement__readout-value">ACTIVE</strong>
            </span>
          </div>
        </div>
        {!isFirstTurn && <DradisAirspaceTimer phase={phase} />}
      </Intrusion>
    </>
  );
}

/** Shows a server-authorized transmission only when this browser sees a turn advance live. */
export default function TurnStartAnnouncement() {
  const session = useSessionStore((state) => state.session);
  const connection = useSessionStore((state) => state.connection);
  // The clear callable admits any active member; this device shows it to the facilitator: its
  // current GM claim, or, with no local claim (a failed recovery, or a fresh device the held
  // overlay keeps from GM join), a facilitator member or a device logged in to GM access.
  const canClearBriefing = useSessionStore((state) => state.me?.sessionId === state.session?.id &&
    !state.gmRecoveryPending && (
      (selectIsGm(state) && state.gmInstance?.uid === state.me?.uid) ||
      (state.gmInstance === null && (state.me?.role === 'gm' ||
        (selectGmAccessAuthenticated(state) && !holdsCoreStation(state.me))))
    ));
  const snapshotFresh = useSessionStore((state) => state.sessionSnapshotFreshness === 'server');
  const stationHeld = useSessionStore((state) => holdsCoreStation(state.me));
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState('');
  const clearButton = useRef<HTMLButtonElement>(null);
  const holdNotice = useRef<HTMLElement>(null);
  const holdLayout = useRef<HTMLDivElement>(null);
  const focusBeforeHold = useRef<Element | null>(null);
  const clearRequest = useRef<{identity: string; request: ClearCycleBriefingRequest} | null>(null);
  const commands = useCommandClient();
  const localReplay = useSessionStore((state) => state.turnStartReplay);
  const setTurnStartReplay = useSessionStore((state) => state.setTurnStartReplay);
  const previous = useRef<{
    readonly sessionId: string;
    readonly turn: number;
    readonly revision: number;
  } | null>(null);
  const [transmission, setTransmission] = useState<TurnStartTransmission | null>(null);

  const complete = useCallback((completed: TurnStartTransmission) => {
    setTransmission((current) =>
      current?.sessionId === completed.sessionId &&
      current.turn === completed.turn &&
      current.revision === completed.revision &&
      current.localReplayToken === completed.localReplayToken
        ? null
        : current,
    );
    if (
      completed.localReplayToken !== undefined &&
      useSessionStore.getState().turnStartReplay?.token === completed.localReplayToken
    ) setTurnStartReplay(null);
  }, [setTurnStartReplay]);

  useEffect(() => {
    if (!session) {
      previous.current = null;
      setTransmission(null);
      return;
    }
    const announcement = currentAnnouncement(session);
    const wasLiveTurnAdvance = Boolean(
      previous.current && previous.current.sessionId === session.id && announcement &&
      (
        announcement.turn > previous.current.turn ||
        (
          announcement.turn === previous.current.turn &&
          announcement.revision > previous.current.revision
        )
      ),
    );
    previous.current = {
      sessionId: session.id,
      turn: announcement?.turn ?? session.currentTurn ?? 1,
      revision: announcement?.revision ?? 0,
    };
    if ((wasLiveTurnAdvance || announcement?.heldAt) && announcement) setTransmission((current) =>
      current?.sessionId === announcement.sessionId && current.turn === announcement.turn &&
      current.revision === announcement.revision && current.heldAt === announcement.heldAt ? current : announcement);
    if (!announcement?.heldAt) setTransmission((current) => current?.heldAt ? null : current);
  }, [session]);

  useEffect(() => {
    if (!localReplay || localReplay.sessionId !== session?.id) return;
    setTransmission({
      sessionId: localReplay.sessionId,
      turn: localReplay.turn,
      survivorPopulation: localReplay.survivorPopulation,
      revision: localReplay.token,
      localReplayToken: localReplay.token,
      formalAnnouncements: undefined,
    });
  }, [localReplay, session?.id]);

  const heldAt = session?.turnPhase?.timerPause?.reason === 'turn-interstitial'
    ? session.turnPhase.timerPause.pausedAt : undefined;
  const holdIdentity = heldAt ? `${session?.id}:${session?.currentTurn}:${heldAt}` : '';
  useEffect(() => {
    setClearError('');
    setClearing(false);
    if (!holdIdentity) clearRequest.current = null;
  }, [holdIdentity]);
  // Focus the hold's control, or its notice, unless focus already sits on the hold or on a live
  // dialog above it; when that dialog closes, focus comes back to the hold. A dialog left open
  // in the console is inert under the hold and does not keep focus. A control that appears later
  // in the same hold (after GM access sign-in) takes focus.
  useEffect(() => {
    if (!holdIdentity) return;
    const layout = holdLayout.current;
    const active = document.activeElement;
    if (!focusBeforeHold.current && !(active && layout?.contains(active))) focusBeforeHold.current = active ?? document.body;
    const focusHold = () => (canClearBriefing ? clearButton.current : holdNotice.current)?.focus();
    // WebKit does not focus a clicked checkbox or button, so focus can sit on the page body while
    // a modal such as the code of conduct is still open: keep waiting until that modal closes.
    if (!isLiveDialogFocus(active) && !liveModalOutside(layout)) {
      if (!(active && layout?.contains(active))) focusHold();
      return;
    }
    const observer = new MutationObserver(() => {
      const current = document.activeElement;
      if (current && layout?.contains(current)) { observer.disconnect(); return; }
      if (isLiveDialogFocus(current) || liveModalOutside(layout)) return;
      if (isLiveFocus(current)) return;
      observer.disconnect();
      focusHold();
    });
    observer.observe(document.body, {childList: true, subtree: true});
    return () => observer.disconnect();
  }, [holdIdentity, canClearBriefing]);
  // After release, focus returns to where it was before the hold, or to the console's heading.
  useEffect(() => {
    if (holdIdentity) return;
    const before = focusBeforeHold.current;
    focusBeforeHold.current = null;
    if (!before || isLiveFocus(document.activeElement)) return;
    if (before instanceof HTMLElement && before.isConnected && isLiveFocus(before)) { before.focus(); return; }
    focusConsoleLandmark();
  }, [holdIdentity]);
  async function clearBriefing(): Promise<void> {
    if (!canClearBriefing || !snapshotFresh || !session || !heldAt || connection !== 'live' || clearing) return;
    if (clearRequest.current?.identity !== holdIdentity) clearRequest.current = {
      identity: holdIdentity, request: {expectedCycle: session.currentTurn ?? 1, expectedPausedAt: heldAt},
    };
    const request = clearRequest.current.request;
    setClearing(true); setClearError('');
    // The command module keeps this hold's request id while an earlier attempt's outcome is unknown.
    try {
      const outcome = await clearTurnAdvanceInterstitial(request, commands);
      if (outcome.kind === 'error' && clearRequest.current?.identity === holdIdentity) setClearError(outcome.error.message);
    }
    finally { if (clearRequest.current?.identity === holdIdentity) setClearing(false); }
  }

  const activeTransmission = transmission?.sessionId === session?.id ? transmission : null;
  const transmissionKey = activeTransmission
    ? `${activeTransmission.sessionId}:${activeTransmission.turn}:${activeTransmission.revision}:${activeTransmission.localReplayToken ?? 'server'}`
    : null;

  return (
    <>
      <LiveChangeRegion
        as="p"
        className="turn-start-announcement__sr"
        changeKey={transmissionKey}
        message={activeTransmission ? `Fleet transmission for Cycle ${activeTransmission.turn}.` : ''}
        politeness="assertive"
        announceInitial
      />
      <div ref={holdLayout} className={heldAt ? 'turn-interstitial-layout' : undefined}>
      {heldAt && canClearBriefing && <CycleBriefingClearanceView online={connection === 'live' && snapshotFresh} clearing={clearing}
        error={clearError} buttonRef={clearButton} onClear={() => void clearBriefing()} />}
      {heldAt && !canClearBriefing && <CycleBriefingHoldNotice noticeRef={holdNotice} stationHeld={stationHeld} />}
      {activeTransmission && (
        <FleetTransmission
          key={transmissionKey!}
          transmission={activeTransmission}
          onComplete={complete}
        />
      )}
      </div>
    </>
  );
}
