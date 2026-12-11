import { describe, expect, it } from 'vitest';
import { cycleOneShuttleFuelled, readShuttleFuelled } from './shuttleFuel';

// 0.6.3 (#691 item 1): the fuel record exists from cycle 1. The start stores every docked shuttle as
// unfuelled, so the stored state is explicit before anyone begins maintenance.
describe('cycleOneShuttleFuelled (#691)', () => {
  it('stores every docked shuttle as unfuelled, once each', () => {
    expect(cycleOneShuttleFuelled([
      { shuttleId: 'blacksmith', shipId: 'icebreaker', dockedAt: 'SESSION START' },
      { shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' },
      { shuttleId: 'blacksmith', shipId: 'icebreaker', dockedAt: 'SESSION START' },
    ], undefined)).toEqual({ blacksmith: false, starlight: false });
  });

  it('leaves a stored record as it is, so a retry or an edited lobby is never reset', () => {
    expect(cycleOneShuttleFuelled([{ shuttleId: 'blacksmith', shipId: 'icebreaker' }], { blacksmith: true }))
      .toBeUndefined();
    expect(cycleOneShuttleFuelled([{ shuttleId: 'blacksmith', shipId: 'icebreaker' }], {})).toBeUndefined();
  });

  it('stores an empty record when no docking can be read, which every reader treats as nothing fuelled', () => {
    expect(cycleOneShuttleFuelled(undefined, undefined)).toEqual({});
    expect(cycleOneShuttleFuelled([{ shipId: 'icebreaker' }, null, 'blacksmith'], undefined)).toEqual({});
  });

  it('is read back by the shared reader as every docked shuttle unfuelled', () => {
    const seeded = cycleOneShuttleFuelled([{ shuttleId: 'blacksmith', shipId: 'icebreaker' }], undefined);
    expect(readShuttleFuelled(seeded)).toEqual({ blacksmith: false });
  });
});
