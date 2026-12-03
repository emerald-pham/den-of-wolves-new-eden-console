import { describe, expect, it } from 'vitest';
import { vesselStateRevisionPatch } from './vesselStateRevisions';

const FULL = { ore: 1, fuel: 4, food: 6, water: 5, materials: 2, securityTeams: 0 };

function session(fields: Record<string, unknown>) {
  return { get: (field: string) => fields[field] };
}

/** A stand-in for a Firestore sentinel such as `FieldValue.delete()` or `FieldValue.increment(1)`. */
class Sentinel {}

describe('vesselStateRevisionPatch (#623 risk review N5)', () => {
  const base = session({
    shipResources: { aegis: FULL, dione: FULL },
    shipDamage: { aegis: { damagedSystemIds: [], destroyed: false } },
    vesselActionRevisions: { aegis: 4, dione: 7 },
  });

  it.each([
    ['a dotted resource change', { 'shipResources.aegis.fuel': 3 }, { 'vesselActionRevisions.aegis': 5 }],
    ['a dotted resource write of the same value', { 'shipResources.aegis.fuel': 4 }, {}],
    ['a dotted damage change', { 'shipDamage.dione': { damagedSystemIds: ['reactor'], destroyed: false } },
      { 'vesselActionRevisions.dione': 8 }],
    ['an undamaged entry written for a ship with none', { 'shipDamage.dione': { damagedSystemIds: [], destroyed: false } }, {}],
    ['a whole-map write that changes one ship', { shipResources: { aegis: FULL, dione: { ...FULL, food: 5 } } },
      { 'vesselActionRevisions.dione': 8 }],
    ['a sentinel value, which always counts as a change', { 'shipResources.aegis.fuel': new Sentinel() },
      { 'vesselActionRevisions.aegis': 5 }],
    ['a sentinel inside a whole-map write, which changes every ship in either map',
      { shipResources: { aegis: FULL, dione: new Sentinel() } },
      { 'vesselActionRevisions.aegis': 5, 'vesselActionRevisions.dione': 8 }],
    ['a ship the writer already advanced', { 'shipResources.aegis.fuel': 3, 'vesselActionRevisions.aegis': 9 }, {}],
    ['a write that sets the whole revision map itself',
      { 'shipResources.aegis.fuel': 3, vesselActionRevisions: { aegis: 0, dione: 0 } }, {}],
    ['a patch that touches no ship state', { updatedAt: 'server-time', shipUnrest: { aegis: 3 } }, {}],
  ] as const)('%s', (_name, patch, expected) => {
    expect(vesselStateRevisionPatch(base, patch as Record<string, unknown>)).toEqual(expected);
  });

  it('starts a ship with no stored revision at 1', () => {
    expect(vesselStateRevisionPatch(session({ shipResources: { aegis: FULL } }), { 'shipResources.aegis.fuel': 3 }))
      .toEqual({ 'vesselActionRevisions.aegis': 1 });
  });

  it('leaves a revision at the largest safe integer where it is', () => {
    const exhausted = session({
      shipResources: { aegis: FULL, dione: FULL },
      vesselActionRevisions: { aegis: Number.MAX_SAFE_INTEGER, dione: 7 },
    });
    expect(vesselStateRevisionPatch(exhausted, { 'shipResources.aegis.fuel': 3, 'shipResources.dione.fuel': 3 }))
      .toEqual({ 'vesselActionRevisions.dione': 8 });
  });
});
