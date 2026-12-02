import { describe, expect, it } from 'vitest';
import type { DocumentReference, DocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import { fleetDebriefExplanation } from './fleetSettlement';
import { commitTerminal } from './sessionDebrief';

/** In-memory transaction: the seam is the committed session document. */
function harness() {
  let current: Record<string, unknown> = { phase: 'active' };
  const snapshot = { exists: true, get: (key: string) => current[key], data: () => current } as unknown as DocumentSnapshot;
  const tx = { update: (_ref: unknown, patch: Record<string, unknown>) => { current = { ...current, ...patch }; } } as unknown as Transaction;
  return { get current() { return current; }, tx, ref: {} as DocumentReference, snapshot };
}

describe('the frozen fleet debrief after groups that each sabotaged their own Ring site merged (b2srvfix finding 3)', () => {
  // Fleet 1 repaired the Ring at its site and the AEGIS crossed; fleet 2 did the
  // same at another site with the Icebreaker. Both groups' facilitators ruled
  // the far side sabotaged. A rejoin then put both ships in one current group.
  const explanation = () => fleetDebriefExplanation({
    code: 'N',
    activeVesselIds: ['aegis', 'icebreaker'],
    closures: {},
    candidateOutcomes: {
      aegis: { outcome: 'crossed', code: 'N', cycle: 3, groupId: 'fleet-1' },
      icebreaker: { outcome: 'crossed', code: 'N', cycle: 4, groupId: 'fleet-2' },
    },
    destroyed: () => false,
    ringSites: [
      { code: 'N', groupId: 'fleet-1', repairedAt: '2026-11-30T10:00:00.000Z', sabotagedAt: '2026-11-30T10:30:00.000Z',
        ships: { aegis: { outcome: 'crossed', fuelSpent: 5 } }, completed: { cycle: 3 } },
      { code: 'N', groupId: 'fleet-2', repairedAt: '2026-11-30T11:00:00.000Z', sabotagedAt: '2026-11-30T11:30:00.000Z',
        ships: { icebreaker: { outcome: 'crossed', fuelSpent: 5 } }, completed: { cycle: 4 } },
    ],
    nebulaAttempts: [],
    groupOf: () => 'fleet-1',
  });

  it('names the far-side sabotage ruling once for the merged group', () => {
    const merged = explanation().groups.find(({ groupId }) => groupId === 'fleet-1');
    expect(merged?.humanCalls).toEqual([{ id: 'ring-far-side-sabotage', cycle: 3, audience: 'members' }]);
  });

  it('lets the Ring ending freeze its debrief', () => {
    const h = harness();
    commitTerminal(h.tx, h.ref, h.snapshot, {
      source: 'candidate', committedAt: '2026-11-30T12:00:01.000Z',
      outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'N', cycle: 4,
        occurredAt: '2026-11-30T12:00:00.000Z' },
      candidate: explanation(),
    });
    expect(h.current.phase).toBe('debrief');
  });
});
