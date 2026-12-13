import { ENDEAVOUR_RESEARCH_TRACKS, endeavourResearchTrack,
  type EndeavourResearchTrackId } from './endeavourResearch';

/**
 * A candidate site code as stored. The candidate path builds only Ring (N)
 * sites now (#589 release 2), but a live session may still hold Deep Nebula (O)
 * or Station (P) sites written by earlier builds, and must keep loading them.
 */
export type CandidateCode = 'N' | 'O' | 'P';
export type CandidateEdition = 'home' | 'deluxe';
/**
 * A stored candidate reply's action. `nebula-jump` is only ever stored: a
 * Deep Nebula (O) site could hold one. No released build wrote one; only development
 * or hand-edited data can (#589 F2, risk review 589 N1).
 */
export type CandidateActionName = CandidateCommandName | 'nebula-jump';
/** The actions the candidate path takes: Ring (N) work only (#589 F2). */
export type CandidateCommandName = 'contribute-materials' | 'contribute-research' |
  'commit-engineering-shuttle' | 'ring-passage' | 'sabotage-ring';
export interface CandidateAction {
  sessionId: string; requestId: string; expectedRevision: number; expectedGroupId: string;
  code: 'N'; coordinate: string; action: CandidateCommandName; instanceId?: string;
  shipId?: string; amount?: number; trackIds?: string[]; shuttleId?: string;
}
export interface CandidateShipAuthority {
  fuel: number; materials: number; destroyed: boolean;
  jumpCharged: boolean; jumpDamaged: boolean; longJumpCost: number;
  atCandidate: boolean; jumpedThisCycle: boolean; coordinate?: string;
  /** The ship's committed candidate result, when it has one (#585). */
  settledOutcome?: string;
}
export interface CandidateAuthority {
  sessionId: string; cycle: number; phase: string; coordination: boolean; now: string;
  groupId: string; vesselIds: string[];
  /** Group ships that already left play with a well-formed closure (reached New Eden, lost, Reactor given). */
  closedShipIds?: readonly string[];
  actor: { uid: string; gm: boolean; shipIds: string[]; research: boolean; shuttleIds: string[] };
  discovered: { code: CandidateCode; coordinate: string }[];
  ships: Record<string, CandidateShipAuthority>; research: Record<string, number>;
  engineeringShuttles: { id: string; available: boolean }[];
}
export interface CandidateActionReply {
  type: 'candidate-action-result'; status: 'committed' | 'replayed'; sessionId: string;
  requestId: string; revision: number; code: CandidateCode; action: CandidateActionName;
  summary: string; outcome?: 'crossed' | 'reached' | 'lost' | 'activated';
  fuelSpent?: number; remainingFuel?: number;
}
export interface CandidateGroupOutcome {
  type: 'candidate-group-outcome'; result: 'success' | 'failure'; candidateCode: CandidateCode;
  groupId: string; cycle: number; occurredAt: string; sourceId: string;
  successfulShipIds: string[]; leftBehindShipIds: string[];
}
export interface CandidateSiteState {
  code: CandidateCode; coordinate: string; groupId: string;
  materials: number; researchIds: string[]; shuttleId?: string; repairedAt?: string;
  ships: Record<string, CandidateActionReply>; reactors: Record<string, number>;
  liberatedSourceId?: string; activatedAt?: string; sabotagedAt?: string;
  completed?: CandidateGroupOutcome;
}
/**
 * #669, risk review 669 S1: the one switch for writing per-part candidate
 * revisions, and a two-phase rollout.
 *
 * 0.5.95 shipped it OFF. Every 0.5.95 callable reads and checks a
 * `partRevisions` record if one exists, but writes none, so 0.5.95 behaved
 * exactly as the base, and a mix of 0.5.94 and 0.5.95 instances in a deploy
 * or rollback window computed the same number from the same state.
 *
 * #669 phase 2 turned it ON in 0.5.96, deployed only after 0.5.95 was live
 * everywhere, never in the same deploy. A mix of that release and 0.5.95
 * computes every number from the stored record the same way. When 0.5.96
 * shipped, that made 0.5.95 its rollback floor: a build before 0.5.95 checks
 * the session-wide revision directly and would disagree with the per-part
 * reads, stalling a split fleet's Ring work in the window (S1). Every later
 * floor is at or past 0.5.95, so this no longer limits a rollback; each
 * release names its own floor (#589 F3).
 *
 * Tests set it explicitly only through `createCandidateCallables`' `partRevisionWrites`.
 */
export const CANDIDATE_PART_REVISION_WRITES = true;

/**
 * #669: each part of a split fleet keeps its own candidate revision, so a
 * member reads, and is checked against, a number only its own part's candidate
 * work moves. The session-wide `revision` still advances on every commit, so a
 * build that does not write this record reads the session-wide revision.
 */
export interface CandidatePartRevisions {
  /**
   * The session-wide revision this record was written at. Any other value
   * means a build that does not write part revisions committed since, so every
   * part reads the session-wide revision until the next writing commit
   * restarts the record.
   */
  asOfRevision: number;
  /** The revision of a part with no entry: the session-wide revision when the record began. */
  base: number;
  parts: Record<string, number>;
}
export interface CandidateState {
  revision: number; sites: Record<string, CandidateSiteState>; edition?: CandidateEdition;
  partRevisions?: CandidatePartRevisions;
}
export interface CandidateResolution {
  state: CandidateState; reply: CandidateActionReply;
  shipPatches: Record<string, { fuel?: number; materials?: number; destroyed?: true; survivors?: 0 }>;
  calculation: Record<string, unknown>; groupOutcome?: CandidateGroupOutcome;
}
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
export const isCandidateEdition = (value: unknown): value is CandidateEdition => value === 'home' || value === 'deluxe';
const counter = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const fail = (message: string): never => { throw new Error(message); };
/** The type proves every Ring action is planned; at run time an unknown one is refused. */
const unknownCandidateAction = (action: never): never => { void action; return fail('Choose a known candidate action.'); };
const ACTION_FIELDS: Record<CandidateCommandName, string[]> = {
  'contribute-materials': ['shipId', 'amount'], 'contribute-research': ['trackIds'],
  'commit-engineering-shuttle': ['shuttleId'], 'ring-passage': ['shipId'],
  'sabotage-ring': [],
};
const REPLY_FIELDS = ['type', 'status', 'sessionId', 'requestId', 'revision', 'code', 'action',
  'summary', 'outcome', 'fuelSpent', 'remainingFuel'];

/** No client-owned randomness, derived counts, outcome or private chart is accepted. */
export function parseCandidateAction(raw: unknown): CandidateAction {
  // The one explicit Deep Nebula (O) refusal: the Nebula has its own long-jump
  // path (attemptNebulaJump), so the candidate path pairs no action with O (#589 F2).
  if (isRecord(raw) && raw.action === 'nebula-jump') return fail('The Deep Nebula uses its own long-jump path.');
  if (!isRecord(raw) || typeof raw.action !== 'string' || !Object.hasOwn(ACTION_FIELDS, raw.action)) {
    return fail('Choose a known candidate action.');
  }
  const action = raw.action as CandidateCommandName;
  const fields = ['sessionId', 'requestId', 'expectedRevision', 'expectedGroupId', 'code', 'coordinate',
    'action', ...ACTION_FIELDS[action], ...(raw.instanceId === undefined ? [] : ['instanceId'])];
  if (Object.keys(raw).length !== fields.length || Object.keys(raw).some(key => !fields.includes(key)) ||
      fields.some(key => !Object.hasOwn(raw, key)) || !id(raw.sessionId) || !id(raw.requestId) ||
      !counter(raw.expectedRevision) || raw.expectedRevision >= Number.MAX_SAFE_INTEGER ||
      typeof raw.expectedGroupId !== 'string' || !/^fleet-[1-9]\d*$/.test(raw.expectedGroupId) ||
      typeof raw.coordinate !== 'string' || !/^\d{4}$/.test(raw.coordinate) ||
      (raw.instanceId !== undefined && !id(raw.instanceId)) ||
      raw.code !== 'N' ||
      ('shipId' in raw && !id(raw.shipId)) || ('shuttleId' in raw && !id(raw.shuttleId)) ||
      ('amount' in raw && (!counter(raw.amount) || raw.amount < 1 || raw.amount > 15)) ||
      ('trackIds' in raw && (!Array.isArray(raw.trackIds) || raw.trackIds.length < 1 || raw.trackIds.length > 5 ||
        raw.trackIds.some(track => typeof track !== 'string' || !Object.hasOwn(ENDEAVOUR_RESEARCH_TRACKS, track)) ||
        new Set(raw.trackIds).size !== raw.trackIds.length))) return fail('Invalid candidate choices; research must be distinct.');
  return { ...raw } as unknown as CandidateAction;
}

/**
 * A stored site as `parseCandidateState` accepts it: `reactors` may be absent
 * (#589 F4 stage 1), and `readSite` reads its absence as an empty record.
 */
type StoredCandidateSite = Omit<CandidateSiteState, 'reactors'> & { reactors?: Record<string, number> };
/** One stored site as `parseCandidateState` accepts it. */
function isCandidateSiteRecord(key: string, value: unknown, materialRequirement: number): value is StoredCandidateSite {
  return !(!isRecord(value) || typeof value.coordinate !== 'string' || !/^\d{4}$/.test(value.coordinate) ||
        (key !== value.coordinate && key !== `${value.groupId}:${value.coordinate}`) ||
        !['N', 'O', 'P'].includes(String(value.code)) || !/^fleet-[1-9]\d*$/.test(String(value.groupId)) ||
        !counter(value.materials) || value.materials > materialRequirement || !Array.isArray(value.researchIds) ||
        value.researchIds.length > 5 || new Set(value.researchIds).size !== value.researchIds.length ||
        value.researchIds.some(track => typeof track !== 'string' || !Object.hasOwn(ENDEAVOUR_RESEARCH_TRACKS, track)) ||
        !isRecord(value.ships) || (value.reactors !== undefined && !isRecord(value.reactors)) ||
        (isRecord(value.reactors) && Object.values(value.reactors).some(capacity => !counter(capacity) || capacity < 1 || capacity > 10)) ||
        Object.values(value.ships).some(reply => !isRecord(reply) || reply.type !== 'candidate-action-result' ||
          Object.keys(reply).some(field => !REPLY_FIELDS.includes(field)) || !id(reply.sessionId) ||
          reply.code !== value.code || reply.action !== (value.code === 'N' ? 'ring-passage' : 'nebula-jump') ||
          typeof reply.summary !== 'string' || reply.summary.length > 1000 ||
          (reply.fuelSpent !== undefined && !counter(reply.fuelSpent)) ||
          (reply.remainingFuel !== undefined && !counter(reply.remainingFuel)) ||
          reply.status !== 'committed' || !counter(reply.revision) || !id(reply.requestId) ||
          !['crossed', 'reached', 'lost'].includes(String(reply.outcome))));
}

/**
 * #589 F4 stage 1: a stored site without `reactors` reads as an empty record.
 * Only a Station (P) site ever held Reactors. Every writer still writes the
 * record (`siteFor`'s new site, and each whole-state write of a site read
 * here), because 0.6.4's rollback floor, 0.6.3, refuses a site without it.
 * Stage 2 (0.6.5, whose floor is 0.6.4 and reads its absence) may stop writing it.
 */
function readSite(value: StoredCandidateSite): CandidateSiteState {
  const site = structuredClone(value);
  return { ...site, reactors: site.reactors ?? {} };
}

/**
 * #668: one stored site, checked exactly as `parseCandidateState` checks each
 * site, or undefined when it is malformed. The member cursor reads its own
 * part's sites with this, so another part's records are never parsed for it.
 */
export function parseCandidateSite(key: string, value: unknown, edition: CandidateEdition): CandidateSiteState | undefined {
  return isCandidateSiteRecord(key, value, edition === 'deluxe' ? 15 : 10) ? readSite(value) : undefined;
}

function isPartRevisions(value: unknown): value is CandidatePartRevisions {
  return isRecord(value) && Object.keys(value).length === 3 && counter(value.asOfRevision) && counter(value.base) &&
    isRecord(value.parts) && Object.entries(value.parts).every(([groupId, revision]) =>
      /^fleet-[1-9]\d*$/.test(groupId) && counter(revision));
}

export function parseCandidateState(raw: unknown): CandidateState {
  if (raw === undefined) return { revision: 0, edition: 'home', sites: {} };
  if (!isRecord(raw) || !counter(raw.revision) || !isRecord(raw.sites) ||
      (raw.edition !== undefined && !isCandidateEdition(raw.edition)) ||
      (raw.partRevisions !== undefined && !isPartRevisions(raw.partRevisions))) return fail('Candidate authority is malformed.');
  const edition = isCandidateEdition(raw.edition) ? raw.edition : 'home';
  const materialRequirement = edition === 'deluxe' ? 15 : 10;
  const sites: Record<string, CandidateSiteState> = {};
  for (const [key, value] of Object.entries(raw.sites)) {
    if (!isCandidateSiteRecord(key, value, materialRequirement)) return fail('Candidate site authority is malformed.');
    sites[key] = readSite(value);
  }
  return { ...structuredClone(raw), edition, sites } as unknown as CandidateState;
}

/**
 * #669: the candidate revision of one part of the fleet. With no current
 * record (none written yet, or a build that does not write one committed
 * since), every part reads the session-wide revision. With one, a part reads a
 * number only its own commits move; a part with no entry (one that has not
 * committed since the record began, such as a new part after a split or merge)
 * reads `base`, which can be below the session-wide revision. An edition
 * change leaves the record behind, so every part then reads the session-wide
 * revision. It never moves backwards.
 */
export function candidatePartRevision(state: CandidateState, groupId: string): number {
  const record = state.partRevisions;
  if (!record || record.asOfRevision !== state.revision) return state.revision;
  return record.parts[groupId] ?? record.base;
}

/**
 * #669: one part's commit advances the session-wide revision. With per-part
 * writes on it also advances that part's own revision and no other part's;
 * with them off (as 0.5.95 shipped) it does exactly what the base does, and a record left
 * by a writing build stays behind, so every part reads the session-wide revision.
 */
export function advanceCandidatePartRevision(state: CandidateState, groupId: string,
  partRevisionWrites = CANDIDATE_PART_REVISION_WRITES): CandidateState {
  if (!partRevisionWrites) return { ...state, revision: state.revision + 1 };
  const record = state.partRevisions;
  const current = record?.asOfRevision === state.revision ? record : undefined;
  const revision = state.revision + 1;
  return { ...state, revision, partRevisions: { asOfRevision: revision, base: current?.base ?? state.revision,
    parts: { ...current?.parts, [groupId]: candidatePartRevision(state, groupId) + 1 } } };
}

function siteFor(a: CandidateAuthority, state: CandidateState, code: CandidateCode, coordinate: string): CandidateSiteState {
  const scoped = state.sites[`${a.groupId}:${coordinate}`];
  const legacy = state.sites[coordinate];
  const existing = scoped ?? (legacy?.groupId === a.groupId ? legacy : undefined);
  if (existing && existing.code !== code) return fail('This candidate authority changed.');
  // A new site still carries `reactors: {}`: the 0.6.3 rollback floor refuses a site without it (#589 F4).
  return existing ?? { code, coordinate, groupId: a.groupId, materials: 0, researchIds: [], ships: {}, reactors: {} };
}
function ownShip(a: CandidateAuthority, command: CandidateAction): CandidateShipAuthority {
  const shipId = command.shipId!;
  const ship = a.ships[shipId];
  if (!a.vesselIds.includes(shipId) || (!a.actor.gm && !a.actor.shipIds.includes(shipId))) return fail('Current ship authority is required.');
  if (ship?.settledOutcome === 'crossed') return fail('This ship has already crossed the Ring. Its original result is retained.');
  if (!ship || ship.destroyed) return fail('A lost or destroyed ship cannot contribute or act.');
  if (!ship.atCandidate) return fail('The ship must be at this discovered candidate.');
  return ship;
}
function outcomeFor(a: CandidateAuthority, site: CandidateSiteState, command: CandidateAction,
  successful: string[], leftBehind: string[], result: 'success' | 'failure' = 'success'): CandidateGroupOutcome {
  return { type: 'candidate-group-outcome', result, candidateCode: site.code, groupId: a.groupId,
    cycle: a.cycle, occurredAt: a.now, sourceId: command.requestId,
    successfulShipIds: successful, leftBehindShipIds: leftBehind };
}

/**
 * Pure server planner for the Ring (N). `parseCandidateAction` admits Ring
 * actions only; the Deep Nebula (O) has its own long-jump path (`attemptNebulaJump`).
 */
export function resolveCandidateAction(a: CandidateAuthority, original: CandidateState,
  command: CandidateAction, partRevisionWrites = CANDIDATE_PART_REVISION_WRITES): CandidateResolution {
  if (command.sessionId !== a.sessionId || command.expectedGroupId !== a.groupId) return fail('Current fleet group authority changed.');
  // The parser already pairs Ring actions with N only; the planner refuses any other code itself, so a
  // forged or later-loosened command never writes Ring work at a Deep Nebula or Station (risk review 589 S1).
  if ((command.code as string) !== 'N') return fail('The candidate path plans Ring (N) work only.');
  if (!a.discovered.some(site => site.code === command.code && site.coordinate === command.coordinate)) return fail('An entitled candidate discovery is required.');
  const priorSite = siteFor(a, original, command.code, command.coordinate);
  const priorShip = command.shipId && priorSite.ships[command.shipId];
  if (priorShip && command.action === 'ring-passage') {
    if (!a.actor.gm && !a.actor.shipIds.includes(command.shipId!)) return fail('Original ship authority is required to recover this result.');
    // After the ending only an earlier request's stored receipt replays; a fresh request id is refused (server review 5).
    if (a.phase !== 'active') return fail('Gameplay is complete. Original results remain available.');
    return { state: original, reply: { ...priorShip, status: 'replayed' }, shipPatches: {}, calculation: {} };
  }
  if (a.phase !== 'active' || !a.coordination) return fail('New candidate actions require an active Coordination Phase.');
  if (priorSite.completed) return fail('This candidate outcome is already committed.');
  if (candidatePartRevision(original, a.groupId) !== command.expectedRevision) return fail('Candidate revision changed; refresh the live record.');
  const state = structuredClone(original);
  const edition = original.edition ?? 'home';
  const ringMaterialsRequired = edition === 'deluxe' ? 15 : 10;
  const site = structuredClone(priorSite);
  const shipPatches: CandidateResolution['shipPatches'] = {};
  const sourceId = `${edition}-v1.1-candidate-${command.code}`;
  const calculation: Record<string, unknown> = { source: sourceId, cycle: a.cycle };
  let summary = ''; let outcome: CandidateActionReply['outcome']; let fuelSpent: number | undefined; let remainingFuel: number | undefined;
  let groupOutcome: CandidateGroupOutcome | undefined;
  if (command.action === 'contribute-materials') {
    const ship = ownShip(a, command);
    if (site.repairedAt || site.materials + command.amount! > ringMaterialsRequired) return fail('Ring materials are already funded or exceed the missing materials.');
    if (ship.materials < command.amount!) return fail('This ship lacks the chosen materials.');
    site.materials += command.amount!;
    shipPatches[command.shipId!] = { materials: ship.materials - command.amount! };
    calculation.materials = command.amount; summary = `${site.materials}/${ringMaterialsRequired} Ring materials committed.`;
  } else if (command.action === 'contribute-research') {
    if (!a.actor.research && !a.actor.gm) return fail('Current Endeavour Scientist authority is required.');
    if (site.repairedAt || command.trackIds!.some(track => site.researchIds.includes(track)) ||
        site.researchIds.length + command.trackIds!.length > 5) return fail('Research contributions must be distinct and cannot be used twice.');
    if (command.trackIds!.some(track => {
      const view = endeavourResearchTrack(a.research, track as EndeavourResearchTrackId);
      return edition === 'home' ? view.crossedBoxes < 4 : !view.complete;
    })) return fail(edition === 'home' ? 'Each lab track requires at least four crosses.' : 'Each technology must be fully completed.');
    site.researchIds.push(...command.trackIds!);
    calculation.researchIds = [...command.trackIds!]; summary = `${site.researchIds.length}/5 distinct Ring research tracks committed.`;
  } else if (command.action === 'commit-engineering-shuttle') {
    if (!a.actor.gm && !a.actor.shuttleIds.includes(command.shuttleId!)) return fail('Current Engineering Shuttle holder authority is required.');
    if (site.shuttleId || !a.engineeringShuttles.some(craft => craft.id === command.shuttleId && craft.available) ||
        Object.values(state.sites).some(other => other.shuttleId === command.shuttleId)) return fail('Choose an available Engineering Shuttle not already committed.');
    site.shuttleId = command.shuttleId; calculation.shuttleId = command.shuttleId; calculation.craftConsumed = true;
    summary = 'Engineering Shuttle permanently consumed repairing the Ring; it cannot launch or operate again.';
  } else if (command.action === 'ring-passage') {
    const ship = ownShip(a, command);
    if (!site.repairedAt) return fail('Complete all Ring repair prerequisites first.');
    if (ship.fuel < 5) return fail('This ship needs five fuel for Ring passage and remains behind.');
    fuelSpent = 5; remainingFuel = ship.fuel - 5; shipPatches[command.shipId!] = { fuel: remainingFuel };
    outcome = 'crossed'; summary = 'Ring passage committed. Five fuel spent; the ship reached safety.';
    calculation.fuelSpent = 5;
  } else if (command.action === 'sabotage-ring') {
    if (!a.actor.gm) return fail('Opposite-side Ring sabotage is an explicit facilitator choice.');
    const crossed = a.vesselIds.filter(shipId => site.ships[shipId]?.outcome === 'crossed');
    if (!site.repairedAt || crossed.length === 0) return fail('At least one paid Ring passage must complete before opposite-side sabotage.');
    // A ship that already left play (it reached New Eden by the Nebula, say) is not left behind (follow-up review 4).
    const leftBehind = a.vesselIds.filter(shipId => !crossed.includes(shipId) && !a.closedShipIds?.includes(shipId));
    site.sabotagedAt = a.now; groupOutcome = outcomeFor(a, site, command, crossed, leftBehind);
    calculation.requiredChoice = 'opposite-side-sabotage'; calculation.leftBehindShipIds = leftBehind;
    summary = edition === 'home'
      ? 'Ring sabotaged from the far side. Wolf pursuit through the Ring is blocked; recorded ships remain behind.'
      : 'Ring sabotaged from the far side after a paid crossing. Ships that did not cross remain behind.';
  } else {
    // Unreachable through parseCandidateAction, which admits Ring actions only;
    // an action this planner does not know is never planned as another one.
    return unknownCandidateAction(command.action);
  }
  if (site.code === 'N' && !site.repairedAt && site.materials === ringMaterialsRequired && site.researchIds.length === 5 && site.shuttleId) {
    site.repairedAt = a.now; summary += ' Ancient Jump Ring repaired; each ship may choose a five-fuel passage.';
  }
  const committed = advanceCandidatePartRevision(state, a.groupId, partRevisionWrites);
  const reply: CandidateActionReply = { type: 'candidate-action-result', status: 'committed',
    sessionId: a.sessionId, requestId: command.requestId, revision: candidatePartRevision(committed, a.groupId),
    code: command.code, action: command.action, summary,
    ...(outcome ? { outcome } : {}), ...(fuelSpent === undefined ? {} : { fuelSpent, remainingFuel }) };
  if (command.action === 'ring-passage') site.ships[command.shipId!] = reply;
  if (groupOutcome) site.completed = groupOutcome;
  const siteKey = committed.sites[command.coordinate] && committed.sites[command.coordinate]?.groupId !== a.groupId
    ? `${a.groupId}:${command.coordinate}` : command.coordinate;
  committed.sites[siteKey] = site;
  return { state: committed, reply, shipPatches, calculation, ...(groupOutcome ? { groupOutcome } : {}) };
}

/**
 * #668: everything a member's workspace shows from one stored site: counts,
 * flags and the results of the part's own ships. `candidateWorkspace` reads a
 * site only through this view (except the research holder's remaining choices,
 * which change only with the count, and the facilitator's sabotage control), and
 * the member change cursor digests exactly this view, so the two cannot drift:
 * a value the workspace shows from a site moves the cursor, and nothing else
 * from the site enters it.
 */
export function memberCandidateSiteView(site: CandidateSiteState, vesselIds: readonly string[]) {
  return {
    materials: site.materials, researchCount: site.researchIds.length,
    shuttleCommitted: !!site.shuttleId, repaired: !!site.repairedAt,
    // #589 release 2: no Station (P) charge, Reactor ships or activation; only a Station site held them.
    sabotaged: !!site.sabotagedAt, completed: !!site.completed,
    shipResults: Object.fromEntries(vesselIds.flatMap(shipId => {
      const result = site.ships[shipId];
      return result ? [[shipId, { outcome: result.outcome, summary: result.summary, fuelSpent: result.fuelSpent }]] : [];
    })) as Record<string, { outcome?: CandidateActionReply['outcome']; summary: string; fuelSpent?: number }>,
  };
}

/**
 * The N/O rules edition locks once Ring work begins in any fleet group, or a
 * Deep Nebula long jump is committed on its own path (`nebulaStarted`, from
 * serverState/nebulaJumps). The workspace shows, and edition selection
 * enforces, this one rule. A stored Deep Nebula candidate site (no released build
 * wrote one; only development or hand-edited data can hold one) no longer counts:
 * the long jump record does (#589 F2, risk review 589 N1).
 */
export function candidateEditionLocked(state: CandidateState, nebulaStarted: boolean): boolean {
  return nebulaStarted || Object.values(state.sites).some(site => site.code === 'N');
}

/** Member-safe operational view: private calculations and unrevealed coordinates are absent. */
export function candidateWorkspace(a: CandidateAuthority, state: CandidateState, nebulaStarted = false) {
  const edition = state.edition ?? 'home';
  const ringMaterialsRequired = edition === 'deluxe' ? 15 : 10;
  const editionLocked = candidateEditionLocked(state, nebulaStarted);
  const researchEligible = (track: string) => {
    const view = endeavourResearchTrack(a.research, track as EndeavourResearchTrackId);
    return edition === 'home' ? view.crossedBoxes >= 4 : view.complete;
  };
  return { type: 'candidate-workspace' as const, sessionId: a.sessionId, groupId: a.groupId,
    // #669: this part's own revision; another part's commits never move it.
    cycle: a.cycle, revision: candidatePartRevision(state, a.groupId), edition, editionLocked,
    // Only the Ring is a candidate path. The Deep Nebula (O) is shown by its own long-jump panel, and the
    // Station (P) by its own liberation and Reactor panel (#589 release 2).
    paths: a.discovered.filter(({ code }) => code === 'N').map(({ code, coordinate }) => {
      const site = siteFor(a, state, code, coordinate);
      const view = memberCandidateSiteView(site, a.vesselIds);
      const blockers: string[] = [];
      if (a.phase !== 'active') blockers.push('Gameplay is complete. Original results remain available.');
      if (!a.coordination) blockers.push('Candidate actions open during Coordination Phase.');
      if (!view.repaired) {
        if (view.materials < ringMaterialsRequired) blockers.push(`Contribute ${ringMaterialsRequired - view.materials} materials.`);
        if (view.researchCount < 5) blockers.push(edition === 'home'
          ? 'Commit five distinct research tracks with at least four crosses.'
          : 'Commit five distinct fully completed Endeavour technologies.');
        if (!view.shuttleCommitted) blockers.push('Commit one available Engineering Shuttle.');
      }
      const ships = a.vesselIds.map(shipId => {
        const ship = a.ships[shipId]; const result = view.shipResults[shipId];
        const atCandidate = !!ship?.atCandidate && (ship.coordinate === undefined || ship.coordinate === coordinate);
        return { shipId, result: result?.outcome ?? (ship?.destroyed ? 'lost' : 'awaiting-choice'),
          ...(result ? { summary: result.summary, fuelSpent: result.fuelSpent } : {}),
          fuelCost: 5,
          canAct: !view.completed && !result && !ship?.destroyed && a.phase === 'active' && a.coordination &&
            (a.actor.gm || a.actor.shipIds.includes(shipId)) && atCandidate,
          blocker: result ? 'Original result retained.' : ship?.destroyed ? 'Lost or destroyed ship.' :
            !atCandidate ? 'Ship must arrive at this candidate.' : (ship?.fuel ?? 0) < 5 ? 'Five fuel required.' : '',
        };
      });
      return { code, coordinate, title: 'Ancient Jump Ring', blockers, ships,
        nextActor: view.completed ? 'Outcome committed.' : view.repaired ?
          'Each ship chooses passage; the facilitator may choose opposite-side sabotage.' :
          'Ship crews, Endeavour Scientist and an Engineering Shuttle holder.',
        materials: view.materials, materialsRequired: ringMaterialsRequired, researchCount: view.researchCount,
        researchRequired: 5, shuttleCommitted: view.shuttleCommitted, repaired: view.repaired,
        // The research holder's own remaining choices: tracks are only appended, so these change with the count.
        researchChoices: a.actor.research || a.actor.gm ? Object.entries(a.research)
          .filter(([track]) => researchEligible(track) && !site.researchIds.includes(track))
          .map(([track]) => ({ id: track, name: ENDEAVOUR_RESEARCH_TRACKS[track as keyof typeof ENDEAVOUR_RESEARCH_TRACKS].name })) : [],
        engineeringShuttles: a.engineeringShuttles.filter(craft => craft.available &&
          (a.actor.gm || a.actor.shuttleIds.includes(craft.id))),
        sabotaged: view.sabotaged, completed: view.completed,
        // The facilitator's control reads every crossing; a member's is always false.
        canSabotage: a.actor.gm && view.repaired && !view.completed &&
          Object.values(site.ships).some(result => result.outcome === 'crossed'),
      };
    }) };
}
