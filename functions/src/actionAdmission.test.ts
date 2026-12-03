import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as functionsIndex from './index';
import { ACTION_ADMISSION } from './actionAdmission';

type Endpoint = Readonly<Record<string, unknown>>;

/** The endpoint description Firebase deploys for each exported Function. */
function exportedEndpoints(): ReadonlyArray<readonly [string, Endpoint]> {
  return Object.entries(functionsIndex as Record<string, unknown>).flatMap(([name, value]) => {
    const endpoint = typeof value === 'function' ? (value as { __endpoint?: Endpoint }).__endpoint : undefined;
    return endpoint ? [[name, endpoint] as const] : [];
  });
}

/** Deployed callables carry a callable trigger in their endpoint description. */
function exportedCallableNames(): string[] {
  return exportedEndpoints().filter(([, endpoint]) => endpoint.callableTrigger !== undefined)
    .map(([name]) => name).sort();
}

/**
 * #470 declares the server task handlers that change game state beside every
 * callable: the airspace-closure handlers park shuttles at the server-owned
 * deadline, the automatic scout resolver resolves a committed scout request,
 * and the Wolf attack lifecycle and its player-change refresh advance a
 * declared attack, so they are game actions run by Firebase instead of a player.
 */
const SERVER_TASK_HANDLERS = [
  'advanceWolfAttackLifecycle', 'automaticallyResolveScoutRequest', 'parkShuttlesAtAirspaceClosure',
  'reconcileAirspaceClosureTasks', 'refreshWolfAttackDecisionSummaryOnPlayerChange', 'scheduleAirspaceClosureParking',
];

/**
 * #470: the deployed Functions that are not game actions, each with why it has
 * no admission row. Every other export Firebase deploys, the same set the
 * deploy selector (`scripts/deployment-targets.mjs`) names, must be a declared
 * game action, so a new action cannot ship without its row.
 */
const DECLARED_NON_ACTION_EXPORTS: Readonly<Record<string, string>> = {
  syncWolfAttackAudienceProjection: 'Firestore trigger: rebuilds the Wolf attack audience projection after a write.',
  deleteInactiveSessions: 'Schedule: housekeeping that deletes abandoned sessions; no caller reaches it.',
  expireStalePlayers: 'Schedule: housekeeping that marks stale presence disconnected; no caller reaches it.',
};

/** The endpoint key Firebase gives each declared trigger kind. */
const TRIGGER_ENDPOINT_KEY = { 'document-write': 'eventTrigger', 'task-queue': 'taskQueueTrigger', schedule: 'scheduleTrigger' };

/**
 * The functions declared in the main file that each exported Function's own
 * declaration calls. Each block ends at the next top-level declaration, as in
 * the command-receipt adoption scan.
 */
function mainFileCallees(): ReadonlyMap<string, ReadonlySet<string>> {
  const blocks = readFileSync(join(__dirname, 'index.ts'), 'utf8')
    .split(/\n(?=(?:export )?(?:const|let|function|async function|type|interface|class) )/);
  const functionNames = new Set(blocks.flatMap((block) => /^(?:export )?(?:async )?function (\w+)/.exec(block)?.[1] ?? []));
  return new Map(blocks.flatMap((block) => {
    const name = /^export const (\w+)/.exec(block)?.[1];
    if (!name) return [];
    const called = [...block.matchAll(/\b(\w+)\s*\(/g)].map((match) => match[1]!).filter((callee) => functionNames.has(callee));
    return [[name, new Set(called)] as const];
  }));
}

describe('action admission declarations', () => {
  it('finds the exported game callables to compare against', () => {
    // Guards the enumeration itself: a broken filter would make the next test vacuous.
    expect(exportedCallableNames()).toEqual(expect.arrayContaining([
      'repairConsolesFromAlly', 'jumpShip', 'claimSeat', 'resolveWolfAttackAftermath',
    ]));
  });

  it('declares exactly one admission row for every exported callable and server task handler and none for anything else', () => {
    expect(Object.keys(ACTION_ADMISSION).sort()).toEqual([...exportedCallableNames(), ...SERVER_TASK_HANDLERS].sort());
  });

  it('covers every task-queue handler and declares each task handler with the trigger it deploys on', () => {
    const endpoints = new Map(exportedEndpoints());
    const taskQueues = [...endpoints].filter(([, endpoint]) => endpoint.taskQueueTrigger !== undefined).map(([name]) => name);
    expect(SERVER_TASK_HANDLERS).toEqual(expect.arrayContaining(taskQueues));
    for (const name of SERVER_TASK_HANDLERS) {
      const row: Record<string, unknown> = ACTION_ADMISSION[name as keyof typeof ACTION_ADMISSION] ?? {};
      const key = TRIGGER_ENDPOINT_KEY[row.trigger as keyof typeof TRIGGER_ENDPOINT_KEY];
      expect(key !== undefined && endpoints.get(name)?.[key] !== undefined, `${name} declares its trigger`).toBe(true);
    }
  });

  it('declares every deployed Function as a game action with an admission row or as a named non-action export', () => {
    const deployed = exportedEndpoints().map(([name]) => name).sort();
    const declared = [...Object.keys(ACTION_ADMISSION), ...Object.keys(DECLARED_NON_ACTION_EXPORTS)].sort();
    // Guards the enumeration: the deploy selector named 238 Functions when this test was written.
    expect(deployed.length).toBeGreaterThanOrEqual(238);
    expect(deployed.filter((name) => !declared.includes(name)), 'deployed with no row or declared exception').toEqual([]);
    expect(declared.filter((name) => !deployed.includes(name)), 'declared but not deployed').toEqual([]);
    expect(Object.keys(DECLARED_NON_ACTION_EXPORTS).filter((name) => name in ACTION_ADMISSION)).toEqual([]);
  });

  it('declares no export a non-action when it runs the state change a server task handler runs', () => {
    // A trigger that only refreshes a projection may skip its row; one that
    // calls the same state-changing step as a declared task handler is a game
    // action run by Firebase and needs a row with its hold and revision rule.
    const callees = mainFileCallees();
    const handlerSteps = new Set(SERVER_TASK_HANDLERS.flatMap((name) => [...(callees.get(name) ?? [])]));
    // Guards the scan: the Wolf attack lifecycle's step must be found.
    expect(handlerSteps.size).toBeGreaterThan(0);
    const shared = Object.keys(DECLARED_NON_ACTION_EXPORTS).flatMap((name) =>
      [...(callees.get(name) ?? [])].filter((callee) => handlerSteps.has(callee)).map((callee) => `${name} -> ${callee}`));
    expect(shared, 'non-action exports that run a task handler\'s state change').toEqual([]);
  });

  // b2srvfix finding 4: the record states each in-play and closed-session rule
  // the handler enforces, so a reviewer reading it sees the real behaviour.
  it('names the facilitator drop-off cases and the closed-session presence rule the handlers enforce', () => {
    const awayMission = JSON.stringify(ACTION_ADMISSION.commitAwayMissionLifecycleCommand);
    expect(awayMission).toMatch(/froze no ship at resolution/);
    expect(awayMission).toMatch(/no longer at the mission's system/);
    const presence = JSON.stringify(ACTION_ADMISSION.refreshPresence);
    expect(presence).toMatch(/closed session/i);
    expect(presence).toMatch(/terminal-session/);
  });

  it('cites no source line numbers, which drift as the files change', () => {
    const cited = Object.entries(ACTION_ADMISSION).filter(([, row]) => /\.ts:\d/.test(JSON.stringify(row)))
      .map(([name]) => name);
    expect(cited).toEqual([]);
  });

  it('marks the rows whose handler authorizes more narrowly than their actor paths say', () => {
    // elevateToGm also requires the session owner; commitAwayMissionLifecycleCommand
    // limits some command types to a facilitator. Neither fits an actor path.
    for (const name of ['elevateToGm', 'commitAwayMissionLifecycleCommand'] as const) {
      const row: Record<string, unknown> = ACTION_ADMISSION[name];
      expect(typeof row.handlerAuthorization === 'string' && row.handlerAuthorization.length > 0, name).toBe(true);
    }
  });

  it('never refuses a verified facilitator for an escape state left on their record from playing', () => {
    // A player who escaped a destroyed ship and later became a GM keeps that
    // state; only a player record is escape-checked on a facilitator path.
    for (const [name, row] of Object.entries(ACTION_ADMISSION)) {
      for (const path of row.actor) {
        const requirements: readonly string[] = path;
        expect(requirements.includes('verified-facilitator') && requirements.includes('not-escaping'),
          `${name} escape-checks the facilitator on ${JSON.stringify(path)}`).toBe(false);
      }
    }
  });

  it('checks a player-only escape state only on a path a verified facilitator also takes', () => {
    // On any other path a facilitator-role record that holds the console and
    // carries an escape state would pass the escape check (risk review 1b N1).
    for (const [name, row] of Object.entries(ACTION_ADMISSION)) {
      for (const path of row.actor) {
        const requirements: readonly string[] = path;
        expect(!requirements.includes('player-not-escaping') || requirements.includes('verified-facilitator'),
          `${name} checks a player-only escape state on ${JSON.stringify(path)}`).toBe(true);
      }
    }
  });

  it('requires an expected revision from the nine vessel commands that once made it optional (#115)', () => {
    const vesselCommands = [
      'adjustShipPopulation', 'adjustShipResource', 'adjustShipUnrest', 'dismissPopulationAlert',
      'dismissUnrestAlert', 'jumpShip', 'moveShipToLocation', 'repairAllShipDamage', 'setShipConsoleLock',
    ] as const;
    for (const name of vesselCommands) expect(ACTION_ADMISSION[name].revision, name).toBe('required');
    const rules: readonly string[] = Object.values(ACTION_ADMISSION).map((row) => row.revision);
    expect(rules, 'no row keeps the retired legacy-optional rule').not.toContain('legacy-optional');
  });

  it('gives every row an actor path, a Wolf attack hold and a revision rule', () => {
    for (const [name, declared] of Object.entries(ACTION_ADMISSION)) {
      const row: typeof declared & { trigger?: string } = declared;
      // A task handler has no client caller, so it declares its trigger and no actor path.
      if (row.trigger === undefined) expect(row.actor.length, `${name} has no actor path`).toBeGreaterThan(0);
      else expect(row.actor, `${name} is run by Firebase, so no client path admits it`).toEqual([]);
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
