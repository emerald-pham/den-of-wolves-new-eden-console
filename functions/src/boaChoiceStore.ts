import { HttpsError } from 'firebase-functions/v2/https';
import { parseStoredBoaReclamationChoice } from './boaMissionReclamation';
import type {
  BoaMissionReclamationClearReason, BoaMissionReclamationLapseReason,
} from './boaMissionReclamationContract';

/**
 * The Boa choice store owns the whole lifecycle of a pre-deal Boa mission
 * reclamation choice: create, read, lapse or consume at the deal, and migrate
 * with a partitioned arrival. It runs only inside the calling action's
 * transaction, with server authority; Firestore rules deny every client write
 * to these documents. It is the only module that builds the choice's storage
 * path or its facilitator-only pending flag on the session.
 *
 * The pure Boa rules (difficulty halving, stored-choice parsing) stay in
 * `boaMissionReclamation`.
 */

type Data = Record<string, unknown>;

export interface BoaChoiceStoreDatabase {
  doc(path: string): unknown;
  collection(path: string): unknown;
}

/** The subset of a Firestore transaction the store uses. */
export interface BoaChoiceTransaction {
  get(reference: unknown): Promise<unknown>;
  set(reference: unknown, value: Data): unknown;
  update(reference: unknown, value: Data): unknown;
  delete(reference: unknown): unknown;
}

/** The writes a write-only store method makes: to a transaction, or to a command-write recorder. */
export type BoaChoiceWriter = Pick<BoaChoiceTransaction, 'set' | 'update'>;

/** The mission location a choice is bound to. */
export interface BoaChoiceLocation {
  readonly id: string;
  readonly groupId: string;
  readonly chart: string;
  readonly coordinate: string;
  readonly siteCode: string;
  readonly sourceCycle: number;
}

export interface CreateBoaChoiceInput {
  readonly sessionId: string;
  readonly opportunity: BoaChoiceLocation;
  readonly actorUid: string;
  readonly taskOpportunityId: string;
  readonly controlRevision: number;
  readonly revision: number;
  readonly requestId: string;
  /** Server timestamp sentinel for this write. */
  readonly timestamp: unknown;
}

/** The pending choice for the location being dealt, as the deal sees it. */
export type BoaChoiceDealSelection =
  | Readonly<{ status: 'none' }>
  /** A stored choice that is not server-shaped: the deal fails closed. */
  | Readonly<{ status: 'malformed' }>
  | Readonly<{
    status: 'pending';
    actorUid: string; taskOpportunityId: string; controlRevision: number; revision: number;
    /** The choice is no longer selected or no longer bound to this exact location; it lapses at the deal. */
    mismatched: boolean;
  }>;

/** What the deal knows about Boa and its Recycler when it settles a pending choice. */
export interface BoaChoiceDealFacts {
  readonly boaControl: Readonly<{ holderUid: string; ownerRoleId: string; revision: number }> | undefined;
  /** The choosing player's current record, or undefined when they are no longer in the session. */
  readonly recycler: Readonly<{
    active: boolean; role: unknown; assignedRoleId: unknown; replacementStatus: unknown;
  }> | undefined;
  /** The choosing player's mission-roster role, or undefined when they are not on the roster. */
  readonly participantRoleId: string | undefined;
  /** The craft the choosing player boards for the mission, or undefined when they are not on the roster. */
  readonly participantCraftIds: readonly string[] | undefined;
  readonly carrierCraftIds: readonly string[];
}

export interface SettleBoaChoiceAtDealInput {
  readonly sessionId: string;
  readonly opportunityId: string;
  readonly missionId: string;
  readonly requestId: string;
  readonly cycle: number;
  /** Why the choice did not apply; undefined consumes it into the mission. */
  readonly lapseReason: BoaMissionReclamationLapseReason | undefined;
  readonly timestamp: unknown;
  /** Field-delete sentinel for the session's pending flag. */
  readonly deleteField: unknown;
}

/**
 * A pending mission arrival that a fleet partition re-keys to another group,
 * or retires because that group already holds the same opportunity. A
 * retirement names the unstarted arrival its site keeps (`kept`), or none
 * when that site's mission already started.
 */
export type BoaChoiceArrivalMigration =
  | Readonly<{ fromId: string; opportunity: Readonly<{ id: string; groupId: string }> }>
  | Readonly<{ fromId: string; retiredInto: string;
    kept?: Readonly<{ id: string; groupId: string; sourceCycle: number }>;
    /** The part that holds the site after the partition: only a Recycler with Boa there is told of a clearance. */
    groupId?: string }>;

/** A pick on a retired arrival, moved to the kept arrival or cleared; the Recycler's own task stays server-side. */
export interface BoaChoiceRetiredPick {
  readonly fromId: string;
  readonly keptId: string;
  readonly actorUid: string;
  readonly taskOpportunityId: string;
}

export interface BoaChoiceClearedPick extends BoaChoiceRetiredPick {
  readonly reason: BoaMissionReclamationClearReason;
  readonly groupId?: string;
  readonly chart: string;
  readonly coordinate: string;
  readonly siteCode: string;
}

/** The choices that move with a partition's arrivals, and those retired with theirs. */
export type BoaChoiceMigrationPlan =
  | Readonly<{
    status: 'ready';
    moves: readonly Readonly<{ fromId: string; toId: string; value: Data }>[];
    /** Present only when a retired arrival carried a pending choice that could not move. */
    retiredIds?: readonly string[];
    /** Picks on retired arrivals that moved to the kept arrival (#620); they are also in `moves`. */
    carried?: readonly BoaChoiceRetiredPick[];
    /** Picks on retired arrivals that were cleared, each with the line its Recycler sees (#620). */
    cleared?: readonly BoaChoiceClearedPick[];
  }>
  /** A moving arrival has a choice that is not server-shaped: the partition fails closed. */
  | Readonly<{ status: 'malformed' }>;

/** The Recycler's own record that a partition cleared their pick, and why. */
export interface BoaChoiceClearance {
  readonly opportunityId: string;
  readonly keptOpportunityId: string;
  readonly actorUid: string;
  readonly taskOpportunityId: string;
  readonly coordinate: string;
  readonly siteCode: string;
  /** The part that held the site after the partition (D7-S3). */
  readonly groupId: string;
  readonly reason: BoaMissionReclamationClearReason;
  readonly clearedCycle: number;
}

const ROLE_ID = 'capybara-recycler';

function isRecord(value: unknown): value is Data {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface Snapshot { readonly exists: boolean; readonly id: string; data(): unknown }

function isSnapshot(value: unknown): value is Snapshot {
  return isRecord(value) && typeof value.exists === 'boolean' && typeof value.data === 'function' &&
    typeof value.id === 'string';
}

function choicesPath(sessionId: string): string {
  return `sessions/${sessionId}/boaMissionReclamationChoices`;
}

function choicePath(sessionId: string, opportunityId: string): string {
  return `${choicesPath(sessionId)}/${opportunityId}`;
}

function clearancePath(sessionId: string, opportunityId: string): string {
  return `sessions/${sessionId}/boaMissionReclamationClearedChoices/${opportunityId}`;
}

const CLEAR_REASONS: readonly BoaMissionReclamationClearReason[] = ['kept-arrival-has-choice', 'site-mission-started'];

/** The session field that flags, for the facilitator only, that a location has a pending choice. */
function pendingFlagField(opportunityId: string): string {
  return `boaReclamationPending.${opportunityId}`;
}

export function createBoaChoiceStore(db: BoaChoiceStoreDatabase) {
  return {
    /** The stored choice for one mission location, or undefined when none was made. */
    async readChoice(transaction: BoaChoiceTransaction, sessionId: string, opportunityId: string): Promise<unknown> {
      const snapshot = await transaction.get(db.doc(choicePath(sessionId, opportunityId)));
      if (!isSnapshot(snapshot)) throw new HttpsError('failed-precondition', 'The current Boa choice is unavailable.');
      return snapshot.exists ? snapshot.data() : undefined;
    },

    /**
     * Every stored choice in the session, by mission location. Undefined when
     * the transaction did not return a readable collection.
     */
    async readChoices(transaction: BoaChoiceTransaction, sessionId: string): Promise<ReadonlyMap<string, unknown> | undefined> {
      const query = await transaction.get(db.collection(choicesPath(sessionId)));
      if (!isRecord(query) || !Array.isArray(query.docs)) return undefined;
      return new Map((query.docs as Snapshot[]).map((choice) => [choice.id, choice.data()]));
    },

    /** Record the Recycler's selected task and flag the location for the facilitator's deal preview. */
    createChoice(transaction: BoaChoiceWriter, input: CreateBoaChoiceInput): void {
      const { sessionId, opportunity } = input;
      transaction.set(db.doc(choicePath(sessionId, opportunity.id)), {
        type: 'boa-mission-reclamation-choice', schemaVersion: 1, status: 'selected',
        sessionId, opportunityId: opportunity.id,
        groupId: opportunity.groupId, chart: opportunity.chart,
        coordinate: opportunity.coordinate, siteCode: opportunity.siteCode,
        sourceCycle: opportunity.sourceCycle, actorUid: input.actorUid, actorRoleId: ROLE_ID,
        opportunityTaskId: input.taskOpportunityId, controlRevision: input.controlRevision,
        revision: input.revision, requestId: input.requestId,
        updatedAt: input.timestamp,
      });
      // Facilitator-only deal-preview flag: which location has a pending choice, never which task.
      transaction.update(db.doc(`sessions/${sessionId}`), {
        [pendingFlagField(opportunity.id)]: true, updatedAt: input.timestamp,
      });
    },

    /**
     * Validate the server-written pre-deal choice for the dealt location.
     * Malformed data fails closed; a sound choice that is no longer selected or
     * no longer bound to this exact location lapses at the deal instead of
     * blocking it.
     */
    selectionForDeal(
      rawChoice: unknown,
      sessionId: string,
      opportunity: BoaChoiceLocation,
      missionTaskIds: readonly string[],
    ): BoaChoiceDealSelection {
      if (rawChoice === undefined) return { status: 'none' };
      const choice = parseStoredBoaReclamationChoice(rawChoice, sessionId);
      if (!choice) return { status: 'malformed' };
      const mismatched = choice.status !== 'selected' || choice.opportunityId !== opportunity.id ||
        choice.groupId !== opportunity.groupId || choice.chart !== opportunity.chart ||
        choice.coordinate !== opportunity.coordinate || choice.siteCode !== opportunity.siteCode ||
        choice.sourceCycle !== opportunity.sourceCycle || !missionTaskIds.includes(choice.taskOpportunityId);
      return {
        status: 'pending',
        actorUid: choice.actorUid,
        taskOpportunityId: choice.taskOpportunityId,
        controlRevision: choice.controlRevision,
        revision: choice.revision,
        mismatched,
      };
    },

    /**
     * A Boa choice never blocks a location's mission (coordinator ruling,
     * 2026-11-05): when its Recycler cannot apply it at the deal, it lapses.
     * Undefined means the choice applies.
     */
    lapseReasonAtDeal(
      selection: Extract<BoaChoiceDealSelection, { status: 'pending' }>,
      facts: BoaChoiceDealFacts,
    ): BoaMissionReclamationLapseReason | undefined {
      const { boaControl, recycler } = facts;
      if (selection.mismatched) return 'location-changed';
      if (!boaControl || boaControl.holderUid !== selection.actorUid || boaControl.ownerRoleId !== ROLE_ID ||
          boaControl.revision !== selection.controlRevision) return 'boa-control-changed';
      if (!recycler || !recycler.active || recycler.role !== 'player' || recycler.assignedRoleId !== ROLE_ID ||
          recycler.replacementStatus != null) return 'recycler-unavailable';
      if (facts.participantRoleId !== ROLE_ID || !facts.participantCraftIds?.includes('boa') ||
          !facts.carrierCraftIds.includes('boa')) return 'recycler-not-on-mission';
      return undefined;
    },

    /**
     * Lapse or consume the dealt location's pending choice. Returns the session
     * fields that clear its facilitator flag; the deal merges them into its own
     * session update.
     */
    settleAtDeal(transaction: Pick<BoaChoiceTransaction, 'update'>, input: SettleBoaChoiceAtDealInput): Data {
      transaction.update(db.doc(choicePath(input.sessionId, input.opportunityId)), input.lapseReason ? {
        status: 'lapsed', missionId: input.missionId, lapseReason: input.lapseReason, lapsedCycle: input.cycle,
        lapsedByRequestId: input.requestId, lapsedAt: input.timestamp,
      } : {
        status: 'consumed', missionId: input.missionId, consumedByRequestId: input.requestId,
        consumedAt: input.timestamp,
      });
      return { [pendingFlagField(input.opportunityId)]: input.deleteField };
    },

    /**
     * Read the choices on arrivals a fleet partition moves. A pending choice is
     * keyed by its arrival, so a selected one moves with that arrival (and
     * lapses at the deal if its Recycler is not on that group's mission); a
     * settled one stays bound to its original location. A selected choice on a
     * retired duplicate arrival carries over to the arrival its site keeps,
     * rebound to that location, when that arrival is unstarted and has no
     * choice of its own (#620). Otherwise it is cleared, and its Recycler gets
     * a line saying why: the kept arrival keeps its own choice, or the site's
     * mission already started.
     */
    async readMigrations(
      transaction: BoaChoiceTransaction,
      sessionId: string,
      migrations: readonly BoaChoiceArrivalMigration[],
    ): Promise<BoaChoiceMigrationPlan> {
      const snapshots = await Promise.all(migrations.map(({ fromId }) =>
        transaction.get(db.doc(choicePath(sessionId, fromId)))));
      const keptIds = [...new Set(migrations.flatMap((migration) =>
        'retiredInto' in migration && migration.kept ? [migration.kept.id] : []))];
      const keptSnapshots = new Map(await Promise.all(keptIds.map(async (keptId) =>
        [keptId, await transaction.get(db.doc(choicePath(sessionId, keptId))) as Snapshot] as const)));
      const moves: Readonly<{ fromId: string; toId: string; value: Data }>[] = [];
      const retiring: Readonly<{ migration: Extract<BoaChoiceArrivalMigration, { retiredInto: string }>; value: Data;
        choice: NonNullable<ReturnType<typeof parseStoredBoaReclamationChoice>> }>[] = [];
      for (const [index, migration] of migrations.entries()) {
        const snapshot = snapshots[index] as Snapshot;
        if (!snapshot.exists) continue;
        const choice = parseStoredBoaReclamationChoice(snapshot.data(), sessionId);
        if (!choice) return { status: 'malformed' };
        if (choice.status !== 'selected') continue;
        if (!('opportunity' in migration)) {
          retiring.push({ migration, value: snapshot.data() as Data, choice });
          continue;
        }
        moves.push({ fromId: migration.fromId, toId: migration.opportunity.id, value: {
          ...(snapshot.data() as Data), opportunityId: migration.opportunity.id,
          groupId: migration.opportunity.groupId, migratedFromOpportunityId: migration.fromId,
        } });
      }
      // A kept arrival already has a choice when one moves to it, or one is stored there and stays.
      const vacatedIds = new Set(migrations.map(({ fromId }) => fromId));
      const takenIds = new Set([...moves.map(({ toId }) => toId),
        ...keptIds.filter((keptId) => keptSnapshots.get(keptId)?.exists && !vacatedIds.has(keptId))]);
      const retiredIds: string[] = [];
      const carried: BoaChoiceRetiredPick[] = [];
      const cleared: BoaChoiceClearedPick[] = [];
      for (const { migration, value, choice } of retiring) {
        const pick = { fromId: migration.fromId, keptId: migration.retiredInto, actorUid: choice.actorUid,
          taskOpportunityId: choice.taskOpportunityId };
        const kept = migration.kept;
        if (kept && !takenIds.has(kept.id)) {
          takenIds.add(kept.id);
          moves.push({ fromId: migration.fromId, toId: kept.id, value: {
            ...value, opportunityId: kept.id, groupId: kept.groupId, sourceCycle: kept.sourceCycle,
            migratedFromOpportunityId: migration.fromId,
          } });
          carried.push(pick);
          continue;
        }
        retiredIds.push(migration.fromId);
        cleared.push({ ...pick, reason: kept ? 'kept-arrival-has-choice' : 'site-mission-started',
          chart: choice.chart, coordinate: choice.coordinate, siteCode: choice.siteCode,
          ...(migration.groupId ? { groupId: migration.groupId } : {}) });
      }
      return {
        status: 'ready', moves,
        ...(retiredIds.length > 0 ? { retiredIds } : {}),
        ...(carried.length > 0 ? { carried } : {}),
        ...(cleared.length > 0 ? { cleared } : {}),
      };
    },

    /**
     * Move each planned choice and its facilitator flag, and remove each
     * retired one with its flag, leaving its Recycler a record of why
     * (#620). Returns the session fields that change the flags; the partition
     * merges them into its own session update.
     */
    applyMigrations(
      transaction: Pick<BoaChoiceTransaction, 'set' | 'delete'>,
      sessionId: string,
      plan: Extract<BoaChoiceMigrationPlan, { status: 'ready' }>,
      write: Readonly<{ timestamp: unknown; deleteField: unknown; requestId?: string; cycle?: number }>,
    ): Data {
      // Clear every vacated location first, so an arrival that takes another's vacated identity keeps its choice.
      const vacatedIds = [...plan.moves.map(({ fromId }) => fromId), ...plan.retiredIds ?? []];
      for (const vacatedId of vacatedIds) transaction.delete(db.doc(choicePath(sessionId, vacatedId)));
      for (const move of plan.moves) {
        transaction.set(db.doc(choicePath(sessionId, move.toId)), { ...move.value, updatedAt: write.timestamp });
      }
      for (const pick of plan.cleared ?? []) {
        transaction.set(db.doc(clearancePath(sessionId, pick.fromId)), {
          type: 'boa-mission-reclamation-cleared-choice', sessionId, opportunityId: pick.fromId,
          keptOpportunityId: pick.keptId, actorUid: pick.actorUid, opportunityTaskId: pick.taskOpportunityId,
          chart: pick.chart, coordinate: pick.coordinate, siteCode: pick.siteCode, groupId: pick.groupId ?? null,
          reason: pick.reason,
          clearedCycle: write.cycle ?? null, clearedByRequestId: write.requestId ?? null, clearedAt: write.timestamp,
        });
      }
      return Object.fromEntries([
        ...vacatedIds.map((vacatedId) => [pendingFlagField(vacatedId), write.deleteField]),
        ...plan.moves.map(({ toId }) => [pendingFlagField(toId), true]),
      ]);
    },

    /** Every well-formed record of a pick a partition cleared, for the Recycler's own line. */
    async readClearances(transaction: BoaChoiceTransaction, sessionId: string): Promise<readonly BoaChoiceClearance[] | undefined> {
      const query = await transaction.get(db.collection(`sessions/${sessionId}/boaMissionReclamationClearedChoices`));
      if (!isRecord(query) || !Array.isArray(query.docs)) return undefined;
      return (query.docs as Snapshot[]).flatMap((snapshot) => {
        const value = snapshot.exists ? snapshot.data() : undefined;
        if (!isRecord(value) || value.type !== 'boa-mission-reclamation-cleared-choice' || value.sessionId !== sessionId ||
            value.opportunityId !== snapshot.id || typeof value.keptOpportunityId !== 'string' ||
            typeof value.actorUid !== 'string' || typeof value.opportunityTaskId !== 'string' ||
            typeof value.coordinate !== 'string' || typeof value.siteCode !== 'string' ||
            typeof value.groupId !== 'string' ||
            !CLEAR_REASONS.includes(value.reason as BoaMissionReclamationClearReason) ||
            !Number.isSafeInteger(value.clearedCycle)) return [];
        return [{
          opportunityId: snapshot.id, keptOpportunityId: value.keptOpportunityId, actorUid: value.actorUid,
          taskOpportunityId: value.opportunityTaskId, coordinate: value.coordinate, siteCode: value.siteCode,
          groupId: value.groupId, reason: value.reason as BoaMissionReclamationClearReason, clearedCycle: value.clearedCycle as number,
        }];
      });
    },
  };
}

export type BoaChoiceStore = ReturnType<typeof createBoaChoiceStore>;
