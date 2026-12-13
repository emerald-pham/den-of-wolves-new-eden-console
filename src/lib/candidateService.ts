import { callableCommandTransport } from './callableCommandTransport';
import { causeOutcomeUnknown } from './commandClient';
import { ClientGuardError } from './clientGuardError';
import { captureSessionAuthority, isCurrentSessionAuthority, requireFreshSessionAuthority } from './sessionMutationAuthority';
import { useSessionStore } from '@/store/useSessionStore';

// The Deep Nebula (O) has its own long-jump panel and callables, and the
// Ancient Space Station (P) its own liberation and Reactor panel; the server
// builds candidate paths only for the Ring (#620 release 1).
export type CandidateCode = 'N';
export type CandidateEdition = 'home' | 'deluxe';
export type CandidateActionName = 'contribute-materials' | 'contribute-research' | 'commit-engineering-shuttle' |
  'ring-passage' | 'sabotage-ring';
export interface CandidateAttempt {
  sessionId: string; requestId: string; expectedRevision: number; expectedGroupId: string;
  code: CandidateCode; coordinate: string; action: CandidateActionName; instanceId?: string;
  shipId?: string; amount?: number; trackIds?: string[]; shuttleId?: string;
}
export interface CandidateResult {
  type: 'candidate-action-result'; status: 'committed' | 'replayed'; sessionId: string;
  requestId: string; revision: number; code: CandidateCode; action: CandidateActionName; summary: string;
  outcome?: 'crossed' | 'reached' | 'lost'; fuelSpent?: number; remainingFuel?: number;
}
export interface CandidateEditionResult {
  type: 'candidate-edition-result'; status: 'committed' | 'replayed'; sessionId: string;
  requestId: string; revision: number; edition: CandidateEdition; summary: string;
}
export interface CandidatePathView {
  code: CandidateCode; coordinate: string; title: string; blockers: string[]; nextActor: string;
  materials: number; materialsRequired: number; researchCount: number; researchRequired: number;
  shuttleCommitted: boolean; repaired: boolean; sabotaged: boolean; completed: boolean; canSabotage: boolean;
  researchChoices: { id: string; name: string }[]; engineeringShuttles: { id: string; available: boolean }[];
  ships: { shipId: string; result: string; summary?: string; fuelCost: number; fuelSpent?: number;
    canAct: boolean; blocker: string }[];
}
export interface CandidateWorkspace {
  type: 'candidate-workspace'; sessionId: string; groupId: string; cycle: number; revision: number;
  edition: CandidateEdition; editionLocked: boolean; paths: CandidatePathView[];
  privateCalculations?: { requestId: string; code: CandidateCode; calculation: Record<string, unknown>; result: string }[];
}
/** A workspace read that a newer accepted session snapshot overtook: safe to read again. */
export class CandidateReadMovedError extends ClientGuardError {
  constructor() {
    super('Candidate session authority changed. Refresh the live report.');
    this.name = 'CandidateReadMovedError';
  }
}
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
function context(expectedGroupId: string) {
  const { session, me, gmInstance } = useSessionStore.getState();
  if (!session || !me || me.sessionId !== session.id || (me.role !== 'player' && me.role !== 'gm')) {
    throw new ClientGuardError('Join the session to use candidate operations.');
  }
  if (me.role === 'player' && me.fleetGroupId !== expectedGroupId) throw new ClientGuardError('Candidate authority changed. Return to Roles and reselect.');
  if (me.role === 'gm' && (!gmInstance || gmInstance.uid !== me.uid || gmInstance.sessionId !== session.id)) {
    throw new ClientGuardError('A current GM connection is required.');
  }
  return { sessionId: session.id, uid: me.uid, role: me.role, fleetGroupId: me.fleetGroupId,
    assignedRoleId: me.assignedRoleId, activeConsoleRoleId: me.activeConsoleRoleId,
    ...(me.role === 'gm' ? { instanceId: gmInstance!.id, instanceClaimedAt: gmInstance!.claimedAt } : {}) };
}
function requireCurrentContext(original: ReturnType<typeof context>, expectedGroupId: string, bindConsole = true): void {
  requireFreshSessionAuthority('Reconnect until live candidate authority returns.');
  let current: ReturnType<typeof context>;
  try { current = context(expectedGroupId); }
  catch { throw new ClientGuardError('Candidate audience or authority changed. Return to Roles and reselect.'); }
  if (current.sessionId !== original.sessionId || current.uid !== original.uid || current.role !== original.role ||
      current.fleetGroupId !== original.fleetGroupId ||
      (bindConsole && (current.assignedRoleId !== original.assignedRoleId || current.activeConsoleRoleId !== original.activeConsoleRoleId)) ||
      current.instanceId !== original.instanceId ||
      current.instanceClaimedAt !== original.instanceClaimedAt) {
    throw new ClientGuardError('Candidate audience or authority changed before the reply returned.');
  }
}
function pendingKey(sessionId: string, uid: string) { return `dow:candidate-request:${sessionId}:${uid}`; }
function attemptIdentity(value: CandidateAttempt): string {
  return JSON.stringify({ sessionId: value.sessionId, requestId: value.requestId, expectedRevision: value.expectedRevision,
    expectedGroupId: value.expectedGroupId, code: value.code, coordinate: value.coordinate, action: value.action,
    instanceId: value.instanceId ?? null, shipId: value.shipId ?? null, amount: value.amount ?? null,
    trackIds: value.trackIds ?? [], shuttleId: value.shuttleId ?? null });
}
function savedCandidateAttempt(c: { sessionId: string; uid: string }): CandidateAttempt | undefined {
  try {
    const text = localStorage.getItem(pendingKey(c.sessionId, c.uid));
    const value: unknown = text ? JSON.parse(text) : undefined;
    if (record(value) && value.sessionId === c.sessionId && typeof value.expectedGroupId === 'string' &&
        typeof value.requestId === 'string' && typeof value.action === 'string') return value as unknown as CandidateAttempt;
  } catch { /* Unreadable local recovery never creates an action. */ }
  return undefined;
}
export function recoverCandidateAttempt(expectedGroupId: string): CandidateAttempt | undefined {
  const c = context(expectedGroupId); const saved = savedCandidateAttempt(c);
  return saved?.expectedGroupId === expectedGroupId &&
    (saved.instanceId === undefined || saved.instanceId === c.instanceId) ? saved : undefined;
}
/**
 * Whether the live session no longer has the fleet group a saved request was
 * made in (merged away), so no group can recover it (#618 item 3). Without a
 * group map the group is treated as still present.
 */
function savedGroupGone(saved: CandidateAttempt): boolean {
  const groups = useSessionStore.getState().session?.shipFleetGroupIds;
  if (!record(groups) || Object.keys(groups).length === 0) return false;
  return !Object.values(groups).includes(saved.expectedGroupId);
}
export function createCandidateAttempt(choice: Omit<CandidateAttempt, 'sessionId' | 'requestId' | 'instanceId'>): CandidateAttempt {
  requireFreshSessionAuthority('Reconnect before choosing a candidate action.');
  const c = context(choice.expectedGroupId);
  const saved = savedCandidateAttempt(c);
  // The same GM slot can switch back to the saved request's fleet group and recover it (srvfix3 finding 6),
  // unless that group was merged away.
  if (recoverCandidateAttempt(choice.expectedGroupId) ||
      (saved && c.role === 'gm' && saved.instanceId === c.instanceId && !savedGroupGone(saved))) {
    throw new ClientGuardError('Recover the original candidate request in its fleet group before making a new choice.');
  }
  // A player's request saved for another fleet group, one from another GM slot, or one whose group was merged
  // away can never be recovered here (follow-up review 5). Its outcome stays on the server: another group's
  // request is refused by group, and within its own group the stale revision check (per part since #669)
  // refuses anything it already changed.
  if (saved) { try { localStorage.removeItem(pendingKey(c.sessionId, c.uid)); } catch { /* Nothing to release. */ } }
  return { ...choice, sessionId: c.sessionId, requestId: crypto.randomUUID(), ...(c.instanceId ? { instanceId: c.instanceId } : {}) };
}
const counter = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const code = (value: unknown): value is CandidateCode => value === 'N';
const edition = (value: unknown): value is CandidateEdition => value === 'home' || value === 'deluxe';
const texts = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
function fields(value: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter(key => value[key] !== undefined).map(key => [key, value[key]]));
}
function operationalPath(value: unknown, gm: boolean): CandidatePathView | undefined {
  const textFields = ['coordinate', 'title', 'nextActor'];
  // Station wire fields are neither required nor kept: 0.6.2 stops sending them (#589 release 2), and a
  // server rolled back to 0.6.1 or earlier sends them again.
  const counters = ['materials', 'materialsRequired', 'researchCount', 'researchRequired'];
  const booleans = ['shuttleCommitted', 'repaired', 'sabotaged', 'completed', 'canSabotage'];
  if (!record(value) || !code(value.code) || textFields.some(key => typeof value[key] !== 'string') ||
      counters.some(key => !counter(value[key])) || booleans.some(key => typeof value[key] !== 'boolean') ||
      !texts(value.blockers) || !Array.isArray(value.researchChoices) ||
      !Array.isArray(value.engineeringShuttles) || !Array.isArray(value.ships)) return undefined;
  const researchChoices = value.researchChoices.map(choice => record(choice) &&
    typeof choice.id === 'string' && typeof choice.name === 'string' ? { id: choice.id, name: choice.name } : undefined);
  const engineeringShuttles = value.engineeringShuttles.map(craft => record(craft) &&
    typeof craft.id === 'string' && typeof craft.available === 'boolean' ? { id: craft.id, available: craft.available } : undefined);
  const ships = value.ships.map(ship => {
    if (!record(ship) || ['shipId', 'result', 'blocker'].some(key => typeof ship[key] !== 'string') ||
        !counter(ship.fuelCost) || typeof ship.canAct !== 'boolean' ||
        (ship.summary !== undefined && typeof ship.summary !== 'string') ||
        (ship.fuelSpent !== undefined && !counter(ship.fuelSpent))) return undefined;
    return fields(ship, ['shipId', 'result', 'blocker', 'fuelCost', 'canAct', 'summary', 'fuelSpent']);
  });
  if (researchChoices.some(choice => !choice) || engineeringShuttles.some(craft => !craft) || ships.some(ship => !ship)) return undefined;
  return { ...fields(value, ['code', ...textFields, ...counters, ...booleans]),
    blockers: [...value.blockers], researchChoices, engineeringShuttles, ships,
    canSabotage: gm && value.canSabotage } as CandidatePathView;
}
function workspaceProjection(value: unknown, c: ReturnType<typeof context>, expectedGroupId: string): CandidateWorkspace {
  const invalid = () => new ClientGuardError('The candidate operation report could not be verified. Refresh the live session.');
  if (!record(value) || value.type !== 'candidate-workspace' || value.sessionId !== c.sessionId ||
      value.groupId !== expectedGroupId || !counter(value.cycle) || !counter(value.revision) ||
      !edition(value.edition) || typeof value.editionLocked !== 'boolean' || !Array.isArray(value.paths)) throw invalid();
  const paths = value.paths.map(path => operationalPath(path, c.role === 'gm'));
  if (paths.some(path => !path)) throw invalid();
  const projected: CandidateWorkspace = { type: 'candidate-workspace', sessionId: c.sessionId, groupId: expectedGroupId,
    cycle: value.cycle, revision: value.revision, edition: value.edition, editionLocked: value.editionLocked,
    paths: paths as CandidatePathView[] };
  if (c.role === 'gm' && value.privateCalculations !== undefined) {
    if (!Array.isArray(value.privateCalculations)) throw invalid();
    // The server sends every audit of the group. A Deep Nebula (O) or Station (P) audit (no released build
    // wrote one; only development or hand-edited data can hold one) belongs to no candidate path shown here, so it is left out rather than
    // failing the whole facilitator workspace (#589, risk review 589-669 N6).
    projected.privateCalculations = value.privateCalculations.filter(audit =>
      !(record(audit) && (audit.code === 'O' || audit.code === 'P'))).map(audit => {
      if (!record(audit) || typeof audit.requestId !== 'string' || !code(audit.code) ||
          typeof audit.result !== 'string' || !record(audit.calculation)) throw invalid();
      return { requestId: audit.requestId, code: audit.code, result: audit.result,
        calculation: structuredClone(audit.calculation) };
    });
  }
  return projected;
}
export async function readCandidateWorkspace(expectedGroupId: string): Promise<CandidateWorkspace> {
  requireFreshSessionAuthority('Reconnect to receive the current candidate operations.');
  const c = context(expectedGroupId);
  const authority = captureSessionAuthority(c.sessionId, c.uid);
  const payload = { sessionId: c.sessionId, expectedGroupId, ...(c.instanceId ? { instanceId: c.instanceId } : {}) };
  const reply = await callableCommandTransport.call('readCandidateWorkspace', payload);
  requireCurrentContext(c, expectedGroupId);
  if (!isCurrentSessionAuthority(authority)) throw new CandidateReadMovedError();
  return workspaceProjection(reply, c, expectedGroupId);
}
export async function selectCandidateEdition(expectedGroupId: string, requestedEdition: CandidateEdition,
  expectedRevision: number): Promise<CandidateEditionResult> {
  requireFreshSessionAuthority('Reconnect before selecting an N/O rules edition.');
  const c = context(expectedGroupId);
  if (c.role !== 'gm' || !c.instanceId) throw new ClientGuardError('Only the current GM can select the N/O rules edition.');
  if (!edition(requestedEdition) || !counter(expectedRevision) || expectedRevision >= Number.MAX_SAFE_INTEGER) {
    throw new ClientGuardError('Refresh the current N/O rules edition before choosing.');
  }
  const authority = captureSessionAuthority(c.sessionId, c.uid);
  const payload = { sessionId: c.sessionId, requestId: crypto.randomUUID(), expectedRevision,
    expectedGroupId, instanceId: c.instanceId, edition: requestedEdition };
  const reply = await callableCommandTransport.call('selectCandidateEdition', payload);
  requireCurrentContext(c, expectedGroupId);
  if (!isCurrentSessionAuthority(authority)) throw new ClientGuardError('Candidate session authority changed. Refresh the live report.');
  const fields = ['type', 'status', 'sessionId', 'requestId', 'revision', 'edition', 'summary'];
  if (!record(reply) || Object.keys(reply).some(field => !fields.includes(field)) ||
      reply.type !== 'candidate-edition-result' || !['committed', 'replayed'].includes(String(reply.status)) ||
      reply.sessionId !== c.sessionId || reply.requestId !== payload.requestId || !counter(reply.revision) ||
      reply.edition !== requestedEdition || typeof reply.summary !== 'string') {
    throw new ClientGuardError('The N/O rules edition result could not be verified. Refresh the live report.');
  }
  return reply as unknown as CandidateEditionResult;
}
export async function executeCandidateAttempt(attempt: CandidateAttempt): Promise<CandidateResult> {
  requireFreshSessionAuthority('Reconnect to retry the original candidate request.');
  const c = context(attempt.expectedGroupId);
  if (c.sessionId !== attempt.sessionId || (attempt.instanceId && attempt.instanceId !== c.instanceId)) {
    throw new ClientGuardError('This candidate request belongs to its original session and connection.');
  }
  const key = pendingKey(c.sessionId, c.uid);
  const saved = savedCandidateAttempt(c);
  if (saved && attemptIdentity(saved) !== attemptIdentity(attempt)) throw new ClientGuardError('The original candidate request has different choices. Recover it before making another choice.');
  // The browser may refuse storage (private mode, quota); the panel still holds
  // the attempt in memory, so the choice is sent without a reload copy.
  try { localStorage.setItem(key, JSON.stringify(attempt)); } catch { /* No reload recovery for this attempt. */ }
  let reply: unknown;
  try { reply = await callableCommandTransport.call('executeCandidateAction', { ...attempt }); }
  catch (cause) {
    // A definitive refusal committed nothing and its request can never succeed
    // (a stale revision stores no receipt), so it must not lock out new choices.
    if (!causeOutcomeUnknown(cause)) { try { localStorage.removeItem(key); } catch { /* Nothing to release. */ } }
    throw cause;
  }
  const fields = ['type', 'status', 'sessionId', 'requestId', 'revision', 'code', 'action', 'summary', 'outcome', 'fuelSpent', 'remainingFuel'];
  if (!record(reply) || Object.keys(reply).some(field => !fields.includes(field)) ||
      reply.type !== 'candidate-action-result' || !['committed', 'replayed'].includes(String(reply.status)) ||
      reply.sessionId !== attempt.sessionId || reply.code !== attempt.code || reply.action !== attempt.action ||
      (reply.status === 'committed' && reply.requestId !== attempt.requestId) ||
      typeof reply.requestId !== 'string' || !Number.isSafeInteger(reply.revision) || typeof reply.summary !== 'string') {
    throw new ClientGuardError('The original candidate result needs recovery. Retry this same request.');
  }
  // A committed vessel disposition may release its console while this original
  // receipt is in flight. Actor, role, group and GM claim remain mandatory.
  requireCurrentContext(c, attempt.expectedGroupId, false);
  localStorage.removeItem(key);
  return reply as unknown as CandidateResult;
}
