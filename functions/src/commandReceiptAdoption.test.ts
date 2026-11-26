import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * #479: an action that runs through the command-receipt module has its declared
 * actor, Wolf-attack hold and revision rule enforced there, so its handler
 * carries no copy of those checks.
 */
const INLINE_ADMISSION_CHECK: ReadonlyArray<readonly [string, RegExp]> = [
  ['active-player check', /\bisActivePlayer\(/],
  ['connection check', /\.get\('connected'\)/],
  ['Wolf-attack hold', /\bwolfAttackBlocksNormalMovement\(/],
  ['Wolf-attack hold', /\brequireWolfAttackMovementReleased\(/],
  ['revision comparison', /expectedRevision\s*[!=]==|[!=]==\s*[\w.]*expectedRevision\b/],
  // requireConsoleAuthority repeats the escape and live GM-instance checks a
  // declared actor path makes; these actions keep only the console checks.
  ['escape or GM-instance check inside console authority', /\brequireConsoleAuthority\(/],
  ['escape check', /\brequirePlayerShipActionAuthority\(|\bplayerEscapeState\(/],
  ['GM-instance check', /\bisLiveGmInstance\(/],
];

/** Split-out action modules that import the command-receipt module directly (#467). */
const SPLIT_MODULE_FILES: readonly string[] = ['allyRepairCallable.ts'];

/**
 * Each exported callable in the main callables file, or in a split-out action
 * module, that runs the command-receipt module.
 */
function moduleCallables(): ReadonlyArray<readonly [string, string]> {
  return ['index.ts', ...SPLIT_MODULE_FILES].flatMap((file) => readFileSync(join(__dirname, file), 'utf8')
    .split(/\n(?=export const )/)
    // A call may name its reply type: runCommandReceipt<Reply | StaleReply>(...).
    .filter((block) => /\brunCommandReceipt\s*[<(]/.test(block))
    .map((block) => [/^export const (\w+)/.exec(block)?.[1] ?? '?', block] as const));
}

/**
 * #481: the ship, combat, shuttle and mission actions move onto the
 * command-receipt module one family at a time.
 */
const SHIP_FAMILIES: Readonly<Record<string, readonly string[]>> = {
  'facilitator ship counters': [
    'adjustShipResource', 'adjustShipUnrest', 'adjustShipPopulation', 'applyShipCounterSteps',
  ],
  'ship damage and stores': ['addShipDamage', 'repairAllShipDamage', 'scavengeDestroyedShipStores'],
  'attack-bound combat': [
    'launchAegisFighterWing', 'commitAegisEnrichedWarheadChoice', 'applyAegisCommandAndControl',
    'passAegisCommandAndControl', 'launchPdfEscortWing', 'grantPdfFighterAcePermission',
    'commitPdfFighterAceCombat', 'launchDioneMaliades',
  ],
  'audited repairs and shuttle service': [
    'repairConsolesFromBlacksmith', 'repairConsolesFromPhilia', 'repairConsolesFromMacaw',
    'repairConsolesFromChacau', 'repairConsolesFromAlly', 'transferShuttleCargoCommand',
    'rechargeHostConsoleFromShuttle',
  ],
};

describe('command-receipt module adoption', () => {
  it('finds the actions that run through the command-receipt module', () => {
    // Guards the scan itself: an empty list would make the next test vacuous.
    expect(moduleCallables().map(([name]) => name)).toContain('buildFighter');
  });

  it('leaves no inline actor, hold or revision check in those actions', () => {
    const offenders = moduleCallables().flatMap(([name, block]) => INLINE_ADMISSION_CHECK
      .filter(([, pattern]) => pattern.test(block))
      .map(([check]) => `${name}: ${check}`));
    expect(offenders).toEqual([]);
  });

  it.each(Object.entries(SHIP_FAMILIES))('runs every %s action through the command-receipt module', (_family, actions) => {
    const adopted = new Set(moduleCallables().map(([name]) => name));
    expect(actions.filter((action) => !adopted.has(action))).toEqual([]);
  });
});
