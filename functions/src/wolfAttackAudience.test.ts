import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isWolfAttackMemberView,
  MEMBER_VIEW_FIELDS,
  projectWolfAttackMemberView,
  TARGETLESS_LAPSE_SOURCE_IDS,
} from './wolfAttackAudience';

const hiddenAttack = {
  type: 'wolf-attack-state',
  status: 'declared',
  attackId: 'wolf-attack-request-1',
  turn: 2,
  revision: 7,
  currentStep: 'medium-range',
  deadlineAt: '2026-10-02T20:00:00.000Z',
  declaredAt: '2026-10-02T19:30:00.000Z',
  preparation: {
    shipIds: ['wolf-destroyer', 'wolf-fighter-wing'],
    targetMode: 'pre-rolled',
    notes: 'Keep the players focused on Dione.',
  },
  calculationReceipt: {
    targeting: {
      rolls: [{ rosterIndex: 0, shipId: 'wolf-destroyer', initialDie: 2, finalDie: 2, target: 'dione' }],
    },
  },
  memberResults: [
    {
      range: 'long-range',
      status: 'committed',
      serverTime: '2026-10-02T19:34:00.000Z',
      sourceId: 'aegis:missile-launchers',
      targetId: 'dione',
      bearing: null,
      contactReference: 'ship:dione',
      effect: 'damage',
      outcome: { damage: 2, destroyed: false },
      rolls: [6],
      actorUid: 'private-actor',
      gmNote: 'Do not reveal the hidden ship list.',
    },
  ],
};

describe('Wolf attack audience projection', () => {
  const supportLabels = [
    ['highwall', 'Highwall Cannon'],
    ['gorgoneion-missile-array', 'Gorgoneion Missile Array'],
    ['boa', 'Boa Scrap Strike'],
  ] as const;
  const unassignedSupportResult = {
    status: 'committed', range: 'short-range', sourceId: 'highwall', targetId: null, bearing: null,
    contactReference: 'Highwall Cannon', effect: 'Highwall Cannon missed', outcome: { damage: 0 },
    serverTime: '2026-10-02T19:34:00.000Z',
  };

  it.each(supportLabels)('publishes a %s miss or unused hit without inventing a target', (sourceId, label) => {
    for (const range of ['long-range', 'medium-range', 'short-range']) {
      for (const effect of [`${label} missed`, `${label} hit had no distinct live contact`]) {
        const view = projectWolfAttackMemberView({ sessionId: 'session-1',
          state: { ...hiddenAttack, memberResults: [{ ...unassignedSupportResult, sourceId,
            range, contactReference: label, effect, rolls: [1], actorUid: 'private-actor' }] },
          serverTime: '2026-10-02T19:40:00.000Z' });
        expect(view.results).toEqual([{ range: range.replace('-range', ''), sourceId, targetId: null,
          bearing: null, contactReference: label, effect, outcome: { damage: 0 },
          serverTime: unassignedSupportResult.serverTime }]);
        expect(isWolfAttackMemberView(view)).toBe(true);
        expect(JSON.stringify(view)).not.toMatch(/rolls|private-actor|actorUid/);
      }
    }
  });

  it.each([
    ['foreign source', { sourceId: 'aegis-missile-launchers' }],
    ['boarding', { range: 'boarding' }],
    ['positive damage', { outcome: { damage: 1 } }],
    ['missing damage', { outcome: {} }],
    ['extra outcome', { outcome: { damage: 0, destroyed: false } }],
    ['private outcome', { outcome: { damage: 0, rolls: '1' } }],
    ['bearing', { bearing: 5 }],
    ['foreign label', { contactReference: 'Wolf contact 1' }],
    ['hit effect', { effect: 'Highwall Cannon hit' }],
    ['missing target', { targetId: undefined }],
    ['empty target', { targetId: '' }],
  ])('rejects a targetless support result with %s', (_label, patch) => {
    const result = { ...unassignedSupportResult, ...patch };
    expect(() => projectWolfAttackMemberView({ sessionId: 'session-1',
      state: { ...hiddenAttack, memberResults: [result] },
      serverTime: '2026-10-02T19:40:00.000Z' })).toThrow(/malformed/i);
    const valid = projectWolfAttackMemberView({ sessionId: 'session-1', state: hiddenAttack,
      serverTime: '2026-10-02T19:40:00.000Z' });
    const publicResult: Record<string, unknown> = { ...result };
    delete publicResult.status;
    expect(isWolfAttackMemberView({ ...valid, results: [publicResult] })).toBe(false);
  });

  // #596 (596-A3): a choice lost to a lapse before it named a target publishes no target.
  const lapseLines = [
    { status: 'committed', range: 'boarding', sourceId: 'boarding-lapse-commander', targetId: null, bearing: null,
      contactReference: 'Wolf Commander',
      effect: 'Wolf Commander did not lead the boarding; the Commander lost their fleet link before choosing',
      outcome: {}, serverTime: '2026-10-02T19:34:00.000Z' },
    { status: 'committed', range: 'targeting', sourceId: 'targeting-lapse-commander-rerolls', targetId: null,
      bearing: null, contactReference: 'Wolf Commander',
      effect: 'Wolf Commander targeting rerolls unused; the Commander lost their fleet link before choosing them',
      outcome: {}, serverTime: '2026-10-02T19:34:00.000Z' },
  ];
  it('publishes the targetless lines of Wolf Commander choices lost to a lapse (#596)', () => {
    const view = projectWolfAttackMemberView({ sessionId: 'session-1',
      state: { ...hiddenAttack, memberResults: lapseLines }, serverTime: '2026-10-02T19:40:00.000Z' });
    const published = lapseLines.map(({ range, sourceId, targetId, bearing, contactReference, effect, outcome,
      serverTime }) => ({ range, sourceId, targetId, bearing, contactReference, effect, outcome, serverTime }));
    // A member tab built before 0.5.97 rejects a view whose results hold a line it cannot read, so these
    // travel in `lapseResults`, a field older tabs drop, and `results` keeps the shapes they read.
    expect(view.results).toEqual([]);
    expect(view.lapseResults).toEqual(published);
    expect(isWolfAttackMemberView(view)).toBe(true);
    expect(isWolfAttackMemberView({ ...view, results: published, lapseResults: undefined })).toBe(false);
  });
  // #596 review N8: the Battle Sheet operator's targeting choices lost to a lapse are read like the others.
  const operatorLapseLines = [
    { status: 'committed', range: 'targeting', sourceId: 'targeting-lapse-enriched-warheads', targetId: null,
      bearing: null, contactReference: 'AEGIS Battle Sheet',
      effect: 'Enriched Warheads unused; the Executive Officer lost their fleet link before choosing them',
      outcome: {}, serverTime: '2026-10-02T19:33:00.000Z' },
    { status: 'committed', range: 'targeting', sourceId: 'targeting-lapse-command-and-control', targetId: null,
      bearing: null, contactReference: 'AEGIS Battle Sheet',
      effect: 'Command and Control unused; the Executive Officer lost their fleet link before choosing it',
      outcome: {}, serverTime: '2026-10-02T19:34:00.000Z' },
  ];
  it('publishes the targeting lines of the Battle Sheet operator choices lost to a lapse (#596 review N8)', () => {
    const view = projectWolfAttackMemberView({ sessionId: 'session-1',
      state: { ...hiddenAttack, memberResults: [...operatorLapseLines, lapseLines[1], lapseLines[0]] },
      serverTime: '2026-10-02T19:40:00.000Z' });
    expect(view.results).toEqual([]);
    expect(view.lapseResults?.map(({ sourceId }) => sourceId)).toEqual(['targeting-lapse-enriched-warheads',
      'targeting-lapse-command-and-control', 'targeting-lapse-commander-rerolls', 'boarding-lapse-commander']);
    expect(isWolfAttackMemberView(view)).toBe(true);
    for (const patch of [{ contactReference: 'Wolf Commander' }, { range: 'boarding' }, { targetId: 'aegis' }]) {
      expect(() => projectWolfAttackMemberView({ sessionId: 'session-1',
        state: { ...hiddenAttack, memberResults: [{ ...operatorLapseLines[1], ...patch }] },
        serverTime: '2026-10-02T19:40:00.000Z' })).toThrow(/malformed/i);
    }
  });
  // #596 review M1: a member attack view field the rules do not allow makes the whole view unreadable
  // for every member, so the rules allowlist and the projection's fields must stay the same set.
  it('lets members read every field the projection writes, and lapse lines only in the shape the validator admits (#596 review M1)', () => {
    const rules = readFileSync(join(__dirname, '..', '..', 'firestore.rules'), 'utf8');
    const clause = rules.slice(rules.indexOf('match /wolfAttackAudience/{projectionId} {'));
    const audience = clause.slice(0, clause.indexOf('allow list, write: if false;'));
    const hasOnly = audience.match(/keys\(\)\.hasOnly\(\[([^\]]*)\]\)/);
    expect(hasOnly).not.toBeNull();
    const allowed = [...hasOnly![1]!.matchAll(/'([^']+)'/g)].map(([, key]) => key);
    expect(new Set(allowed)).toEqual(new Set(MEMBER_VIEW_FIELDS));
    // The rules bound `lapseResults` as the validator does: a non-empty list, at most one line per source.
    expect(audience).toMatch(/resource\.data\.lapseResults is list/);
    expect(audience).toMatch(/resource\.data\.lapseResults\.size\(\) >= 1/);
    expect(audience.match(/resource\.data\.lapseResults\.size\(\) <= (\d+)/)?.[1])
      .toBe(String(TARGETLESS_LAPSE_SOURCE_IDS.length));
  });
  // #596 review N3: the validator keeps each lapse line where only the tabs that read it look.
  // Characterizations, not test-first.
  it('rejects a member view with a lapse line in the wrong list, or an empty lapse list (#596 review N3)', () => {
    const view = projectWolfAttackMemberView({ sessionId: 'session-1',
      state: { ...hiddenAttack, memberResults: lapseLines }, serverTime: '2026-10-02T19:40:00.000Z' });
    const { lapseResults, ...withoutLapse } = view;
    expect(isWolfAttackMemberView(withoutLapse)).toBe(true);
    expect(isWolfAttackMemberView({ ...withoutLapse, results: [...lapseResults!] })).toBe(false);
    expect(isWolfAttackMemberView({ ...withoutLapse, lapseResults: [] })).toBe(false);
    const relocation = { range: 'boarding', sourceId: 'boarding-lapse-pallas-relocation', targetId: 'aegis',
      bearing: null, contactReference: 'Pallas',
      effect: 'Pallas stayed docked; its holder lost their fleet link before choosing a relocation',
      outcome: {}, serverTime: '2026-10-02T19:35:00.000Z' };
    expect(isWolfAttackMemberView({ ...withoutLapse, results: [relocation] })).toBe(true);
    expect(isWolfAttackMemberView({ ...withoutLapse, lapseResults: [relocation] })).toBe(false);
  });
  it('rejects a member view that repeats a lapse line source (#596 review M1)', () => {
    const view = projectWolfAttackMemberView({ sessionId: 'session-1',
      state: { ...hiddenAttack, memberResults: lapseLines }, serverTime: '2026-10-02T19:40:00.000Z' });
    expect(isWolfAttackMemberView(view)).toBe(true);
    expect(isWolfAttackMemberView({ ...view, lapseResults: [...view.lapseResults!, view.lapseResults![0]] })).toBe(false);
    expect(() => projectWolfAttackMemberView({ sessionId: 'session-1',
      state: { ...hiddenAttack, memberResults: [...lapseLines, lapseLines[0]] },
      serverTime: '2026-10-02T19:40:00.000Z' })).toThrow(/malformed/i);
  });
  it('keeps the lines older member tabs read in results, beside the lines only newer tabs read (#596)', () => {
    const relocation = { status: 'committed', range: 'boarding', sourceId: 'boarding-lapse-pallas-relocation',
      targetId: 'aegis', bearing: null, contactReference: 'Pallas',
      effect: 'Pallas stayed docked; its holder lost their fleet link before choosing a relocation',
      outcome: {}, serverTime: '2026-10-02T19:35:00.000Z' };
    const view = projectWolfAttackMemberView({ sessionId: 'session-1',
      state: { ...hiddenAttack, memberResults: [lapseLines[1], ...hiddenAttack.memberResults, lapseLines[0], relocation] },
      serverTime: '2026-10-02T19:40:00.000Z' });
    expect(view.results.map((result) => result.sourceId)).toEqual(['aegis:missile-launchers', 'boarding-lapse-pallas-relocation']);
    expect(view.results.every((result) => typeof result.targetId === 'string' &&
      ['long', 'medium', 'short', 'boarding'].includes(result.range))).toBe(true);
    expect(view.lapseResults?.map((result) => result.sourceId))
      .toEqual(['targeting-lapse-commander-rerolls', 'boarding-lapse-commander']);
    expect(isWolfAttackMemberView(view)).toBe(true);
  });
  it.each([
    ['a targeting line from another source', { sourceId: 'targeting-lapse-other' }],
    ['a targeting line with a target', { targetId: 'aegis' }],
    ['a targeting line with an outcome', { outcome: { damage: 0 } }],
    ['a targeting line under another contact', { contactReference: 'AEGIS Battle Sheet' }],
    ['the Commander rerolls line at boarding', { range: 'boarding' }],
  ])('rejects %s (#596)', (_label, patch) => {
    expect(() => projectWolfAttackMemberView({ sessionId: 'session-1',
      state: { ...hiddenAttack, memberResults: [{ ...lapseLines[1], ...patch }] },
      serverTime: '2026-10-02T19:40:00.000Z' })).toThrow(/malformed/i);
  });

  it('publishes stable current progress and only committed audience-safe results', () => {
    const view = projectWolfAttackMemberView({
      sessionId: 'session-1',
      state: hiddenAttack,
      serverTime: '2026-10-02T19:40:00.000Z',
    });

    expect(view).toMatchObject({
      type: 'wolf-attack-member-view',
      schemaVersion: 1,
      sessionId: 'session-1',
      attackId: 'wolf-attack-request-1',
      turn: 2,
      revision: 7,
      status: 'declared',
      phase: 'active',
      currentStep: 'medium-range',
      range: 'medium',
      deadlineAt: '2026-10-02T20:00:00.000Z',
      serverTime: '2026-10-02T19:40:00.000Z',
      visibility: 'members',
      redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'],
      results: [{
        range: 'long', sourceId: 'aegis:missile-launchers', targetId: 'dione',
        bearing: null, contactReference: 'ship:dione', effect: 'damage',
        outcome: { damage: 2, destroyed: false }, serverTime: '2026-10-02T19:34:00.000Z',
      }],
    });
    expect(view).not.toHaveProperty('preparation');
    expect(view).not.toHaveProperty('calculationReceipt');
    expect(JSON.stringify(view)).not.toMatch(/wolf-destroyer|initialDie|private-actor|hidden ship list|rolls/);
    expect(isWolfAttackMemberView(view)).toBe(true);
  });

  it('omits results until a server-committed range receipt exists', () => {
    const view = projectWolfAttackMemberView({
      sessionId: 'session-1',
      state: { ...hiddenAttack, memberResults: undefined },
      serverTime: '2026-10-02T19:40:00.000Z',
    });

    expect(view.results).toEqual([]);
    expect(JSON.stringify(view)).not.toMatch(/wolf-destroyer|initialDie|rolls/);
  });

  it('accepts server map ordering without weakening the committed-result allowlist', () => {
    const view = projectWolfAttackMemberView({ sessionId: 'session-1', state: hiddenAttack,
      serverTime: '2026-10-02T19:40:00.000Z' });
    const result = view.results[0]!;
    // Firestore maps do not preserve the producer's JavaScript insertion order.
    const storedResult = Object.fromEntries(Object.entries({ ...result,
      outcome: { destroyed: false, damage: 2 } }).sort(([a], [b]) => a.localeCompare(b)));
    expect(isWolfAttackMemberView({ ...view, results: [storedResult] })).toBe(true);
    expect(isWolfAttackMemberView({ ...view, results: [{ ...storedResult, actorUid: 'private' }] })).toBe(false);
    expect(isWolfAttackMemberView({ ...view, results: [{ ...storedResult, rolls: [6] }] })).toBe(false);
    expect(isWolfAttackMemberView({ ...view, results: [{ ...storedResult,
      outcome: { damage: 2, destroyed: false, hidden: 'private' } }] })).toBe(false);
    expect(isWolfAttackMemberView({ ...view, results: [{ ...storedResult, range: 'long-range' }] })).toBe(false);
  });

  it('publishes only aggregate surviving and returning threat counts after resolution', () => {
    const view = projectWolfAttackMemberView({
      sessionId: 'session-1',
      state: { ...hiddenAttack, status: 'resolved', currentStep: 'resolved',
        calculationReceipt: { survivingWolfShips: [
          { instanceId: '0:wolf-fighter-wing', shipId: 'wolf-fighter-wing', target: 'aegis' },
          { instanceId: '1:wolf-destroyer', shipId: 'wolf-destroyer', target: 'dione' },
        ], returningInstanceIds: ['0:wolf-fighter-wing'] } },
      serverTime: '2026-10-02T19:40:00.000Z',
    });

    expect(view).toMatchObject({ currentStep: 'resolved', remainingThreatCount: 2, returningThreatCount: 1 });
    expect(JSON.stringify(view)).not.toMatch(/wolf-fighter-wing|wolf-destroyer|"(?:instanceId|target)"/);
    expect(isWolfAttackMemberView(view)).toBe(true);
  });

  it('names the server\'s AEGIS Battle Sheet operator to members while the attack is declared (#628 review R3)', () => {
    for (const battleSheetOperator of ['executive-officer', 'admiral'] as const) {
      const view = projectWolfAttackMemberView({ sessionId: 'session-1',
        state: { ...hiddenAttack, decisionSummary: { battleSheetOperator, commander: { status: 'pending' } } },
        serverTime: '2026-10-02T19:40:00.000Z' });
      expect(view).toMatchObject({ battleSheetOperator });
      expect(JSON.stringify(view)).not.toMatch(/commander/);
      expect(isWolfAttackMemberView(view)).toBe(true);
      expect(isWolfAttackMemberView({ ...view, battleSheetOperator: 'wing-commander' })).toBe(false);
    }
  });

  it('fails closed on malformed private state and rejects injected hidden fields', () => {
    expect(() => projectWolfAttackMemberView({
      sessionId: 'session-1',
      state: { ...hiddenAttack, revision: -1 },
      serverTime: '2026-10-02T19:40:00.000Z',
    })).toThrow(/malformed/i);

    expect(isWolfAttackMemberView({
      type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 's', attackId: 'a',
      turn: 1, revision: 1, status: 'declared', phase: 'active', currentStep: 'targeting',
      range: null, deadlineAt: '2026-10-02T20:00:00.000Z', serverTime: '2026-10-02T19:00:00.000Z',
      visibility: 'members', redaction: [], results: [], calculationReceipt: { rolls: [] },
    })).toBe(false);
  });
});

// #648: while the fleet is split, the attack view belongs to the attacked part.
// The declaration records that part on the attack; the view names it so the
// rules can let only that part read it. An unsplit attack names no part.
describe('Wolf attack audience for a split fleet', () => {
  const declared = { ...hiddenAttack, results: undefined };
  it('names the attacked part of a split fleet as the view\'s audience', () => {
    const view = projectWolfAttackMemberView({ sessionId: 'session-1',
      state: { ...declared, audienceGroupId: 'fleet-2' }, serverTime: '2026-10-02T19:35:00.000Z' });
    expect(view).toMatchObject({ audienceGroupId: 'fleet-2' });
    expect(isWolfAttackMemberView(view)).toBe(true);
    const unsplit = projectWolfAttackMemberView({ sessionId: 'session-1', state: declared,
      serverTime: '2026-10-02T19:35:00.000Z' });
    expect(unsplit).not.toHaveProperty('audienceGroupId');
  });

  it('refuses a malformed audience part', () => {
    for (const audienceGroupId of ['fleet-0', 'gm', 7, null]) {
      expect(() => projectWolfAttackMemberView({ sessionId: 'session-1',
        state: { ...declared, audienceGroupId }, serverTime: '2026-10-02T19:35:00.000Z' })).toThrow();
      const view = projectWolfAttackMemberView({ sessionId: 'session-1', state: declared,
        serverTime: '2026-10-02T19:35:00.000Z' });
      expect(isWolfAttackMemberView({ ...view, audienceGroupId })).toBe(false);
    }
  });
});

// #659 E5 / table parity C3-L: at the table the Wolf ship cards lie face up on the
// battle table once the attack is declared, and the range dice are rolled in the
// open. The attacked part sees each contact's card (type, damage left, what
// destroying it does at this range) once targets exist, and the locked dice faces
// only after the use/pass lock. Facilitator prep, actors and request ids never cross.
describe('Wolf attack contacts and locked dice for the attacked part (#659)', () => {
  const serverTime = '2026-10-02T19:40:00.000Z';
  const targetingRolls = [
    { rosterIndex: 0, shipId: 'wolf-destroyer', initialDie: 2, finalDie: 2, target: 'dione', modifiers: [] },
    { rosterIndex: 1, shipId: 'wolf-cruiser', initialDie: 1, finalDie: 1, target: 'aegis', modifiers: [] },
    { rosterIndex: 2, shipId: 'wolf-battlestation', initialDie: 4, finalDie: 4, target: 'quellon', modifiers: [] },
  ];
  const declaredAtTargeting = {
    type: 'wolf-attack-state', status: 'declared', attackId: 'wolf-attack-request-9', turn: 3, revision: 2,
    currentStep: 'targeting', deadlineAt: '2026-10-02T20:00:00.000Z',
    preparation: { shipIds: ['wolf-destroyer', 'wolf-cruiser', 'wolf-battlestation'], targetMode: 'pre-rolled',
      notes: 'Homing beacon origin: keep secret.', compositionKind: 'homing-beacon' },
    calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 3, step: 'targeting',
      targeting: { ring: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'], rolls: targetingRolls,
        modifierOrder: ['commander-reroll', 'target-shift', 'command-and-control-redirect'] } },
  };
  const atMedium = {
    ...declaredAtTargeting, currentStep: 'medium-range', revision: 6,
    combatRoster: [
      { instanceId: '0:wolf-destroyer', shipId: 'wolf-destroyer', target: 'dione', damageTaken: 0, destroyed: false },
      { instanceId: '1:wolf-cruiser', shipId: 'wolf-cruiser', target: 'icebreaker', damageTaken: 1, destroyed: false },
      { instanceId: '2:wolf-battlestation', shipId: 'wolf-battlestation', target: 'quellon', damageTaken: 6, destroyed: true },
    ],
    rangeReceipts: [{ range: 'long-range' }],
  };
  const mediumLock = {
    status: 'locked', range: 'medium-range', actorUid: 'xo-private-uid', actorRoleId: 'executive-officer',
    requestId: 'request-private-1', actionIds: ['aegis-missile-launchers-medium', 'aegis-point-defence-lasers-medium'],
    weaponActionIds: ['aegis-missile-launchers-medium', 'aegis-point-defence-lasers-medium'],
    lock: { range: 'medium-range', dice: [
      { actionId: 'aegis-missile-launchers-medium', sourceId: 'aegis-missile-launchers', range: 'medium-range',
        rolls: [6, 2, 5, 1], successes: 2, damage: 2, damagePerHit: 1 },
      { actionId: 'aegis-point-defence-lasers-medium', sourceId: 'aegis-point-defence-lasers', range: 'medium-range',
        rolls: [3, 4], successes: 1, damage: 1, damagePerHit: 1 },
    ] },
  };
  const longCommitted = {
    status: 'committed', range: 'long-range', actorUid: 'xo-private-uid', requestId: 'request-private-0',
    actionIds: ['aegis-missile-launchers-long'], weaponActionIds: ['aegis-missile-launchers-long'],
    lock: { range: 'long-range', dice: [{ actionId: 'aegis-missile-launchers-long', sourceId: 'aegis-missile-launchers',
      range: 'long-range', rolls: [], successes: 1, damage: 3, damagePerHit: 3 }] },
    assignments: [], committedAt: '2026-10-02T19:36:00.000Z',
  };

  it('shows each contact\'s Wolf ship type, target and damage left once the declaration has targets', () => {
    const view = projectWolfAttackMemberView({ sessionId: 'session-1', state: declaredAtTargeting, serverTime });
    expect(view.contacts).toEqual([
      { contactId: 'contact-1', wolfShipId: 'wolf-destroyer', targetShipId: 'dione',
        damageCapacity: 2, damageLeft: 2, destroyed: false },
      { contactId: 'contact-2', wolfShipId: 'wolf-cruiser', targetShipId: 'aegis',
        damageCapacity: 3, damageLeft: 3, destroyed: false },
      { contactId: 'contact-3', wolfShipId: 'wolf-battlestation', targetShipId: 'quellon',
        damageCapacity: 6, damageLeft: 6, destroyed: false },
    ]);
    expect(view).not.toHaveProperty('lockedDice');
    expect(isWolfAttackMemberView(view)).toBe(true);
    expect(JSON.stringify(view)).not.toMatch(/"notes"|homing|compositionKind|initialDie|finalDie|preparation/i);
  });

  // Batch D risk review 3, N5 (coordinator decision under table parity): the
  // facilitator lays the Wolf cards out before the attack is announced, but no
  // target is known while the Gorgoneion chooses its Force Field. So the cards
  // show at that stage without a target, and nothing else from the private
  // composition or pursuit record crosses.
  it('shows each Wolf ship card without a target during the pre-target Force Field stage (N5)', () => {
    const view = projectWolfAttackMemberView({ sessionId: 'session-1', serverTime, state: {
      ...declaredAtTargeting, calculationReceipt: { type: 'wolf-combat-calculation-stage', step: 'pre-target-force-field',
        targetRing: ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'],
        pursuitPressure: { navigationRevision: 4, targetGroupId: 'fleet-1', targetGroupValue: 7 },
        composition: { shipIds: ['wolf-destroyer', 'wolf-cruiser'], counts: { 'wolf-destroyer': 1, 'wolf-cruiser': 1 },
          damageCapacity: 5 } } } });
    expect(view.contacts).toEqual([
      { contactId: 'contact-1', wolfShipId: 'wolf-destroyer', damageCapacity: 2, damageLeft: 2, destroyed: false },
      { contactId: 'contact-2', wolfShipId: 'wolf-cruiser', damageCapacity: 3, damageLeft: 3, destroyed: false },
    ]);
    expect(isWolfAttackMemberView(view)).toBe(true);
    expect(JSON.stringify(view)).not.toMatch(/targetShipId|pursuit|navigationRevision|counts|"notes"|homing|preparation/i);
  });

  it('gives no cards at the pre-target stage when the composition is malformed (N5)', () => {
    for (const composition of [undefined, { shipIds: 'wolf-destroyer' }, { shipIds: [] }, { shipIds: ['wolf-mothership'] }]) {
      const view = projectWolfAttackMemberView({ sessionId: 'session-1', serverTime, state: {
        ...declaredAtTargeting, calculationReceipt: { type: 'wolf-combat-calculation-stage', step: 'pre-target-force-field',
          composition } } });
      expect(view).not.toHaveProperty('contacts');
    }
  });

  it('accepts targetless cards only at the Targeting step, and only when every card lacks a target (N5)', () => {
    const view = projectWolfAttackMemberView({ sessionId: 'session-1', serverTime, state: declaredAtTargeting });
    const [first, second] = view.contacts!;
    const untargeted = (contact: typeof first): Record<string, unknown> => {
      const rest: Record<string, unknown> = { ...contact };
      delete rest.targetShipId;
      return rest;
    };
    expect(isWolfAttackMemberView({ ...view, contacts: [untargeted(first), untargeted(second)] })).toBe(true);
    expect(isWolfAttackMemberView({ ...view, contacts: [untargeted(first), second] })).toBe(false);
    const medium = projectWolfAttackMemberView({ sessionId: 'session-1', state: atMedium, serverTime });
    expect(isWolfAttackMemberView({ ...medium, contacts: medium.contacts!.map(untargeted) })).toBe(false);
  });

  it('shows the current damage left and what destroying each contact does at this range', () => {
    const view = projectWolfAttackMemberView({ sessionId: 'session-1', state: atMedium, serverTime });
    expect(view.contacts).toEqual([
      { contactId: 'contact-1', wolfShipId: 'wolf-destroyer', targetShipId: 'dione', damageCapacity: 2,
        damageLeft: 2, destroyed: false,
        rangeEffect: { canBeDamaged: true, ifDestroyed: { kind: 'target-damage', amount: 1 } } },
      { contactId: 'contact-2', wolfShipId: 'wolf-cruiser', targetShipId: 'icebreaker', damageCapacity: 3,
        damageLeft: 2, destroyed: false,
        rangeEffect: { canBeDamaged: true, ifDestroyed: { kind: 'target-damage', amount: 1 } } },
      { contactId: 'contact-3', wolfShipId: 'wolf-battlestation', targetShipId: 'quellon', damageCapacity: 6,
        damageLeft: 0, destroyed: true,
        rangeEffect: { canBeDamaged: true, ifDestroyed: { kind: 'target-damage', amount: 3 } } },
    ]);
    expect(isWolfAttackMemberView(view)).toBe(true);
    const short = projectWolfAttackMemberView({ sessionId: 'session-1', serverTime,
      state: { ...atMedium, currentStep: 'short-range' } });
    expect(short.contacts?.[2]?.rangeEffect).toEqual({ canBeDamaged: false, ifDestroyed: { kind: 'cannot-take-damage' } });
    expect(short.contacts?.[0]?.rangeEffect).toEqual({ canBeDamaged: true, ifDestroyed: { kind: 'target-damage', amount: 1 } });
  });

  it('publishes no dice faces before the use/pass lock', () => {
    const view = projectWolfAttackMemberView({ sessionId: 'session-1', state: atMedium, serverTime });
    expect(view).not.toHaveProperty('lockedDice');
    expect(JSON.stringify(view)).not.toMatch(/faces|rolls/);
  });

  it('publishes the locked faces of every locked range after the lock, without actors or request ids', () => {
    const view = projectWolfAttackMemberView({ sessionId: 'session-1', serverTime,
      state: { ...atMedium, rangeDecisions: { 'long-range': longCommitted, 'medium-range': mediumLock } } });
    expect(view.lockedDice).toEqual([
      { range: 'long', dice: [{ actionId: 'aegis-missile-launchers-long', sourceId: 'aegis-missile-launchers',
        faces: [], hits: 1, damagePerHit: 3 }] },
      { range: 'medium', dice: [
        { actionId: 'aegis-missile-launchers-medium', sourceId: 'aegis-missile-launchers',
          faces: [6, 2, 5, 1], hits: 2, damagePerHit: 1 },
        { actionId: 'aegis-point-defence-lasers-medium', sourceId: 'aegis-point-defence-lasers',
          faces: [3, 4], hits: 1, damagePerHit: 1 },
      ] },
    ]);
    expect(isWolfAttackMemberView(view)).toBe(true);
    expect(JSON.stringify(view)).not.toMatch(/private-uid|request-private|actorRoleId|weaponActionIds/);
  });

  it('keeps the resolved view aggregate-only: no contacts and no faces', () => {
    const view = projectWolfAttackMemberView({ sessionId: 'session-1', serverTime, state: {
      ...atMedium, status: 'resolved', currentStep: 'resolved',
      rangeDecisions: { 'long-range': longCommitted } } });
    expect(view).not.toHaveProperty('contacts');
    expect(view).not.toHaveProperty('lockedDice');
  });

  it('rejects stored views that smuggle extra contact or dice fields, or misstate a card', () => {
    const view = projectWolfAttackMemberView({ sessionId: 'session-1', serverTime,
      state: { ...atMedium, rangeDecisions: { 'medium-range': mediumLock } } });
    const contact = view.contacts![0]!;
    const locked = view.lockedDice![0]!;
    const withContact = (patch: Record<string, unknown>) => ({ ...view, contacts: [{ ...contact, ...patch }] });
    expect(isWolfAttackMemberView(withContact({}))).toBe(true);
    expect(isWolfAttackMemberView(withContact({ initialDie: 2 }))).toBe(false);
    expect(isWolfAttackMemberView(withContact({ wolfShipId: 'wolf-mothership' }))).toBe(false);
    expect(isWolfAttackMemberView(withContact({ damageLeft: 3 }))).toBe(false);
    expect(isWolfAttackMemberView(withContact({ damageCapacity: 9 }))).toBe(false);
    expect(isWolfAttackMemberView(withContact({ contactId: 'wolf-1' }))).toBe(false);
    expect(isWolfAttackMemberView(withContact({ rangeEffect: { canBeDamaged: true, ifDestroyed: { kind: 'no-effect' } } }))).toBe(false);
    const withDice = (patch: Record<string, unknown>) => ({ ...view,
      lockedDice: [{ ...locked, dice: [{ ...locked.dice[0]!, ...patch }] }] });
    expect(isWolfAttackMemberView(withDice({}))).toBe(true);
    expect(isWolfAttackMemberView(withDice({ actorUid: 'xo' }))).toBe(false);
    expect(isWolfAttackMemberView(withDice({ faces: [7] }))).toBe(false);
    expect(isWolfAttackMemberView(withDice({ hits: -1 }))).toBe(false);
    expect(isWolfAttackMemberView({ ...view, status: 'resolved', currentStep: 'resolved', range: null })).toBe(false);
    expect(isWolfAttackMemberView({ ...view, lockedDice: [{ ...locked, range: 'boarding' }] })).toBe(false);
  });

  // Batch D risk review 3, F1 and N6: the server commits a range by itself when
  // nobody has a choice to make there. It records an automatic pass, an automatic
  // resolution of the sources that act on their own, or an unavailable AEGIS
  // Battle Sheet. Those dice were rolled in the open like any other, and they must
  // not hide the faces the operator locks at a later range.
  const automaticLong = (status: 'auto-passed' | 'auto-resolved' | 'unavailable', dice: readonly unknown[]) => ({
    status, range: 'long-range', actorUid: 'server', actorRoleId: 'server', requestId: 'wolf-auto-long-range-3',
    actionIds: dice.length > 0 ? ['gorgoneion-missile-array-long'] : [], weaponActionIds: [],
    lock: { range: 'long-range', dice }, assignments: [], receipt: { range: 'long-range' },
    committedAt: '2026-10-02T19:36:00.000Z',
    reason: status === 'unavailable' ? 'no-current-executive-officer'
      : status === 'auto-resolved' ? 'committed-range-sources-resolved' : 'no-eligible-range-action',
  });
  const gorgoneionLong = { actionId: 'gorgoneion-missile-array-long', sourceId: 'gorgoneion-missile-array',
    range: 'long-range', rolls: [6, 2, 3], successes: 1, damage: 1, damagePerHit: 1 };
  const mediumFaces = { range: 'medium', dice: [
    { actionId: 'aegis-missile-launchers-medium', sourceId: 'aegis-missile-launchers', faces: [6, 2, 5, 1], hits: 2, damagePerHit: 1 },
    { actionId: 'aegis-point-defence-lasers-medium', sourceId: 'aegis-point-defence-lasers', faces: [3, 4], hits: 1, damagePerHit: 1 },
  ] };

  it.each(['auto-passed', 'auto-resolved', 'unavailable'] as const)(
    'still shows the faces locked at Medium Range after an %s Long Range with no dice (F1)', (status) => {
      const view = projectWolfAttackMemberView({ sessionId: 'session-1', serverTime,
        state: { ...atMedium, rangeDecisions: { 'long-range': automaticLong(status, []), 'medium-range': mediumLock } } });
      expect(view.lockedDice).toEqual([mediumFaces]);
      expect(isWolfAttackMemberView(view)).toBe(true);
    });

  it.each(['auto-resolved', 'unavailable'] as const)(
    'shows the open dice the server rolled for an %s Long Range, then the Medium Range faces (N6)', (status) => {
      const view = projectWolfAttackMemberView({ sessionId: 'session-1', serverTime,
        state: { ...atMedium, rangeDecisions: { 'long-range': automaticLong(status, [gorgoneionLong]), 'medium-range': mediumLock } } });
      expect(view.lockedDice).toEqual([
        { range: 'long', dice: [{ actionId: 'gorgoneion-missile-array-long', sourceId: 'gorgoneion-missile-array',
          faces: [6, 2, 3], hits: 1, damagePerHit: 1 }] },
        mediumFaces,
      ]);
      expect(isWolfAttackMemberView(view)).toBe(true);
      expect(JSON.stringify(view)).not.toMatch(/wolf-auto|no-current-executive-officer|"server"/);
    });

  it('publishes nothing for an automatic pass that rolled no dice, while Medium Range is still open', () => {
    const view = projectWolfAttackMemberView({ sessionId: 'session-1', serverTime,
      state: { ...atMedium, rangeDecisions: { 'long-range': automaticLong('auto-passed', []) } } });
    expect(view).not.toHaveProperty('lockedDice');
  });

  it('still publishes no faces when an earlier range has an unknown status or a malformed automatic lock', () => {
    for (const long of [
      { ...automaticLong('auto-resolved', [gorgoneionLong]), status: 'facilitator-guess' },
      { ...automaticLong('auto-resolved', [gorgoneionLong]), lock: { range: 'medium-range', dice: [gorgoneionLong] } },
      automaticLong('unavailable', [{ ...gorgoneionLong, rolls: [9] }]),
    ]) {
      const view = projectWolfAttackMemberView({ sessionId: 'session-1', serverTime,
        state: { ...atMedium, rangeDecisions: { 'long-range': long, 'medium-range': mediumLock } } });
      expect(view).not.toHaveProperty('lockedDice');
    }
  });
});
