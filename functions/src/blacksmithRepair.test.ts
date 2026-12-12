import { describe, expect, it } from 'vitest';
import { parseBlacksmithRepairLedger, resolveBlacksmithRepair } from './blacksmithRepair';
import { ShuttleUseRefusal } from './shuttleFuel';

const base = {
  actorUid: 'holder', currentCycle: 3, expectedControlRevision: 2, expectedRepairRevision: 0,
  systemIds: ['reactor'],
  control: { shuttleId: 'blacksmith', ownerRoleId: 'icebreaker-engineer', ownerUid: 'owner', holderUid: 'holder', revision: 2 },
  dockings: [{ shuttleId: 'blacksmith', shipId: 'icebreaker', dockedAt: 'now' }],
  fuelled: false,
  damage: { damagedSystemIds: ['reactor', 'storage', 'jump-drive'], destroyed: false },
  materials: 12,
  knownSystemIds: ['reactor', 'storage', 'jump-drive'],
  ledger: { cycle: 0, revision: 0, hosts: [] },
} as const;

describe('Blacksmith repair', () => {
  it('spends four materials per console and removes only selected damage', () => {
    expect(resolveBlacksmithRepair({ ...base, systemIds: ['reactor', 'storage'] })).toEqual({
      hostShipId: 'icebreaker', materials: 4, repairedSystemIds: ['reactor', 'storage'],
      damage: { damagedSystemIds: ['jump-drive'], destroyed: false },
      ledger: { cycle: 3, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['reactor', 'storage'] }] },
    });
  });

  it('requires fuel for a second ship and still limits each host to two repairs', () => {
    const ledger = { cycle: 3, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['reactor'] }] } as const;
    const second = { ...base, expectedRepairRevision: 1, ledger,
      dockings: [{ shuttleId: 'blacksmith', shipId: 'dione', dockedAt: 'later' }],
      damage: { damagedSystemIds: ['storage'], destroyed: false }, knownSystemIds: ['storage'], systemIds: ['storage'] };
    expect(() => resolveBlacksmithRepair(second)).toThrow(/Fuel Blacksmith/);
    expect(resolveBlacksmithRepair({ ...second, fuelled: true }).ledger.hosts).toHaveLength(2);
    expect(() => resolveBlacksmithRepair({ ...base, expectedRepairRevision: 1,
      ledger: { cycle: 3, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['reactor', 'storage'] }] },
    })).toThrow(/at most two consoles/);
  });

  it.each([
    ['foreign holder', { actorUid: 'other' }],
    ['stale control', { expectedControlRevision: 1 }],
    ['stale repair ledger', { expectedRepairRevision: 1 }],
    ['unknown console', { systemIds: ['invented'] }],
    ['insufficient materials', { materials: 3 }],
    ['destroyed host', { damage: { damagedSystemIds: ['reactor'], destroyed: true } }],
  ])('rejects %s without producing a result', (_label, change) => {
    expect(() => resolveBlacksmithRepair({ ...base, ...change })).toThrow();
  });

  it('parses only bounded, unique repair history', () => {
    expect(parseBlacksmithRepairLedger(undefined)).toEqual({ cycle: 0, revision: 0, hosts: [] });
    expect(parseBlacksmithRepairLedger({ cycle: 3, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['reactor'] }] }))
      .toMatchObject({ cycle: 3, revision: 1 });
    expect(parseBlacksmithRepairLedger({ cycle: 3, revision: 1, hosts: [
      { shipId: 'icebreaker', systemIds: ['reactor'] }, { shipId: 'icebreaker', systemIds: ['storage'] },
    ] })).toBeNull();
  });
});

// #522 drives Philia and Blacksmith repairs from one module. Blacksmith keeps
// its own shuttle, owner role and wording, and still refuses an empty console id.
describe('Blacksmith repair identity', () => {
  it.each([
    ['Philia control', { control: { ...base.control, shuttleId: 'philia', ownerRoleId: 'dione-engineer' } },
      'Only the current Blacksmith holder may repair consoles.'],
    ['control owned by another role', { control: { ...base.control, ownerRoleId: 'dione-engineer' } },
      'Only the current Blacksmith holder may repair consoles.'],
    ['only a Philia docking', { dockings: [{ shuttleId: 'philia', shipId: 'icebreaker', dockedAt: 'now' }] },
      'Blacksmith repairs require one authoritative docked host.'],
    ['a destroyed host', { damage: { damagedSystemIds: ['reactor'], destroyed: true } },
      'A destroyed ship cannot receive Blacksmith repairs.'],
  ])('refuses %s in its own wording', (_label, change, message) => {
    expect(() => resolveBlacksmithRepair({ ...base, ...change })).toThrow(message);
  });

  it('refuses an empty console id', () => {
    expect(() => resolveBlacksmithRepair({ ...base, systemIds: [''] })).toThrow();
  });
});

// 0.6.4 (#691, 691-A2, 0.6.3 risk review N4): a fuelled Blacksmith is refused a third ship too, so an unfuelled
// Blacksmith's refusal on a third ship names no fuel; only the second ship does.
describe('the Blacksmith fuel refusal names fuel only where fuel would allow the request (#691)', () => {
  const onShip = (shipId: string, hosts: readonly { shipId: string; systemIds: readonly string[] }[]) => {
    try {
      resolveBlacksmithRepair({ ...base, expectedRepairRevision: hosts.length,
        ledger: { cycle: 3, revision: hosts.length, hosts },
        dockings: [{ shuttleId: 'blacksmith', shipId, dockedAt: 'later' }] });
    } catch (cause) {
      return cause;
    }
    throw new Error('expected a refusal');
  };

  it('names the missing fuel for a second ship', () => {
    expect(onShip('dione', [{ shipId: 'icebreaker', systemIds: ['storage'] }])).toMatchObject({ reason: 'shuttle-not-fuelled' });
  });

  it('does not name fuel for a third ship, which a fuelled Blacksmith is refused too', () => {
    const beyond = onShip('shepherd', [
      { shipId: 'icebreaker', systemIds: ['storage'] }, { shipId: 'dione', systemIds: ['storage'] },
    ]);
    expect(beyond).toBeInstanceOf(Error);
    expect(beyond).not.toBeInstanceOf(ShuttleUseRefusal);
  });
});
