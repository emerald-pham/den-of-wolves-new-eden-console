import type { ActionSpec, ReadSpec } from './commandClient';

export type NebulaOutcome = 'reached' | 'lost';

/**
 * One fleet-group ship in the member-safe Deep Nebula workspace. It carries the
 * die face each ship rolled in the open (613-A-parity), never the hidden
 * scouting bonus, the earlier-loss count or the total.
 */
export interface NebulaWorkspaceShip {
  readonly shipId: string;
  readonly status: 'awaiting' | 'destroyed' | NebulaOutcome;
  readonly canAttempt: boolean;
  readonly blocker?: string;
  readonly fuelCost?: number;
  readonly revision?: number;
  readonly result?: Readonly<{ outcome: NebulaOutcome; face?: number; fuelSpent: number; cycle: number }>;
}

export type NebulaEdition = 'home' | 'deluxe';

export interface NebulaWorkspace {
  readonly sessionId: string;
  readonly groupId: string;
  readonly cycle: number;
  /** The facilitator's N/O rules edition; Home when an older server names none. */
  readonly edition: NebulaEdition;
  readonly coordinate: string | null;
  readonly ships: readonly NebulaWorkspaceShip[];
}

export interface NebulaJumpReply {
  readonly status: 'committed' | 'replayed' | 'recovered' | 'stale';
  readonly shipId: string;
  readonly outcome?: NebulaOutcome;
  /** The die face rolled in the open; an older server sends none. */
  readonly face?: number;
  readonly fuelSpent?: number;
  readonly cycle?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const dieFace = (value: unknown): value is number => count(value) && value >= 1 && value <= 6;

function parseShip(raw: unknown): NebulaWorkspaceShip | undefined {
  if (!isRecord(raw) || typeof raw.shipId !== 'string' || typeof raw.canAttempt !== 'boolean' ||
      !['awaiting', 'destroyed', 'reached', 'lost'].includes(String(raw.status))) return undefined;
  const result = raw.result;
  if (result !== undefined && (!isRecord(result) || (result.outcome !== 'reached' && result.outcome !== 'lost') ||
      !count(result.fuelSpent) || !count(result.cycle) ||
      (result.face !== undefined && !dieFace(result.face)))) return undefined;
  return {
    shipId: raw.shipId,
    status: raw.status as NebulaWorkspaceShip['status'],
    canAttempt: raw.canAttempt,
    ...(typeof raw.blocker === 'string' ? { blocker: raw.blocker } : {}),
    ...(count(raw.fuelCost) ? { fuelCost: raw.fuelCost } : {}),
    ...(count(raw.revision) ? { revision: raw.revision } : {}),
    ...(isRecord(result) ? { result: {
      outcome: result.outcome as NebulaOutcome, ...(dieFace(result.face) ? { face: result.face } : {}),
      fuelSpent: result.fuelSpent as number, cycle: result.cycle as number,
    } } : {}),
  };
}

/** The caller's own fleet-group Deep Nebula workspace. */
export function nebulaJumpWorkspaceRead(): ReadSpec<NebulaWorkspace> {
  return {
    callable: 'getNebulaJumpWorkspace',
    parseReply: (data, request) => {
      if (!isRecord(data) || data.type !== 'nebula-jump-workspace' || data.sessionId !== request.sessionId ||
          typeof data.groupId !== 'string' || !count(data.cycle) ||
          (data.coordinate !== null && typeof data.coordinate !== 'string') || !Array.isArray(data.ships) ||
          (data.edition !== undefined && data.edition !== 'home' && data.edition !== 'deluxe')) return undefined;
      const ships = data.ships.map(parseShip);
      if (ships.some((ship) => ship === undefined)) return undefined;
      return {
        sessionId: data.sessionId, groupId: data.groupId, cycle: data.cycle,
        edition: data.edition === 'deluxe' ? 'deluxe' : 'home',
        coordinate: data.coordinate as string | null, ships: ships as NebulaWorkspaceShip[],
      };
    },
  };
}

/** One ship's Deep Nebula long jump. Resending it after an unknown result retries the same request. */
export function nebulaJumpAction(shipId: string, expectedRevision: number): ActionSpec<NebulaJumpReply> {
  return {
    callable: 'attemptNebulaJump',
    payload: { shipId, expectedRevision },
    parseReply: (data, request) => {
      if (!isRecord(data) || data.sessionId !== request.sessionId || data.requestId !== request.requestId ||
          data.shipId !== shipId || !['committed', 'replayed', 'recovered', 'stale'].includes(String(data.status))) {
        return undefined;
      }
      if (data.status === 'stale') return { status: 'stale', shipId };
      if ((data.outcome !== 'reached' && data.outcome !== 'lost') || !count(data.fuelSpent) || !count(data.cycle) ||
          (data.face !== undefined && !dieFace(data.face))) {
        return undefined;
      }
      return {
        status: data.status as NebulaJumpReply['status'], shipId,
        outcome: data.outcome, ...(dieFace(data.face) ? { face: data.face } : {}),
        fuelSpent: data.fuelSpent, cycle: data.cycle,
      };
    },
  };
}
