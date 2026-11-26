import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Split-out action modules ask the actor module who may act instead of
 * carrying their own copy of the uid or active-player check. The files below
 * still hold a copy for a recorded reason; a later migration ticket removes
 * each one, and no new module may join the list silently.
 */
const REMAINING_COPIES: Readonly<Record<string, string>> = {
  'actor.ts': 'the actor module itself',
  'index.ts': 'main callables file: only the declarations in INDEX_OWN_CHECKS, neither a game action',
  'sessionLifecycle.ts': 'defines the presence lease the actor module uses',
  'securityDenialTelemetry.ts': 'hashes the uid for denial telemetry; admits nobody',
  'castingCallableTransport.ts': 'hashes the uid for transport telemetry; admits nobody',
  'scoutResultCallable.ts': 'read projection whose presence check also refuses future timestamps',
  'memberSessionCallable.ts': 'read projection with no presence-freshness check',
  'castingCompanionCallable.ts': 'facilitator casting tool that refuses legacy records without presence',
};

/**
 * #469: the actor decisions a callable on the command-receipt module reaches
 * through the main callables file's helpers go through the actor module
 * (`callerRecordMeets`, `playerRecordMeets`, `isActiveSessionMember`,
 * `isKickedRecord`, `admitActor`) or the declared row, never a hand composite
 * of a record's role, kick, connection, presence or escape fields.
 */
const HAND_ACTOR_DECISION: ReadonlyArray<readonly [string, RegExp]> = [
  ['member and role composite', /isActiveSessionMember\(\w+\)\s*(?:&&|\|\|)\s*!?\s*\w+\.get\('role'\)/],
  ['caller identity and member composite', /\.id !== uid \|\| !isActiveSessionMember\(/],
  ['hand escape comparison', /\.get\('escapeState'\)\s*[!=]=/],
  ['hand escape decision', /\bif \(playerEscapeState\(\w+\)\)/],
  ['hand kick check', /\.get\('kickedAt'\)\s*[!=]=|\bisKickedPlayer\(/],
  ['hand connection or presence check', /\.get\('connected'\)\s*[!=]==\s*true|\bisPresenceStale\(/],
];

/**
 * The declarations a module callable reaches that keep a hand record check,
 * each with why. None decides whether the caller may act: each reads another
 * player's record as a domain fact, or a record the action writes. The list is
 * closed: a new hand check fails, and an entry that no longer has one must leave.
 */
const OTHER_RECORD_FACTS: Readonly<Record<string, string>> = {
  assignReplacementRole: 'clears the replaced player\'s escape state in the record it writes',
  requireCurrentWolfForceFieldCaptain: 'counts the other current Gorgoneion Captains by their kick mark to find ' +
    'the unique one; the caller is decided by the actor module',
  scoutTaxiPartitionMembers: 'copies each fleet member\'s connection into the taxi plan, which decides nothing about the caller',
  wolfForceFieldChoiceAtDeclaration: 'records which current Gorgoneion Captain an attack declaration finds; no caller acts',
};

const BLOCK_SPLIT = /\n(?=(?:export )?(?:const|let|function|async function|type|interface|class) )/;

/**
 * Each main-file declaration a callable on the command-receipt module reaches,
 * the callable included, following calls to the file's own declarations.
 */
function moduleCallableReach(): ReadonlyMap<string, string> {
  const blocks = new Map(readFileSync(join(__dirname, 'index.ts'), 'utf8').split(BLOCK_SPLIT).map((block) => [
    /^(?:export )?(?:const|let|function|async function|type|interface|class) (\w+)/.exec(block)?.[1] ?? '?', block,
  ] as const));
  const queue = [...blocks].filter(([, block]) => /^export const /.test(block) && /\brunCommandReceipt\s*[<(]/.test(block))
    .map(([name]) => name);
  const reached = new Map<string, string>();
  while (queue.length) {
    const name = queue.shift()!;
    const block = blocks.get(name);
    if (block === undefined || reached.has(name)) continue;
    reached.set(name, block);
    for (const [, callee] of block.matchAll(/\b(\w+)\s*[(<]/g)) {
      const target = blocks.get(callee!);
      if (target !== undefined && !/^export const /.test(target)) queue.push(callee!);
    }
  }
  return reached;
}

/**
 * #469: the main callables file's only own presence or connection checks, by
 * declaration. The list is closed: a new one fails, as does a stale entry.
 */
const INDEX_OWN_CHECKS: Readonly<Record<string, string>> = {
  membershipIsActive: 'membership lookup for joining and reconnecting, not a game action',
  expireStalePlayers: 'scheduled housekeeping that marks stale presence disconnected; no caller reaches it',
};

const OWN_ACTOR_CHECK = [
  /\bfunction\s+(requireUid|requireActorUid|activePlayer|isActivePlayer|requireActivePlayer|connectedPlayer|activeMember)\s*\(/,
  /\bisPresenceStale\(/,
  /\bauth\?\.uid\b/,
  /\.get\('connected'\) !== true/,
];

describe('actor module adoption', () => {
  const sourceDirectory = __dirname;
  const modules = readdirSync(sourceDirectory)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'));

  it('scans the functions source directory', () => {
    expect(modules).toEqual(expect.arrayContaining(['index.ts', 'allyRepairCallable.ts', 'actor.ts']));
  });

  it('leaves no split-out action module with its own uid or active-player check', () => {
    const offenders = modules.filter((file) => !Object.hasOwn(REMAINING_COPIES, file) &&
      OWN_ACTOR_CHECK.some((pattern) => pattern.test(readFileSync(join(sourceDirectory, file), 'utf8'))));
    expect(offenders).toEqual([]);
  });

  it('leaves the main callables file and its request guards no uid or active-player predicate of their own', () => {
    // #469: the actor module holds the one uid helper and the active-member predicate.
    const own = ['index.ts', 'requestGuards.ts'].filter((file) =>
      /\bfunction\s+(?:requireUid|isActivePlayer)\s*\(/.test(readFileSync(join(sourceDirectory, file), 'utf8')));
    expect(own).toEqual([]);
  });

  it('routes every actor decision a module callable reaches through the actor module', () => {
    const reach = moduleCallableReach();
    // Guards the scan: the callables and their helpers must be read.
    expect(reach.has('buildFighter') && reach.has('requirePlayerShipActionAuthority')).toBe(true);
    const found = [...reach].filter(([, block]) => HAND_ACTOR_DECISION.some(([, pattern]) => pattern.test(block)))
      .map(([name]) => name).sort();
    expect(found).toEqual(Object.keys(OTHER_RECORD_FACTS).sort());
  });

  it('keeps the main callables file\'s own presence and connection checks to its closed list', () => {
    const own = readFileSync(join(__dirname, 'index.ts'), 'utf8').split(BLOCK_SPLIT)
      .filter((block) => OWN_ACTOR_CHECK.some((pattern) => pattern.test(block)))
      .map((block) => /^(?:export )?(?:const|let|function|async function|type|interface|class) (\w+)/.exec(block)?.[1] ?? '?')
      .sort();
    expect(own).toEqual(Object.keys(INDEX_OWN_CHECKS).sort());
  });

  it('keeps the list of remaining copies current', () => {
    const stale = Object.keys(REMAINING_COPIES).filter((file) => !modules.includes(file) ||
      !OWN_ACTOR_CHECK.some((pattern) => pattern.test(readFileSync(join(sourceDirectory, file), 'utf8'))));
    expect(stale).toEqual([]);
  });
});
