import { expect, it } from 'vitest';
import { planFleetPartition, reconcilePartitionMember } from './fleetPartition';
import { partitionPendingMissionOpportunities } from './missionEligibility';
import { fleetGroupRecord } from './fleetGroups';
import { navigationState } from './navigationProjection';
const vessels = ['aegis', 'dione', 'icebreaker'];
const groups = [{ id: 'fleet-1', vesselIds: vessels, memberUids: ['alice', 'bob', 'gm'] }];
const players = [{ uid: 'alice', groupId: 'fleet-1', shipId: 'aegis' },
  { uid: 'bob', groupId: 'fleet-1', shipId: 'dione' }, { uid: 'gm', groupId: 'fleet-1', shipId: null }];
const navigation = navigationState({ shipGalacticCoordinates: { aegis: '1413', dione: '0000', icebreaker: '0000' },
  pursuitGroups: { 'fleet-1': 2 } }, vessels);
it('partitions the complete current group by authoritative coordinates and preserves private knowledge', () => {
  const state = { ...navigation, missionExploredCoordinatesByUid: { alice: ['1413'] } };
  const plan = planFleetPartition(state, groups, players, vessels);
  expect(plan.groups).toEqual([
    { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['alice', 'gm'], memberShipIds: { alice: 'aegis' } },
    { id: 'fleet-2', vesselIds: ['dione', 'icebreaker'], memberUids: ['bob'], memberShipIds: { bob: 'dione' } },
  ]);
  // #629: the part left at 0000 is re-based on its own distance (depth 0, not 1413's depth 1).
  expect(plan.navigation.pursuitGroups).toEqual({ 'fleet-1': 2, 'fleet-2': 3 });
  expect(plan.navigation.missionExploredCoordinatesByUid).toEqual({ alice: ['1413'] });
  expect(plan.memberGroups).toEqual({ alice: 'fleet-1', gm: 'fleet-1', bob: 'fleet-2' });
});
it('keeps unrelated partitions unchanged and refuses mismatched authority without guessing membership', () => {
  const plan = planFleetPartition(navigation, groups, players, vessels);
  expect(planFleetPartition(plan.navigation, plan.groups, players.map(p => ({ ...p, groupId: plan.memberGroups[p.uid]! })), vessels).groups).toEqual(plan.groups);
  expect(() => planFleetPartition(navigation, groups, players.slice(1), vessels)).toThrow(/membership/i);
  expect(() => planFleetPartition(navigation, groups, players.map(p => ({ ...p, shipId: 'quellon' })), vessels)).toThrow(/ship/i);
});
it('reconnect preserves a member’s group and admits newcomers only into the designated initial group', () => {
  const plan = planFleetPartition(navigation, groups, players, vessels);
  expect(reconcilePartitionMember(plan.groups, 'bob', 'fleet-2').group.id).toBe('fleet-2');
  expect(reconcilePartitionMember(plan.groups, 'new', undefined).groups[1]).toEqual(plan.groups[1]);
  expect(reconcilePartitionMember(plan.groups, 'new', undefined).group.memberUids).toContain('new');
  expect(() => reconcilePartitionMember(plan.groups, 'bob', 'fleet-1')).toThrow(/membership/i);
  expect(() => reconcilePartitionMember(plan.groups, 'new', 'fleet-2')).toThrow(/membership/i);
});

it('never reuses an absorbed group identity when a reunited fleet splits again', () => {
  const split = planFleetPartition(navigation, groups, players, vessels);
  const splitPlayers = players.map(player => ({ ...player, groupId: split.memberGroups[player.uid]! }));
  const reunited = planFleetPartition({ ...split.navigation,
    shipGalacticCoordinates: Object.fromEntries(vessels.map(id => [id, '1413'])) }, split.groups, splitPlayers, vessels);
  expect(reunited.groups[0]?.mergedGroupIds).toEqual(['fleet-2']);
  const currentPlayers = players.map(player => ({ ...player, groupId: reunited.memberGroups[player.uid]! }));
  const resplit = planFleetPartition({ ...reunited.navigation,
    shipGalacticCoordinates: navigation.shipGalacticCoordinates }, reunited.groups, currentPlayers, vessels);
  const alice = resplit.groups.find(group => group.memberUids.includes('alice'))!;
  const bob = resplit.groups.find(group => group.memberUids.includes('bob'))!;
  expect(alice.mergedGroupIds).toContain('fleet-2'); // Entitled old history survives.
  expect(bob.id).toBe('fleet-3');
  expect(alice.mergedGroupIds).not.toContain(bob.id); // New notes/events have a distinct audience.
});

for (const uid of ['__proto__', 'constructor', 'toString', 'player.with.period']) {
  it(`preserves an own fleet binding and stable audience for UID ${uid}`, () => {
    const reservedGroups = [{ id: 'fleet-1', vesselIds: vessels, memberUids: [uid, 'gm'] }];
    const reservedPlayers = [{ uid, groupId: 'fleet-1', shipId: 'dione' },
      { uid: 'gm', groupId: 'fleet-1', shipId: null }];
    const plan = planFleetPartition(navigation, reservedGroups, reservedPlayers, vessels);
    expect(plan.groups[1]?.memberUids).toEqual([uid]);
    expect(Object.hasOwn(plan.memberGroups, uid)).toBe(true);
    expect(plan.memberGroups[uid]).toBe('fleet-2');
    const resumed = planFleetPartition(plan.navigation, plan.groups,
      reservedPlayers.map(player => ({ ...player, groupId: plan.memberGroups[player.uid]! })), vessels);
    expect(resumed.groups).toEqual(plan.groups);
  });
}

// #629, Player's Guide v1.1 Pursuit Track and Facilitator's Guide Split Fleet: each part of a split
// fleet scores its own distance from 0000. The source score was measured at the group's furthest
// ship, so a part standing nearer 0000 gets back the distance it never travelled, capped at 10.
// Depths (shortest route from 0000, chart graph): 8378 is 6, 3068 is 5, 0000 is 0.
it('re-bases each part of a confirmed split on its own distance from 0000 (#629)', () => {
  const spread = navigationState({ shipGalacticCoordinates: { aegis: '8378', dione: '3068', icebreaker: '0000' },
    pursuitGroups: { 'fleet-1': 3 } }, vessels);
  const plan = planFleetPartition(spread, groups, players, vessels);
  expect(plan.groups.map(group => [group.id, group.vesselIds])).toEqual([
    ['fleet-1', ['aegis']], ['fleet-2', ['dione']], ['fleet-3', ['icebreaker']],
  ]);
  expect(plan.navigation.pursuitGroups).toEqual({ 'fleet-1': 3, 'fleet-2': 4, 'fleet-3': 9 });
});

it('caps a re-based part at 10 (#629)', () => {
  const spread = navigationState({ shipGalacticCoordinates: { aegis: '8378', dione: '3068', icebreaker: '0000' },
    pursuitGroups: { 'fleet-1': 6 } }, vessels);
  expect(planFleetPartition(spread, groups, players, vessels).navigation.pursuitGroups)
    .toEqual({ 'fleet-1': 6, 'fleet-2': 7, 'fleet-3': 10 });
});

// #629 (coordinator follow-up): only ships in play count toward a part's distance, the source
// credits its recorded distance, and a part with no ship left in play holds the source score.
it('re-bases from the source\'s credited distance over ships in play (#629)', () => {
  // The AEGIS led to 8378 and was destroyed; the recorded credit is already the Dione's 5.
  const spread = navigationState({ shipGalacticCoordinates: { aegis: '8378', dione: '3068', icebreaker: '0000' },
    pursuitGroups: { 'fleet-1': 4 }, pursuitGroupDistances: { 'fleet-1': 5 } }, vessels);
  const plan = planFleetPartition(spread, groups, players, vessels, (shipId) => shipId === 'aegis');
  expect(plan.navigation.pursuitGroups).toEqual({ 'fleet-1': 4, 'fleet-2': 4, 'fleet-3': 9 });
  expect(plan.navigation.pursuitGroupDistances).toEqual({ 'fleet-1': 5, 'fleet-2': 5, 'fleet-3': 0 });
});

it('holds the source score for a split part with no ship left in play (#629)', () => {
  const spread = navigationState({ shipGalacticCoordinates: { aegis: '8378', dione: '3068', icebreaker: '0000' },
    pursuitGroups: { 'fleet-1': 3 } }, vessels);
  const plan = planFleetPartition(spread, groups, players, vessels, (shipId) => shipId === 'icebreaker');
  expect(plan.navigation.pursuitGroups).toEqual({ 'fleet-1': 3, 'fleet-2': 4, 'fleet-3': 3 });
});

// #620 risk review 7 (D7R-N1, coordinator ruling): a lineage gets what an unsplit
// fleet would, so at a split each new part inherits the parent fleet's played-site
// and Unstable Star history. P5: the AEGIS and Dione part played 6837 in Cycle 3;
// in Cycle 4 the Dione leaves it to join the Shepherd part, whose unplayed 6837
// arrival must then retire, whichever ship keeps the group number at the split.
it.each([
  ['the AEGIS keeps the number', ['aegis', 'dione']],
  ['the Dione keeps the number', ['dione', 'aegis']],
] as const)('retires a rejoining part\'s arrival at a site its split-off ships already played when %s (#620, D7R-N1)',
  (_label, order) => {
    const ships = ['aegis', 'dione', 'shepherd'];
    const before = [{ id: 'fleet-1', vesselIds: [...order], memberUids: ['alice', 'bob'] },
      { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['carol'] }];
    const members = [{ uid: 'alice', groupId: 'fleet-1', shipId: 'aegis' },
      { uid: 'bob', groupId: 'fleet-1', shipId: 'dione' }, { uid: 'carol', groupId: 'fleet-2', shipId: 'shepherd' }];
    const state = navigationState({ shipGalacticCoordinates: { aegis: '6837', dione: '1413', shepherd: '1413' },
      pursuitGroups: { 'fleet-1': 3, 'fleet-2': 3 } }, ships);
    const started = new Set(['arrival-fleet-1-A-6837']);
    const plan = planFleetPartition(state, before, members, ships, () => false, started);
    const pending = { id: 'arrival-fleet-2-A-6837', value: { type: 'mission-opportunity', status: 'available',
      sessionId: 's1', id: 'arrival-fleet-2-A-6837', groupId: 'fleet-2', chart: 'A', coordinate: '6837',
      siteCode: 'D', sourceShipId: 'shepherd', sourceTransitionId: 'jump-shepherd-2', sourceCycle: 2 } };
    expect(partitionPendingMissionOpportunities('s1', 'A', 4, [pending], started, plan.groups,
      plan.navigation.shipGalacticCoordinates)).toEqual([
      { fromId: 'arrival-fleet-2-A-6837', retiredInto: 'arrival-fleet-1-A-6837' },
    ]);
  });

it('records on a split-off part the sites its parent fleet had played, as they stood at the split (#620, D7R-N1)', () => {
  const ships = ['aegis', 'dione'];
  const before = [{ id: 'fleet-1', vesselIds: ships, memberUids: ['alice', 'bob'] }];
  const members = [{ uid: 'alice', groupId: 'fleet-1', shipId: 'aegis' }, { uid: 'bob', groupId: 'fleet-1', shipId: 'dione' }];
  const state = navigationState({ shipGalacticCoordinates: { aegis: '6837', dione: '1413' },
    pursuitGroups: { 'fleet-1': 3 } }, ships);
  const plan = planFleetPartition(state, before, members, ships, () => false, new Set(['arrival-fleet-1-A-5143']));
  // The split carries what the parent fleet played so far, and nothing its own later starts add.
  expect(plan.groups.find(group => group.id === 'fleet-2')).toMatchObject({
    inheritedMissionStartIds: ['arrival-fleet-1-A-5143'] });
});

it('inherits only canonical start ids at a split, so one malformed start cannot fail every group read (#620, D7P-N1)', () => {
  const ships = ['aegis', 'dione'];
  const before = [{ id: 'fleet-1', vesselIds: ships, memberUids: ['alice', 'bob'] }];
  const members = [{ uid: 'alice', groupId: 'fleet-1', shipId: 'aegis' }, { uid: 'bob', groupId: 'fleet-1', shipId: 'dione' }];
  const state = navigationState({ shipGalacticCoordinates: { aegis: '6837', dione: '1413' },
    pursuitGroups: { 'fleet-1': 3 } }, ships);
  const plan = planFleetPartition(state, before, members, ships, () => false,
    new Set(['arrival-fleet-1-A-5143', 'arrival-fleet-1-bogus']));
  const split = plan.groups.find(group => group.id === 'fleet-2')!;
  expect(split.inheritedMissionStartIds).toEqual(['arrival-fleet-1-A-5143']);
  expect(fleetGroupRecord(split)).toBeDefined();
});
