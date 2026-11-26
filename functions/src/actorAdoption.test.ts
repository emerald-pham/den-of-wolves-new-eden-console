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
  'index.ts': 'main callables file keeps its checks until the migration tickets',
  'requestGuards.ts': 'the main callables file\'s shared requireUid',
  'sessionLifecycle.ts': 'defines the presence lease the actor module uses',
  'securityDenialTelemetry.ts': 'hashes the uid for denial telemetry; admits nobody',
  'castingCallableTransport.ts': 'hashes the uid for transport telemetry; admits nobody',
  'smallShipJump.ts': 'passes the uid to the requireUid injected from index.ts',
  'voyage33MovementCallable.ts': 'passes the uid to the requireUid injected from index.ts',
  'scoutResultCallable.ts': 'read projection whose presence check also refuses future timestamps',
  'memberSessionCallable.ts': 'read projection with no presence-freshness check',
  'castingCompanionCallable.ts': 'facilitator casting tool that refuses legacy records without presence',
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

  it('keeps the list of remaining copies current', () => {
    const stale = Object.keys(REMAINING_COPIES).filter((file) => !modules.includes(file) ||
      !OWN_ACTOR_CHECK.some((pattern) => pattern.test(readFileSync(join(sourceDirectory, file), 'utf8'))));
    expect(stale).toEqual([]);
  });
});
