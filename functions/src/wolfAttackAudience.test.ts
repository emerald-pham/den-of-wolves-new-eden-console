import { describe, expect, it } from 'vitest';
import {
  isWolfAttackMemberView,
  projectWolfAttackMemberView,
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
