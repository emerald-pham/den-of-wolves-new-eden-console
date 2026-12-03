import { describe, expect, it } from 'vitest';
import {
  dismissFleetTickerSource,
  emptyFleetTickerState,
  fleetTickerAudienceView,
  fleetTickerState,
  publishFleetTicker,
  publishFleetTickerToStreams,
  repartitionFleetTicker,
  retireAirspaceFleetTicker,
  type FleetTickerState,
} from './fleetTickerState';

// While the fleet is split, players may not communicate between its parts
// (Facilitator's Guide, split fleet). Each part therefore runs its own ticker
// stream; the root stream stays the facilitator's combined view.

const now = '2026-12-02T10:00:00.000Z';
const salt = 'split-salt-0001';
const atc = {
  source: 'automatic' as const, priority: 50, text: 'AIRSPACE CONTROL // AIRSPACE OPEN',
  tone: 'normal' as const, gap: 'long' as const, passCount: 1, sourceId: 'airspace:2:lifted',
};
const press = (id: string, text: string, audienceGroupId?: string) => ({
  source: 'press' as const, priority: 50, text: `SNN // ${text}`, tone: 'normal' as const,
  gap: 'long' as const, sourceId: id, ...(audienceGroupId ? { audienceGroupId } : {}),
});
const redAlert = (audienceGroupId?: string) => ({
  source: 'admiral' as const, priority: 80, text: 'ICSN ADMIRAL // RED ALERT', tone: 'danger' as const,
  sourceId: 'red-alert:3', ...(audienceGroupId ? { audienceGroupId } : {}),
});
const standDown = (audienceGroupId?: string) => ({
  source: 'automatic' as const, priority: 80, text: 'AEGIS // STAND DOWN', tone: 'normal' as const,
  passCount: 2, sourceId: 'red-alert:4', ...(audienceGroupId ? { audienceGroupId } : {}),
});

/** Every text a reader of this stream could receive, including drains. */
function texts(state: FleetTickerState): string[] {
  return [state.current, ...state.queued, ...state.draining]
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .map((entry) => entry.text);
}

/** The visible pool a ticker plays: current first, then the queue order. */
function pool(state: FleetTickerState): string[] {
  return [state.current, ...state.queued]
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .map((entry) => entry.text);
}

const twoParts = [
  { id: 'fleet-1', sourceGroupIds: ['fleet-1'] },
  { id: 'fleet-2', sourceGroupIds: ['fleet-1'] },
];

function splitWithAtc(): FleetTickerState {
  const before = publishFleetTicker('s1', emptyFleetTickerState(), atc, now);
  return repartitionFleetTicker(before, {
    groups: twoParts, pressGroupId: 'fleet-1', aegisGroupId: 'fleet-1', salt,
  }, now);
}

describe('split fleet ticker streams', () => {
  it('seeds every part with the shared history, keeping Press and the Admiral in their own part', () => {
    let before = publishFleetTicker('s1', emptyFleetTickerState(), atc, now);
    before = publishFleetTicker('s1', before, press('d1', 'PRE-SPLIT REPORT'), now);
    before = publishFleetTicker('s1', before, redAlert(), now);

    const split = repartitionFleetTicker(before, {
      groups: twoParts, pressGroupId: 'fleet-2', aegisGroupId: 'fleet-1', salt,
    }, now);

    expect(texts(fleetTickerAudienceView(split, 'fleet-1'))).toEqual(expect.arrayContaining([
      'ICSN ADMIRAL // RED ALERT', 'AIRSPACE CONTROL // AIRSPACE OPEN',
    ]));
    expect(texts(fleetTickerAudienceView(split, 'fleet-1'))).not.toContain('SNN // PRE-SPLIT REPORT');
    expect(pool(fleetTickerAudienceView(split, 'fleet-2'))).toEqual(['SNN // PRE-SPLIT REPORT']);
    expect(texts(fleetTickerAudienceView(split, 'fleet-2'))).not.toContain('ICSN ADMIRAL // RED ALERT');
  });

  it('delivers a Press dispatch only to the Press Officer\'s part', () => {
    const split = splitWithAtc();
    const quietPart = fleetTickerAudienceView(split, 'fleet-2');

    const published = publishFleetTicker('s1', split, press('d2', 'CONVOY SIGHTED', 'fleet-1'), now);

    expect(pool(fleetTickerAudienceView(published, 'fleet-1'))).toEqual(['SNN // CONVOY SIGHTED']);
    expect(fleetTickerAudienceView(published, 'fleet-2')).toEqual(quietPart);
    expect(texts(fleetTickerAudienceView(published, 'fleet-2'))).not.toContain('SNN // CONVOY SIGHTED');
    // The facilitator's combined view still carries the dispatch.
    expect(texts(published)).toContain('SNN // CONVOY SIGHTED');
  });

  it('delivers a fleet-wide notice to every part under one identity that hides the publication count', () => {
    let split = splitWithAtc();
    split = publishFleetTicker('s1', split, press('d2', 'CONVOY SIGHTED', 'fleet-1'), now);
    split = publishFleetTicker('s1', split, press('d3', 'SECOND REPORT', 'fleet-1'), now);

    const closed = { ...atc, text: 'AIRSPACE CONTROL // AIRSPACE CLOSED', sourceId: 'airspace:3:restricted' };
    const published = publishFleetTicker('s1', split, closed, now);
    const first = fleetTickerAudienceView(published, 'fleet-1');
    const second = fleetTickerAudienceView(published, 'fleet-2');
    const firstNotice = [first.current, ...first.queued].find((entry) => entry?.sourceId === closed.sourceId);
    const secondNotice = [second.current, ...second.queued].find((entry) => entry?.sourceId === closed.sourceId);

    expect(firstNotice?.id).toBeDefined();
    expect(secondNotice?.id).toBe(firstNotice?.id);
    expect(secondNotice?.id).not.toMatch(/:\d+$/);
    // The quiet part saw two messages in all: the seeded ATC and this notice.
    expect(second).toMatchObject({ nextSequence: 2, replayCursor: 2 });
    expect(secondNotice?.sequence).toBe(2);
  });

  it('runs the Admiral warning and Stand Down handoff inside the AEGIS part only', () => {
    let split = splitWithAtc();
    split = publishFleetTicker('s1', split, press('d2', 'CONVOY SIGHTED', 'fleet-1'), now);
    const quietPart = fleetTickerAudienceView(split, 'fleet-2');

    const alerted = publishFleetTicker('s1', split, redAlert('fleet-1'), now);
    expect(pool(fleetTickerAudienceView(alerted, 'fleet-1'))).toEqual([
      'ICSN ADMIRAL // RED ALERT', 'SNN // CONVOY SIGHTED',
    ]);
    const stoodDown = publishFleetTicker('s1', alerted, standDown('fleet-1'), now);
    expect(pool(fleetTickerAudienceView(stoodDown, 'fleet-1'))).toEqual([
      'AEGIS // STAND DOWN', 'SNN // CONVOY SIGHTED',
    ]);
    expect(fleetTickerAudienceView(stoodDown, 'fleet-1').current?.passCount).toBe(2);
    expect(fleetTickerAudienceView(stoodDown, 'fleet-2')).toEqual(quietPart);
  });

  it('runs the same pool transitions in a part as an unsplit fleet given the same messages', () => {
    const steps = (state: FleetTickerState, audienceGroupId?: string) => {
      let next = publishFleetTicker('s1', state, press('d2', 'CONVOY SIGHTED', audienceGroupId), now);
      next = publishFleetTicker('s1', next, redAlert(audienceGroupId), now);
      next = publishFleetTicker('s1', next, press('d3', 'SECOND REPORT', audienceGroupId), now);
      next = publishFleetTicker('s1', next, standDown(audienceGroupId), now);
      return dismissFleetTickerSource('s1', next, 'd2', now, audienceGroupId);
    };
    const unsplit = steps(publishFleetTicker('s1', emptyFleetTickerState(), atc, now));
    const part = fleetTickerAudienceView(steps(splitWithAtc(), 'fleet-1'), 'fleet-1');

    expect(pool(part)).toEqual(pool(unsplit));
    expect(texts(part)).toEqual(texts(unsplit));
    expect(part.revision).toBe(unsplit.revision);
  });

  it('withdraws a dispatch and retires airspace only in the named part', () => {
    let split = splitWithAtc();
    split = publishFleetTicker('s1', split, press('d2', 'CONVOY SIGHTED', 'fleet-1'), now);
    const quietPart = fleetTickerAudienceView(split, 'fleet-2');

    const retired = retireAirspaceFleetTicker(split, now, undefined, 'fleet-1');
    expect(fleetTickerAudienceView(retired, 'fleet-2')).toEqual(quietPart);
    expect(pool(fleetTickerAudienceView(retired, 'fleet-1'))).toEqual(['SNN // CONVOY SIGHTED']);

    const dismissed = dismissFleetTickerSource('s1', retired, 'd2', now, 'fleet-1');
    expect(pool(fleetTickerAudienceView(dismissed, 'fleet-1'))).toEqual([]);
    expect(fleetTickerAudienceView(dismissed, 'fleet-2')).toEqual(quietPart);
  });

  it('publishes a fallback only into the streams that need it', () => {
    let split = splitWithAtc();
    split = publishFleetTicker('s1', split, press('d2', 'CONVOY SIGHTED', 'fleet-1'), now);
    split = retireAirspaceFleetTicker(split, now, undefined, 'fleet-2');
    const busyPart = fleetTickerAudienceView(split, 'fleet-1');

    const filled = publishFleetTickerToStreams('s1', split, atc, now,
      (stream) => stream.current === null && stream.queued.length === 0);

    expect(fleetTickerAudienceView(filled, 'fleet-1')).toEqual(busyPart);
    expect(pool(fleetTickerAudienceView(filled, 'fleet-2'))).toEqual(['AIRSPACE CONTROL // AIRSPACE OPEN']);
  });

  it('gives a reader whose part has no stream nothing rather than another part\'s copy', () => {
    const split = publishFleetTicker('s1', splitWithAtc(), press('d2', 'CONVOY SIGHTED', 'fleet-1'), now);
    expect(pool(fleetTickerAudienceView(split, 'fleet-9'))).toEqual([]);
  });

  it('survives a round trip through the stored-document parser', () => {
    const split = publishFleetTicker('s1', splitWithAtc(), press('d2', 'CONVOY SIGHTED', 'fleet-1'), now);
    const stored = fleetTickerState(JSON.parse(JSON.stringify(split)));
    expect(fleetTickerAudienceView(stored, 'fleet-2')).toEqual(fleetTickerAudienceView(split, 'fleet-2'));
    expect(fleetTickerAudienceView(stored, 'fleet-1')).toEqual(fleetTickerAudienceView(split, 'fleet-1'));
  });
});

describe('split fleet ticker rejoin', () => {
  it('returns to one fleet stream carrying both parts\' still-active dispatches', () => {
    let split = splitWithAtc();
    split = publishFleetTicker('s1', split, press('d2', 'CONVOY SIGHTED', 'fleet-1'), now);

    const rejoined = repartitionFleetTicker(split, {
      groups: [{ id: 'fleet-1', sourceGroupIds: ['fleet-1', 'fleet-2'] }], salt,
    }, now);

    expect(texts(fleetTickerAudienceView(rejoined, 'fleet-1'))).toContain('SNN // CONVOY SIGHTED');
    expect(fleetTickerAudienceView(rejoined, 'fleet-1')).toEqual(
      fleetTickerAudienceView(rejoined, 'any-group'));
  });

  it('merges parts that rejoin while the fleet stays split, without reviving a withdrawn dispatch', () => {
    const three = [
      { id: 'fleet-1', sourceGroupIds: ['fleet-1'] },
      { id: 'fleet-2', sourceGroupIds: ['fleet-1'] },
      { id: 'fleet-3', sourceGroupIds: ['fleet-1'] },
    ];
    let split = repartitionFleetTicker(publishFleetTicker('s1', emptyFleetTickerState(), atc, now), {
      groups: three, pressGroupId: 'fleet-2', salt,
    }, now);
    split = publishFleetTicker('s1', split, press('d2', 'CONVOY SIGHTED', 'fleet-2'), now);
    // Press moves on; the earlier part keeps its broadcast running.
    split = repartitionFleetTicker(split, {
      groups: [
        { id: 'fleet-1', sourceGroupIds: ['fleet-1'] },
        { id: 'fleet-2', sourceGroupIds: ['fleet-2'] },
        { id: 'fleet-3', sourceGroupIds: ['fleet-3'] },
        { id: 'fleet-4', sourceGroupIds: ['fleet-2'] },
      ], salt,
    }, now);
    expect(pool(fleetTickerAudienceView(split, 'fleet-4'))).toContain('SNN // CONVOY SIGHTED');
    split = dismissFleetTickerSource('s1', split, 'd2', now, 'fleet-2');

    const merged = repartitionFleetTicker(split, {
      groups: [
        { id: 'fleet-1', sourceGroupIds: ['fleet-1'] },
        { id: 'fleet-2', sourceGroupIds: ['fleet-2', 'fleet-3', 'fleet-4'] },
      ], salt,
    }, now);

    expect(texts(fleetTickerAudienceView(merged, 'fleet-2'))).not.toContain('SNN // CONVOY SIGHTED');
    expect(pool(fleetTickerAudienceView(merged, 'fleet-2'))).toEqual(['AIRSPACE CONTROL // AIRSPACE OPEN']);
    expect(fleetTickerAudienceView(merged, 'fleet-4').current).toBeNull();
  });
});
