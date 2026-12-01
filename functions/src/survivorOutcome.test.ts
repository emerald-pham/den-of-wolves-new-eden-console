import { describe, expect, it } from 'vitest';
import { aggregateSurvivorOutcome } from './survivorOutcome';

describe('authoritative survivor outcome', () => {
  it('totals living ships, pod evacuations, losses, and admitted vessels', () => {
    expect(aggregateSurvivorOutcome({
      cycle: 6,
      occurredAt: '2026-09-20T18:00:00.000Z',
      activeFleetShipIds: ['dione', 'aegis'],
      shipPopulations: { aegis: 2_000, dione: 25_000 },
      destroyedShipIds: ['dione'],
      escapePodCapacities: { dione: 16_000 },
      smallVesselPopulations: { gorgoneion: 900 },
      admittedVesselPopulations: { 'voyage-33-0': 39_995 },
    })).toEqual({
      type: 'survivor-outcome',
      cycle: 6,
      occurredAt: '2026-09-20T18:00:00.000Z',
      fleetShipPopulation: 27_000,
      survivingShipPopulation: 2_000,
      evacuatedPopulation: 16_000,
      escapePodCapacity: 16_000,
      lostPopulation: 9_000,
      smallVesselPopulation: 900,
      admittedVesselPopulation: 39_995,
      finalSurvivors: 58_895,
      survivingShipIds: ['aegis'],
      lostOrDestroyedShipIds: ['dione'],
    });
  });

  it('counts only the population present when a pod has spare capacity', () => {
    expect(aggregateSurvivorOutcome({
      cycle: 0,
      occurredAt: '2026-09-20T18:00:00.000Z',
      activeFleetShipIds: ['aegis'],
      shipPopulations: { aegis: 2_000 },
      destroyedShipIds: ['aegis'],
      escapePodCapacities: { aegis: 3_100 },
    })).toMatchObject({
      evacuatedPopulation: 2_000,
      escapePodCapacity: 3_100,
      lostPopulation: 0,
      finalSurvivors: 2_000,
    });
  });

  it('cannot consume theatrical announcement population or adjustment fields', () => {
    const input = {
      cycle: 2,
      occurredAt: '2026-09-20T18:00:00.000Z',
      activeFleetShipIds: ['aegis'],
      shipPopulations: { aegis: 1_500 },
      destroyedShipIds: [],
      escapePodCapacities: {},
      turnStartAnnouncement: { survivorPopulation: 999_999 },
      fleetSurvivorPopulationAdjustment: 998_499,
    };
    expect(aggregateSurvivorOutcome(input)).toMatchObject({
      fleetShipPopulation: 1_500,
      finalSurvivors: 1_500,
    });
  });

  it('fails closed when a real ledger or destroyed-ship pod authority is malformed', () => {
    expect(aggregateSurvivorOutcome({
      cycle: 2, occurredAt: 'now', activeFleetShipIds: ['aegis'],
      shipPopulations: { aegis: -1 }, destroyedShipIds: [], escapePodCapacities: {},
    })).toBeUndefined();
    expect(aggregateSurvivorOutcome({
      cycle: 2, occurredAt: 'now', activeFleetShipIds: ['aegis'],
      shipPopulations: { aegis: 1_500 }, destroyedShipIds: ['aegis'], escapePodCapacities: {},
    })).toBeUndefined();
  });
});

// #592: the far-side sabotage strands the ships that did not cross the Ring.
// The rules are silent on their people; the fail-closed reading is that they did
// not reach New Eden, so they count as lost (no escape pods), never as survivors.
describe('ships the Ring left behind', () => {
  const ring = (shipId: string, outcome: string) => ({ code: 'N', groupId: 'fleet-1', shipId,
    sourceId: `ring-${shipId}`, cycle: 1, outcome });
  const input = {
    cycle: 1,
    occurredAt: '2026-12-01T14:25:18.000Z',
    activeFleetShipIds: ['aegis', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
    shipPopulations: { aegis: 2_500, icebreaker: 30_000, shepherd: 25_000, quellon: 35_000, 'refinery-124': 30_000 },
    destroyedShipIds: [],
    escapePodCapacities: {},
    candidateVesselOutcomes: {
      shepherd: ring('shepherd', 'crossed'),
      aegis: ring('aegis', 'left-behind'), icebreaker: ring('icebreaker', 'left-behind'),
      quellon: ring('quellon', 'left-behind'), 'refinery-124': ring('refinery-124', 'left-behind'),
    },
  };

  it('counts only the crossed ship as surviving and every left-behind ship as lost', () => {
    expect(aggregateSurvivorOutcome(input)).toMatchObject({
      fleetShipPopulation: 122_500,
      survivingShipPopulation: 25_000,
      evacuatedPopulation: 0,
      escapePodCapacity: 0,
      lostPopulation: 97_500,
      finalSurvivors: 25_000,
      survivingShipIds: ['shepherd'],
      lostOrDestroyedShipIds: ['aegis', 'icebreaker', 'quellon', 'refinery-124'],
    });
  });

  it('keeps a destroyed left-behind ship on its pod evacuation', () => {
    expect(aggregateSurvivorOutcome({ ...input, destroyedShipIds: ['aegis'], escapePodCapacities: { aegis: 3_100 } }))
      .toMatchObject({ evacuatedPopulation: 2_500, lostPopulation: 95_000, finalSurvivors: 27_500 });
  });

  it('fails closed on a malformed candidate outcome ledger', () => {
    expect(aggregateSurvivorOutcome({ ...input, candidateVesselOutcomes: ['aegis'] })).toBeUndefined();
  });
});
