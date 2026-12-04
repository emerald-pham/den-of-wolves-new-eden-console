// #530: the full-game native runners' table choices, as pure functions over the
// app's own pursuit projection, star chart and ship-state helpers. The runners
// (scripts/test-pc10-7-base-game.emulator.mjs, scripts/test-pc10-8-capybara.emulator.mjs)
// inject the compiled copies of the same helpers; this test injects the sources.
import { describe, expect, it } from 'vitest';
import {
  chooseEmergencyJumps,
  chooseFleetDestination,
  planFuelFerry,
  shipActionBlocker,
} from '../../scripts/pc10-runner-table-choices.mjs';
import { jumpFuelCost, jumpLengthBetween } from './jumpDrive';
import { isShipInMutiny, parseShipMutiny } from './mutiny';
import { adjustPursuitForMovement, advancePursuitForCycle, shipPursuitValue, type NavigationState } from './navigationProjection';
import { fleetGroupLeftPlay, shipActionClosureRefusal } from './shipActionClosures';
import { STAR_CHART_COORDINATES, jumpDistanceBetween } from './starChartGraph';
import { organiserSitesForChart } from './starChartLookup';

const app = {
  STAR_CHART_COORDINATES, jumpDistanceBetween, jumpLengthBetween, jumpFuelCost, organiserSitesForChart,
  adjustPursuitForMovement, advancePursuitForCycle, isShipInMutiny, parseShipMutiny,
  shipActionClosureRefusal, fleetGroupLeftPlay, shipPursuitValue,
};
const inPlay = () => false;

function navigation(coordinates: Record<string, string>, pursuitGroups: Record<string, number>,
  pursuitGroupDistances?: Record<string, number>): NavigationState {
  return { shipGalacticCoordinates: coordinates, shipNavigationLogs: {}, pursuitGroups,
    ...(pursuitGroupDistances ? { pursuitGroupDistances } : {}) } as NavigationState;
}

describe('the pursuit-10 emergency jump (Base runner, run 1 of release 0.5.93)', () => {
  // Cycle 6 of run 1: the main fleet at the Abandoned Explorer Outpost (6837, two systems out) and the
  // Icebreaker and Shepherd left at the Lichen-Covered Asteroids (1413, one system out), both at Pursuit 10.
  const caught = navigation({ aegis: '6837', dione: '6837', quellon: '6837', 'refinery-124': '6837',
    icebreaker: '1413', shepherd: '1413' }, { 'fleet-1': 10, 'fleet-2': 10 }, { 'fleet-1': 2, 'fleet-2': 1 });
  const groups = [{ id: 'fleet-1', vesselIds: ['aegis', 'dione', 'quellon', 'refinery-124'] },
    { id: 'fleet-2', vesselIds: ['icebreaker', 'shepherd'] }];

  it('sends every eligible ship of every caught group to one destination, the farthest safe system from the start', () => {
    const plan = chooseEmergencyJumps({ navigation: caught, fleetGroups: groups, chart: 'A', leftPlay: inPlay,
      eligibleByGroup: { 'fleet-1': ['aegis', 'dione', 'quellon', 'refinery-124'], 'fleet-2': ['icebreaker', 'shepherd'] } }, app);
    // 1836 (Derelict Research Vessel) is seven systems out; the deeper 0408 and 4888 are New Eden
    // candidates and 1380 is an Active Wolf Fortress, which no table picks as a refuge.
    expect(plan.destination).toBe('1836');
    expect(plan.unanswerable).toEqual([]);
    // #665: every ship still in the caught system can take its own emergency jump while the window is offered,
    // so the whole part moves together instead of leaving ships behind to be caught again after the split.
    expect(plan.jumps).toEqual([
      { groupId: 'fleet-1', shipId: 'aegis', origin: '6837', destination: '1836' },
      { groupId: 'fleet-1', shipId: 'dione', origin: '6837', destination: '1836' },
      { groupId: 'fleet-1', shipId: 'quellon', origin: '6837', destination: '1836' },
      { groupId: 'fleet-1', shipId: 'refinery-124', origin: '6837', destination: '1836' },
      { groupId: 'fleet-2', shipId: 'icebreaker', origin: '1413', destination: '1836' },
      { groupId: 'fleet-2', shipId: 'shepherd', origin: '1413', destination: '1836' }]);
    expect(plan.stranded).toEqual([]);
    expect(plan.pursuitAfter).toEqual({ 'fleet-1': 5, 'fleet-2': 4 });
  });

  it('sends a later caught part to the same destination, where the rest of the fleet regroups', () => {
    // After the facilitator confirms the split, the part left at 6837 re-bases to 10 on its own distance.
    const split = navigation({ aegis: '1836', dione: '6837', quellon: '6837', 'refinery-124': '6837' },
      { 'fleet-1': 5, 'fleet-3': 10 }, { 'fleet-1': 7, 'fleet-3': 2 });
    const plan = chooseEmergencyJumps({ navigation: split, chart: 'A', leftPlay: inPlay,
      fleetGroups: [{ id: 'fleet-1', vesselIds: ['aegis'] }, { id: 'fleet-3', vesselIds: ['dione', 'quellon', 'refinery-124'] }],
      eligibleByGroup: { 'fleet-3': ['dione', 'quellon', 'refinery-124'] } }, app);
    expect(plan.jumps).toEqual([{ groupId: 'fleet-3', shipId: 'dione', origin: '6837', destination: '1836' },
      { groupId: 'fleet-3', shipId: 'quellon', origin: '6837', destination: '1836' },
      { groupId: 'fleet-3', shipId: 'refinery-124', origin: '6837', destination: '1836' }]);
    expect(plan.pursuitAfter).toEqual({ 'fleet-3': 5 });
  });

  it('names a caught ship that cannot jump, while the part\'s eligible ships still take the jump (#665)', () => {
    // The Shepherd has no crew aboard to jump it: it stays in the caught system, so the window ends in failure
    // after the Icebreaker's jump (the fail-closed outcome), and the runner records that instead of a regroup.
    const plan = chooseEmergencyJumps({ navigation: caught, fleetGroups: groups, chart: 'A', leftPlay: inPlay,
      eligibleByGroup: { 'fleet-1': ['aegis', 'dione', 'quellon', 'refinery-124'], 'fleet-2': ['icebreaker'] } }, app);
    expect(plan.destination).toBe('1836');
    expect(plan.unanswerable).toEqual([]);
    expect(plan.stranded).toEqual([{ groupId: 'fleet-2', shipId: 'shepherd' }]);
    expect(plan.jumps.map(({ shipId }) => shipId)).toEqual(['aegis', 'dione', 'quellon', 'refinery-124', 'icebreaker']);
  });

  it('leaves a ship of the part that has left play out of the jumps and out of the stranded list (#665)', () => {
    const destroyed = (shipId: string) => shipId === 'quellon';
    const plan = chooseEmergencyJumps({ navigation: caught, fleetGroups: groups, chart: 'A', leftPlay: destroyed,
      eligibleByGroup: { 'fleet-1': ['aegis', 'dione', 'refinery-124'], 'fleet-2': ['icebreaker', 'shepherd'] } }, app);
    expect(plan.stranded).toEqual([]);
    expect(plan.jumps.map(({ shipId }) => shipId)).toEqual(['aegis', 'dione', 'refinery-124', 'icebreaker', 'shepherd']);
  });

  it('names a caught group with no eligible ship, so the facilitator declines instead of offering', () => {
    const plan = chooseEmergencyJumps({ navigation: caught, fleetGroups: groups, chart: 'A', leftPlay: inPlay,
      eligibleByGroup: { 'fleet-1': ['dione'], 'fleet-2': [] } }, app);
    expect(plan.unanswerable).toEqual(['fleet-2']);
    expect(plan.jumps).toEqual([]);
  });
});

describe('the fleet\'s next stop keeps its distance ahead of the +2 per cycle', () => {
  const fleet = ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'];
  const at = (coordinate: string) => Object.fromEntries(fleet.map((shipId) => [shipId, coordinate]));
  const whole = [{ id: 'fleet-1', vesselIds: fleet }];
  const medium = { aegis: 3, dione: 4, icebreaker: 6, shepherd: 6, quellon: 4, 'refinery-124': 4 };

  it('moves two systems deeper from 6837 when staying would reach Pursuit 10 by the final cycle', () => {
    const choice = chooseFleetDestination({ navigation: navigation(at('6837'), { 'fleet-1': 6 }, { 'fleet-1': 2 }),
      fleetGroups: whole, shipIds: fleet, fuel: medium, cycle: 4, turnLimit: 6, chart: 'A', leftPlay: inPlay }, app);
    // 6931 and 4454 are one system deeper but Wolf sites, and the Level 5 Planet (6964) never lowers
    // the track; the I.C.S.S. Athena Survivors at 4753 is a medium jump that every ship can pay for.
    expect(choice).toEqual({ destination: '4753', finalPursuit: 8, reachesLimitAt: null,
      stay: { finalPursuit: 10, reachesLimitAt: 6 } });
  });

  it('stays together when one ship cannot pay for the jump', () => {
    const choice = chooseFleetDestination({ navigation: navigation(at('6837'), { 'fleet-1': 6 }, { 'fleet-1': 2 }),
      fleetGroups: whole, shipIds: fleet, fuel: { ...medium, icebreaker: 5 }, cycle: 4, turnLimit: 6, chart: 'A',
      leftPlay: inPlay }, app);
    expect(choice).toBeNull();
  });

  it('spends no fuel while staying keeps the final cycle below 9', () => {
    const choice = chooseFleetDestination({ navigation: navigation(at('6837'), { 'fleet-1': 4 }, { 'fleet-1': 2 }),
      fleetGroups: whole, shipIds: fleet, fuel: medium, cycle: 4, turnLimit: 6, chart: 'A', leftPlay: inPlay }, app);
    expect(choice).toBeNull();
  });

  it('leaves 0000 for the Lichen-Covered Asteroids, not the Wolf outpost next door', () => {
    const choice = chooseFleetDestination({ navigation: navigation(at('0000'), { 'fleet-1': 2 }, { 'fleet-1': 0 }),
      fleetGroups: whole, shipIds: fleet, fuel: { aegis: 4, dione: 3, icebreaker: 4, shepherd: 4, quellon: 3, 'refinery-124': 15 },
      cycle: 1, turnLimit: 6, chart: 'A', leftPlay: inPlay }, app);
    // Staying at 0000 meets the Wolves at the start of Cycle 5; one system out holds them off until Cycle 6.
    expect(choice).toEqual({ destination: '1413', finalPursuit: 10, reachesLimitAt: 6,
      stay: { finalPursuit: 10, reachesLimitAt: 5 } });
  });
});

describe('a destroyed ship\'s crew takes no ship action', () => {
  it('reads why a ship or its crew cannot act, as the server refuses them', () => {
    const session = { shipDamage: { dione: { destroyed: true } }, shipUnrest: { quellon: 8, shepherd: 8 },
      shipMutinies: { shepherd: { status: 'resolved', revision: 1, triggerUnrest: 8, triggeredAt: '2026-12-03T00:00:00Z',
        reduction: 1, recoveryRequestId: 'r1', recoveredAt: '2026-12-03T00:01:00Z' } },
      shipActionClosures: { icebreaker: { reason: 'lost-in-nebula', cycle: 3, populationLost: 40 } } };
    expect(shipActionBlocker({ session, shipId: 'dione' }, app)).toBe('destroyed');
    expect(shipActionBlocker({ session, shipId: 'quellon' }, app)).toBe('mutiny');
    expect(shipActionBlocker({ session, shipId: 'shepherd' }, app)).toBeNull();
    expect(shipActionBlocker({ session, shipId: 'icebreaker' }, app)).toBe('closed');
    expect(shipActionBlocker({ session, shipId: 'aegis', crew: { escapeState: { status: 'escaping' } } }, app))
      .toBe('crew-escaping');
    expect(shipActionBlocker({ session, shipId: 'aegis', crew: {} }, app)).toBeNull();
  });

  it('skips the Refinery fuel ferry when combat destroyed the Refinery (Capybara run 1)', () => {
    const session = { shipDamage: { 'refinery-124': { destroyed: true } } };
    expect(planFuelFerry({ session, amount: 2, source: { shipId: 'refinery-124', crew: { escapeState: { status: 'escaping' } } },
      target: { shipId: 'capybara', crew: {} } }, app)).toEqual({ skipped: 'refinery-124:destroyed' });
  });

  it('ferries the fuel the target needs while both ships and their crews can act', () => {
    expect(planFuelFerry({ session: {}, amount: 2, source: { shipId: 'refinery-124', crew: {} },
      target: { shipId: 'capybara', crew: {} } }, app)).toEqual({ amount: 2 });
    expect(planFuelFerry({ session: {}, amount: 0, source: { shipId: 'refinery-124', crew: {} },
      target: { shipId: 'capybara', crew: {} } }, app)).toEqual({ amount: 0 });
    expect(planFuelFerry({ session: { shipDamage: { capybara: { destroyed: true } } }, amount: 3,
      source: { shipId: 'refinery-124', crew: {} }, target: { shipId: 'capybara', crew: {} } }, app))
      .toEqual({ skipped: 'capybara:destroyed' });
  });
});
