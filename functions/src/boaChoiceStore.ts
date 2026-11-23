import { HttpsError } from 'firebase-functions/v2/https';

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
    createChoice(transaction: BoaChoiceTransaction, input: CreateBoaChoiceInput): void {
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
  };
}

export type BoaChoiceStore = ReturnType<typeof createBoaChoiceStore>;
