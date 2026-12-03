import { describe, expect, it } from 'vitest';
import {
  authoritativePursuitValue,
  MAX_PURSUIT,
  pursuitDistanceForCoordinate,
  pursuitSiteRuleForShip,
  pursuitStatusForScore,
} from './pursuit';

describe('pursuit track calculations', () => {
  it('uses the printed shortest-route depth for a system position', () => {
    expect(pursuitDistanceForCoordinate('0000')).toBe(0);
    expect(pursuitDistanceForCoordinate('8378', 6)).toBe(6);
    expect(pursuitDistanceForCoordinate('4888', 7)).toBe(7);
  });

  it('accepts only an authoritative value on the printed 0–10 track', () => {
    expect(authoritativePursuitValue(2)).toBe(2);
    expect(authoritativePursuitValue(MAX_PURSUIT)).toBe(MAX_PURSUIT);
    for (const stale of [-1, 11, 2.5, Number.NaN, undefined, '10']) {
      expect(authoritativePursuitValue(stale)).toBeUndefined();
    }
    expect(pursuitStatusForScore(MAX_PURSUIT)).toBe('surrounded');
    expect(pursuitStatusForScore(8)).toBe('critical');
    expect(pursuitStatusForScore(7)).toBe('tracked');
  });
});

// #655 S2: the facilitator's per-ship tracker reads the same printed rules from the
// organiser chart: code I holds pursuit while every ship of the group is there, and
// a jump into code G does not reduce it.
describe('the pursuit site rule for a facilitator ship tracker', () => {
  const organiserSites = {
    '1096': { code: 'I', name: 'Ion Nebula', candidate: false, summary: '' },
    '6964': { code: 'G', name: 'Level 5 Survivable Planet', candidate: false, summary: '' },
    '5143': { code: 'A', name: 'System', candidate: false, summary: '' },
  };
  const shipFleetGroupIds = { aegis: 'fleet-1', dione: 'fleet-1', shepherd: 'fleet-2' };

  it('holds when every ship of the ship\'s group is at a code I system', () => {
    expect(pursuitSiteRuleForShip('aegis', { organiserSites, shipFleetGroupIds,
      shipGalacticCoordinates: { aegis: '1096', dione: '1096', shepherd: '5143' } })).toBe('holds');
  });

  it('does not hold when another ship of the group is elsewhere, or only another group is there', () => {
    expect(pursuitSiteRuleForShip('aegis', { organiserSites, shipFleetGroupIds,
      shipGalacticCoordinates: { aegis: '1096', dione: '5143', shepherd: '1096' } })).toBeUndefined();
    expect(pursuitSiteRuleForShip('aegis', { organiserSites, shipFleetGroupIds,
      shipGalacticCoordinates: { aegis: '5143', dione: '5143', shepherd: '1096' } })).toBeUndefined();
  });

  it('marks no reduction for a ship at the code G system', () => {
    expect(pursuitSiteRuleForShip('dione', { organiserSites, shipFleetGroupIds,
      shipGalacticCoordinates: { aegis: '5143', dione: '6964', shepherd: '5143' } })).toBe('no-reduction');
  });

  it('says nothing without the organiser chart or the ship\'s group', () => {
    expect(pursuitSiteRuleForShip('aegis', { shipFleetGroupIds,
      shipGalacticCoordinates: { aegis: '1096', dione: '1096' } })).toBeUndefined();
    expect(pursuitSiteRuleForShip('aegis', { organiserSites,
      shipGalacticCoordinates: { aegis: '1096', dione: '1096' } })).toBeUndefined();
  });
});
