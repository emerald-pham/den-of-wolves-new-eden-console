import { describe, expect, it } from 'vitest';
import {
  applyAwayMissionLifecycleCommand,
  createAwayMissionLifecycleRecord,
  projectAwayMissionPrivateState,
  projectAwayMissionPublicState,
  missionBlocksCommittedCraftMovement,
  markAwayMissionOverrun,
  type AwayMissionLifecycleRecord,
} from './awayMissionLifecycleAdapter';
import { missionDeck, missionDeckStateFromCards } from './missionDeck';
import { createMissionLifecycleState } from './missionLifecycle';

// Fixtures are valid by construction; a null record is a broken fixture, not a case under test.
function requireRecord(record: AwayMissionLifecycleRecord | null): AwayMissionLifecycleRecord {
  if (!record) throw new Error('Expected a valid away mission record fixture.');
  return record;
}

function fixture() {
  const cards = missionDeck();
  const prefixIds = ['10♥', '10♦', 'A♥', 'A♦'];
  const prefix = prefixIds.map((id) => cards.find((card) => card.id === id)!);
  const prefixSet = new Set(prefixIds);
  const deckState = missionDeckStateFromCards([
    ...prefix,
    ...cards.filter(({ id }) => !prefixSet.has(id)),
  ]);
  const lifecycle = createMissionLifecycleState({
    missionId: 'mission-1',
    siteCode: 'D',
    leaderUid: 'alice',
    participants: [
      { uid: 'alice', roleId: 'wing-commander' },
      { uid: 'bob', roleId: 'capybara-small-captain' },
    ],
    availableCarrierCraftIds: ['starlight', 'highwall'],
    deckState,
    dealtCount: 2,
    initialCards: [
      { participantUid: 'alice', cardId: '10♥' },
      { participantUid: 'bob', cardId: '10♦' },
    ],
  });
  if (!lifecycle) throw new Error('Expected valid lifecycle fixture.');
  return requireRecord(createAwayMissionLifecycleRecord({
    sessionId: 'session-1',
    groupId: 'fleet-1',
    sourceCycle: 3,
    lifecycle,
    participantCrafts: [
      { participantUid: 'alice', craftIds: ['starlight'] },
      { participantUid: 'bob', craftIds: ['capybara-small'] },
    ],
  }));
}

function warriorFixture() {
  const lifecycle = createMissionLifecycleState({
    missionId: 'mission-warrior',
    siteCode: 'D',
    leaderUid: 'alice',
    participants: [
      { uid: 'alice', roleId: 'wing-commander' },
      { uid: 'bob', roleId: 'warrior-captain' },
    ],
    availableCarrierCraftIds: ['starlight', 'highwall'],
    deckState: missionDeckStateFromCards(missionDeck()),
    dealtCount: 2,
    initialCards: [
      { participantUid: 'alice', cardId: 'A♥' },
      { participantUid: 'bob', cardId: '4♥' },
    ],
  });
  if (!lifecycle) throw new Error('Expected valid Warrior mission fixture.');
  return requireRecord(createAwayMissionLifecycleRecord({
    sessionId: 'session-1',
    groupId: 'fleet-1',
    sourceCycle: 3,
    lifecycle,
    participantCrafts: [
      { participantUid: 'alice', craftIds: ['starlight'] },
      { participantUid: 'bob', craftIds: ['warrior'] },
    ],
  }));
}

function hummingbirdFixture() {
  const deckState = fixture().lifecycle.deckState;
  const lifecycle = createMissionLifecycleState({
    missionId: 'mission-hummingbird',
    siteCode: 'C',
    leaderUid: 'explorer',
    participants: [{ uid: 'explorer', roleId: 'quellon-explorer' }],
    availableCarrierCraftIds: ['hummingbird'],
    deckState,
    dealtCount: 1,
    initialCards: [{ participantUid: 'explorer', cardId: '10♥' }],
  });
  if (!lifecycle) throw new Error('Expected valid Hummingbird mission fixture.');
  return requireRecord(createAwayMissionLifecycleRecord({
    sessionId: 'session-1',
    groupId: 'fleet-1',
    sourceCycle: 3,
    lifecycle,
    participantCrafts: [{ participantUid: 'explorer', craftIds: ['hummingbird'] }],
  }));
}

function boaReclamationFixture() {
  const orderedCards = ['10♥', '10♦', 'A♥', ...missionDeck()
    .map(({ id }) => id).filter((id) => !['10♥', '10♦', 'A♥'].includes(id))];
  const deckState = missionDeckStateFromCards(orderedCards.map((id) =>
    missionDeck().find((card) => card.id === id)!));
  const lifecycle = createMissionLifecycleState({
    missionId: 'mission-boa-reclamation',
    siteCode: 'D',
    leaderUid: 'boa-player',
    participants: [{ uid: 'boa-player', roleId: 'capybara-recycler' }],
    availableCarrierCraftIds: ['boa'],
    deckState,
    dealtCount: 1,
    initialCards: [{ participantUid: 'boa-player', cardId: '10♥' }],
  });
  if (!lifecycle) throw new Error('Expected valid Boa reclamation lifecycle fixture.');
  return requireRecord(createAwayMissionLifecycleRecord({
    sessionId: 'session-boa',
    groupId: 'fleet-1',
    sourceCycle: 3,
    lifecycle,
    participantCrafts: [{ participantUid: 'boa-player', craftIds: ['boa'] }],
    boaReclamation: { actorUid: 'boa-player', opportunityId: 'D-1' },
  } as never));
}

function boaSeventeenDifficultyFixture(facilitatorCardId: '4♣' | '5♣') {
  const reserved = new Set(['4♥', '4♦', facilitatorCardId]);
  const orderedCards = ['4♥', '4♦', facilitatorCardId, ...missionDeck()
    .map(({ id }) => id).filter((id) => !reserved.has(id))];
  const deckState = missionDeckStateFromCards(orderedCards.map((id) =>
    missionDeck().find((card) => card.id === id)!));
  const lifecycle = createMissionLifecycleState({
    missionId: 'mission-boa-seventeen',
    siteCode: 'A',
    leaderUid: 'boa-player',
    participants: [{ uid: 'boa-player', roleId: 'capybara-recycler' }],
    availableCarrierCraftIds: ['boa'],
    deckState,
    dealtCount: 1,
    initialCards: [{ participantUid: 'boa-player', cardId: '4♥' }],
  });
  if (!lifecycle) throw new Error('Expected valid 17-difficulty Boa lifecycle fixture.');
  return requireRecord(createAwayMissionLifecycleRecord({
    sessionId: 'session-boa-seventeen',
    groupId: 'fleet-1',
    sourceCycle: 3,
    lifecycle,
    participantCrafts: [{ participantUid: 'boa-player', craftIds: ['boa'] }],
    boaReclamation: { actorUid: 'boa-player', opportunityId: 'A-1' },
  } as never));
}

function act(
  record: ReturnType<typeof fixture>,
  type: string,
  command: Record<string, unknown>,
  actorUid: string,
  authority: Record<string, unknown> = {},
) {
  return applyAwayMissionLifecycleCommand(record, {
    type,
    requestId: `${type}-${record.revision}-${actorUid}`,
    expectedRevision: record.revision,
    ...command,
  } as never, {
    actorUid,
    isActiveGm: false,
    teamPhase: false,
    currentCycle: 3,
    legalDropOffShipIds: ['aegis'],
    ...authority,
  } as never);
}

describe('away-mission lifecycle adapter', () => {
  it('projects a private assignment commitment even when the participant had no remaining cards', () => {
    let record = act(fixture(), 'openDiscards', {}, 'gm', { isActiveGm: true }).record!;
    record = act(record, 'discardCard', { cardId: '10♥' }, 'alice').record!;
    record = act(record, 'discardCard', { cardId: '10♦' }, 'bob').record!;
    record = act(record, 'assignCards', { placements: [] }, 'alice').record!;
    expect(projectAwayMissionPrivateState(record, 'alice')).toMatchObject({ assignmentCommitted: true });
    expect(projectAwayMissionPrivateState(record, 'bob')).toMatchObject({ assignmentCommitted: false });
    expect(projectAwayMissionPublicState(record)).not.toHaveProperty('assignmentCommitted');
  });
  it('projects only the current participant hand and withholds all unrevealed card identities from the public state', () => {
    const record = fixture();
    const publicState = projectAwayMissionPublicState(record);
    const alice = projectAwayMissionPrivateState(record, 'alice');
    const bob = projectAwayMissionPrivateState(record, 'bob');

    expect(publicState).toMatchObject({ missionId: 'mission-1', phase: 'awaiting-card-selection' });
    expect(JSON.stringify(publicState)).not.toMatch(/10♥|10♦|cardId|cardTotal|value/);
    expect(alice?.cards.map(({ id }) => id)).toEqual(['10♥']);
    expect(bob?.cards.map(({ id }) => id)).toEqual(['10♦']);
    expect(JSON.stringify(alice)).not.toContain('10♦');
    expect(JSON.stringify(bob)).not.toContain('10♥');
  });

  it('records only a participant card-request count and rejects a leader distribution by a non-leader', () => {
    const record = fixture();
    const request = act(record, 'requestExtraCards', { count: 1 }, 'bob');
    expect(request.status).toBe('committed');
    expect(request.record?.lifecycle.requestsByParticipant).toEqual([
      { participantUid: 'bob', count: 1 },
    ]);
    expect(JSON.stringify(request.record)).not.toMatch(/reason|why/);

    const unauthorized = act(request.record!, 'distributeExtraCard', {
      participantUid: 'bob', opportunityId: 'D-1',
    }, 'bob');
    expect(unauthorized.status).toBe('denied');
    expect(unauthorized.record).toBeUndefined();
  });

  it('replays the exact same command without increasing the revision and fails closed on a mismatched replay', () => {
    const record = fixture();
    const command = {
      type: 'requestExtraCards', requestId: 'request-bob-1', expectedRevision: 0, count: 1,
    } as const;
    const authority = {
      actorUid: 'bob', isActiveGm: false, teamPhase: false, currentCycle: 3,
      legalDropOffShipIds: ['aegis'],
    };
    const committed = applyAwayMissionLifecycleCommand(record, command, authority as never);
    const replayed = applyAwayMissionLifecycleCommand(committed.record!, command, authority as never);
    expect(committed.status).toBe('committed');
    expect(replayed.status).toBe('replayed');
    expect(replayed.record).toEqual(committed.record);

    const mismatched = applyAwayMissionLifecycleCommand(committed.record!, {
      ...command, count: 2,
    }, authority as never);
    expect(mismatched.status).toBe('denied');
    expect(mismatched.record).toBeUndefined();
  });

  it('fails closed when server authority is malformed or a client adds authority fields to its command', () => {
    const record = fixture();
    const command = {
      type: 'openDiscards', requestId: 'malformed-authority', expectedRevision: 0,
    } as const;
    const malformedAuthority = applyAwayMissionLifecycleCommand(record, command, {
      actorUid: 'gm', isActiveGm: 'true', teamPhase: false, currentCycle: 3,
      legalDropOffShipIds: [],
    } as never);
    expect(malformedAuthority.status).toBe('denied');

    const forgedCommand = applyAwayMissionLifecycleCommand(record, {
      ...command, requestId: 'client-authority', isActiveGm: true,
    } as never, {
      actorUid: 'gm', isActiveGm: false, teamPhase: false, currentCycle: 3,
      legalDropOffShipIds: [],
    });
    expect(forgedCommand.status).toBe('denied');
  });

  it('rejects malformed persisted participant bindings and a terminal status without a resolved lifecycle', () => {
    const record = fixture();
    const duplicateBinding = {
      ...record,
      participantCrafts: [
        { participantUid: 'alice', craftIds: ['starlight'] },
        { participantUid: 'alice', craftIds: ['highwall'] },
      ],
    } as never;
    expect(projectAwayMissionPublicState(duplicateBinding)).toBeNull();
    expect(projectAwayMissionPrivateState(duplicateBinding, 'alice')).toBeNull();

    const falseTerminal = {
      ...record,
      status: 'resolved',
      outcomes: [],
      rewards: [],
      specialRewards: [],
    } as never;
    expect(projectAwayMissionPublicState(falseTerminal)).toBeNull();
  });

  it('consumes the Warrior hand privately and keeps its per-card salvage award in leader custody', () => {
    let record = warriorFixture()!;
    const opened = act(record, 'openDiscards', {}, 'gm', { isActiveGm: true });
    expect(opened.status).toBe('committed');
    record = opened.record!;

    const salvage = act(record, 'reclamatorSalvage', {
      opportunityId: 'D-1', choices: [{ cardId: '4♥', resource: 'food' }],
    }, 'bob');
    expect(salvage.status).toBe('committed');
    record = salvage.record!;
    expect(projectAwayMissionPrivateState(record, 'bob')).toMatchObject({
      reclamatorSalvage: { opportunityId: 'D-1', choices: [{ cardId: '4♥', resource: 'food' }] },
    });
    expect(JSON.stringify(projectAwayMissionPublicState(record, 'alice'))).not.toMatch(/4♥|cardId|choices/);

    const aliceDiscard = act(record, 'discardCard', { cardId: 'A♥' }, 'alice');
    expect(aliceDiscard.status).toBe('committed');
    record = aliceDiscard.record!;
    expect(record.lifecycle.phase).toBe('assignment-ready');
    const aliceAssignment = act(record, 'assignCards', { placements: [] }, 'alice');
    expect(aliceAssignment.status).toBe('committed');
    record = aliceAssignment.record!;
    const dealt = act(record, 'addFacilitatorCards', {}, 'gm', {
      isActiveGm: true, randomIndex: () => 0,
    });
    expect(dealt.status).toBe('committed');
    record = dealt.record!;
    const resolved = act(record, 'resolve', {}, 'gm', {
      isActiveGm: true, bonusSources: [], secretD6Rolls: {},
    });
    expect(resolved.status).toBe('committed');
    expect(resolved.record?.specialRewards).toEqual([{ opportunityId: 'D-1', resources: { food: 1, materials: 1 } }]);
    expect(resolved.record?.custody).toMatchObject({ status: 'mission-leader', holderUid: 'alice' });
  });

  it('derives the Hummingbird bonus from the accepted craft snapshot and applies it only to its contribution', () => {
    let record = hummingbirdFixture()!;
    const request = act(record, 'requestExtraCards', { count: 1 }, 'explorer');
    expect(request.status).toBe('committed');
    record = request.record!;
    const allocation = act(record, 'distributeExtraCard', {
      participantUid: 'explorer', opportunityId: 'C-1',
    }, 'explorer');
    expect(allocation.status).toBe('committed');
    record = allocation.record!;
    const opened = act(record, 'openDiscards', {}, 'gm', { isActiveGm: true });
    expect(opened.status).toBe('committed');
    record = opened.record!;
    const discarded = act(record, 'discardCard', { cardId: '10♥' }, 'explorer');
    expect(discarded.status).toBe('committed');
    record = discarded.record!;
    const assigned = act(record, 'assignCards', {
      placements: [{ cardId: '10♦', opportunityId: 'C-1' }],
    }, 'explorer');
    expect(assigned.status).toBe('committed');
    record = assigned.record!;
    const dealt = act(record, 'addFacilitatorCards', {}, 'gm', {
      isActiveGm: true, randomIndex: () => 0,
    });
    expect(dealt.status).toBe('committed');
    record = dealt.record!;
    const resolved = act(record, 'resolve', {}, 'gm', {
      isActiveGm: true, bonusSources: [], secretD6Rolls: {},
    });
    expect(resolved.status).toBe('committed');
    expect(resolved.record?.outcomes?.find(({ opportunityId }) => opportunityId === 'C-1')).toMatchObject({
      total: 24,
      bonusTotal: 4,
      bonusBreakdown: expect.arrayContaining([
        expect.objectContaining({ participantUid: 'explorer', source: { kind: 'craft', id: 'hummingbird' }, trait: 'exploration', amount: 3 }),
        expect.objectContaining({ participantUid: 'explorer', source: { kind: 'craft', id: 'hummingbird' }, trait: 'mining', amount: 1 }),
      ]),
    });
    expect(resolved.record?.outcomes?.find(({ opportunityId }) => opportunityId === 'C-2')).toMatchObject({
      contributorCount: 0, bonusTotal: 0, outcome: 'automatic-failure',
    });
  });

  it('commits the PDF Colonel assignment once and applies the printed Escort Wing bonus only where the Colonel contributed', () => {
    const resolveColonelMission = (placements: readonly { cardId: string; opportunityId: string }[]) => {
      const lifecycle = createMissionLifecycleState({
        missionId: 'mission-pdf',
        siteCode: 'L',
        leaderUid: 'colonel',
        participants: [{ uid: 'colonel', roleId: 'refinery-124-pdf-colonel' }],
        availableCarrierCraftIds: ['pdf-escort-fighter-wing'],
        deckState: fixture().lifecycle.deckState,
        dealtCount: 1,
        initialCards: [{ participantUid: 'colonel', cardId: '10♥' }],
      });
      if (!lifecycle) throw new Error('Expected valid PDF Colonel mission fixture.');
      let record = requireRecord(createAwayMissionLifecycleRecord({
        sessionId: 'session-1',
        groupId: 'fleet-1',
        sourceCycle: 3,
        lifecycle,
        participantCrafts: [{ participantUid: 'colonel', craftIds: ['pdf-escort-fighter-wing'] }],
      }));
      const step = (type: string, command: Record<string, unknown>, actorUid: string, authority = {}) => {
        const result = act(record, type, command, actorUid, authority);
        expect(result.status).toBe('committed');
        record = result.record!;
      };
      step('requestExtraCards', { count: 2 }, 'colonel');
      step('distributeExtraCard', { participantUid: 'colonel', opportunityId: 'L-1' }, 'colonel');
      step('distributeExtraCard', { participantUid: 'colonel', opportunityId: 'L-2' }, 'colonel');
      step('openDiscards', {}, 'gm', { isActiveGm: true });
      step('discardCard', { cardId: '10♥' }, 'colonel');

      const assignment = {
        type: 'assignCards', requestId: 'colonel-assignment', expectedRevision: record.revision, placements,
      } as const;
      const authority = {
        actorUid: 'colonel', isActiveGm: false, teamPhase: false, currentCycle: 3, legalDropOffShipIds: ['aegis'],
      };
      const committed = applyAwayMissionLifecycleCommand(record, assignment as never, authority as never);
      expect(committed.status).toBe('committed');
      const retried = applyAwayMissionLifecycleCommand(committed.record!, assignment as never, authority as never);
      expect(retried.status).toBe('replayed');
      expect(retried.record).toEqual(committed.record);
      expect(applyAwayMissionLifecycleCommand(committed.record!, {
        ...assignment, requestId: 'colonel-second-assignment', expectedRevision: committed.record!.revision,
      } as never, authority as never).status).toBe('denied');
      record = committed.record!;
      expect(projectAwayMissionPrivateState(record, 'colonel')?.assignmentCommitted).toBe(true);

      step('addFacilitatorCards', {}, 'gm', { isActiveGm: true, randomIndex: () => 0 });
      step('resolve', {}, 'gm', { isActiveGm: true, bonusSources: [], secretD6Rolls: {} });
      return record.outcomes!;
    };
    const escortWing = { participantUid: 'colonel', source: { kind: 'craft', id: 'pdf-escort-fighter-wing' } };

    const rescueAndSalvage = resolveColonelMission([
      { cardId: '10♦', opportunityId: 'L-1' },
      { cardId: 'A♥', opportunityId: 'L-2' },
    ]);
    expect(rescueAndSalvage.find(({ opportunityId }) => opportunityId === 'L-1')).toMatchObject({
      bonusTotal: 1,
      bonusBreakdown: [expect.objectContaining({ ...escortWing, trait: 'salvage', amount: 1 })],
    });
    expect(rescueAndSalvage.find(({ opportunityId }) => opportunityId === 'L-2')).toMatchObject({
      bonusTotal: 2,
      bonusBreakdown: [expect.objectContaining({ ...escortWing, trait: 'searchAndRescue', amount: 2 })],
    });
    expect(rescueAndSalvage.find(({ opportunityId }) => opportunityId === 'L-3')).toMatchObject({ bonusTotal: 0 });

    const salvageAndScience = resolveColonelMission([
      { cardId: '10♦', opportunityId: 'L-1' },
      { cardId: 'A♥', opportunityId: 'L-3' },
    ]);
    expect(salvageAndScience.find(({ opportunityId }) => opportunityId === 'L-1')).toMatchObject({ bonusTotal: 1 });
    expect(salvageAndScience.find(({ opportunityId }) => opportunityId === 'L-2')).toMatchObject({ bonusTotal: 0 });
    expect(salvageAndScience.find(({ opportunityId }) => opportunityId === 'L-3')).toMatchObject({ bonusTotal: 0 });
  });

  it('freezes the Boa choice privately, halves only its selected task, and replaces even critical rewards with one Scrap', () => {
    let record = boaReclamationFixture();
    expect(record?.boaReclamation).toEqual({ actorUid: 'boa-player', opportunityId: 'D-1' });
    expect(projectAwayMissionPublicState(record!, 'boa-player')).not.toHaveProperty('boaReclamation');

    for (const [type, command, actorUid, authority] of [
      ['requestExtraCards', { count: 1 }, 'boa-player', {}],
      ['distributeExtraCard', { participantUid: 'boa-player', opportunityId: 'D-1' }, 'boa-player', {}],
      ['openDiscards', {}, 'gm', { isActiveGm: true }],
      ['discardCard', { cardId: '10♥' }, 'boa-player', {}],
      ['assignCards', { placements: [{ cardId: '10♦', opportunityId: 'D-1' }] }, 'boa-player', {}],
      ['addFacilitatorCards', {}, 'gm', { isActiveGm: true, randomIndex: () => 0 }],
    ] as const) {
      const result = act(record!, type, command, actorUid, authority);
      expect(result.status).toBe('committed');
      record = result.record!;
    }

    const resolved = act(record!, 'resolve', {}, 'gm', {
      isActiveGm: true, bonusSources: [], secretD6Rolls: {},
    });
    expect(resolved.status).toBe('committed');
    expect(resolved.record?.outcomes?.find(({ opportunityId }) => opportunityId === 'D-1')).toMatchObject({
      total: 20, difficulty: 7, criticalThreshold: 20, outcome: 'critical-success', rewardBranch: 'critical',
    });
    expect(resolved.record?.rewards?.find(({ opportunityId }) => opportunityId === 'D-1')).toEqual({
      opportunityId: 'D-1', branch: 'critical', resources: { scrap: 1 }, effects: [],
      bulkHaulageApplied: false,
    });
  });

  it.each([
    [8, '4♣', 'failure', 'none'],
    [9, '5♣', 'success', 'success'],
  ] as const)(
    'resolves total %s against the rounded-up Boa threshold ceil(17 / 2) = 9',
    (total, facilitatorCardId, expectedOutcome, rewardBranch) => {
      let record = boaSeventeenDifficultyFixture(facilitatorCardId);
      for (const [type, command, actorUid, authority] of [
        ['requestExtraCards', { count: 1 }, 'boa-player', {}],
        ['distributeExtraCard', { participantUid: 'boa-player', opportunityId: 'A-1' }, 'boa-player', {}],
        ['openDiscards', {}, 'gm', { isActiveGm: true }],
        ['discardCard', { cardId: '4♥' }, 'boa-player', {}],
        ['assignCards', { placements: [{ cardId: '4♦', opportunityId: 'A-1' }] }, 'boa-player', {}],
        ['addFacilitatorCards', {}, 'gm', { isActiveGm: true, randomIndex: () => 0 }],
      ] as const) {
        const result = act(record, type, command, actorUid, authority);
        expect(result.status).toBe('committed');
        record = result.record!;
      }

      const resolved = act(record, 'resolve', {}, 'gm', {
        isActiveGm: true, bonusSources: [], secretD6Rolls: {},
      });
      expect(resolved.status).toBe('committed');
      const calculatedOutcome = resolved.record?.outcomes?.find(({ opportunityId }) => opportunityId === 'A-1');
      expect(calculatedOutcome).toMatchObject({
        total, difficulty: 9, outcome: expectedOutcome, rewardBranch,
      });
      expect(projectAwayMissionPublicState(resolved.record!, 'boa-player')?.outcomes)
        .toEqual(expect.arrayContaining([expect.objectContaining({
          opportunityId: 'A-1', total, difficulty: 9, outcome: expectedOutcome,
        })]));
    },
  );

  it('keeps committed participant craft movement-locked through a Team Phase overrun until resolution', () => {
    const record = fixture();
    const overrun = markAwayMissionOverrun(record, true);
    expect(overrun.overrun).toBe(true);
    expect(missionBlocksCommittedCraftMovement(overrun, 'starlight')).toBe(true);
    expect(missionBlocksCommittedCraftMovement(overrun, 'capybara-small')).toBe(true);
    expect(missionBlocksCommittedCraftMovement(overrun, 'aegis')).toBe(false);

    const resolved = { ...overrun, status: 'resolved' as const };
    expect(missionBlocksCommittedCraftMovement(resolved, 'starlight')).toBe(false);
  });

  it('runs a complete private-card playthrough and gives the leader one revision-bound legal drop-off', () => {
    let record = fixture();
    const request = act(record, 'requestExtraCards', { count: 1 }, 'bob');
    expect(request.status).toBe('committed');
    record = request.record!;
    const allocation = act(record, 'distributeExtraCard', {
      participantUid: 'bob', opportunityId: 'D-1',
    }, 'alice');
    expect(allocation.status).toBe('committed');
    record = allocation.record!;
    const opened = act(record, 'openDiscards', {}, 'gm', { isActiveGm: true });
    expect(opened.status).toBe('committed');
    record = opened.record!;
    const aliceDiscard = act(record, 'discardCard', { cardId: '10♥' }, 'alice');
    expect(aliceDiscard.status).toBe('committed');
    record = aliceDiscard.record!;
    const bobDiscard = act(record, 'discardCard', { cardId: '10♦' }, 'bob');
    expect(bobDiscard.status).toBe('committed');
    record = bobDiscard.record!;
    const aliceAssignment = act(record, 'assignCards', { placements: [] }, 'alice');
    expect(aliceAssignment.status).toBe('committed');
    record = aliceAssignment.record!;
    const bobAssignment = act(record, 'assignCards', {
      placements: [{ cardId: 'A♥', opportunityId: 'D-1' }],
    }, 'bob');
    expect(bobAssignment.status).toBe('committed');
    record = bobAssignment.record!;
    const dealt = act(record, 'addFacilitatorCards', {}, 'gm', {
      isActiveGm: true, randomIndex: () => 0,
    });
    expect(dealt.status).toBe('committed');
    record = dealt.record!;
    const resolution = act(record, 'resolve', {}, 'gm', {
      isActiveGm: true,
      bonusSources: [],
      secretD6Rolls: {},
    });
    expect(resolution.status).toBe('committed');
    record = resolution.record!;
    expect(record.status).toBe('resolved');
    expect(record.rewards?.find(({ opportunityId }) => opportunityId === 'D-1')?.resources)
      .toEqual({ food: 11, water: 9 });
    expect(JSON.stringify(projectAwayMissionPublicState(record))).not.toMatch(/cardId|10♥|10♦|A♥|A♦/);

    const wrongLeader = act(record, 'dropOff', { shipId: 'aegis' }, 'bob');
    expect(wrongLeader.status).toBe('denied');
    const invalidShip = act(record, 'dropOff', { shipId: 'icebreaker' }, 'alice');
    expect(invalidShip.status).toBe('denied');
    const dropped = act(record, 'dropOff', { shipId: 'aegis' }, 'alice');
    expect(dropped.status).toBe('committed');
    expect(dropped.record?.status).toBe('complete');
    expect(dropped.record?.custody).toMatchObject({ status: 'dropped-off', shipId: 'aegis' });
  });
});

it('projects Reclamator eligibility only into the entitled Warrior participant private hand', () => {
  const record = warriorFixture();
  expect(projectAwayMissionPrivateState(record, 'bob')).toMatchObject({ canUseReclamator: true });
  expect(projectAwayMissionPrivateState(record, 'alice')).toMatchObject({ canUseReclamator: false });
  expect(projectAwayMissionPublicState(record, 'bob')).not.toHaveProperty('canUseReclamator');
});

it('binds one exploration application to a successful printed opportunity and keeps selected coordinates private', () => {
  let record = fixture();
  const send = (type: string, command: Record<string, unknown>, uid: string, authority = {}) => {
    const result = act(record, type, command, uid, authority);
    expect(result.status).toBe('committed');
    record = result.record!;
  };
  send('requestExtraCards', { count: 1 }, 'alice');
  send('requestExtraCards', { count: 1 }, 'bob');
  send('distributeExtraCard', { participantUid: 'alice', opportunityId: 'D-3' }, 'alice');
  send('distributeExtraCard', { participantUid: 'bob', opportunityId: 'D-3' }, 'alice');
  send('openDiscards', {}, 'gm', { isActiveGm: true });
  send('discardCard', { cardId: '10♥' }, 'alice');
  send('discardCard', { cardId: '10♦' }, 'bob');
  send('assignCards', { placements: [{ cardId: 'A♥', opportunityId: 'D-3' }] }, 'alice');
  send('assignCards', { placements: [{ cardId: 'A♦', opportunityId: 'D-3' }] }, 'bob');
  send('addFacilitatorCards', {}, 'gm', { isActiveGm: true, randomIndex: (upper: number) => upper - 1 });
  send('resolve', {}, 'gm', { isActiveGm: true });
  expect(record.rewards?.find(({ opportunityId }) => opportunityId === 'D-3')?.branch).toBe('success');
  expect(act(record, 'dropOff', { shipId: 'aegis' }, 'alice').status).toBe('denied');
  expect(act(record, 'exploreSystems', { opportunityId: 'D-3', targetCoordinates: ['4454', '5143'] }, 'alice').status).toBe('denied');
  send('exploreSystems', { opportunityId: 'D-3', targetCoordinates: ['4454', '5143'] }, 'gm', { isActiveGm: true });
  expect(projectAwayMissionPublicState(record)?.explorationAppliedOpportunityIds).toEqual(['D-3']);
  expect(JSON.stringify(projectAwayMissionPublicState(record))).not.toMatch(/4454|5143/);
  expect(act(record, 'exploreSystems', { opportunityId: 'D-3', targetCoordinates: ['4454', '5143'] }, 'gm', { isActiveGm: true }).status).toBe('denied');
  expect(act(record, 'dropOff', { shipId: 'aegis' }, 'alice').status).toBe('committed');
});
