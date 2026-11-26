import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import {
  admitActor,
  callerRecordMeets,
  isActiveSessionMember,
  isKickedRecord,
  playerRecordMeets,
  requireSignedInUid,
  type ActorDenial,
  type ActorRecord,
  type ActorRequirement,
  type ActorSnapshots,
} from './actor';

const NOW = new Date('2026-11-22T12:00:00.000Z');
const secondsAgo = (seconds: number) => Timestamp.fromDate(new Date(NOW.getTime() - seconds * 1000));

function record(fields: Record<string, unknown> | undefined, id = 'caller'): ActorRecord {
  return { exists: fields !== undefined, id, get: (field: string) => fields?.[field] };
}

/** A connected, fresh, ship-aboard player who holds the console under test. */
const player = (overrides: Record<string, unknown> = {}) => record({
  role: 'player', connected: true, lastSeenAt: secondsAgo(5), ...overrides,
});
const gm = (overrides: Record<string, unknown> = {}) => player({ role: 'gm', ...overrides });
const gmInstance = (overrides: Record<string, unknown> = {}) => record({
  uid: 'caller', connected: true, lastSeenAt: secondsAgo(5), ...overrides,
}, 'gm-instance-1');

const snapshots = (overrides: Partial<ActorSnapshots> = {}): ActorSnapshots => ({
  uid: 'caller', player: player(), consoleHolderUid: 'caller', now: NOW, ...overrides,
});

const SHIP_CONSOLE: readonly ActorRequirement[] = ['active-player', 'player-role', 'not-escaping', 'console-holder'];
const FACILITATOR: readonly ActorRequirement[] = ['active-player', 'verified-facilitator'];

describe('actor admission case table', () => {
  const denied: ReadonlyArray<readonly [string, readonly ActorRequirement[], Partial<ActorSnapshots>, ActorDenial]> = [
    ['missing auth', SHIP_CONSOLE, { uid: undefined }, 'unauthenticated'],
    ['empty uid', SHIP_CONSOLE, { uid: '' }, 'unauthenticated'],
    ['missing player record', SHIP_CONSOLE, { player: record(undefined) }, 'missing-player'],
    ['no player snapshot loaded', SHIP_CONSOLE, { player: undefined }, 'missing-player'],
    ['disconnected player', SHIP_CONSOLE, { player: player({ connected: false }) }, 'disconnected'],
    ['kicked player', SHIP_CONSOLE, { player: player({ kickedAt: secondsAgo(60) }) }, 'kicked'],
    ['stale presence', SHIP_CONSOLE, { player: player({ lastSeenAt: secondsAgo(45) }) }, 'stale-presence'],
    ['presence stored as a plain Date', SHIP_CONSOLE,
      { player: player({ lastSeenAt: new Date(NOW.getTime() - 5_000) }) }, 'stale-presence'],
    ['observer role on a player-role action', SHIP_CONSOLE, { player: player({ role: 'observer' }) }, 'not-player-role'],
    ['GM role on a player-role action', SHIP_CONSOLE, { player: gm() }, 'not-player-role'],
    ['pending escape', SHIP_CONSOLE,
      { player: player({ escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'e1', revision: 1 } }) },
      'escaping'],
    ['fled escape', SHIP_CONSOLE,
      { player: player({ escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'e1', revision: 2, fleeRequestId: 'f1' } }) },
      'escaping'],
    ['another holder of the console', SHIP_CONSOLE, { consoleHolderUid: 'someone-else' }, 'not-console-holder'],
    ['no current console holder', SHIP_CONSOLE, { consoleHolderUid: null }, 'not-console-holder'],
    ['player role on a facilitator action', FACILITATOR, { facilitatorInstance: gmInstance() }, 'not-verified-facilitator'],
    ['GM without an instance', FACILITATOR, { player: gm() }, 'not-verified-facilitator'],
    ['GM with a stale instance', FACILITATOR,
      { player: gm(), facilitatorInstance: gmInstance({ lastSeenAt: secondsAgo(45) }) }, 'not-verified-facilitator'],
    ['GM with a disconnected instance', FACILITATOR,
      { player: gm(), facilitatorInstance: gmInstance({ connected: false }) }, 'not-verified-facilitator'],
    ['GM using another uid\'s instance', FACILITATOR,
      { player: gm(), facilitatorInstance: gmInstance({ uid: 'other-gm' }) }, 'not-verified-facilitator'],
    ['GM with a missing instance document', FACILITATOR,
      { player: gm(), facilitatorInstance: record(undefined, 'gm-instance-1') }, 'not-verified-facilitator'],
    ['GM role only, not a player', ['active-player', 'gm-role'], {}, 'not-gm-role'],
  ];

  it.each(denied)('refuses %s', (_label, requirements, overrides, denial) => {
    expect(admitActor(requirements, snapshots(overrides))).toEqual({ admitted: false, denial });
  });

  const admitted: ReadonlyArray<readonly [string, readonly ActorRequirement[], Partial<ActorSnapshots>]> = [
    ['the fresh console holder aboard a ship', SHIP_CONSOLE, {}],
    ['a legacy record with no last-seen time', SHIP_CONSOLE, { player: player({ lastSeenAt: undefined }) }],
    ['a cleared escape state', SHIP_CONSOLE, { player: player({ escapeState: null }) }],
    ['an escaping player when the action does not refuse escape', ['active-player', 'player-role'],
      { player: player({ escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'e1', revision: 2 } }) }],
    ['a stale record when only connection is required', ['connected-player'],
      { player: player({ lastSeenAt: secondsAgo(600) }) }],
    ['a verified GM instance', FACILITATOR, { player: gm(), facilitatorInstance: gmInstance() }],
    ['a GM instance with only a legacy claim time', FACILITATOR,
      { player: gm(), facilitatorInstance: gmInstance({ lastSeenAt: undefined, claimedAt: secondsAgo(5) }) }],
    ['any signed-in caller when nothing else is required', [], { player: undefined }],
  ];

  it.each(admitted)('admits %s', (_label, requirements, overrides) => {
    expect(admitActor(requirements, snapshots(overrides))).toEqual({ admitted: true, uid: 'caller' });
  });

  it('reports the first failed requirement in a fixed order, not the order requested', () => {
    const kickedAndEscaping = player({
      kickedAt: secondsAgo(60), escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'e1', revision: 1 },
    });
    expect(admitActor(['not-escaping', 'active-player'], snapshots({ player: kickedAndEscaping })))
      .toEqual({ admitted: false, denial: 'kicked' });
  });
});

describe('signed-in uid', () => {
  it('returns the caller uid', () => {
    expect(requireSignedInUid({ uid: 'caller' }, 'Sign in first.')).toBe('caller');
  });

  it.each([undefined, {}, { uid: '' }])('refuses %j with the action\'s own unauthenticated message', (auth) => {
    expect(() => requireSignedInUid(auth, 'Sign in before repairing consoles.')).toThrow(
      expect.objectContaining({ code: 'unauthenticated', message: 'Sign in before repairing consoles.' }),
    );
  });

  it('refuses with the shared sign-in wording when the action names none of its own', () => {
    expect(() => requireSignedInUid(undefined)).toThrow(
      expect.objectContaining({ code: 'unauthenticated', message: 'Sign in before joining a session.' }),
    );
  });
});

describe('an active session member', () => {
  it.each([
    ['a connected record with fresh presence', player()],
    ['a legacy record with no presence time', player({ lastSeenAt: undefined })],
    // Membership is a fact about the record, not an admission: role and escape state are not asked.
    ['a facilitator record', gm()],
    ['an escaping crew member', player({ escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'e1', revision: 1 } })],
    // #482: only a truthy kickedAt counts as kicked on another member's record,
    // the rule the original isActivePlayer applied.
    ['a record whose stored kickedAt is 0', player({ kickedAt: 0 })],
    ['a record whose stored kickedAt is false', player({ kickedAt: false })],
    ['a record whose stored kickedAt is empty', player({ kickedAt: '' })],
  ])('includes %s', (_label, member) => {
    expect(isActiveSessionMember(member, NOW)).toBe(true);
  });

  it.each([
    ['a missing record', record(undefined, 'crew')],
    ['a disconnected record', player({ connected: false })],
    ['a kicked record', player({ kickedAt: secondsAgo(60) })],
    ['a record with stale presence', player({ lastSeenAt: secondsAgo(45) })],
    ['a record whose presence is not a stored timestamp', player({ lastSeenAt: new Date(NOW.getTime() - 5000) })],
  ])('excludes %s', (_label, member) => {
    expect(isActiveSessionMember(member, NOW)).toBe(false);
  });
});

describe('another player\'s record', () => {
  it('meets the record requirements an action asks of a named other player', () => {
    expect(playerRecordMeets(['active-player', 'player-role', 'not-escaping'], player(), NOW)).toBe(true);
  });

  it.each([
    ['a stale crew member', player({ lastSeenAt: secondsAgo(45) })],
    ['an escaping crew member', player({ escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'e1', revision: 1 } })],
    ['an observer', player({ role: 'observer' })],
    ['a missing record', record(undefined, 'crew')],
  ])('refuses %s', (_label, crew) => {
    expect(playerRecordMeets(['active-player', 'player-role', 'not-escaping'], crew, NOW)).toBe(false);
  });

  it('does not depend on the record carrying an id', () => {
    const anonymous: ActorRecord = { exists: true, get: (field) => ({ role: 'player', connected: true })[field] };
    expect(playerRecordMeets(['active-player', 'player-role'], anonymous, NOW)).toBe(true);
  });
});

describe('the caller\'s own record, in a helper that decides whether the caller may act (#469)', () => {
  it('includes the caller\'s fresh record that meets the requirements', () => {
    expect(callerRecordMeets(['active-player', 'player-role'], player(), 'caller', NOW)).toBe(true);
  });

  it.each([
    ['another player\'s record', player(), 'someone-else'],
    ['a missing record', record(undefined), 'caller'],
    ['a kicked record', player({ kickedAt: secondsAgo(60) }), 'caller'],
    ['a disconnected record', player({ connected: false }), 'caller'],
    ['a facilitator record on a player path', gm(), 'caller'],
  ])('excludes %s', (_label, member, uid) => {
    expect(callerRecordMeets(['active-player', 'player-role'], member, uid, NOW)).toBe(false);
  });

  it('keeps the rule its helpers always applied: a falsy stored kickedAt is not kicked', () => {
    expect(callerRecordMeets(['active-player', 'player-role'], player({ kickedAt: 0 }), 'caller', NOW)).toBe(true);
  });
});

describe('a record\'s kick mark (#469)', () => {
  it.each([
    ['a kick time', player({ kickedAt: secondsAgo(60) }), true],
    ['any stored non-null value, even a falsy one', player({ kickedAt: 0 }), true],
    ['no kick mark', player(), false],
    ['a null kick mark', player({ kickedAt: null }), false],
    ['a missing record', record(undefined), false],
  ])('%s', (_label, member, kicked) => {
    expect(isKickedRecord(member)).toBe(kicked);
  });
});
