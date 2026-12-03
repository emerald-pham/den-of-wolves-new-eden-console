import { describe, expect, it } from 'vitest';
import type { FleetGroupRecord } from './fleetGroups';
import {
  firstArrivalMissionOpportunity,
  legacyCycleRepeatableMissionOpportunity,
  missionOpportunityDocumentPath,
  parseStoredMissionOpportunity,
  partitionPendingMissionOpportunities,
} from './missionEligibility';
import type { SystemHistory } from './systemHistory';

const group: FleetGroupRecord = {
  id: 'fleet-1',
  vesselIds: ['aegis', 'dione'],
  memberUids: ['alice', 'bob'],
};

const base = {
  chart: 'A' as const,
  group,
  coordinates: { aegis: '0000', dione: '0000' },
  systemHistory: undefined,
  movedShipId: 'aegis',
  destination: '1413',
  sourceTransitionId: 'navigation-arrival-1',
  cycle: 2,
};

describe('pending arrival fleet rebinding guards', () => {
  const pending = (destination = '1413') => {
    const opportunity = firstArrivalMissionOpportunity({ ...base, destination })!;
    return { id: opportunity.id, value: { ...opportunity, sessionId: 's1' } };
  };
  const groups = [{ id: 'fleet-1', vesselIds: ['dione'], memberUids: [] },
    { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['alice'] }];
  const rebind = (records: Parameters<typeof partitionPendingMissionOpportunities>[3], coordinates = { aegis: '1413' }) =>
    partitionPendingMissionOpportunities('s1', 'A', 2, records, new Set(), groups, coordinates);

  it('preserves repeatable cycle identity and historical arrival source metadata', () => {
    const original = pending('8378');
    expect(rebind([original], { aegis: '8378' })).toEqual([{ fromId: original.id,
      opportunity: { ...firstArrivalMissionOpportunity({ ...base, destination: '8378' })!,
        id: 'arrival-fleet-2-A-8378-cycle-2', groupId: 'fleet-2' } }]);
  });

  it('does not move a pending opportunity away from its recorded arrival location', () => {
    expect(rebind([pending()], { aegis: '0000' })).toEqual([]);
  });

  it('retires a moving arrival into the target group opportunity rather than overwriting it', () => {
    const original = pending();
    const collision = { id: 'arrival-fleet-2-A-1413', value: { ...original.value,
      id: 'arrival-fleet-2-A-1413', groupId: 'fleet-2' } };
    expect(rebind([original, collision])).toEqual([
      { fromId: original.id, retiredInto: 'arrival-fleet-2-A-1413' },
    ]);
  });

  it.each([
    { sessionId: 'other' }, { chart: 'B' }, { siteCode: 'E' }, { sourceCycle: 3 },
    { sourceTransitionId: 'arbitrary-origin' }, { id: 'fake-arrival' },
  ])('fails closed for mismatched pending authority %j', (change) => {
    const original = pending();
    expect(() => rebind([{ ...original, value: { ...original.value, ...change } }])).toThrow();
  });
});

describe('a regrouped fleet keeps one opportunity per printed mission system (#646)', () => {
  const arrival = (groupId: string, coordinate: string, sourceShipId: string, sourceCycle: number, cycleScoped = false) => {
    const id = `arrival-${groupId}-A-${coordinate}${cycleScoped ? `-cycle-${sourceCycle}` : ''}`;
    return { id, value: { type: 'mission-opportunity', status: 'available', sessionId: 's1', id, groupId,
      chart: 'A', coordinate, siteCode: coordinate === '8378' ? 'J' : 'D', sourceShipId,
      sourceTransitionId: `jump-${sourceShipId}-${sourceCycle}`, sourceCycle } };
  };
  /** The stored opportunity re-keyed to another group, without its session binding. */
  const movedTo = (record: ReturnType<typeof arrival>, groupId: string, id: string) => {
    const opportunity: Record<string, unknown> = { ...record.value, id, groupId };
    delete opportunity.sessionId;
    return opportunity;
  };
  const regrouped: readonly FleetGroupRecord[] = [
    { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'], memberUids: [] },
    { id: 'fleet-2', vesselIds: ['dione', 'icebreaker', 'quellon', 'refinery-124'], memberUids: [] }];
  const atRegroup: Readonly<Record<string, string>> = { aegis: '6837', shepherd: '6837', dione: '1413',
    icebreaker: '1413', quellon: '1413', 'refinery-124': '1413' };
  const threeWay: readonly FleetGroupRecord[] = [
    { id: 'fleet-1', vesselIds: ['aegis', 'shepherd', 'quellon'], memberUids: [] },
    { id: 'fleet-4', vesselIds: ['dione', 'icebreaker', 'refinery-124'], memberUids: [] }];
  const partition = (
    records: Parameters<typeof partitionPendingMissionOpportunities>[3],
    { started = [] as readonly string[], groups = regrouped, coordinates = atRegroup } = {},
  ) => partitionPendingMissionOpportunities('s1', 'A', 4, records, new Set(started), groups, coordinates);

  it('retires the Shepherd arrival into the AEGIS group opportunity it rejoins at 6837', () => {
    const aegis = arrival('fleet-1', '6837', 'aegis', 3);
    const shepherd = arrival('fleet-2', '6837', 'shepherd', 4);
    expect(partition([aegis, shepherd])).toEqual([
      { fromId: 'arrival-fleet-2-A-6837', retiredInto: 'arrival-fleet-1-A-6837' },
    ]);
  });

  it('retires the duplicate into a target opportunity whose mission already started', () => {
    const aegis = arrival('fleet-1', '6837', 'aegis', 3);
    const shepherd = arrival('fleet-2', '6837', 'shepherd', 4);
    expect(partition([aegis, shepherd], { started: [aegis.id] })).toEqual([
      { fromId: 'arrival-fleet-2-A-6837', retiredInto: 'arrival-fleet-1-A-6837' },
    ]);
  });

  it('never moves or retires a started arrival, even when its new group already holds the system', () => {
    const aegis = arrival('fleet-1', '6837', 'aegis', 3);
    const shepherd = arrival('fleet-2', '6837', 'shepherd', 4);
    expect(partition([aegis, shepherd], { started: [shepherd.id] })).toEqual([]);
  });

  it('moves both arrivals when each vacates the identity the other takes', () => {
    const aegis = arrival('fleet-1', '6837', 'aegis', 3);
    const shepherd = arrival('fleet-2', '6837', 'shepherd', 4);
    const swapped: readonly FleetGroupRecord[] = [{ id: 'fleet-1', vesselIds: ['shepherd'], memberUids: [] },
      { id: 'fleet-2', vesselIds: ['aegis'], memberUids: [] }];
    const result = partition([aegis, shepherd], { groups: swapped });
    expect(result).toHaveLength(2);
    expect(result).toEqual(expect.arrayContaining([
      { fromId: aegis.id, opportunity: movedTo(aegis, 'fleet-2', 'arrival-fleet-2-A-6837') },
      { fromId: shepherd.id, opportunity: movedTo(shepherd, 'fleet-1', 'arrival-fleet-1-A-6837') },
    ]));
  });

  it('keeps the earlier arrival when two moving arrivals reach the same new identity, in either order', () => {
    const coordinates = { ...atRegroup, aegis: '1413', quellon: '6837' };
    const later = arrival('fleet-2', '6837', 'shepherd', 4);
    const earlier = arrival('fleet-3', '6837', 'quellon', 3);
    for (const records of [[later, earlier], [earlier, later]]) {
      const result = partition(records, { groups: threeWay, coordinates });
      expect(result).toHaveLength(2);
      expect(result).toEqual(expect.arrayContaining([
        { fromId: earlier.id, opportunity: movedTo(earlier, 'fleet-1', 'arrival-fleet-1-A-6837') },
        { fromId: later.id, retiredInto: 'arrival-fleet-1-A-6837' },
      ]));
    }
  });

  it('breaks a same-cycle tie by the lower source identity, in either order', () => {
    const coordinates = { ...atRegroup, aegis: '1413', quellon: '6837' };
    const first = arrival('fleet-2', '6837', 'shepherd', 4);
    const second = arrival('fleet-3', '6837', 'quellon', 4);
    for (const records of [[second, first], [first, second]]) {
      const result = partition(records, { groups: threeWay, coordinates });
      expect(result).toHaveLength(2);
      expect(result).toEqual(expect.arrayContaining([
        { fromId: first.id, opportunity: movedTo(first, 'fleet-1', 'arrival-fleet-1-A-6837') },
        { fromId: second.id, retiredInto: 'arrival-fleet-1-A-6837' },
      ]));
    }
  });

  it('lets a cycle-scoped Unstable Star arrival join a group that holds only another cycle', () => {
    const coordinates = { ...atRegroup, aegis: '8378', shepherd: '8378' };
    const aegis = arrival('fleet-1', '8378', 'aegis', 3, true);
    const shepherd = arrival('fleet-2', '8378', 'shepherd', 4, true);
    expect(partition([aegis, shepherd], { coordinates })).toEqual([
      { fromId: shepherd.id, opportunity: movedTo(shepherd, 'fleet-1', 'arrival-fleet-1-A-8378-cycle-4') },
    ]);
  });

  // #620, coordinator ruling (R8-S3): a merged fleet holds one opportunity per
  // site, whichever group number survives the rejoin. The Shepherd alone
  // (fleet-2) played 6837 in Cycle 3; the AEGIS part (fleet-1) reached it in
  // Cycle 4 and survives the rejoin carrying fleet-2 in its lineage.
  const mergedAt6837: readonly FleetGroupRecord[] = [
    { id: 'fleet-1', vesselIds: ['aegis', 'shepherd'], memberUids: [], mergedGroupIds: ['fleet-2'] },
    { id: 'fleet-3', vesselIds: ['dione', 'icebreaker', 'quellon', 'refinery-124'], memberUids: [] }];

  it('retires the surviving group\'s own arrival at a site an absorbed part already played (#620)', () => {
    const played = arrival('fleet-2', '6837', 'shepherd', 3);
    const fresh = arrival('fleet-1', '6837', 'aegis', 4);
    expect(partition([played, fresh], { started: [played.id], groups: mergedAt6837 })).toEqual([
      { fromId: fresh.id, retiredInto: played.id },
    ]);
  });

  it('gives the same one opportunity when the part that played the site survives the rejoin (#620)', () => {
    const played = arrival('fleet-1', '6837', 'shepherd', 3);
    const fresh = arrival('fleet-2', '6837', 'aegis', 4);
    expect(partition([played, fresh], { started: [played.id], groups: mergedAt6837 })).toEqual([
      { fromId: fresh.id, retiredInto: played.id },
    ]);
  });

  it('retires a part moving into a group whose absorbed part already played the site (#620)', () => {
    const played = arrival('fleet-2', '6837', 'shepherd', 3);
    const moving = arrival('fleet-3', '6837', 'quellon', 4);
    const groups: readonly FleetGroupRecord[] = [
      { id: 'fleet-1', vesselIds: ['aegis', 'shepherd', 'quellon'], memberUids: [], mergedGroupIds: ['fleet-2', 'fleet-3'] },
      { id: 'fleet-4', vesselIds: ['dione', 'icebreaker', 'refinery-124'], memberUids: [] }];
    expect(partition([played, moving], { started: [played.id], groups, coordinates: { ...atRegroup, quellon: '6837' } }))
      .toEqual([{ fromId: moving.id, retiredInto: played.id }]);
  });

  it('keeps a cycle-scoped Unstable Star arrival when the absorbed part played the site in another cycle (#620)', () => {
    const coordinates = { ...atRegroup, aegis: '8378', shepherd: '8378' };
    const played = arrival('fleet-2', '8378', 'shepherd', 3, true);
    const fresh = arrival('fleet-1', '8378', 'aegis', 4, true);
    expect(partition([played, fresh], { started: [played.id], groups: mergedAt6837, coordinates })).toEqual([]);
  });

  it('retires a cycle-scoped Unstable Star arrival when the absorbed part played the site this cycle (#620)', () => {
    const coordinates = { ...atRegroup, aegis: '8378', shepherd: '8378' };
    const played = arrival('fleet-2', '8378', 'shepherd', 4, true);
    const fresh = arrival('fleet-1', '8378', 'aegis', 4, true);
    expect(partition([played, fresh], { started: [played.id], groups: mergedAt6837, coordinates })).toEqual([
      { fromId: fresh.id, retiredInto: played.id },
    ]);
  });

  // #620 risk review 7 (coordinator ruling): a merged lineage gets exactly what
  // an unsplit fleet would, whatever group number survives and wherever the
  // parts rejoined.
  it('retires an older Unstable Star arrival that a lineage attempt in a later cycle supersedes (#620, D7-S1 P2a)', () => {
    const coordinates = { ...atRegroup, aegis: '8378', shepherd: '8378' };
    const older = arrival('fleet-1', '8378', 'aegis', 3, true);
    const played = arrival('fleet-2', '8378', 'shepherd', 4, true);
    expect(partition([older, played], { started: [played.id], groups: mergedAt6837, coordinates })).toEqual([
      { fromId: older.id, retiredInto: played.id },
    ]);
  });

  const rejoinedAt1413: readonly FleetGroupRecord[] = [
    { id: 'fleet-1', vesselIds: ['aegis', 'shepherd', 'dione', 'icebreaker', 'quellon', 'refinery-124'], memberUids: [],
      mergedGroupIds: ['fleet-2'] }];
  const allAt1413: Readonly<Record<string, string>> = { aegis: '1413', shepherd: '1413', dione: '1413',
    icebreaker: '1413', quellon: '1413', 'refinery-124': '1413' };

  it('retires the survivor\'s arrival at a site an absorbed part played, though the parts rejoined elsewhere (#620, D7-S2 P1a)', () => {
    const played = arrival('fleet-2', '6837', 'shepherd', 3);
    const fresh = arrival('fleet-1', '6837', 'aegis', 4);
    expect(partition([played, fresh], { started: [played.id], groups: rejoinedAt1413, coordinates: allAt1413 }))
      .toEqual([{ fromId: fresh.id, retiredInto: played.id }]);
  });

  it('retires an absorbed part\'s arrival at a site the survivor played, though the parts rejoined elsewhere (#620, D7-S2 P1b)', () => {
    const played = arrival('fleet-1', '6837', 'shepherd', 3);
    const fresh = arrival('fleet-2', '6837', 'aegis', 4);
    expect(partition([played, fresh], { started: [played.id], groups: rejoinedAt1413, coordinates: allAt1413 }))
      .toEqual([{ fromId: fresh.id, retiredInto: played.id }]);
  });

  it('carries an absorbed part\'s unplayed arrival into the surviving group wherever the parts rejoined (#620, D7-S2)', () => {
    const fresh = arrival('fleet-2', '6837', 'aegis', 4);
    expect(partition([fresh], { groups: rejoinedAt1413, coordinates: allAt1413 })).toEqual([
      { fromId: fresh.id, opportunity: movedTo(fresh, 'fleet-1', 'arrival-fleet-1-A-6837') },
    ]);
  });

  it('retires an absorbed part\'s older Unstable Star arrival that its own later attempt superseded (#620, D7R-N2 P6)', () => {
    const older = arrival('fleet-2', '8378', 'shepherd', 3, true);
    const played = arrival('fleet-2', '8378', 'shepherd', 4, true);
    expect(partition([older, played], { started: [played.id], groups: rejoinedAt1413, coordinates: allAt1413 }))
      .toEqual([{ fromId: older.id, retiredInto: played.id }]);
  });

  it('retires a cycle-scoped Unstable Star arrival into the same cycle of the group it joins', () => {
    const coordinates = { ...atRegroup, aegis: '8378', shepherd: '8378' };
    const aegis = arrival('fleet-1', '8378', 'aegis', 4, true);
    const shepherd = arrival('fleet-2', '8378', 'shepherd', 4, true);
    expect(partition([aegis, shepherd], { coordinates })).toEqual([
      { fromId: shepherd.id, retiredInto: 'arrival-fleet-1-A-8378-cycle-4' },
    ]);
  });
});

describe('group first-arrival mission eligibility', () => {
  it('creates one chart-bound opportunity for a newly reached printed mission system', () => {
    const opportunity = firstArrivalMissionOpportunity(base);

    expect(opportunity).toEqual({
      type: 'mission-opportunity',
      status: 'available',
      id: 'arrival-fleet-1-A-1413',
      groupId: 'fleet-1',
      chart: 'A',
      coordinate: '1413',
      siteCode: 'A',
      sourceShipId: 'aegis',
      sourceTransitionId: 'navigation-arrival-1',
      sourceCycle: 2,
    });
    expect(missionOpportunityDocumentPath('s1', opportunity!.id))
      .toBe('sessions/s1/missionOpportunities/arrival-fleet-1-A-1413');
  });

  it('does not create another opportunity after any vessel in the group reached that system', () => {
    const systemHistory: SystemHistory = {
      dione: {
        '1413': {
          coordinate: '1413',
          discovery: { id: 'navigation-prior-0', occurredAt: '2026-09-22T00:00:00.000Z' },
          attempts: [], hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
        },
      },
    };

    expect(firstArrivalMissionOpportunity({ ...base, systemHistory })).toBeUndefined();
    expect(firstArrivalMissionOpportunity({
      ...base,
      movedShipId: 'dione',
      coordinates: { aegis: '1413', dione: '0000' },
    })).toBeUndefined();
  });

  it('creates one Unstable Star opportunity per cycle after the group leaves and returns', () => {
    const systemHistory: SystemHistory = {
      dione: {
        '8378': {
          coordinate: '8378',
          discovery: { id: 'navigation-prior-star', occurredAt: '2026-09-21T00:00:00.000Z' },
          attempts: [{ id: 'attempt-cycle-1', occurredAt: '2026-09-21T00:01:00.000Z' }],
          hazards: [], rewards: [{ id: 'reward-cycle-1', occurredAt: '2026-09-21T00:02:00.000Z' }],
          clearedThreats: [], candidateProgress: [],
        },
      },
    };

    const cycleTwo = firstArrivalMissionOpportunity({
      ...base,
      destination: '8378',
      cycle: 2,
      systemHistory,
    });
    expect(cycleTwo).toMatchObject({
      id: 'arrival-fleet-1-A-8378-cycle-2',
      siteCode: 'J',
      sourceCycle: 2,
    });
    expect(firstArrivalMissionOpportunity({
      ...base,
      destination: '8378',
      cycle: 3,
      systemHistory,
    })).toMatchObject({ id: 'arrival-fleet-1-A-8378-cycle-3', sourceCycle: 3 });
  });

  it('keeps Unstable Star cycle eligibility group-local and requires the group to leave first', () => {
    expect(firstArrivalMissionOpportunity({
      ...base,
      destination: '8378',
      coordinates: { aegis: '0000', dione: '8378' },
    })).toBeUndefined();

    const first = firstArrivalMissionOpportunity({ ...base, destination: '8378' });
    const duplicateTransition = firstArrivalMissionOpportunity({
      ...base,
      destination: '8378',
      sourceTransitionId: 'jump-another-arrival',
    });
    expect(duplicateTransition?.id).toBe(first?.id);
  });

  it('keeps first arrival group-local when another fleet has visited the same system', () => {
    const systemHistory: SystemHistory = {
      aegis: {
        '1413': {
          coordinate: '1413',
          discovery: { id: 'navigation-other-0', occurredAt: '2026-09-22T00:00:00.000Z' },
          attempts: [], hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
        },
      },
    };
    const splitGroup: FleetGroupRecord = {
      id: 'fleet-2', vesselIds: ['quellon'], memberUids: ['quinn'],
    };

    expect(firstArrivalMissionOpportunity({
      ...base,
      group: splitGroup,
      movedShipId: 'quellon',
      coordinates: { aegis: '1413', quellon: '0000' },
      systemHistory,
    })).toMatchObject({ id: 'arrival-fleet-2-A-1413', groupId: 'fleet-2', siteCode: 'A' });
  });

  it('uses the locked chart and excludes the origin and New Eden candidates', () => {
    expect(firstArrivalMissionOpportunity({ ...base, chart: 'B' }))
      .toMatchObject({ chart: 'B', siteCode: 'L' });
    expect(firstArrivalMissionOpportunity({ ...base, destination: '0000' })).toBeUndefined();
    expect(firstArrivalMissionOpportunity({ ...base, destination: '6798' })).toBeUndefined();
  });

  it('rejects malformed group and movement authority', () => {
    expect(() => firstArrivalMissionOpportunity({
      ...base,
      group: { ...group, id: 'fleet' },
    })).toThrow(/group/i);
    expect(() => firstArrivalMissionOpportunity({ ...base, movedShipId: 'quellon' }))
      .toThrow(/moving ship/i);
    expect(() => firstArrivalMissionOpportunity({ ...base, cycle: -1 })).toThrow(/cycle/i);
  });

  it('accepts only a stored opportunity bound to the computed arrival identity', () => {
    const opportunity = firstArrivalMissionOpportunity(base)!;
    const stored = { ...opportunity, sessionId: 's1', createdAt: 'server-time' };

    expect(parseStoredMissionOpportunity(stored, 's1', opportunity)).toEqual(opportunity);
    for (const malformed of [
      { ...stored, sessionId: 's2' },
      { ...stored, groupId: 'fleet-2' },
      { ...stored, chart: 'B' },
      { ...stored, coordinate: '5143' },
      { ...stored, siteCode: 'L' },
      { ...stored, sourceShipId: '' },
      { ...stored, sourceShipId: 'forged-ship' },
      { ...stored, sourceTransitionId: '' },
      { ...stored, sourceTransitionId: 'anything' },
      { ...stored, sourceTransitionId: 'navigation-move/1' },
      { ...stored, sourceCycle: -1 },
    ]) {
      expect(() => parseStoredMissionOpportunity(malformed, 's1', opportunity)).toThrow(/stored/i);
    }
  });

  it('rejects a stored Unstable Star opportunity whose source cycle conflicts with its identity', () => {
    const opportunity = firstArrivalMissionOpportunity({ ...base, destination: '8378' })!;
    expect(() => parseStoredMissionOpportunity({
      ...opportunity,
      sessionId: 's1',
      sourceCycle: opportunity.sourceCycle + 1,
    }, 's1', opportunity)).toThrow(/stored/i);
  });

  it('validates a legacy Unstable Star identity without treating an older cycle as malformed', () => {
    const opportunity = firstArrivalMissionOpportunity({ ...base, destination: '8378', cycle: 3 })!;
    const legacy = legacyCycleRepeatableMissionOpportunity(opportunity)!;
    expect(legacy.id).toBe('arrival-fleet-1-A-8378');
    expect(parseStoredMissionOpportunity({
      ...legacy,
      sessionId: 's1',
      sourceCycle: 2,
    }, 's1', legacy, 'any')).toMatchObject({
      id: 'arrival-fleet-1-A-8378',
      sourceCycle: 2,
    });
  });

  it('creates one hidden-difficulty Wolf Supply Outpost opportunity per cycle', () => {
    const systemHistory: SystemHistory = {
      dione: {
        '6943': {
          coordinate: '6943',
          discovery: { id: 'navigation-prior-outpost', occurredAt: '2026-09-21T00:00:00.000Z' },
          attempts: [{ id: 'attempt-cycle-1', occurredAt: '2026-09-21T00:01:00.000Z' }],
          hazards: [], rewards: [{ id: 'reward-cycle-1', occurredAt: '2026-09-21T00:02:00.000Z' }],
          clearedThreats: [], candidateProgress: [],
        },
      },
    };
    const opportunity = firstArrivalMissionOpportunity({
      ...base,
      destination: '6943',
      cycle: 2,
      systemHistory,
    });

    expect(opportunity).toEqual({
      type: 'mission-opportunity',
      status: 'available',
      id: 'arrival-fleet-1-A-6943-cycle-2',
      groupId: 'fleet-1',
      chart: 'A',
      coordinate: '6943',
      siteCode: 'K',
      sourceShipId: 'aegis',
      sourceTransitionId: 'navigation-arrival-1',
      sourceCycle: 2,
    });
    expect(JSON.stringify(opportunity)).not.toMatch(/difficulty|secret|multiplier/i);
    expect(() => parseStoredMissionOpportunity({
      ...opportunity,
      sessionId: 's1',
      sourceCycle: 3,
    }, 's1', opportunity!)).toThrow(/stored/i);
  });
});
