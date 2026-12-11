import {
  ClientGuardError, UNCERTAIN_GROUP_ACTION_MESSAGE, UNCONFIRMED_GROUP_ACTION_MESSAGE, UncertainActionPendingError,
} from './clientGuardError';
import { callableCommandTransport, CommandFailure, type CommandTransport } from './commandClient';
import { normalizeCommandError } from './commandErrors';
import { hasFreshSessionAuthority } from './sessionMutationAuthority';
import { useSessionStore } from '@/store/useSessionStore';
import { SHUTTLECRAFT } from '@/data/shuttles';

export interface FleetGroupContext {
  readonly sessionId: string; readonly actorUid: string; readonly groupId: string;
  readonly live: boolean; readonly fresh: boolean; readonly active: boolean;
  readonly role?: 'player' | 'gm'; readonly fleetPartitionRevision?: number;
  readonly gmInstanceId?: string; readonly navigationRevision?: number | undefined;
  readonly currentCycle?: number | undefined; readonly shuttleControlRevisions?: Readonly<Record<string, number>>;
}
/**
 * A P.D.F. relay attempt the service keeps (its reply was lost or not confirmed, or it is still out), with what binds
 * it: the session, member and part of the fleet it was for, its text and Press choice, and its request id. The relay
 * panel keeps it in the tab's session storage so that a page reload can replay it under the same id (#666 edge (a)).
 */
export interface KeptPdfNewsRelay {
  readonly sessionId: string; readonly actorUid: string; readonly groupId: string;
  readonly text: string; readonly handToPress: boolean; readonly requestId: string;
}
/** The relay attempt hooks of each action set this module made; a stand-in action set has none. */
const relayAttempts = new WeakMap<object, { kept: () => KeptPdfNewsRelay | null; restore: (kept: KeptPdfNewsRelay) => void }>();
/** The relay attempt these actions keep for an exact replay, if any (#666 edge (a)). */
export function keptPdfNewsRelay(actions: object): KeptPdfNewsRelay | null {
  return relayAttempts.get(actions)?.kept() ?? null;
}
/** Restores a relay attempt a reloaded page found in the tab's storage into these actions (#666 edge (a)). */
export function restorePdfNewsRelay(actions: object, kept: KeptPdfNewsRelay): void {
  relayAttempts.get(actions)?.restore(kept);
}
export interface FleetGroupNote { readonly id: string; readonly actorUid: string; readonly text: string; readonly sentAt: string }
export interface FleetGroupNotes { readonly groupId: string; readonly messages: readonly FleetGroupNote[] }
/** #620: one part of a split fleet as the facilitator reads it: its ships and its group notes. */
export interface FacilitatorPartNotes {
  readonly groupId: string; readonly shipIds: readonly string[]; readonly messages: readonly FleetGroupNote[];
  /** Review 8 N7 (#620): this part's stored notes could not be read; the other parts still show. */
  readonly notesUnavailable?: true;
}
export interface FleetKnownSystemShareReply {
  readonly status: 'committed'; readonly requestId: string; readonly groupId: string;
  readonly coordinate: string; readonly recipientShipIds: readonly string[]; readonly navigationRevision: number;
}
export type FleetTaxiTransferReply =
  | { readonly status: 'committed' | 'replayed'; readonly requestId: string; readonly shuttleId: FleetTaxiShuttleId;
      readonly kind: 'players'; readonly sourceGroupId: string; readonly targetShipId: string; readonly cycle: number;
      readonly playerUids: readonly string[] }
  | { readonly status: 'committed' | 'replayed'; readonly requestId: string; readonly shuttleId: FleetTaxiShuttleId;
      readonly kind: 'fuel'; readonly sourceGroupId: string; readonly targetShipId: string; readonly cycle: number;
      readonly units: 1 | 2; readonly sourceFuelRemaining: number };
export interface FleetGroupNavigationProjection {
  readonly groupId: string;
  readonly navigationRevision: number;
  readonly fleetPartitionRevision: number;
  readonly sampledAt: string;
  readonly ships: readonly { readonly shipId: string; readonly fleetGroupId: string; readonly coordinate: string }[];
  readonly dockedShuttles: readonly { readonly shuttleId: string; readonly fleetGroupId: string; readonly hostShipId: string }[];
  /** Absent only in older prepared fixtures; live Functions responses always include this list. */
  readonly dockedFighterWings?: readonly { readonly wingId: string; readonly fleetGroupId: string; readonly hostShipId: string }[];
  readonly transits: readonly { readonly shuttleId: string; readonly fleetGroupId: string;
    readonly currentPosition: Readonly<{ x: number; y: number; z: number }>;
    readonly sampledAt: string; readonly destinationShipId: string; readonly arrivesAt: string }[];
}
/** #620: one pending mission arrival a confirmed partition retired, as the facilitator's notice names it. */
export interface FleetPartitionRetiredArrival {
  readonly retiredOpportunityId: string; readonly keptOpportunityId: string;
  readonly fromGroupId: string; readonly groupId: string;
  readonly coordinate: string; readonly siteCode: string; readonly siteName: string;
  readonly sourceShipId: string; readonly sourceCycle: number;
  readonly reason: 'group-holds-arrival' | 'site-mission-started';
  readonly boaPick: 'none' | 'carried' | 'cleared';
}
export interface FleetPartitionReply {
  readonly status: 'committed'; readonly navigationRevision: number; readonly groupIds: readonly string[];
  readonly retiredArrivals?: readonly FleetPartitionRetiredArrival[];
}
function isRetiredArrival(value: unknown): value is FleetPartitionRetiredArrival {
  return record(value) && typeof value.retiredOpportunityId === 'string' && typeof value.keptOpportunityId === 'string' &&
    typeof value.fromGroupId === 'string' && typeof value.groupId === 'string' && /^\d{4}$/.test(String(value.coordinate)) &&
    typeof value.siteCode === 'string' && typeof value.siteName === 'string' && typeof value.sourceShipId === 'string' &&
    Number.isSafeInteger(value.sourceCycle) &&
    (value.reason === 'group-holds-arrival' || value.reason === 'site-mission-started') &&
    (value.boaPick === 'none' || value.boaPick === 'carried' || value.boaPick === 'cleared');
}
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
type Transport = (name: string, payload: Record<string, unknown>) => Promise<unknown>;
export type FleetTaxiPayload = Readonly<{ kind: 'players'; playerUids: readonly string[] }> | Readonly<{ kind: 'fuel'; units: 1 | 2 }>;
export type FleetTaxiShuttleId = 'starlight' | 'hummingbird';
type Action = 'sendFleetGroupMessage' | 'relayPdfColonelNews' | 'confirmFleetPartition' | 'shareKnownSystemDetails' | 'sendScoutTaxiTransfer';
export interface PdfNewsRelayReply {
  readonly status: 'committed'; readonly groupId: string; readonly messageId: string; readonly handedToPress: boolean;
}
const rejected = new Set(['aborted', 'already-exists', 'failed-precondition', 'invalid-argument', 'not-found',
  'out-of-range', 'permission-denied', 'resource-exhausted', 'unauthenticated', 'unimplemented']);

function sameAudience(left: FleetGroupContext, right: FleetGroupContext) {
  return left.sessionId === right.sessionId && left.actorUid === right.actorUid && left.groupId === right.groupId &&
    left.role === right.role && left.gmInstanceId === right.gmInstanceId;
}
// #645: the facilitator reads facilitator wording ("fleet group"); a member reads their place in the fleet.
const waitMessage = (context: FleetGroupContext) => context.role === 'gm'
  ? 'Wait for the live server session and the current fleet group.'
  : 'Wait for the live server session and your current place in the fleet.';
function requireContext(context: FleetGroupContext) {
  if (!context.sessionId || !context.actorUid ||
      (context.role !== 'gm' && !/^fleet-[1-9][0-9]*$/.test(context.groupId)) ||
      (context.role === 'gm' && !context.gmInstanceId) ||
      !context.live || !context.fresh || !context.active) throw new ClientGuardError(waitMessage(context));
}
function strictFleetGroupNavigationProjection(value: unknown): FleetGroupNavigationProjection {
  const point = (candidate: unknown): candidate is { x: number; y: number; z: number } => record(candidate) &&
    Object.keys(candidate).length === 3 && ['x', 'y', 'z'].every(key => typeof candidate[key] === 'number' && Number.isFinite(candidate[key]));
  if (!record(value) || Object.keys(value).some(key => !['groupId', 'navigationRevision', 'fleetPartitionRevision', 'sampledAt', 'ships', 'transits', 'dockedShuttles', 'dockedFighterWings'].includes(key)) ||
      typeof value.groupId !== 'string' || !/^fleet-[1-9][0-9]*$/.test(value.groupId) ||
      !Number.isSafeInteger(value.navigationRevision) || (value.navigationRevision as number) < 0 ||
      !Number.isSafeInteger(value.fleetPartitionRevision) || (value.fleetPartitionRevision as number) < 0 ||
      typeof value.sampledAt !== 'string' || !Number.isFinite(Date.parse(value.sampledAt as string)) ||
      !Array.isArray(value.ships) || value.ships.length < 1 ||
      !Array.isArray(value.dockedShuttles) || value.dockedShuttles.length > SHUTTLECRAFT.length ||
      !Array.isArray(value.transits) || value.transits.length > 32) throw new ClientGuardError('Current fleet navigation is unavailable.');
  const ships = value.ships.map(ship => {
    if (!record(ship) || Object.keys(ship).some(key => !['shipId', 'fleetGroupId', 'coordinate'].includes(key)) ||
        typeof ship.shipId !== 'string' || typeof ship.fleetGroupId !== 'string' || ship.fleetGroupId !== value.groupId ||
        typeof ship.coordinate !== 'string' || !/^\d{4}$/.test(ship.coordinate)) throw new ClientGuardError('Current fleet navigation is malformed.');
    return { shipId: ship.shipId, fleetGroupId: ship.fleetGroupId, coordinate: ship.coordinate };
  });
  if (new Set(ships.map(ship => ship.shipId)).size !== ships.length) throw new ClientGuardError('Current fleet navigation has duplicate ships.');
  const shipIds = new Set(ships.map(ship => ship.shipId));
  const knownShuttleIds = new Set(SHUTTLECRAFT.map(shuttle => shuttle.id));
  const dockedShuttles = value.dockedShuttles.map(docking => {
    if (!record(docking) || Object.keys(docking).some(key => !['shuttleId', 'fleetGroupId', 'hostShipId'].includes(key)) ||
        typeof docking.shuttleId !== 'string' || !knownShuttleIds.has(docking.shuttleId) ||
        typeof docking.fleetGroupId !== 'string' || docking.fleetGroupId !== value.groupId ||
        typeof docking.hostShipId !== 'string' || !shipIds.has(docking.hostShipId)) {
      throw new ClientGuardError('Current docked shuttle host is malformed.');
    }
    return { shuttleId: docking.shuttleId as string, fleetGroupId: docking.fleetGroupId as string,
      hostShipId: docking.hostShipId as string };
  });
  if (new Set(dockedShuttles.map(docking => docking.shuttleId)).size !== dockedShuttles.length) {
    throw new ClientGuardError('Current docked shuttle hosts are duplicated.');
  }
  const knownFighterWingIds = new Set(['fighter-wing-alpha', 'fighter-wing-bravo', 'pdf-escort-fighter-wing']);
  const printedFighterWingHosts: Readonly<Record<string, string>> = {
    'fighter-wing-alpha': 'aegis', 'fighter-wing-bravo': 'aegis', 'pdf-escort-fighter-wing': 'refinery-124',
  };
  const rawFighterWings = value.dockedFighterWings ?? [];
  if (!Array.isArray(rawFighterWings) || rawFighterWings.length > knownFighterWingIds.size) {
    throw new ClientGuardError('Current fleet navigation is unavailable.');
  }
  const dockedFighterWings = rawFighterWings.map(wing => {
    if (!record(wing) || Object.keys(wing).some(key => !['wingId', 'fleetGroupId', 'hostShipId'].includes(key)) ||
        typeof wing.wingId !== 'string' || !knownFighterWingIds.has(wing.wingId) ||
        typeof wing.fleetGroupId !== 'string' || wing.fleetGroupId !== value.groupId ||
        typeof wing.hostShipId !== 'string' || !shipIds.has(wing.hostShipId) ||
        printedFighterWingHosts[wing.wingId] !== wing.hostShipId) {
      throw new ClientGuardError('Current docked fighter-wing host is malformed.');
    }
    return { wingId: wing.wingId, fleetGroupId: wing.fleetGroupId, hostShipId: wing.hostShipId };
  });
  if (new Set(dockedFighterWings.map(wing => wing.wingId)).size !== dockedFighterWings.length) {
    throw new ClientGuardError('Current docked fighter-wing hosts are duplicated.');
  }
  const transitIds = new Set<string>();
  const transits = value.transits.map(transit => {
    if (!record(transit) || Object.keys(transit).some(key => !['shuttleId', 'fleetGroupId', 'currentPosition', 'sampledAt', 'destinationShipId', 'arrivesAt'].includes(key)) ||
        typeof transit.shuttleId !== 'string' || typeof transit.fleetGroupId !== 'string' || transit.fleetGroupId !== value.groupId ||
        !point(transit.currentPosition) || transit.sampledAt !== value.sampledAt || !Number.isFinite(Date.parse(transit.sampledAt as string)) ||
        typeof transit.destinationShipId !== 'string' || !shipIds.has(transit.destinationShipId) ||
        typeof transit.arrivesAt !== 'string' || !Number.isFinite(Date.parse(transit.arrivesAt))) throw new ClientGuardError('Current shuttle transit is malformed.');
    if (!knownShuttleIds.has(transit.shuttleId) || transitIds.has(transit.shuttleId)) {
      throw new ClientGuardError('Current shuttle transit is duplicated or unknown.');
    }
    transitIds.add(transit.shuttleId as string);
    return { shuttleId: transit.shuttleId as string, fleetGroupId: transit.fleetGroupId as string,
        currentPosition: { x: transit.currentPosition.x, y: transit.currentPosition.y, z: transit.currentPosition.z },
      sampledAt: transit.sampledAt as string, destinationShipId: transit.destinationShipId as string,
      arrivesAt: transit.arrivesAt as string };
  });
  if (dockedShuttles.some(docking => transitIds.has(docking.shuttleId))) {
    throw new ClientGuardError('A shuttle cannot be docked and in transit in the same fleet sample.');
  }
  return { groupId: value.groupId, navigationRevision: value.navigationRevision as number,
    fleetPartitionRevision: value.fleetPartitionRevision as number, sampledAt: value.sampledAt, ships, transits, dockedShuttles,
    dockedFighterWings };
}

function strictGroupNotes(value: unknown): readonly FleetGroupNote[] {
  if (!Array.isArray(value) || value.length > 20 ||
      value.some(note => !record(note) || typeof note.id !== 'string' || typeof note.actorUid !== 'string' ||
        typeof note.text !== 'string' || !note.text.trim() || note.text.length > 240 || typeof note.sentAt !== 'string' ||
        !Number.isFinite(Date.parse(note.sentAt)))) throw new ClientGuardError('Fleet notes are unavailable.');
  return value.map(note => {
    const entry = note as FleetGroupNote; return { id: entry.id, actorUid: entry.actorUid, text: entry.text, sentAt: entry.sentAt };
  });
}

/** A refused read reaches the player as normalised copy, never as the server text. */
async function safeRead(pending: Promise<unknown>): Promise<unknown> {
  try { return await pending; } catch (error) { throw new CommandFailure(normalizeCommandError(error)); }
}

export function createFleetGroupActions(getContext: () => FleetGroupContext, transport: Transport,
  requestId: () => string = () => `group-${crypto.randomUUID()}`) {
  const attempts = new Map<Action, { context: FleetGroupContext; text: string | undefined; payload: Record<string, unknown> }>();
  const flights = new Map<Action, Promise<unknown>>();
  const current = () => { const value = getContext(); requireContext(value); return value; };
  const guard = (context: FleetGroupContext) => {
    const next = current(); if (!sameAudience(context, next)) throw new ClientGuardError(context.role === 'gm'
      ? 'The fleet group or facilitator console changed. Refresh the current fleet group.'
      : 'Your place in the fleet or your station changed. Refresh to continue.');
  };
  const invoke = async (action: Action, text?: string, extra?: Record<string, unknown>) => {
    const context = current();
    if (action === 'confirmFleetPartition' && (!context.gmInstanceId || !Number.isSafeInteger(context.navigationRevision) ||
        (context.navigationRevision ?? -1) < 0)) throw new ClientGuardError('Fresh facilitator navigation authority is required.');
    if (action === 'shareKnownSystemDetails' && (!Number.isSafeInteger(context.navigationRevision) ||
        (context.navigationRevision ?? -1) < 0)) throw new ClientGuardError('Fresh ship knowledge is required before sharing.');
    if (action === 'sendScoutTaxiTransfer' && (!Number.isSafeInteger(context.navigationRevision) ||
        (context.navigationRevision ?? -1) < 0 || !Number.isSafeInteger(context.fleetPartitionRevision) ||
        (context.fleetPartitionRevision ?? -1) < 0 || !Number.isSafeInteger(context.currentCycle) ||
        (context.currentCycle ?? 0) < 1)) throw new ClientGuardError('Fresh cycle, navigation, and fleet membership authority is required for taxi transfer.');
    const previous = attempts.get(action);
    if (previous && (!sameAudience(previous.context, context) || previous.text !== text)) {
      throw new UncertainActionPendingError(context.role === 'gm'
        ? 'An uncertain action is pending. Retry the exact action from the same facilitator console and fleet group.'
        : 'An uncertain action is pending. Retry the exact action from the same station and place in the fleet.', previous.text);
    }
    if (flights.has(action)) return flights.get(action)!;
    const basePayload: Record<string, unknown> = action === 'sendFleetGroupMessage'
      ? { sessionId: context.sessionId, expectedGroupId: context.groupId, text: text!, requestId: requestId() }
      : action === 'relayPdfColonelNews'
        ? { ...extra, sessionId: context.sessionId, expectedGroupId: context.groupId, requestId: requestId() }
      : action === 'shareKnownSystemDetails'
        ? { ...extra, sessionId: context.sessionId, expectedGroupId: context.groupId,
          expectedNavigationRevision: context.navigationRevision, requestId: requestId() }
        : action === 'sendScoutTaxiTransfer'
          ? { ...extra, sessionId: context.sessionId, expectedGroupId: context.groupId,
            expectedNavigationRevision: context.navigationRevision,
            expectedFleetPartitionRevision: context.fleetPartitionRevision, requestId: requestId() }
        : { sessionId: context.sessionId, instanceId: context.gmInstanceId,
          expectedNavigationRevision: context.navigationRevision, requestId: requestId() };
    const attempt = previous ?? { context, text, payload: basePayload };
    attempts.set(action, attempt);
    const flight = (async () => {
      let reply: unknown;
      try { reply = await transport(action, attempt.payload); }
      catch (error) {
        const code = record(error) && typeof error.code === 'string' ? error.code.replace(/^functions\//, '') : '';
        if (rejected.has(code)) { attempts.delete(action); throw new CommandFailure(normalizeCommandError(error)); }
        // The raw failure rides along as the cause, so a panel can tell a server's answer from a dropped link (R2-c).
        throw new ClientGuardError(UNCERTAIN_GROUP_ACTION_MESSAGE, { cause: error });
      }
      const valid = record(reply) && (reply.status === 'committed' || (action === 'sendScoutTaxiTransfer' && reply.status === 'replayed')) && (action === 'sendFleetGroupMessage'
        ? reply.groupId === context.groupId && reply.messageId === attempt.payload.requestId
        : action === 'relayPdfColonelNews'
          ? reply.groupId === context.groupId && reply.messageId === attempt.payload.requestId &&
            reply.handedToPress === attempt.payload.handToPress
        : action === 'shareKnownSystemDetails'
          ? reply.groupId === context.groupId && reply.requestId === attempt.payload.requestId &&
            reply.coordinate === attempt.payload.coordinate && Array.isArray(reply.recipientShipIds) &&
            reply.recipientShipIds.length > 0 && new Set(reply.recipientShipIds).size === reply.recipientShipIds.length &&
            reply.recipientShipIds.every(id => typeof id === 'string') &&
            Number.isSafeInteger(reply.navigationRevision) && (reply.navigationRevision as number) >= (context.navigationRevision ?? 0)
          : action === 'sendScoutTaxiTransfer'
            ? reply.requestId === attempt.payload.requestId && reply.shuttleId === attempt.payload.shuttleId &&
              reply.sourceGroupId === context.groupId && reply.targetShipId === attempt.payload.targetShipId &&
              reply.kind === (attempt.payload.payload as Record<string, unknown>)?.kind &&
              (reply.kind === 'fuel' ? reply.units === (attempt.payload.payload as Record<string, unknown>)?.units &&
                Number.isSafeInteger(reply.sourceFuelRemaining) && (reply.sourceFuelRemaining as number) >= 0
                : Array.isArray(reply.playerUids) && isDeepEqualStrings(reply.playerUids, (attempt.payload.payload as Record<string, unknown>)?.playerUids))
          : Number.isSafeInteger(reply.navigationRevision) && (reply.navigationRevision as number) >= 0 && Array.isArray(reply.groupIds) &&
            reply.groupIds.length > 0 && new Set(reply.groupIds).size === reply.groupIds.length &&
            reply.groupIds.every(id => typeof id === 'string' && /^fleet-[1-9][0-9]*$/.test(id)) &&
            (reply.retiredArrivals === undefined ||
              (Array.isArray(reply.retiredArrivals) && reply.retiredArrivals.every(isRetiredArrival))));
      if (!valid) throw new ClientGuardError(UNCONFIRMED_GROUP_ACTION_MESSAGE);
      attempts.delete(action);
      // A committed note or P.D.F. relay is sent, whatever the view did while its reply was in flight (#666, review
      // N3). Reporting it failed would keep the draft and invite a duplicate under a fresh request id.
      if (action !== 'sendFleetGroupMessage' && action !== 'relayPdfColonelNews') guard(context);
      return reply;
    })();
    flights.set(action, flight);
    try { return await flight; } finally { flights.delete(action); }
  };
    /** The relay attempt kept for an exact replay, if any (#666 edge (a)). */
  /** The relay attempt kept for an exact replay, if any (#666 edge (a)). */
  const keptRelay = (): KeptPdfNewsRelay | null => {
    const attempt = attempts.get('relayPdfColonelNews');
    if (!attempt) return null;
    const { text, handToPress, requestId } = attempt.payload;
    return typeof text === 'string' && typeof handToPress === 'boolean' && typeof requestId === 'string'
      ? { sessionId: attempt.context.sessionId, actorUid: attempt.context.actorUid, groupId: attempt.context.groupId,
        text, handToPress, requestId } : null;
  };
  /**
   * Brings back a relay attempt a reloaded page found in the tab's storage, as if this page had kept it: only that
   * text with that Press choice, from that member in that part of the fleet, may then be relayed, under its own
   * request id, and the server's receipt answers a replay of a relay it already took. A member's relay attempt binds
   * no facilitator console. An attempt already kept here wins.
   */
  const restoreRelay = (kept: KeptPdfNewsRelay) => {
    if (attempts.has('relayPdfColonelNews')) return;
    const data = { text: kept.text, handToPress: kept.handToPress };
    attempts.set('relayPdfColonelNews', {
      context: { sessionId: kept.sessionId, actorUid: kept.actorUid, groupId: kept.groupId, role: 'player',
        live: false, fresh: false, active: false },
      text: JSON.stringify(data),
      payload: { ...data, sessionId: kept.sessionId, expectedGroupId: kept.groupId, requestId: kept.requestId },
    });
  };
  const actions = {
    send: async (text: string) => {
      if (!text.trim() || text.length > 240) throw new ClientGuardError('Enter a group note of 1 to 240 characters.');
      return invoke('sendFleetGroupMessage', text.trim());
    },
    /** P.D.F. Colonel only; the server rejects any other role and any relay during a Wolf attack. */
    relayPdfNews: async (text: string, handToPress: boolean) => {
      if (!text.trim() || text.length > 240) throw new ClientGuardError('Enter a relay message of 1 to 240 characters.');
      const data = { text: text.trim(), handToPress };
      return await invoke('relayPdfColonelNews', JSON.stringify(data), data) as PdfNewsRelayReply;
    },
    confirmPartition: async () => await invoke('confirmFleetPartition') as FleetPartitionReply,
    share: async (coordinate: string, recipientShipIds: 'all' | readonly string[]) => {
      if (!/^\d{4}$/.test(coordinate) || (recipientShipIds !== 'all' &&
          (!recipientShipIds.length || new Set(recipientShipIds).size !== recipientShipIds.length ||
            recipientShipIds.some(id => typeof id !== 'string')))) {
        throw new ClientGuardError('Choose a known system and one or more ships travelling with you.');
      }
      return await invoke('shareKnownSystemDetails', JSON.stringify({ coordinate, recipientShipIds }), { coordinate, recipientShipIds }) as FleetKnownSystemShareReply;
    },
    transferTaxi: async (input: Readonly<{ shuttleId: FleetTaxiShuttleId; targetShipId: string; payload: FleetTaxiPayload }>) => {
      if ((input.shuttleId !== 'starlight' && input.shuttleId !== 'hummingbird') ||
          !/^[a-z][a-z0-9-]{0,31}$/.test(input.targetShipId) ||
          (input.payload.kind === 'fuel' ? input.payload.units !== 1 && input.payload.units !== 2
            : input.payload.kind !== 'players' || input.payload.playerUids.length < 1 || input.payload.playerUids.length > 2 ||
              new Set(input.payload.playerUids).size !== input.payload.playerUids.length ||
              input.payload.playerUids.some(id => typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)))) {
        throw new ClientGuardError('Choose one legal shuttle destination and up to two current taxi passengers or two fuel units.');
      }
      const context = current();
      const shuttleControlRevision = context.shuttleControlRevisions?.[input.shuttleId];
      if (!Number.isSafeInteger(shuttleControlRevision) || (shuttleControlRevision ?? -1) < 0) {
        throw new ClientGuardError('Current shuttle control authority is unavailable.');
      }
      const data = { shuttleId: input.shuttleId, targetShipId: input.targetShipId,
        expectedCycle: context.currentCycle, expectedControlRevision: shuttleControlRevision, payload: input.payload };
      return await invoke('sendScoutTaxiTransfer', JSON.stringify(data), data) as FleetTaxiTransferReply;
    },
    read: async (): Promise<FleetGroupNotes> => {
      const context = current();
      const reply = await safeRead(transport('readFleetGroupMessages', { sessionId: context.sessionId, expectedGroupId: context.groupId }));
      guard(context);
      if (!record(reply) || reply.groupId !== context.groupId) throw new ClientGuardError('Fleet notes are unavailable.');
      return { groupId: context.groupId, messages: strictGroupNotes(reply.messages) };
    },
    /** #620: a verified facilitator reads every current part's group notes, read-only. */
    readFacilitatorNotes: async (): Promise<readonly FacilitatorPartNotes[]> => {
      const context = current();
      if (context.role !== 'gm' || !context.gmInstanceId) {
        throw new ClientGuardError('Only the current facilitator reads every part\'s group notes.');
      }
      const reply = await safeRead(transport('readFacilitatorFleetGroupNotes',
        { sessionId: context.sessionId, instanceId: context.gmInstanceId }));
      guard(context);
      if (!record(reply) || !Array.isArray(reply.parts) || reply.parts.length > 16) {
        throw new ClientGuardError('Fleet notes are unavailable.');
      }
      const parts = reply.parts.map(part => {
        if (!record(part) || typeof part.groupId !== 'string' || !/^fleet-[1-9][0-9]*$/.test(part.groupId) ||
            !Array.isArray(part.shipIds) || part.shipIds.some(id => typeof id !== 'string')) {
          throw new ClientGuardError('Fleet notes are unavailable.');
        }
        if (part.notesUnavailable === true) {
          if (!Array.isArray(part.messages) || part.messages.length !== 0) {
            throw new ClientGuardError('Fleet notes are unavailable.');
          }
          return { groupId: part.groupId, shipIds: [...part.shipIds as string[]], messages: [], notesUnavailable: true as const };
        }
        return { groupId: part.groupId, shipIds: [...part.shipIds as string[]], messages: strictGroupNotes(part.messages) };
      });
      if (new Set(parts.map(part => part.groupId)).size !== parts.length) {
        throw new ClientGuardError('Fleet notes are unavailable.');
      }
      return parts;
    },
    readNavigation: async (viewerShipId?: string): Promise<FleetGroupNavigationProjection> => {
      const context = current();
      if ((context.role === 'gm') !== (viewerShipId !== undefined)) {
        throw new ClientGuardError(context.role === 'gm' ? 'Choose a current ship for the facilitator plot.' : 'Players cannot choose another part of the fleet.');
      }
      if (!Number.isSafeInteger(context.navigationRevision) || (context.navigationRevision ?? -1) < 0 ||
          !Number.isSafeInteger(context.fleetPartitionRevision) || (context.fleetPartitionRevision ?? -1) < 0) {
        throw new ClientGuardError('Fresh navigation and fleet membership revisions are required.');
      }
      const payload = { sessionId: context.sessionId, requestId: requestId(),
        expectedNavigationRevision: context.navigationRevision,
        expectedFleetPartitionRevision: context.fleetPartitionRevision,
        ...(viewerShipId ? { viewerShipId, instanceId: context.gmInstanceId } : { expectedGroupId: context.groupId }) };
      const reply = await safeRead(transport('readFleetGroupNavigation', payload));
      guard(context);
      const projection = strictFleetGroupNavigationProjection(reply);
      if (context.role !== 'gm' && projection.groupId !== context.groupId) {
        throw new ClientGuardError('The server returned another part of the fleet. Refresh before using the plot.');
      }
      return projection;
    },
  };
  relayAttempts.set(actions, { kept: keptRelay, restore: restoreRelay });
  return actions;
}
export function createCurrentFleetGroupActions(commandTransport: CommandTransport = callableCommandTransport) {
  return createFleetGroupActions(() => {
    const { session, me, connection, gmInstance } = useSessionStore.getState();
  const sessionFields: Record<string, unknown> = record(session) ? session : {};
    const navigationRevision = me?.role === 'gm'
      ? (Number.isSafeInteger(session?.gmNavigationRevision) ? session!.gmNavigationRevision : undefined)
      : (Number.isSafeInteger(session?.playerDiscovery?.revision) ? session!.playerDiscovery!.revision : undefined);
    const fleetPartitionRevision = Number.isSafeInteger(sessionFields.fleetPartitionRevision)
      ? sessionFields.fleetPartitionRevision as number : 0;
    const shuttleControlRevisions = record(session?.shuttleControl)
      ? Object.fromEntries(Object.entries(session!.shuttleControl).flatMap(([id, control]) =>
        record(control) && Number.isSafeInteger(control.revision) ? [[id, control.revision as number]] : []))
      : {};
    return { sessionId: session?.id ?? '', actorUid: me?.uid ?? '', groupId: me?.fleetGroupId ?? '',
      live: connection === 'live', fresh: hasFreshSessionAuthority(), active: session?.phase === 'active' && me?.sessionId === session.id,
      role: me?.role === 'gm' ? 'gm' as const : 'player' as const,
      fleetPartitionRevision, navigationRevision, shuttleControlRevisions,
      ...(typeof session?.currentTurn === 'number' ? { currentCycle: session.currentTurn } : {}),
      ...(me?.role === 'gm' && gmInstance && gmInstance.sessionId === session?.id && gmInstance.uid === me.uid
        ? { gmInstanceId: gmInstance.id } : {}) };
  }, (name, payload) => commandTransport.call(name, payload));
}

export async function readFleetGroupNavigation(viewerShipId?: string): Promise<FleetGroupNavigationProjection> {
  return createCurrentFleetGroupActions().readNavigation(viewerShipId);
}

function isDeepEqualStrings(value: unknown, expected: unknown): boolean {
  return Array.isArray(value) && Array.isArray(expected) && value.length === expected.length &&
    value.every((entry, index) => typeof entry === 'string' && entry === expected[index]);
}
