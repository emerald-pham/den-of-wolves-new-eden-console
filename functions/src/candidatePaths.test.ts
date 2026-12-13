import { describe, expect, it } from 'vitest';
import {
  candidateWorkspace, parseCandidateAction, parseCandidateSite, parseCandidateState, resolveCandidateAction,
  type CandidateAuthority, type CandidateAction, type CandidateState,
} from './candidatePaths';
import { endeavourResearchTrack } from './endeavourResearch';
import { organiserSitesForChart } from './starChartLookup';
import { RING_WORKSPACE_GM_WIRE, RING_WORKSPACE_MEMBER_WIRE } from '../../tests/fixtures/candidateWorkspaceWire';

const now = '2026-10-05T12:00:00.000Z';
const authority = (code: 'N' | 'O' | 'P' = 'N'): CandidateAuthority => ({
  sessionId: 's1', cycle: 6, phase: 'active', coordination: true, now,
  groupId: 'fleet-1', vesselIds: ['aegis', 'shepherd', 'quellon', 'dione', 'icebreaker', 'refinery-124'],
  actor: { uid: 'u1', gm: false, shipIds: ['aegis'], research: true, shuttleIds: ['philia'] },
  discovered: [{ code, coordinate: '6798' }],
  ships: Object.fromEntries(['aegis', 'shepherd', 'quellon', 'dione', 'icebreaker', 'refinery-124']
    .map(shipId => [shipId, { fuel: 6, materials: 10,
      destroyed: false, jumpCharged: true, jumpDamaged: false, longJumpCost: 3,
      atCandidate: true, jumpedThisCycle: false }])),
  research: { reactor: 4, 'jump-drive': 4, hydroponics: 4, 'water-reclamation': 4, 'fuel-refinery': 4 },
  engineeringShuttles: [{ id: 'philia', available: true }],
});
const empty = (): CandidateState => ({ revision: 0, sites: {} });
const command = (action: CandidateAction['action'], extra: Record<string, unknown> = {}) =>
  parseCandidateAction({ sessionId: 's1', requestId: 'r1', expectedRevision: 0,
    expectedGroupId: 'fleet-1', code: 'N',
    coordinate: '6798', action, ...extra });

describe('candidate source calculations and explicit choices', () => {
  it('fails closed when a stored Ring passage result contains private calculation fields', () => {
    const a = authority();
    const state: CandidateState = { revision: 3, sites: { '6798': {
      code: 'N', coordinate: '6798', groupId: 'fleet-1', materials: 10,
      researchIds: Object.keys(a.research), shuttleId: 'philia', repairedAt: now, ships: {}, reactors: {},
    } } };
    const committed = resolveCandidateAction(a, state, command('ring-passage', { expectedRevision: 3, shipId: 'aegis' }));
    const poisoned = structuredClone(committed.state);
    Object.assign(poisoned.sites['6798']!.ships.aegis!, { scouts: 7, total: 8 });
    expect(() => parseCandidateState(poisoned)).toThrow(/malformed|result|private/i);
  });
  it('reports each distinct Ring blocker without exposing other candidate locations', () => {
    const view = candidateWorkspace(authority(), empty());
    expect(view.paths[0]).toMatchObject({ code: 'N', materials: 0, materialsRequired: 10,
      researchRequired: 5, researchCount: 0, shuttleCommitted: false, repaired: false });
    expect(view.paths[0]?.blockers).toEqual(expect.arrayContaining([
      'Contribute 10 materials.', 'Commit five distinct research tracks with at least four crosses.',
      'Commit one available Engineering Shuttle.',
    ]));
    expect(JSON.stringify(view)).not.toMatch(/hiddenScoutCount|wolfRoster|chartId/);
  });
  // #589 F2: the cross-group lock is shown with another group's Ring work. A Deep Nebula long jump locks the
  // edition on its own path (serverState/nebulaJumps): candidatePathsCallable.test.ts "refuses a new edition
  // once a Nebula long jump is committed and shows the selector locked" keeps that intent.
  it('defaults legacy candidate state to Home and locks edition globally after another group starts Ring work', () => {
    expect(parseCandidateState({ revision: 0, sites: {} })).toMatchObject({ edition: 'home' });
    const otherGroupStarted = parseCandidateState({ revision: 1, sites: { 'fleet-2:6798': {
      code: 'N', coordinate: '6798', groupId: 'fleet-2', materials: 1, researchIds: [], ships: {}, reactors: {},
    } } });
    expect(candidateWorkspace(authority(), otherGroupStarted)).toMatchObject({ edition: 'home', editionLocked: true });
    expect(candidateWorkspace(authority(), parseCandidateState({ revision: 1, sites: {} })))
      .toMatchObject({ edition: 'home', editionLocked: false });
  });
  it('projects source-valid unmarked Ring preparation as Home without rewriting its progress', () => {
    const coordinate = Object.entries(organiserSitesForChart('A')).find(([, site]) => site.code === 'N')![0];
    const original = { revision: 4, sites: { [coordinate]: { code: 'N', coordinate, groupId: 'fleet-1',
      materials: 5, researchIds: ['reactor', 'jump-drive'], ships: {}, reactors: {} } } };
    const state = parseCandidateState(original);
    const a = authority('N');
    a.discovered = [{ code: 'N', coordinate }];
    const view = candidateWorkspace(a, state);

    expect(view).toMatchObject({ edition: 'home', editionLocked: true, revision: 4,
      paths: [{ materials: 5, materialsRequired: 10, researchCount: 2, researchRequired: 5,
        blockers: expect.arrayContaining([
          'Contribute 5 materials.', 'Commit five distinct research tracks with at least four crosses.',
          'Commit one available Engineering Shuttle.',
        ]) }],
    });
    expect(original).not.toHaveProperty('edition');
    expect(state.sites[coordinate]).toEqual(original.sites[coordinate]);
  });
  it('accepts a Deluxe 15-material contribution and names the selected source edition', () => {
    const rawCommand: CandidateAction = { sessionId: 's1', requestId: 'deluxe-materials', expectedRevision: 0,
      expectedGroupId: 'fleet-1', code: 'N', coordinate: '6798', action: 'contribute-materials',
      shipId: 'aegis', amount: 15 };
    expect(() => parseCandidateAction(rawCommand)).not.toThrow();
    const base = authority();
    const a = { ...base, ships: { ...base.ships, aegis: { ...base.ships.aegis!, materials: 15 } } };
    const deluxeState = parseCandidateState({ revision: 0, edition: 'deluxe', sites: {} });
    const result = resolveCandidateAction(a, deluxeState, parseCandidateAction(rawCommand));
    expect(result.state.sites['6798']?.materials).toBe(15);
    expect(result.calculation.source).toBe('deluxe-v1.1-candidate-N');
  });
  it('requires fully completed Endeavour technologies for Deluxe Ring repair', () => {
    const base = authority();
    const a = { ...base, research: { ...base.research, 'fuel-refinery': 3 } };
    const deluxeState = parseCandidateState({ revision: 0, edition: 'deluxe', sites: {} });
    expect(() => resolveCandidateAction(a, deluxeState, command('contribute-research', {
      trackIds: ['reactor', 'jump-drive', 'hydroponics', 'water-reclamation', 'fuel-refinery'],
    }))).toThrow(/complete/i);
    const view = candidateWorkspace(a, deluxeState);
    expect(view.paths[0]?.researchChoices.map(choice => choice.id)).not.toContain('fuel-refinery');
  });
  // Main stores Endeavour research as printed crossed boxes (0-5); the preserved
  // candidate's pre-cross research model is a separate unported family.
  it('uses main\'s printed crossed boxes and completion for Home and Deluxe research in the real planner and workspace', () => {
    const base = authority();
    const homeState = parseCandidateState({ revision: 0, edition: 'home', sites: {} });
    const homeBelow = { ...base, research: { ...base.research, reactor: 3 } };
    expect(endeavourResearchTrack(homeBelow.research, 'reactor')).toMatchObject({ crossedBoxes: 3, complete: false });
    expect(candidateWorkspace(homeBelow, homeState).paths[0]?.researchChoices).not.toContainEqual(
      expect.objectContaining({ id: 'reactor' }));
    expect(() => resolveCandidateAction(homeBelow, homeState, command('contribute-research', { trackIds: ['reactor'] })))
      .toThrow(/four/i);

    const homeAtFour = { ...base, research: { ...base.research, reactor: 4 } };
    expect(endeavourResearchTrack(homeAtFour.research, 'reactor')).toMatchObject({ crossedBoxes: 4, complete: false });
    expect(candidateWorkspace(homeAtFour, homeState).paths[0]?.researchChoices).toContainEqual(
      expect.objectContaining({ id: 'reactor' }));
    expect(resolveCandidateAction(homeAtFour, homeState, command('contribute-research', { trackIds: ['reactor'] }))
      .state.sites['6798']?.researchIds).toEqual(['reactor']);

    const deluxeState = parseCandidateState({ revision: 0, edition: 'deluxe', sites: {} });
    const deluxeBelow = { ...base, research: { ...base.research, reactor: 4 } };
    expect(candidateWorkspace(deluxeBelow, deluxeState).paths[0]?.researchChoices).not.toContainEqual(
      expect.objectContaining({ id: 'reactor' }));
    expect(() => resolveCandidateAction(deluxeBelow, deluxeState,
      command('contribute-research', { trackIds: ['reactor'] }))).toThrow(/complete/i);

    const deluxeComplete = { ...base, research: { ...base.research, reactor: 5 } };
    expect(endeavourResearchTrack(deluxeComplete.research, 'reactor')).toMatchObject({ crossedBoxes: 5, complete: true });
    expect(candidateWorkspace(deluxeComplete, deluxeState).paths[0]?.researchChoices).toContainEqual(
      expect.objectContaining({ id: 'reactor' }));
    expect(resolveCandidateAction(deluxeComplete, deluxeState,
      command('contribute-research', { trackIds: ['reactor'] })).state.sites['6798']?.researchIds).toEqual(['reactor']);
  });
  it('fails closed on malformed or unknown research progress in contribution and workspace consumers', () => {
    const base = authority();
    const homeState = parseCandidateState({ revision: 0, edition: 'home', sites: {} });
    const malformed = { ...base, research: { ...base.research, reactor: 1.5 } };
    expect(() => candidateWorkspace(malformed, homeState)).toThrow(/invalid crossed-box/i);
    expect(() => resolveCandidateAction(malformed, homeState,
      command('contribute-research', { trackIds: ['reactor'] }))).toThrow(/invalid crossed-box/i);
    const privateProgress = { ...base, research: { ...base.research, 'private-track': 4 } };
    expect(() => candidateWorkspace(privateProgress, homeState)).toThrow(/unknown track/i);
    expect(() => resolveCandidateAction(privateProgress, homeState,
      command('contribute-research', { trackIds: ['reactor'] }))).toThrow(/unknown track/i);
  });
  it('fails closed when stored research exceeds a track catalog entry', () => {
    const base = authority();
    const a = { ...base, research: { reactor: 6, 'jump-drive': 5, hydroponics: 5,
      'water-reclamation': 5, 'fuel-refinery': 5 } };
    const deluxeState = parseCandidateState({ revision: 0, edition: 'deluxe', sites: {} });
    expect(() => resolveCandidateAction(a, deluxeState, command('contribute-research', {
      trackIds: ['reactor', 'jump-drive', 'hydroponics', 'water-reclamation', 'fuel-refinery'],
    }))).toThrow('Endeavour research progress contains an invalid crossed-box count.');
    expect(() => candidateWorkspace(a, deluxeState)).toThrow('Endeavour research progress contains an invalid crossed-box count.');
  });
  // #589 F2: this check rode on the Deep Nebula action, which leaves the candidate path; it now rides on the
  // Ring passage, the live action that takes the same ship choice, so a client-owned field is still what fails.
  it.each(['roll', 'dice', 'hiddenScoutCount', 'modifier', 'outcome', 'wolfRoster'])('rejects client-owned %s', field => {
    expect(() => command('ring-passage', { shipId: 'aegis', [field]: 6 })).toThrow('Invalid candidate choices');
  });
  it('keeps edition selection out of per-action requests', () => {
    expect(() => parseCandidateAction({ sessionId: 's1', requestId: 'r1', expectedRevision: 0,
      expectedGroupId: 'fleet-1', code: 'N', coordinate: '6798', action: 'contribute-materials',
      shipId: 'aegis', amount: 1, edition: 'deluxe' })).toThrow();
  });
  it('deducts materials once and never accepts overfunding or a foreign ship', () => {
    const a = authority();
    const result = resolveCandidateAction(a, empty(), command('contribute-materials', { shipId: 'aegis', amount: 10 }));
    expect(result.shipPatches.aegis).toEqual({ materials: 0 });
    expect(result.state.sites['6798']?.materials).toBe(10);
    expect(() => resolveCandidateAction(a, result.state, command('contribute-materials',
      { requestId: 'r2', expectedRevision: 1, shipId: 'aegis', amount: 1 }))).toThrow(/materials|funded/i);
    expect(() => resolveCandidateAction(a, empty(), command('contribute-materials',
      { shipId: 'shepherd', amount: 1 }))).toThrow(/authority/i);
  });
  it('requires distinct four-cross lab tracks and completes repair automatically when the last requirement commits', () => {
    const a = authority();
    let state = resolveCandidateAction(a, empty(), command('contribute-materials', { shipId: 'aegis', amount: 10 })).state;
    expect(() => resolveCandidateAction(a, state, command('contribute-research', {
      expectedRevision: 1, trackIds: ['reactor', 'reactor'],
    }))).toThrow(/distinct|duplicate/i);
    state = resolveCandidateAction(a, state, command('contribute-research', {
      expectedRevision: 1, trackIds: Object.keys(a.research),
    })).state;
    expect(state.sites['6798']?.repairedAt).toBeUndefined();
    const last = resolveCandidateAction(a, state, command('commit-engineering-shuttle',
      { expectedRevision: 2, shuttleId: 'philia' }));
    expect(last.state.sites['6798']?.repairedAt).toBe(now);
    expect(last.reply.summary).toMatch(/repaired/i);
  });
  it('rejects fresh requests that reuse a committed Ring research track or Engineering Shuttle', () => {
    const a = authority();
    const materials = resolveCandidateAction(a, empty(), command('contribute-materials', { shipId: 'aegis', amount: 10 }));
    const research = resolveCandidateAction(a, materials.state, command('contribute-research', {
      requestId: 'research-first', expectedRevision: materials.state.revision, trackIds: Object.keys(a.research),
    }));
    const beforeResearchRetry = structuredClone(research.state);
    expect(() => resolveCandidateAction(a, research.state, command('contribute-research', {
      requestId: 'research-again', expectedRevision: research.state.revision, trackIds: ['reactor'],
    }))).toThrow(/distinct|cannot be used twice/i);
    expect(research.state).toEqual(beforeResearchRetry);

    const craft = resolveCandidateAction(a, research.state, command('commit-engineering-shuttle', {
      requestId: 'craft-first', expectedRevision: research.state.revision, shuttleId: 'philia',
    }));
    expect(craft.state.sites['6798']).toMatchObject({ researchIds: Object.keys(a.research), shuttleId: 'philia' });
    const beforeCraftRetry = structuredClone(craft.state);
    expect(() => resolveCandidateAction(a, craft.state, command('commit-engineering-shuttle', {
      requestId: 'craft-again', expectedRevision: craft.state.revision, shuttleId: 'philia',
    }))).toThrow(/available|already committed/i);
    expect(craft.state).toEqual(beforeCraftRetry);
  });
  it('denies incomplete research, unavailable craft and a stale revision', () => {
    const a = authority();
    a.research.reactor = 2;
    expect(() => resolveCandidateAction(a, empty(), command('contribute-research', { trackIds: ['reactor'] }))).toThrow(/four/i);
    expect(() => resolveCandidateAction({ ...a, engineeringShuttles: [] }, empty(),
      command('commit-engineering-shuttle', { shuttleId: 'philia' }))).toThrow(/available/i);
    expect(() => resolveCandidateAction(a, empty(), command('contribute-materials',
      { expectedRevision: 1, shipId: 'aegis', amount: 1 }))).toThrow(/revision/i);
  });
  it('charges each Ring ship five fuel, retains an unfuelled ship and replays a crossed ship under a new request', () => {
    const a = authority();
    const state: CandidateState = { revision: 3, sites: { '6798': {
      code: 'N', coordinate: '6798', groupId: 'fleet-1', materials: 10,
      researchIds: Object.keys(a.research), shuttleId: 'philia', repairedAt: now, ships: {}, reactors: {},
    } } };
    const c = command('ring-passage', { expectedRevision: 3, shipId: 'aegis' });
    const result = resolveCandidateAction(a, state, c);
    expect(result.shipPatches.aegis).toMatchObject({ fuel: 1 });
    expect(result.reply).toMatchObject({ outcome: 'crossed', fuelSpent: 5 });
    const replay = resolveCandidateAction(a, result.state, { ...c, requestId: 'r2' });
    expect(replay.reply).toMatchObject({ status: 'replayed', requestId: 'r1', fuelSpent: 5 });
    expect(replay.shipPatches).toEqual({});
    const low = { ...a, ships: { ...a.ships, aegis: { ...a.ships.aegis!, fuel: 4 } } };
    expect(() => resolveCandidateAction(low, state, c)).toThrow(/five|fuel/i);
    expect(() => resolveCandidateAction(a, state, command('sabotage-ring', { expectedRevision: 3 }))).toThrow(/facilitator/i);
    const finish = resolveCandidateAction({ ...a, actor: { ...a.actor, gm: true } }, result.state,
      command('sabotage-ring', { expectedRevision: 4, requestId: 'close' }));
    expect(finish.groupOutcome).toMatchObject({ candidateCode: 'N', successfulShipIds: ['aegis'],
      leftBehindShipIds: ['shepherd', 'quellon', 'dione', 'icebreaker', 'refinery-124'] });
  });
  it('rejects a fresh Ring passage after the group outcome is committed', () => {
    const base = authority();
    const repaired: CandidateState = { revision: 3, sites: { '6798': {
      code: 'N', coordinate: '6798', groupId: 'fleet-1', materials: 10,
      researchIds: Object.keys(base.research), shuttleId: 'philia', repairedAt: now, ships: {}, reactors: {},
    } } };
    const crossed = resolveCandidateAction(base, repaired,
      command('ring-passage', { expectedRevision: 3, shipId: 'aegis' }));
    const facilitator = { ...base, actor: { ...base.actor, gm: true } };
    const completed = resolveCandidateAction(facilitator, crossed.state,
      command('sabotage-ring', { requestId: 'complete-ring', expectedRevision: crossed.state.revision }));
    expect(completed.groupOutcome).toMatchObject({ result: 'success', candidateCode: 'N', successfulShipIds: ['aegis'] });

    const beforeLatePassage = structuredClone(completed.state);
    const nextShip = { ...base, actor: { ...base.actor, shipIds: ['shepherd'] } };
    expect(() => resolveCandidateAction(nextShip, completed.state, command('ring-passage', {
      requestId: 'late-ring-ship', expectedRevision: completed.state.revision, shipId: 'shepherd',
    }))).toThrow(/outcome is already committed/i);
    expect(completed.state).toEqual(beforeLatePassage);
  });
  it('permits Deluxe far-side sabotage after paid passage without the Home Wolf-stop claim', () => {
    const base = authority();
    const gm = { ...base, actor: { ...base.actor, gm: true } };
    const state = { revision: 3, edition: 'deluxe', sites: { '6798': {
      code: 'N', coordinate: '6798', groupId: 'fleet-1', materials: 15,
      researchIds: Object.keys(base.research), shuttleId: 'philia', repairedAt: now,
      ships: { aegis: { type: 'candidate-action-result', status: 'committed', sessionId: 's1', requestId: 'crossed',
        revision: 1, code: 'N', action: 'ring-passage', summary: 'Ring passage committed.', outcome: 'crossed',
        fuelSpent: 5, remainingFuel: 1 } }, reactors: {},
    } } } as unknown as CandidateState;
    const result = resolveCandidateAction(gm, state,
      command('sabotage-ring', { expectedRevision: 3, requestId: 'deluxe-sabotage' }));
    expect(result.groupOutcome).toMatchObject({ candidateCode: 'N', successfulShipIds: ['aegis'],
      leftBehindShipIds: ['shepherd', 'quellon', 'dione', 'icebreaker', 'refinery-124'] });
    expect(result.state.sites['6798']?.sabotagedAt).toBe(now);
    expect(result.reply.summary).toMatch(/Ring sabotaged from the far side/i);
    expect(result.reply.summary).not.toMatch(/Wolf|pursuit|stop/i);
    expect(candidateWorkspace(gm, state).paths[0]).toMatchObject({ canSabotage: true });
    expect(candidateWorkspace(gm, state).paths[0]?.nextActor).toMatch(/sabotage/i);
    expect(candidateWorkspace(gm, state).paths[0]?.nextActor).not.toMatch(/Wolf|stop/i);
  });
  // #589: the candidate path carries no Station (P) Reactor action at all. srvfix3 finding 5 deleted the
  // resolver's unreachable Reactor branch but left a refusal stub behind a parseable `contribute-reactor`
  // action; both go. The retired resolver test "refuses a Reactor contribution, which the Station takes on its
  // own Reactor path (srvfix3 finding 5)" keeps its intent here and in candidatePathsCallable.test.ts "offers
  // no candidate-path Station view or Reactor contribution, even with a stored liberation marker"; the live
  // Reactor path stays owned by ancientStationReactorCallable.test.ts ("commits a liberated Station Reactor
  // contribution once and replays it after a lost acknowledgement", "refuses every ineligible or unentitled
  // Reactor contribution without a write").
  it('accepts no candidate-path Reactor contribution: the Station takes Reactors on its own path (#589)', () => {
    expect(() => parseCandidateAction({ sessionId: 's1', requestId: 'r1', expectedRevision: 0,
      expectedGroupId: 'fleet-1', code: 'P', coordinate: '6798', action: 'contribute-reactor', shipId: 'aegis' }))
      .toThrow(/known candidate action/i);
  });
  it('never authorizes an undiscovered candidate, a foreign group, or terminal new action', () => {
    const a = authority();
    const c = command('contribute-materials', { shipId: 'aegis', amount: 1 });
    expect(() => resolveCandidateAction({ ...a, discovered: [] }, empty(), c)).toThrow(/discovery/i);
    expect(() => resolveCandidateAction(a, empty(), { ...c, expectedGroupId: 'fleet-2' })).toThrow(/group/i);
    expect(() => resolveCandidateAction({ ...a, phase: 'debrief' }, empty(), c)).toThrow(/active|terminal/i);
  });
});

// #589 release 2: the server sends exactly the shared wire fixture, with no
// Station (P) field; candidateService.test.ts parses the same objects with the
// client that 0.6.0 and 0.6.1 ship.
describe('#589 the candidate workspace wire matches the shared client contract', () => {
  const wireAuthority = (gm: boolean): CandidateAuthority => {
    const ship = (fuel: number) => ({ fuel, materials: 3, destroyed: false, jumpCharged: false, jumpDamaged: false,
      longJumpCost: 3, atCandidate: true, jumpedThisCycle: false, coordinate: '6798' });
    return { sessionId: 's1', cycle: 6, phase: 'active', coordination: true, now, groupId: 'fleet-1',
      vesselIds: ['aegis', 'shepherd'], closedShipIds: [],
      actor: { uid: 'u1', gm, shipIds: gm ? [] : ['aegis'], research: false, shuttleIds: [] },
      discovered: [{ code: 'N', coordinate: '6798' }], ships: { aegis: ship(9), shepherd: ship(4) },
      research: {}, engineeringShuttles: [] };
  };
  const stored = () => parseCandidateState({ revision: 3, edition: 'home', sites: { '6798': { code: 'N',
    coordinate: '6798', groupId: 'fleet-1', materials: 4, researchIds: ['reactor', 'jump-drive'], ships: {}, reactors: {} } } });

  it('builds the member and facilitator workspaces exactly as the shared wire fixture', () => {
    expect(candidateWorkspace(wireAuthority(false), stored())).toEqual(RING_WORKSPACE_MEMBER_WIRE);
    expect(candidateWorkspace(wireAuthority(true), stored())).toEqual(RING_WORKSPACE_GM_WIRE);
  });
});

// Risk review 589-669 N1: the callable already skips Station (P) and Deep Nebula
// (O) discoveries, but the workspace's own Ring-only filter is the gate that
// keeps either from becoming a candidate path. This pins that filter alone.
describe('#589 the candidate workspace lists only Ring (N) paths', () => {
  it('lists no path for a discovered Station (P) or Deep Nebula (O), and still lists the Ring beside them', () => {
    const a = authority();
    a.discovered = [{ code: 'P', coordinate: '4888' }, { code: 'O', coordinate: '0408' }];
    expect(candidateWorkspace(a, empty()).paths).toEqual([]);

    a.discovered = [...a.discovered, { code: 'N', coordinate: '6798' }];
    expect(candidateWorkspace(a, empty()).paths.map(path => [path.code, path.coordinate])).toEqual([['N', '6798']]);
  });
});

// Risk review 589-669 N5 (mutant S9): a stored site whose code differs from the
// discovered candidate at its coordinate is never read or rewritten as that
// candidate. Without the guard a Ring command would build on a stored Deep
// Nebula (O) site and store Ring replies under code O, which no parser accepts,
// so the session's whole candidate path would stop loading.
describe('#589 a stored site of another code is never taken for the Ring', () => {
  it('refuses a Ring action and the workspace read when the stored site at the Ring coordinate is not a Ring', () => {
    const a = authority();
    const state = parseCandidateState({ revision: 2, sites: { 'fleet-1:6798': { code: 'O', coordinate: '6798',
      groupId: 'fleet-1', materials: 0, researchIds: [], ships: {}, reactors: {} } } });
    expect(() => resolveCandidateAction(a, state, command('contribute-materials',
      { expectedRevision: 2, shipId: 'aegis', amount: 1 }))).toThrow('This candidate authority changed.');
    expect(() => candidateWorkspace(a, state)).toThrow('This candidate authority changed.');
  });
});

// Risk review 589-669 N7: each stored-state check the #589 stored-session test
// in candidatePathsCallable.test.ts makes at once has its own row here (mutants
// S4, S6, S7 and S8), so a failure names the one record that was lost. Stored
// Deep Nebula (O) and Station (P) sites were written by no released build; only
// development or hand-edited data can hold one (risk review 589 N1). A parse failure would stop the session's whole candidate path.
describe('#589 stored Deep Nebula (O) and Station (P) sites survive, one check per row', () => {
  const storedStation = { code: 'P', coordinate: '4888', groupId: 'fleet-1', materials: 0, researchIds: [],
    ships: {}, reactors: { aegis: 5, shepherd: 4 }, liberatedSourceId: 'wolf-attack-1',
    activatedAt: '2026-10-04T11:00:00.000Z' };
  const storedNebula = { code: 'O', coordinate: '0408', groupId: 'fleet-2', materials: 0, researchIds: [],
    reactors: {}, ships: { dione: { type: 'candidate-action-result', status: 'committed', sessionId: 's1',
      requestId: 'dione-nebula', revision: 2, code: 'O', action: 'nebula-jump', summary: 'Nebula long jump committed.',
      outcome: 'reached', fuelSpent: 3, remainingFuel: 7 } } };
  const stored = () => ({ revision: 3, sites: {
    '6798': { code: 'N', coordinate: '6798', groupId: 'fleet-1', materials: 10,
      researchIds: ['reactor', 'jump-drive', 'hydroponics', 'water-reclamation', 'fuel-refinery'],
      shuttleId: 'philia', repairedAt: now, ships: {}, reactors: {} },
    'fleet-1:4888': storedStation, '0408': storedNebula } });
  const crossing = () => resolveCandidateAction(authority(), parseCandidateState(stored()),
    command('ring-passage', { expectedRevision: 3, shipId: 'aegis' })).state.sites;

  it('S4: reads a stored Deep Nebula site whose ship reply is a nebula-jump', () => {
    expect(parseCandidateState(stored()).sites['0408']).toEqual(storedNebula);
  });
  it('S6: keeps the stored Deep Nebula and Station sites when a Ring passage commits', () => {
    expect(Object.keys(crossing()).sort()).toEqual(['0408', '6798', 'fleet-1:4888']);
  });
  it('S7: keeps the stored Station site\'s Reactor record when a Ring passage commits', () => {
    expect(crossing()['fleet-1:4888']?.reactors).toEqual({ aegis: 5, shepherd: 4 });
  });
  it('S8: keeps the stored Station site\'s liberation and activation marks when a Ring passage commits', () => {
    expect(crossing()['fleet-1:4888']).toMatchObject({ liberatedSourceId: 'wolf-attack-1',
      activatedAt: '2026-10-04T11:00:00.000Z' });
  });
});

// #589 F2: the Deep Nebula (O) has its own long-jump path (attemptNebulaJump), and
// the candidate path pairs no action with it. One explicit refusal remains, at the
// parser, so a stale or forged request reads why it is refused.
describe('#589 the candidate path takes no Deep Nebula (O) action', () => {
  it('refuses a nebula-jump with the Nebula\'s own path named, before any authority is read', () => {
    expect(() => parseCandidateAction({ sessionId: 's1', requestId: 'r1', expectedRevision: 0,
      expectedGroupId: 'fleet-1', code: 'O', coordinate: '0408', action: 'nebula-jump', shipId: 'aegis' }))
      .toThrow('The Deep Nebula uses its own long-jump path.');
  });
  it('never plans an action the parser does not admit, even for the facilitator at a repaired, crossed Ring', () => {
    const base = authority();
    const gm = { ...base, actor: { ...base.actor, gm: true } };
    const state = parseCandidateState({ revision: 3, sites: { '6798': { code: 'N', coordinate: '6798', groupId: 'fleet-1',
      materials: 10, researchIds: Object.keys(base.research), shuttleId: 'philia', repairedAt: now, reactors: {},
      ships: { aegis: { type: 'candidate-action-result', status: 'committed', sessionId: 's1', requestId: 'crossed',
        revision: 1, code: 'N', action: 'ring-passage', summary: 'Ring passage committed.', outcome: 'crossed',
        fuelSpent: 5, remainingFuel: 1 } } } } });
    const forged = { ...command('sabotage-ring', { expectedRevision: 3 }), action: 'nebula-jump' } as unknown as CandidateAction;
    expect(() => resolveCandidateAction(gm, state, forged)).toThrow('Choose a known candidate action.');
  });
  it('never plans Ring work forged to a Deep Nebula or Station code, even at that discovered candidate', () => {
    // Risk review 589 S1: the parser's code check must not be the only gate on the code.
    for (const code of ['O', 'P'] as const) {
      for (const [action, extra] of [['contribute-materials', { shipId: 'aegis', amount: 2 }],
        ['commit-engineering-shuttle', { shuttleId: 'philia' }]] as const) {
        const forged = { ...command(action, extra), code } as unknown as CandidateAction;
        expect(() => resolveCandidateAction(authority(code), empty(), forged))
          .toThrow('The candidate path plans Ring (N) work only.');
      }
    }
  });
  it('pairs no other action with code O', () => {
    expect(() => parseCandidateAction({ sessionId: 's1', requestId: 'r1', expectedRevision: 0,
      expectedGroupId: 'fleet-1', code: 'O', coordinate: '0408', action: 'ring-passage', shipId: 'aegis' }))
      .toThrow('Invalid candidate choices');
  });
});

// #589 F4 stage 1: a site no longer needs a stored `reactors` record; only a Station (P)
// site ever used one. 0.6.4 reads its absence as an empty record, so 0.6.5, whose
// rollback floor is 0.6.4, can stop writing it. 0.6.4 still writes it (the 0.6.3 floor
// refuses its absence): candidatePathsCallable.test.ts pins that against 0.6.3's parser.
describe('#589 a stored site without a Reactor record reads as an empty one', () => {
  const ringWithout = () => ({ code: 'N', coordinate: '6798', groupId: 'fleet-1', materials: 4,
    researchIds: ['reactor'], ships: {} });
  it('reads the whole candidate state with an empty Reactor record in that site', () => {
    expect(parseCandidateState({ revision: 2, sites: { '6798': ringWithout() } }).sites['6798'])
      .toEqual({ ...ringWithout(), reactors: {} });
  });
  it('reads one site the same way for the member cursor', () => {
    expect(parseCandidateSite('6798', ringWithout(), 'home')).toEqual({ ...ringWithout(), reactors: {} });
  });
  it('plans a Ring commit on it that writes the empty Reactor record back', () => {
    const state = parseCandidateState({ revision: 2, sites: { '6798': ringWithout() } });
    const committed = resolveCandidateAction(authority(), state,
      command('contribute-materials', { expectedRevision: 2, shipId: 'aegis', amount: 1 })).state;
    expect(committed.sites['6798']).toEqual({ ...ringWithout(), materials: 5, reactors: {} });
  });
  it('still refuses a Reactor record that is present but malformed', () => {
    for (const reactors of [null, [], { aegis: 0 }, { aegis: 11 }, { aegis: 'five' }]) {
      expect(() => parseCandidateState({ revision: 2, sites: { '6798': { ...ringWithout(), reactors } } }))
        .toThrow('Candidate site authority is malformed.');
      expect(parseCandidateSite('6798', { ...ringWithout(), reactors }, 'home')).toBeUndefined();
    }
  });
});
