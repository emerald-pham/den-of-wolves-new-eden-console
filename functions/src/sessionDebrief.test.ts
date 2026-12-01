import { describe, expect, it } from 'vitest';
import type { DocumentReference, DocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import { commitTerminal, sessionDebriefProjection } from './sessionDebrief';

const survivorOutcome = {
  type: 'survivor-outcome', cycle: 8, occurredAt: '2026-10-05T12:00:00.000Z',
  fleetShipPopulation: 100, survivingShipPopulation: 80, evacuatedPopulation: 0,
  escapePodCapacity: 0, lostPopulation: 20, smallVesselPopulation: 0,
  admittedVesselPopulation: 0, finalSurvivors: 80,
  survivingShipIds: ['aegis', 'dione'], lostOrDestroyedShipIds: ['capybara'],
};

/** In-memory transaction: the seam is the committed session document, not call order. */
function harness(initial: Record<string, unknown>) {
  let current = { ...initial };
  const updates: Record<string, unknown>[] = [];
  const snapshot = () => ({
    exists: true,
    get: (key: string) => current[key],
    data: () => current,
  }) as unknown as DocumentSnapshot;
  const tx = {
    update: (_ref: unknown, patch: Record<string, unknown>) => {
      updates.push(patch);
      current = { ...current, ...patch };
    },
  } as unknown as Transaction;
  const ref = {} as DocumentReference;
  return { get current() { return current; }, updates, tx, ref, snapshot };
}

describe('E1.1 candidate result explanation', () => {
  it('projects only the reader entitled group and strips private or foreign detail', () => {
    const h = harness({ phase: 'active' });
    const result = commitTerminal(h.tx, h.ref, h.snapshot(), {
      source: 'candidate', committedAt: '2026-10-05T12:01:00.000Z',
      outcome: {
        type: 'game-outcome', result: 'success', cause: 'candidate-complete',
        candidateCode: 'N', cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z',
        groupId: 'fleet-a', sourceId: 'private-receipt', successfulShipIds: ['aegis'],
        leftBehindShipIds: ['dione'],
      },
      candidate: { code: 'N', groups: [
        { groupId: 'fleet-a', requirements: [{ id: 'paid-crossing', status: 'met' }, { id: 'ring-repaired', status: 'unmet' }],
          rolls: [{ id: 'passage', face: 4, result: 'success', audience: 'members' },
            { id: 'nebula-bonus', face: 2, result: 'success', audience: 'gm' }],
          losses: [{ shipId: 'aegis', reason: 'candidate-loss', audience: 'members' },
            { shipId: 'dione', reason: 'foreign-loss', audience: 'members' }],
          humanCalls: [{ id: 'opposite-side-sabotage', cycle: 4, audience: 'members' },
            { id: 'private-adjudication', cycle: 4, audience: 'gm' }] },
        { groupId: 'fleet-b', requirements: [{ id: 'private-chart-route', status: 'met' }],
          rolls: [{ id: 'route-roll', face: 1, result: 'failure', audience: 'members' }],
          losses: [], humanCalls: [] },
      ] },
      survivorOutcome,
      sessionPatch: { candidateVesselOutcomes: { aegis: { outcome: 'crossed', groupId: 'fleet-a' } } },
    });

    expect(h.current.phase).toBe('debrief');
    const projected = sessionDebriefProjection(h.current.debriefSnapshot, {
      groupId: 'fleet-a', vesselIds: ['aegis'],
    });
    expect(result.snapshot).toEqual(h.current.debriefSnapshot);
    expect(projected?.outcome).toEqual({
      type: 'game-outcome', result: 'success', cause: 'candidate-complete',
      candidateCode: 'N', cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z',
    });
    expect(projected?.candidate).toEqual({ code: 'N', groups: [{
      requirements: [{ id: 'paid-crossing', status: 'met' }, { id: 'ring-repaired', status: 'unmet' }],
      rolls: [{ id: 'passage', face: 4, result: 'success' }],
      losses: [{ shipId: 'aegis', reason: 'candidate-loss' }],
      humanCalls: [{ id: 'opposite-side-sabotage', cycle: 4 }],
    }] });
    expect((projected?.survivorOutcome as { survivingShipIds: string[] }).survivingShipIds).toEqual(['aegis']);
    expect(JSON.stringify(projected)).not.toMatch(/private-receipt|groupId|nebula-bonus|private-adjudication|dione|fleet-b/);
  });

  it('explains the committed route while filtering GM-only and foreign-group path steps', () => {
    const h = harness({ phase: 'active' });
    commitTerminal(h.tx, h.ref, h.snapshot(), {
      source: 'candidate', committedAt: '2026-10-05T12:01:00.000Z',
      outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete',
        candidateCode: 'N', cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z' },
      candidate: { code: 'N', groups: [
        { groupId: 'fleet-a', requirements: [{ id: 'paid-crossing', status: 'met' }], rolls: [], losses: [], humanCalls: [],
          path: [
            { action: 'ring-passage', result: 'crossed', shipId: 'aegis', fuelSpent: 2, audience: 'members' },
            { action: 'sabotage-ring', result: 'completed', shipId: 'aegis', audience: 'gm' },
            { action: 'ring-repair', result: 'completed', shipId: 'dione', audience: 'members' },
          ] },
        { groupId: 'fleet-b', requirements: [], rolls: [], losses: [], humanCalls: [],
          path: [{ action: 'nebula-jump', result: 'reached', shipId: 'shepherd', audience: 'members' }] },
      ] },
    });

    const member = sessionDebriefProjection(h.current.debriefSnapshot, { groupId: 'fleet-a', vesselIds: ['aegis'] });
    expect(member?.candidate).toEqual({ code: 'N', groups: [{
      requirements: [{ id: 'paid-crossing', status: 'met' }], rolls: [], losses: [], humanCalls: [],
      path: [{ action: 'ring-passage', result: 'crossed', shipId: 'aegis', fuelSpent: 2 }],
    }] });
    expect(JSON.stringify(member)).not.toMatch(/sabotage-ring|fleet-b|dione|shepherd/);

    const gm = sessionDebriefProjection(h.current.debriefSnapshot, {
      groupId: 'gm', vesselIds: ['aegis', 'dione', 'shepherd'], gm: true,
    });
    expect(gm?.candidate).toMatchObject({ code: 'N', groups: [
      { groupId: 'fleet-a', path: [
        { action: 'ring-passage', result: 'crossed', shipId: 'aegis', fuelSpent: 2 },
        { action: 'sabotage-ring', result: 'completed', shipId: 'aegis' },
        { action: 'ring-repair', result: 'completed', shipId: 'dione' },
      ] },
      { groupId: 'fleet-b', path: [{ action: 'nebula-jump', result: 'reached', shipId: 'shepherd' }] },
    ] });
  });

  it('a GM-group scope without the live-GM flag receives no candidate detail', () => {
    const h = harness({ phase: 'active' });
    commitTerminal(h.tx, h.ref, h.snapshot(), {
      source: 'candidate', committedAt: '2026-10-05T12:01:00.000Z',
      outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete',
        candidateCode: 'P', cycle: 5, occurredAt: '2026-10-05T12:00:00.000Z' },
      candidate: { code: 'P', groups: [{ groupId: 'fleet-a', requirements: [{ id: 'reactor', status: 'met' }],
        rolls: [], losses: [], humanCalls: [{ id: 'private-adjudication', cycle: 5, audience: 'gm' }] }] },
    });
    const projected = sessionDebriefProjection(h.current.debriefSnapshot, { groupId: 'gm', vesselIds: ['aegis'] });
    expect(projected?.result).toBe('success');
    expect(projected).not.toHaveProperty('candidate');
  });

  it('commits the O-candidate all-fleet-loss failure without inventing survivors or arrivals', () => {
    const lossSurvivors = {
      ...survivorOutcome, cycle: 6, survivingShipPopulation: 0, evacuatedPopulation: 12,
      escapePodCapacity: 12, lostPopulation: 88, smallVesselPopulation: 2, admittedVesselPopulation: 3,
      finalSurvivors: 17, survivingShipIds: [], lostOrDestroyedShipIds: ['aegis', 'dione'],
    };
    const h = harness({ phase: 'active' });
    commitTerminal(h.tx, h.ref, h.snapshot(), {
      source: 'candidate', committedAt: '2026-10-05T12:01:00.000Z',
      outcome: { type: 'game-outcome', result: 'failure', cause: 'total-fleet-loss',
        cycle: 6, occurredAt: '2026-10-05T12:00:00.000Z' },
      survivorOutcome: lossSurvivors,
      candidate: { code: 'O', groups: [{ groupId: 'fleet-a',
        requirements: [{ id: 'O-requirements', status: 'met' }],
        rolls: [{ id: 'aegis', result: 'failure', audience: 'members' },
          { id: 'dione', result: 'failure', audience: 'members' }],
        losses: [{ shipId: 'aegis', reason: 'lost-in-nebula', audience: 'members' },
          { shipId: 'dione', reason: 'lost-in-nebula', audience: 'members' }],
        humanCalls: [] }] },
    });
    const projected = sessionDebriefProjection(h.current.debriefSnapshot, { groupId: 'fleet-a', vesselIds: ['aegis', 'dione'] });

    expect(h.current.debriefSnapshot).toMatchObject({ source: 'candidate', result: 'failure', cause: 'total-fleet-loss',
      candidate: { code: 'O' }, survivorOutcome: lossSurvivors });
    expect(projected?.candidate).toEqual({ code: 'O', groups: [{
      requirements: [{ id: 'O-requirements', status: 'met' }],
      rolls: [{ id: 'aegis', result: 'failure' }, { id: 'dione', result: 'failure' }],
      losses: [{ shipId: 'aegis', reason: 'lost-in-nebula' }, { shipId: 'dione', reason: 'lost-in-nebula' }],
      humanCalls: [],
    }] });
    expect(JSON.stringify(projected)).not.toMatch(/arrived|crossed|safe|groupId/);
  });

  it('rejects an unexplained, non-O or survivor-inconsistent candidate result before writing', () => {
    const h = harness({ phase: 'active' });
    const success = { type: 'game-outcome', result: 'success', cause: 'candidate-complete',
      candidateCode: 'N', cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z' };
    expect(() => commitTerminal(h.tx, h.ref, h.snapshot(), {
      source: 'candidate', committedAt: '2026-10-05T12:01:00.000Z', outcome: success,
    })).toThrow(/explanation/);
    expect(() => commitTerminal(h.tx, h.ref, h.snapshot(), {
      source: 'candidate', committedAt: '2026-10-05T12:01:00.000Z', outcome: success,
      candidate: { code: 'P', groups: [] },
    })).toThrow(/explanation/);
    expect(() => commitTerminal(h.tx, h.ref, h.snapshot(), {
      source: 'candidate', committedAt: '2026-10-05T12:01:00.000Z',
      outcome: { type: 'game-outcome', result: 'failure', cause: 'total-fleet-loss',
        cycle: 8, occurredAt: '2026-10-05T12:00:00.000Z' },
      candidate: { code: 'P', groups: [] }, survivorOutcome,
    })).toThrow();
    expect(h.updates).toHaveLength(0);
  });

  it('rejects private-note fields before persisting any debrief detail', () => {
    const h = harness({ phase: 'active' });
    expect(() => commitTerminal(h.tx, h.ref, h.snapshot(), {
      source: 'candidate', committedAt: '2026-10-05T12:01:00.000Z',
      outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete',
        candidateCode: 'P', cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z' },
      candidate: { code: 'P', groups: [{ groupId: 'fleet-a', gmNote: 'loyalty chart and notes',
        requirements: [], rolls: [], losses: [], humanCalls: [] }] },
    } as never)).toThrow();
    expect(h.updates).toHaveLength(0);
  });

  it('projects nothing from a tampered stored snapshot', () => {
    expect(sessionDebriefProjection({ type: 'session-debrief', version: 1, source: 'candidate',
      result: 'success', cause: 'candidate-complete', cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z',
      committedAt: '2026-10-05T12:01:00.000Z', gmNotes: 'secret' }, { groupId: 'fleet-a', vesselIds: [] })).toBeUndefined();
  });
});
