import { useEffect, useRef, useState } from 'react';
import CicNotice from '@/components/CicNotice';
import { normalizeCommandError } from '@/lib/commandErrors';
import { beginOpenAirspacePhase } from '@/lib/sessionService';
import { phaseForSession } from '@/lib/turnPhase';
import { useSessionStore } from '@/store/useSessionStore';
import type { FleetTickerMessage, GameSession, WolfAttackMemberView } from '@/types/game';

/**
 * A failed handoff retries with bounded backoff (5 s, 10 s, 20 s, 40 s, then 60 s)
 * and stops after this many failed attempts for one window, about two minutes in
 * all, so a failure that keeps recurring cannot cost a transaction every few
 * seconds for the rest of the cycle.
 */
const HANDOFF_ATTEMPT_BUDGET = 6;
const HANDOFF_FIRST_RETRY_MS = 5_000;
const HANDOFF_MAX_RETRY_MS = 60_000;

function handoffRetryDelay(failures: number): number {
  return Math.min(HANDOFF_FIRST_RETRY_MS * 2 ** (failures - 1), HANDOFF_MAX_RETRY_MS);
}

/**
 * Any connected fleet screen may perform this idempotent handoff. The callable
 * adjudicates time and membership, so the first browser to reach the team deadline
 * writes the shared result and every other browser follows its snapshot.
 */
export default function TurnPhaseCoordinator() {
  const session = useSessionStore((state) => state.session);
  const connection = useSessionStore((state) => state.connection);
  const actorUid = useSessionStore((state) => state.me?.uid);
  const [attack, setAttack] = useState<WolfAttackMemberView | null>(null);
  const currentAttack = useRef<WolfAttackMemberView | null>(null);
  const pending = useRef(new Map<string, { observed?: () => void; retry: () => void }>());
  const retryAfter = useRef(new Map<string, number>());
  // The handoff window the server called closed. Retrying it cannot succeed, so the
  // console waits until a new cycle or window changes the key.
  const lapsed = useRef<string | null>(null);
  const [lapsedKey, setLapsedKey] = useState<string | null>(null);
  // Consecutive failed attempts for the current window, and the window whose
  // retry budget ran out. Only a new window or a reconnect starts it again.
  const failures = useRef<{ key: string; count: number } | null>(null);
  const exhausted = useRef<string | null>(null);
  const [exhaustedKey, setExhaustedKey] = useState<string | null>(null);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const phase = phaseForSession(session);
  const sessionId = session?.id;
  const windowKey = phase
    ? JSON.stringify([sessionId, actorUid, phase.turn, phase.teamPhaseEndsAt, phase.openAirspaceEndsAt])
    : null;

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    // #530: an empty view (a cached snapshot, a reopened listener or a reconnect) is not news
    // that a declared attack ended, and its hold still refuses the handoff. A declared view for
    // this session stays until a newer view replaces it; the attack's resolution lifts the airspace.
    const settle = (view: WolfAttackMemberView | null) => {
      const next = view?.sessionId === sessionId ? view : null;
      const held = currentAttack.current;
      currentAttack.current = next ?? (held && held.sessionId === sessionId && held.status === 'declared' ? held : null);
      setAttack(currentAttack.current);
    };
    settle(null);
    if (sessionId && actorUid && connection === 'live') {
      void import('@/lib/firestore').then(({ subscribeWolfAttackMemberView }) => {
        if (active) unsubscribe = subscribeWolfAttackMemberView(sessionId, view => {
          if (active) settle(view);
        });
      }).catch(() => {
        if (active) settle(null);
      });
    }
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [sessionId, actorUid, connection]);

  // Reconnecting is a fresh start: a spent retry budget does not outlive the link.
  useEffect(() => {
    if (connection === 'live') return;
    failures.current = null;
    exhausted.current = null;
    setExhaustedKey(null);
  }, [connection]);

  const attackLocked = (attack?.sessionId === sessionId && attack?.turn === phase?.turn &&
    attack?.status === 'declared') || (!!phase && declarationHoldsAirspace(session, phase.turn));

  useEffect(() => {
    if (
      !session || !phase || phase.airspace.state === 'lifted' || phase.timerPause ||
      connection !== 'live' || attackLocked || !windowKey || lapsed.current === windowKey ||
      exhausted.current === windowKey
    ) {
      return undefined;
    }
    let cancelled = false;
    let retry: number | undefined;
    const key = windowKey;
    const scheduleRetry = () => {
      if (!cancelled) retry = window.setTimeout(start, Math.max(0, (retryAfter.current.get(key) ?? 0) - Date.now()));
    };
    const start = () => {
      if (cancelled) return;
      const latest = useSessionStore.getState();
      const latestPhase = phaseForSession(latest.session);
      if (latest.session?.id !== sessionId || latest.me?.uid !== actorUid || latest.connection !== 'live' ||
        !latestPhase || latestPhase.turn !== phase.turn || latestPhase.teamPhaseEndsAt !== phase.teamPhaseEndsAt ||
        latestPhase.openAirspaceEndsAt !== phase.openAirspaceEndsAt ||
        latestPhase.airspace.state === 'lifted' || latestPhase.timerPause || lapsed.current === key ||
        exhausted.current === key) return;
      const latestAttack = currentAttack.current;
      if (latestAttack && latestAttack.sessionId === sessionId && latestAttack.turn === phase.turn &&
        latestAttack.status === 'declared') return;
      if (declarationHoldsAirspace(latest.session, phase.turn)) return;
      const remainingRetry = (retryAfter.current.get(key) ?? 0) - Date.now();
      if (remainingRetry > 0) { retry = window.setTimeout(start, remainingRetry); return; }
      retryAfter.current.delete(key);
      const current = pending.current.get(key);
      if (current) { current.observed = start; current.retry = scheduleRetry; return; }
      const request: { observed?: () => void; retry: () => void } = { retry: scheduleRetry };
      pending.current.set(key, request);
      void beginOpenAirspacePhase(phase.turn).then(() => {
        pending.current.delete(key);
        if (failures.current?.key === key) failures.current = null;
        request.observed?.();
      }, (cause: unknown) => {
        if (windowLapsed(cause, phase)) {
          pending.current.delete(key);
          lapsed.current = key;
          setLapsedKey(key);
          return;
        }
        pending.current.delete(key);
        const count = (failures.current?.key === key ? failures.current.count : 0) + 1;
        failures.current = { key, count };
        if (count >= HANDOFF_ATTEMPT_BUDGET) {
          retryAfter.current.delete(key);
          exhausted.current = key;
          setExhaustedKey(key);
          return;
        }
        retryAfter.current.set(key, Date.now() + handoffRetryDelay(count));
        request.retry();
      });
    };
    const delay = Math.max(0, Date.parse(phase.teamPhaseEndsAt) - Date.now());
    const timer = window.setTimeout(start, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (retry !== undefined) window.clearTimeout(retry);
    };
  }, [connection, phase, session, sessionId, actorUid, attackLocked, windowKey]);

  if (!windowKey || dismissedKey === windowKey) return null;
  if (lapsedKey === windowKey) {
    return (
      <CicNotice role="status" tone="caution" heading="Airspace window closed"
        dismissLabel="Dismiss airspace notice" onDismiss={() => setDismissedKey(windowKey)}>
        <span>This console reached the handoff after the airspace window closed. Wait for the next cycle.</span>
      </CicNotice>
    );
  }
  if (exhaustedKey === windowKey) {
    return (
      <CicNotice role="status" tone="caution" heading="Airspace handoff stopped"
        dismissLabel="Dismiss airspace notice" onDismiss={() => setDismissedKey(windowKey)}>
        <span>
          This console stopped trying to open airspace after repeated failures.
          Reload this console to try again, or wait for the next cycle.
        </span>
      </CicNotice>
    );
  }
  return null;
}

/**
 * A Wolf attack declaration restricts the airspace and publishes its `wolf-attack:<cycle>` ticker
 * entry in the same session write; every later lift publishes a newer airspace entry. The attack
 * view that locks this console is a separate document and can arrive after that snapshot, so the
 * console reads the declaration from the session it already holds (#530). Until a newer lift
 * entry for the cycle follows the declaration's, the server's attack hold would refuse the handoff;
 * a later "restricted" broadcast does not end it.
 */
function declarationHoldsAirspace(session: GameSession | null, turn: number): boolean {
  const ticker = session?.fleetTicker;
  if (!ticker) return false;
  const lift = new RegExp(`^(?:airspace:${turn}:lifted|wolf-attack-airspace-reopened:${turn})$`);
  let declared: FleetTickerMessage | undefined;
  let lifted: FleetTickerMessage | undefined;
  for (const message of [ticker.current, ...ticker.queued, ...ticker.draining]) {
    if (message?.source !== 'automatic') continue;
    if (message.sourceId === `wolf-attack:${turn}` && (!declared || message.sequence > declared.sequence)) declared = message;
    if (lift.test(message.sourceId ?? '') && (!lifted || message.sequence > lifted.sequence)) lifted = message;
  }
  return !!declared && (!lifted || declared.sequence > lifted.sequence);
}

/**
 * The server rejects a restricted window whose airspace deadline has passed with
 * `invalid-phase`. The same taxonomy also covers a client clock that reached the
 * team deadline fractionally early, which must keep retrying, so the rejection is
 * final only when this console's own clock agrees the window has already closed:
 * the server's own predicate. Message text is never read.
 */
function windowLapsed(cause: unknown, phase: NonNullable<ReturnType<typeof phaseForSession>>): boolean {
  if (normalizeCommandError(cause).kind !== 'invalid-phase') return false;
  const latest = phaseForSession(useSessionStore.getState().session);
  return latest?.turn === phase.turn && latest.openAirspaceEndsAt === phase.openAirspaceEndsAt &&
    latest.airspace.state === 'restricted' && Date.now() >= Date.parse(latest.openAirspaceEndsAt);
}
