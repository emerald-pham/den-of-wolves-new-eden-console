/**
 * #589 release 2: the candidate workspace wire, as the server now sends it, for
 * one worked example. A fleet-1 Ring at 6798 holds 4 materials and 2 research
 * tracks under the Home edition, at candidate revision 3. Aegis (9 fuel) and
 * Shepherd (4 fuel) are both there, and no Engineering Shuttle or research
 * holder is in play. The Functions test pins `candidateWorkspace` to these
 * objects and the client test parses them, so the server and the shipped client
 * agree on one wire with no Station (P) field in it.
 */
const ring = (ships: readonly { shipId: string; canAct: boolean; blocker: string }[]) => ({
  code: 'N', coordinate: '6798', title: 'Ancient Jump Ring',
  blockers: ['Contribute 6 materials.', 'Commit five distinct research tracks with at least four crosses.',
    'Commit one available Engineering Shuttle.'],
  nextActor: 'Ship crews, Endeavour Scientist and an Engineering Shuttle holder.',
  ships: ships.map(ship => ({ shipId: ship.shipId, result: 'awaiting-choice', fuelCost: 5, canAct: ship.canAct,
    blocker: ship.blocker })),
  materials: 4, materialsRequired: 10, researchCount: 2, researchRequired: 5, shuttleCommitted: false,
  repaired: false, researchChoices: [], engineeringShuttles: [], sabotaged: false, completed: false, canSabotage: false,
});
const workspace = (paths: unknown[]) => ({ type: 'candidate-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 6,
  revision: 3, edition: 'home', editionLocked: true, paths });

/** The Aegis crew's read: only its own ship can act, and Shepherd lacks the five fuel. */
export const RING_WORKSPACE_MEMBER_WIRE = workspace([ring([
  { shipId: 'aegis', canAct: true, blocker: '' },
  { shipId: 'shepherd', canAct: false, blocker: 'Five fuel required.' },
])]);
/** The facilitator's read of the same part: every ship at the Ring can act. */
export const RING_WORKSPACE_GM_WIRE = workspace([ring([
  { shipId: 'aegis', canAct: true, blocker: '' },
  { shipId: 'shepherd', canAct: true, blocker: 'Five fuel required.' },
])]);
