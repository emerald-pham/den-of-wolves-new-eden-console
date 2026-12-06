export const TURN_ONE_TEAM_PHASE_DURATION_MS = 10 * 60_000;
export const TURN_ONE_COORDINATION_PHASE_DURATION_MS = 20 * 60_000;
export const SUBSEQUENT_TEAM_PHASE_DURATION_MS = 5 * 60_000;
export const SUBSEQUENT_COORDINATION_PHASE_DURATION_MS = 15 * 60_000;
export const AIRSPACE_EXTENSION_MS = 5 * 60_000;

export type AirspaceWindow = 'restricted' | 'open';

export type TurnTimerPause = {
  /** Absent on legacy and deliberate GM emergency holds. */
  readonly reason?: 'empty-session' | 'turn-interstitial';
  readonly window: AirspaceWindow;
  readonly remainingMs: number;
  readonly pausedAt: string;
};

export type TurnStatePhase = 'team' | 'coordination';

/**
 * The persisted turn entity is a projection of the existing server-owned
 * phase clock. It carries the setup limit and phase boundary metadata in one
 * shape while the older currentTurn/turnLimit/turnPhase fields remain the
 * compatibility surface for existing clients.
 */
export type TurnState = {
  readonly currentTurn: number;
  readonly maxTurn: 6 | 7 | 8;
  readonly phase: TurnStatePhase;
  readonly phaseRevision: number;
  readonly startedAt: string;
  readonly endsAt: string;
};

export type TurnPhase = {
  readonly turn: number;
  readonly teamPhaseEndsAt: string;
  readonly openAirspaceEndsAt: string;
  readonly airspace: {
    readonly state: 'restricted' | 'lifted';
    readonly tickerActive: boolean;
    readonly pressAccess: boolean;
  };
  readonly timerPause?: TurnTimerPause;
};

function phaseForAirspace(state: TurnPhase['airspace']['state']): TurnStatePhase {
  return state === 'lifted' ? 'coordination' : 'team';
}

function turnStateInstant(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

/** Read a complete persisted turn entity and reject malformed server data. */
export function turnStateState(value: unknown): TurnState | undefined {
  if (!record(value)) return undefined;
  const { currentTurn, maxTurn, phase, phaseRevision, startedAt, endsAt } = value;
  if (
    typeof currentTurn !== 'number' || !Number.isSafeInteger(currentTurn) || currentTurn < 1 ||
    typeof maxTurn !== 'number' || !([6, 7, 8] as const).includes(maxTurn as 6 | 7 | 8) ||
    currentTurn > maxTurn ||
    (phase !== 'team' && phase !== 'coordination') ||
    typeof phaseRevision !== 'number' || !Number.isSafeInteger(phaseRevision) || phaseRevision < 1 ||
    !turnStateInstant(startedAt) || !turnStateInstant(endsAt) ||
    Date.parse(endsAt) < Date.parse(startedAt)
  ) return undefined;
  return {
    currentTurn,
    maxTurn: maxTurn as 6 | 7 | 8,
    phase,
    phaseRevision,
    startedAt,
    endsAt,
  };
}

/** Accept a turn entity only when it matches the authoritative phase context. */
export function turnStateForPhaseContext(
  value: unknown,
  phase: TurnPhase | undefined,
  currentTurn: unknown,
  maxTurn: unknown,
): TurnState | undefined {
  const turnState = turnStateState(value);
  if (
    !turnState || !phase ||
    typeof currentTurn !== 'number' || !Number.isSafeInteger(currentTurn) || currentTurn < 1 ||
    (maxTurn !== 6 && maxTurn !== 7 && maxTurn !== 8) ||
    phase.turn !== currentTurn ||
    turnState.currentTurn !== currentTurn ||
    turnState.maxTurn !== maxTurn ||
    turnState.phase !== phaseForAirspace(phase.airspace.state) ||
    turnState.endsAt !== (phase.airspace.state === 'lifted'
      ? phase.openAirspaceEndsAt
      : phase.teamPhaseEndsAt) ||
    (turnState.phase === 'coordination' && turnState.startedAt !== phase.teamPhaseEndsAt)
  ) return undefined;
  return turnState;
}

/** Build the turn entity from an already-authoritative phase transition. */
export function turnStateForPhase(
  phase: TurnPhase,
  maxTurn: 6 | 7 | 8,
  phaseRevision: number,
  startedAt: string,
): TurnState {
  const coordination = phase.airspace.state === 'lifted';
  return {
    currentTurn: phase.turn,
    maxTurn,
    phase: phaseForAirspace(phase.airspace.state),
    phaseRevision,
    startedAt,
    endsAt: coordination ? phase.openAirspaceEndsAt : phase.teamPhaseEndsAt,
  };
}

/** Keep an existing entity aligned after a timer-only update. */
export function updateTurnStateForPhase(
  phase: TurnPhase,
  current: TurnState,
): TurnState {
  const phaseKind = phaseForAirspace(phase.airspace.state);
  const changedPhase = phaseKind !== current.phase || phase.turn !== current.currentTurn;
  return {
    currentTurn: phase.turn,
    maxTurn: current.maxTurn,
    phase: phaseKind,
    phaseRevision: changedPhase ? current.phaseRevision + 1 : current.phaseRevision,
    startedAt: changedPhase && phaseKind === 'coordination'
      ? phase.teamPhaseEndsAt
      : current.startedAt,
    endsAt: phaseKind === 'coordination' ? phase.openAirspaceEndsAt : phase.teamPhaseEndsAt,
  };
}

function record(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function instant(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function timerPauseState(value: unknown): TurnTimerPause | undefined {
  if (!record(value)) return undefined;
  const window = value.window;
  const remainingMs = value.remainingMs;
  const pausedAt = value.pausedAt;
  if (
    (window !== 'restricted' && window !== 'open') ||
    typeof remainingMs !== 'number' || !Number.isSafeInteger(remainingMs) || remainingMs < 0 ||
    !instant(pausedAt) ||
    (value.reason !== undefined && value.reason !== 'empty-session' && value.reason !== 'turn-interstitial')
  ) return undefined;
  return { window, remainingMs, pausedAt, ...((value.reason === 'empty-session' || value.reason === 'turn-interstitial') ? { reason: value.reason } : {}) };
}

/** Read a stored phase only when every server-owned detail is structurally safe. */
export function turnPhaseState(value: unknown): TurnPhase | undefined {
  if (!record(value) || !record(value.airspace)) return undefined;
  const { turn, teamPhaseEndsAt, openAirspaceEndsAt } = value;
  const airspace = value.airspace;
  const hasTimerPause = value.timerPause !== undefined;
  const timerPause = hasTimerPause ? timerPauseState(value.timerPause) : undefined;
  if (
    typeof turn !== 'number' || !Number.isSafeInteger(turn) || turn < 1 ||
    !instant(teamPhaseEndsAt) || !instant(openAirspaceEndsAt) ||
    Date.parse(openAirspaceEndsAt) < Date.parse(teamPhaseEndsAt) ||
    (airspace.state !== 'restricted' && airspace.state !== 'lifted') ||
    typeof airspace.tickerActive !== 'boolean' || typeof airspace.pressAccess !== 'boolean' ||
    (hasTimerPause && !timerPause)
  ) return undefined;
  return {
    turn,
    teamPhaseEndsAt,
    openAirspaceEndsAt,
    airspace: {
      state: airspace.state,
      tickerActive: airspace.tickerActive,
      pressAccess: airspace.pressAccess,
    },
    ...(timerPause ? { timerPause } : {}),
  };
}

/** Return the real-time schedule appropriate to this numbered turn. */
export function phaseDurationsForTurn(turn: number): {
  readonly teamPhaseMs: number;
  readonly coordinationPhaseMs: number;
} {
  return turn === 1
    ? {
        teamPhaseMs: TURN_ONE_TEAM_PHASE_DURATION_MS,
        coordinationPhaseMs: TURN_ONE_COORDINATION_PHASE_DURATION_MS,
      }
    : {
        teamPhaseMs: SUBSEQUENT_TEAM_PHASE_DURATION_MS,
        coordinationPhaseMs: SUBSEQUENT_COORDINATION_PHASE_DURATION_MS,
      };
}

/** Build the server-owned team-then-coordination schedule for one turn. */
export function startTurnPhase(turn: number, now = Date.now()): TurnPhase {
  const { teamPhaseMs, coordinationPhaseMs } = phaseDurationsForTurn(turn);
  return {
    turn,
    teamPhaseEndsAt: new Date(now + teamPhaseMs).toISOString(),
    openAirspaceEndsAt: new Date(
      now + teamPhaseMs + coordinationPhaseMs,
    ).toISOString(),
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  };
}

/** Extend only the currently live airspace window by one five-minute increment. */
export function extendActiveTurnPhase(
  phase: TurnPhase,
  window: AirspaceWindow,
  now = Date.now(),
): TurnPhase | undefined {
  if (phase.timerPause) return undefined;
  const teamPhaseEndsAt = Date.parse(phase.teamPhaseEndsAt);
  const openAirspaceEndsAt = Date.parse(phase.openAirspaceEndsAt);
  if (now >= openAirspaceEndsAt) return undefined;

  if (window === 'restricted') {
    if (phase.airspace.state !== 'restricted' || now >= teamPhaseEndsAt) return undefined;
    return {
      ...phase,
      teamPhaseEndsAt: new Date(teamPhaseEndsAt + AIRSPACE_EXTENSION_MS).toISOString(),
      openAirspaceEndsAt: new Date(openAirspaceEndsAt + AIRSPACE_EXTENSION_MS).toISOString(),
    };
  }

  if (phase.airspace.state !== 'lifted' || now < teamPhaseEndsAt) return undefined;
  return {
    ...phase,
    openAirspaceEndsAt: new Date(openAirspaceEndsAt + AIRSPACE_EXTENSION_MS).toISOString(),
  };
}

/** Freeze the currently live team or coordination window for an emergency. */
export function pauseActiveTurnPhase(phase: TurnPhase, now = Date.now()): TurnPhase | undefined {
  if (phase.timerPause) return phase;
  const teamPhaseEndsAt = Date.parse(phase.teamPhaseEndsAt);
  const openAirspaceEndsAt = Date.parse(phase.openAirspaceEndsAt);
  if (!Number.isFinite(teamPhaseEndsAt) || !Number.isFinite(openAirspaceEndsAt) || now >= openAirspaceEndsAt) {
    return undefined;
  }
  const restricted = now < teamPhaseEndsAt;
  const window: AirspaceWindow = restricted ? 'restricted' : 'open';
  const deadline = restricted ? teamPhaseEndsAt : openAirspaceEndsAt;
  return {
    ...phase,
    airspace: restricted
      ? { ...phase.airspace, state: 'restricted' as const }
      : { ...phase.airspace, state: 'lifted' as const, tickerActive: true },
    timerPause: {
      window,
      remainingMs: Math.max(0, deadline - now),
      pausedAt: new Date(now).toISOString(),
    },
  };
}

/** Resume a paused phase by shifting only the deadlines that were held. */
export function resumePausedTurnPhase(phase: TurnPhase, now = Date.now()): TurnPhase | undefined {
  const timerPause = phase.timerPause;
  if (!timerPause) return phase;
  const teamPhaseEndsAt = Date.parse(phase.teamPhaseEndsAt);
  const openAirspaceEndsAt = Date.parse(phase.openAirspaceEndsAt);
  const pausedAt = Date.parse(timerPause.pausedAt);
  if (
    !Number.isFinite(teamPhaseEndsAt) || !Number.isFinite(openAirspaceEndsAt) ||
    !Number.isFinite(pausedAt)
  ) return undefined;
  const heldMs = Math.max(0, now - pausedAt);
  const { timerPause: _timerPause, ...resumed } = phase;
  void _timerPause;
  return {
    ...resumed,
    teamPhaseEndsAt: new Date(
      teamPhaseEndsAt + (timerPause.window === 'restricted' ? heldMs : 0),
    ).toISOString(),
    openAirspaceEndsAt: new Date(openAirspaceEndsAt + heldMs).toISOString(),
  };
}

export function isTurnPhaseTimerActive(phase: TurnPhase | undefined, now = Date.now()): boolean {
  return phase !== undefined && (
    phase.timerPause !== undefined || now < Date.parse(phase.openAirspaceEndsAt)
  );
}

/**
 * #679: whether a window's deadline has passed on the server clock: the Team
 * window ('restricted') closes at teamPhaseEndsAt, the open airspace ('open')
 * at openAirspaceEndsAt. The stored airspace can outlast either deadline (it
 * stays restricted until something lifts it, a Coordination Wolf attack locks
 * it restricted, and it stays lifted until the cycle advances), so a timed
 * action compares this as well as the state. A held timer has not passed the
 * window it holds: that deadline moves on resume, and the hold keeps the time
 * left (none left counts as passed). A hold in the open window means the Team
 * window had already closed. A malformed deadline has passed (fail closed).
 */
export function phaseWindowDeadlinePassed(phase: TurnPhase, window: AirspaceWindow, now: number): boolean {
  if (phase.timerPause) {
    if (phase.timerPause.window === window) return phase.timerPause.remainingMs <= 0;
    return window === 'restricted';
  }
  return !(now < Date.parse(window === 'restricted' ? phase.teamPhaseEndsAt : phase.openAirspaceEndsAt));
}

/** #679: the open-airspace (Coordination) deadline, as phaseWindowDeadlinePassed decides it. */
export function openAirspaceDeadlinePassed(phase: TurnPhase, now: number): boolean {
  return phaseWindowDeadlinePassed(phase, 'open', now);
}

/** #679: the Team deadline, as phaseWindowDeadlinePassed decides it, holds included. */
export function teamPhaseDeadlinePassed(phase: TurnPhase, now: number): boolean {
  return phaseWindowDeadlinePassed(phase, 'restricted', now);
}
