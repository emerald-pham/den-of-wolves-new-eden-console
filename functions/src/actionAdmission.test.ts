import { describe, expect, it } from 'vitest';
import * as functionsIndex from './index';
import { ACTION_ADMISSION } from './actionAdmission';

/** Deployed callables carry a callable trigger in their endpoint description. */
function exportedCallableNames(): string[] {
  return Object.entries(functionsIndex as Record<string, unknown>)
    .filter(([, value]) => {
      if (typeof value !== 'function') return false;
      const endpoint = (value as { __endpoint?: { callableTrigger?: unknown } }).__endpoint;
      return endpoint?.callableTrigger !== undefined;
    })
    .map(([name]) => name)
    .sort();
}

describe('action admission declarations', () => {
  it('finds the exported game callables to compare against', () => {
    // Guards the enumeration itself: a broken filter would make the next test vacuous.
    expect(exportedCallableNames()).toEqual(expect.arrayContaining([
      'repairConsolesFromAlly', 'jumpShip', 'claimSeat', 'resolveWolfAttackAftermath',
    ]));
  });

  it('declares exactly one admission row for every exported callable and none for anything else', () => {
    expect(Object.keys(ACTION_ADMISSION).sort()).toEqual(exportedCallableNames());
  });

  it('marks the rows whose handler authorizes more narrowly than their actor paths say', () => {
    // elevateToGm also requires the session owner; commitAwayMissionLifecycleCommand
    // limits some command types to a facilitator. Neither fits an actor path.
    for (const name of ['elevateToGm', 'commitAwayMissionLifecycleCommand'] as const) {
      const row: Record<string, unknown> = ACTION_ADMISSION[name];
      expect(typeof row.handlerAuthorization === 'string' && row.handlerAuthorization.length > 0, name).toBe(true);
    }
  });

  it('gives every row an actor path, a Wolf attack hold and a revision rule', () => {
    for (const [name, row] of Object.entries(ACTION_ADMISSION)) {
      expect(row.actor.length, `${name} has no actor path`).toBeGreaterThan(0);
      expect(
        row.wolfAttack === 'holds' || row.wolfAttack === 'allowed' ||
          (typeof row.wolfAttack === 'object' && row.wolfAttack.exception.length > 0),
        `${name} has no Wolf attack hold`,
      ).toBe(true);
      expect(['required', 'legacy-optional', 'not-applicable'], `${name} has no revision rule`)
        .toContain(row.revision);
      expect(row.revision === 'not-applicable' || row.revisionFields.length > 0,
        `${name} names no revision field for its ${row.revision} rule`).toBe(true);
    }
  });
});
