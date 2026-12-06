import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import { useSessionStore } from '@/store/useSessionStore';
import type { WolfAttackMemberView } from '@/types/game';
import WolfAttackStatusPanel, { WolfAttackStatusView } from './WolfAttackStatusPanel';

const view: WolfAttackMemberView = {
  type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 's1', attackId: 'wolf-attack-7',
  turn: 7, revision: 9, status: 'resolved', phase: 'active', currentStep: 'resolved', range: null,
  remainingThreatCount: 3, returningThreatCount: 1,
  deadlineAt: '2026-10-04T10:00:00.000Z', serverTime: '2026-10-04T09:59:00.000Z',
  visibility: 'members', redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'],
  results: [
    { range: 'boarding', sourceId: 'wolf-attack-damage', targetId: 'aegis', bearing: null,
      contactReference: 'AEGIS damage record', effect: 'Wolf attack applies 3 damage to AEGIS',
      outcome: { damage: 3, destroyed: false, populationLoss: 250 }, serverTime: '2026-10-04T09:58:00.000Z' },
    { range: 'boarding', sourceId: 'doctor-medical-aid', targetId: 'aegis', bearing: null,
      contactReference: 'AEGIS medical-aid result', effect: 'Doctor Medical Aid prevents 1 casualty',
      outcome: { casualtiesPrevented: 1, foodSpent: 0, waterSpent: 0 }, serverTime: '2026-10-04T09:59:00.000Z' },
    { range: 'boarding', sourceId: 'warrior-salvage-drones', targetId: 'aegis', bearing: null,
      contactReference: 'AEGIS materials', effect: 'Warrior Salvage Drones salvage from attack damage',
      outcome: { materialsGained: 2 }, serverTime: '2026-10-04T09:59:00.000Z' },
    { range: 'boarding', sourceId: 'capybara-scrap-collection', targetId: 'aegis', bearing: null,
      contactReference: 'AEGIS scrap opportunity', effect: 'Macaw collected the attack Scrap',
      outcome: { scrapGained: 1 }, serverTime: '2026-10-04T09:59:00.000Z' },
  ],
};

describe('Wolf aftermath status presenter', () => {
  it('shows combat, Doctor, salvage, and Scrap outcomes without exposing private draws', () => {
    render(<WolfAttackStatusView view={view} />);

    expect(screen.getByText(/3 damage.*250 population lost/i)).toBeVisible();
    expect(screen.getByText(/1 casualty prevented/i)).toBeVisible();
    expect(screen.getByText(/2 materials recovered/i)).toBeVisible();
    expect(screen.getByText(/1 Scrap collected/i)).toBeVisible();
    expect(screen.getByText(/3 remaining hostile ships.*1 returning next attack/i)).toBeVisible();
    expect(screen.queryByText(/damage dice|A♥|fighter-bay-alpha/i)).not.toBeInTheDocument();
  });
});

describe('Wolf aftermath status panel', () => {
  it('reopens after an expired member’s listener is denied and shows the aftermath after the next accepted resume', () => {
    useSessionStore.getState().reset();
    useSessionStore.setState({ me: { uid: 'u1', sessionId: 's1', role: 'player', connectionGeneration: 2 } as never });
    // A fake listener: a denied read reports no view and ends; it delivers nothing more.
    const listeners: Array<{ publish: (next: WolfAttackMemberView | null) => void; ended: boolean }> = [];
    const subscribe = (_sessionId: string, publish: (next: WolfAttackMemberView | null) => void) => {
      const listener = { publish, ended: false };
      listeners.push(listener);
      return () => { listener.ended = true; };
    };
    const deliver = (next: WolfAttackMemberView | null) => listeners.filter((listener) => !listener.ended)
      .forEach((listener) => { listener.publish(next); if (next === null) listener.ended = true; });
    render(<WolfAttackStatusPanel sessionId="s1" subscribe={subscribe} />);
    act(() => deliver({ ...view, status: 'declared', currentStep: 'boarding', results: [] }));

    act(() => deliver(null));
    act(() => useSessionStore.setState((state) => ({ me: { ...state.me!, connectionGeneration: 3 } as never })));
    act(() => deliver(view));

    expect(screen.getByText(/3 damage.*250 population lost/i)).toBeVisible();
  });
});

// Table parity C3: when the facilitator releases a range nobody could assign,
// the attacked part reads how many locked AEGIS hits went unassigned and why.
describe('Wolf range release result', () => {
  it('tells the attacked part that locked AEGIS hits went unassigned with no Battle Sheet operator', () => {
    render(<WolfAttackStatusView view={{ ...view, results: [
      { range: 'long', sourceId: 'aegis-missile-launchers', targetId: null, bearing: null,
        contactReference: 'No Battle Sheet operator', effect: '2 locked AEGIS hits unassigned',
        outcome: { damage: 0 }, serverTime: '2026-10-04T09:58:00.000Z' },
    ] }} />);

    expect(screen.getByText('Missile launchers: 2 locked AEGIS hits unassigned. Nobody held the AEGIS ' +
      'Battle Sheet to choose targets, so the facilitator released the range. These hits dealt no damage.'))
      .toBeVisible();
  });
});

// #596 (596-A1, 596-A2): the AEGIS crew reads why their weapons did not fire at
// a range, in their own attack status, not only another ship's DRADIS.
describe('AEGIS weapons unavailable at a range', () => {
  it.each([
    'AEGIS Long Range weapons unavailable; the Executive Officer left the AEGIS console before choosing them',
    'AEGIS Long Range weapons unavailable; the Admiral lost their fleet link before choosing them',
  ])('says %s', (effect) => {
    render(<WolfAttackStatusView view={{ ...view, status: 'declared', currentStep: 'medium-range', range: 'medium',
      results: [
        { range: 'long', sourceId: 'aegis-weapons', targetId: 'aegis', bearing: null, contactReference: 'AEGIS weapons',
          effect, outcome: { damage: 0 }, serverTime: '2026-10-04T09:58:00.000Z' },
      ] }} />);
    const results = screen.getByRole('list', { name: 'Committed attack results' });
    expect(results).toHaveTextContent(effect);
    expect(results).not.toHaveTextContent('aegis-weapons');
  });
});

// #596 (596-A3, review S3): every player reads which boarding choice was lost because its holder's
// fleet link lapsed, in their own attack status.
describe('boarding choices lost to a lapse', () => {
  it.each([
    ['boarding-lapse-aegis-reroll',
      'AEGIS boarding reroll unavailable; the Executive Officer lost their fleet link before choosing it'],
    ['boarding-lapse-pallas-relocation',
      'Pallas stayed docked; its holder lost their fleet link before choosing a relocation'],
  ])('says %s in lexicon copy', (sourceId, effect) => {
    render(<WolfAttackStatusView view={{ ...view, status: 'declared', currentStep: 'boarding', range: null,
      results: [{ range: 'boarding', sourceId, targetId: 'aegis', bearing: null, contactReference: 'AEGIS Battle Sheet',
        effect, outcome: {}, serverTime: '2026-10-04T09:58:00.000Z' }] }} />);
    const results = screen.getByRole('list', { name: 'Committed attack results' });
    expect(results).toHaveTextContent(effect);
    expect(results).not.toHaveTextContent(sourceId);
    expect(results).not.toHaveTextContent('Committed effect recorded');
  });
});

// #596 (596-A3): every player reads that the Wolf Commander's targeting rerolls went unused because the
// Commander's fleet link lapsed.
it('says the Wolf Commander targeting rerolls were lost to a lapse, under Targeting', () => {
  const effect = 'Wolf Commander targeting rerolls unused; the Commander lost their fleet link before choosing them';
  render(<WolfAttackStatusView view={{ ...view, status: 'declared', currentStep: 'targeting', range: null,
    results: [{ range: 'targeting', sourceId: 'targeting-lapse-commander-rerolls', targetId: null, bearing: null,
      contactReference: 'Wolf Commander', effect, outcome: {}, serverTime: '2026-10-04T09:58:00.000Z' }] }} />);
  const results = screen.getByRole('list', { name: 'Committed attack results' });
  expect(within(results).getByRole('listitem')).toHaveTextContent(`Targeting${effect}`);
  expect(results).not.toHaveTextContent('targeting range');
  expect(results).not.toHaveTextContent('Committed effect recorded');
});

// #596: the lines only newer tabs read arrive in `lapseResults`; the attack status reads them in attack order.
it('reads the lost Commander choices sent beside the results, in attack order', () => {
  const rerolls = 'Wolf Commander targeting rerolls unused; the Commander lost their fleet link before choosing them';
  const lead = 'Wolf Commander did not lead the boarding; the Commander lost their fleet link before choosing';
  const relocation = 'Pallas stayed docked; its holder lost their fleet link before choosing a relocation';
  const line = (range: 'targeting' | 'boarding' | 'long', sourceId: string, targetId: string | null,
    contactReference: string, effect: string) => ({ range, sourceId, targetId, bearing: null, contactReference, effect,
    outcome: {}, serverTime: '2026-10-04T09:58:00.000Z' });
  render(<WolfAttackStatusView view={{ ...view, status: 'declared', currentStep: 'boarding', range: null,
    results: [line('boarding', 'boarding-lapse-pallas-relocation', 'aegis', 'Pallas', relocation)],
    lapseResults: [line('targeting', 'targeting-lapse-commander-rerolls', null, 'Wolf Commander', rerolls),
      line('boarding', 'boarding-lapse-commander', null, 'Wolf Commander', lead)] }} />);
  const items = within(screen.getByRole('list', { name: 'Committed attack results' })).getAllByRole('listitem');
  // Each line ends with its committed time, which may be several words ("9:58:00 AM").
  expect(items.map((item) => item.textContent?.replace(/Committed .+$/, ''))).toEqual([`Targeting${rerolls}`,
    `Boarding${lead}`, `Boarding${relocation}`]);
});

// Table parity (A4): the AEGIS Battle Sheet goes to the battle table with the
// AEGIS (Player's Guide, "Wolf Attacks"; AEGIS Battle Sheet). A part without the
// AEGIS fights without it, and its attack view says why. The reader's own part
// is all this reveals.
describe('Wolf attack on a part without the AEGIS', () => {
  const declared: WolfAttackMemberView = { ...view, status: 'declared', currentStep: 'long-range', range: 'long',
    results: [] };
  const line = 'AEGIS is not with your part of the fleet, so this attack has no AEGIS Battle Sheet: ' +
    'no AEGIS weapons, Command and Control or Battle Sheet boarding re-rolls.';
  const seed = (partShipIds: readonly string[] | undefined) => {
    useSessionStore.getState().reset();
    useSessionStore.setState({
      me: { uid: 'u1', sessionId: 's1', role: 'player', connectionGeneration: 2 } as never,
      session: { id: 's1', activeVesselIds: ['aegis', 'dione', 'shepherd', 'quellon'],
        ...(partShipIds ? { fleetPartitionRevision: 2, broadcastAudience: { vesselIds: partShipIds } } : {}) } as never,
    });
  };
  const subscribe = (_sessionId: string, publish: (next: WolfAttackMemberView | null) => void) => {
    publish(declared);
    return () => undefined;
  };

  it('tells the attacked part why no AEGIS weapons fire', () => {
    seed(['shepherd', 'quellon']);
    render(<WolfAttackStatusPanel sessionId="s1" subscribe={subscribe} />);
    expect(screen.getByRole('region', { name: 'Wolf attack status' })).toHaveTextContent(line);
  });

  it('says nothing about the AEGIS when it is with the reader or the fleet is not split', () => {
    seed(['aegis', 'dione']);
    const { unmount } = render(<WolfAttackStatusPanel sessionId="s1" subscribe={subscribe} />);
    expect(screen.getByRole('region', { name: 'Wolf attack status' })).not.toHaveTextContent('AEGIS is not with');
    unmount();
    seed(undefined);
    render(<WolfAttackStatusPanel sessionId="s1" subscribe={subscribe} />);
    expect(screen.getByRole('region', { name: 'Wolf attack status' })).not.toHaveTextContent('AEGIS is not with');
  });
});

// #659 E5 / C3-L: the attacked part reads the Wolf cards on the battle table and the
// AEGIS dice once they are locked, beside the attack status.
describe('Wolf contact cards and locked faces for the attacked part (#659)', () => {
  // The resolved fixture's survivor counts belong only to a resolved view.
  const unresolved: Record<string, unknown> = { ...view };
  delete unresolved.remainingThreatCount;
  delete unresolved.returningThreatCount;
  const declared: WolfAttackMemberView = {
    ...(unresolved as unknown as WolfAttackMemberView), status: 'declared', currentStep: 'medium-range', range: 'medium', results: [],
    contacts: [
      { contactId: 'contact-1', wolfShipId: 'wolf-cruiser', targetShipId: 'icebreaker', damageCapacity: 3,
        damageLeft: 2, destroyed: false, rangeEffect: { canBeDamaged: true, ifDestroyed: { kind: 'target-damage', amount: 1 } } },
      { contactId: 'contact-2', wolfShipId: 'wolf-battlestation', targetShipId: 'aegis', damageCapacity: 6,
        damageLeft: 6, destroyed: false, rangeEffect: { canBeDamaged: true, ifDestroyed: { kind: 'target-damage', amount: 3 } } },
    ],
  };

  it('lists each contact\'s type, target, damage left and effect at this range', () => {
    render(<WolfAttackStatusView view={declared} />);
    const board = screen.getByRole('list', { name: 'Wolf contacts' });
    expect(board).toHaveTextContent('Wolf contact 1 — Wolf Cruiser — attacking ICEBREAKER — 2 of 3 damage left');
    expect(board).toHaveTextContent('If destroyed at Medium Range: 1 damage to ICEBREAKER.');
    expect(board).toHaveTextContent('Wolf contact 2 — Wolf Battlestation — attacking AEGIS — 6 of 6 damage left');
    expect(screen.queryByRole('list', { name: 'Locked dice' })).not.toBeInTheDocument();
  });

  it('says a Battlestation cannot take damage at Short Range', () => {
    render(<WolfAttackStatusView view={{ ...declared, currentStep: 'short-range', range: 'short', contacts: [{
      ...declared.contacts![1]!, rangeEffect: { canBeDamaged: false, ifDestroyed: { kind: 'cannot-take-damage' } } }] }} />);
    expect(screen.getByRole('list', { name: 'Wolf contacts' })).toHaveTextContent('Cannot take damage at Short Range.');
  });

  it('shows the locked faces of each locked range', () => {
    render(<WolfAttackStatusView view={{ ...declared, lockedDice: [
      { range: 'long', dice: [{ actionId: 'aegis-missile-launchers-long', sourceId: 'aegis-missile-launchers',
        faces: [], hits: 1, damagePerHit: 3 }] },
      { range: 'medium', dice: [{ actionId: 'aegis-point-defence-lasers-medium', sourceId: 'aegis-point-defence-lasers',
        faces: [3, 4], hits: 1, damagePerHit: 1 }] },
    ] }} />);
    const dice = screen.getByRole('list', { name: 'Locked dice' });
    expect(dice).toHaveTextContent('Long Range: Missile launchers: no dice, 1 hit of 3 damage.');
    expect(dice).toHaveTextContent('Medium Range: Point-defence lasers rolled 3, 4: 1 hit of 1 damage.');
  });

  // Batch D risk review 3, N6: an automatic range shows the dice its own sources
  // rolled in the open (here the Gorgoneion at Long Range), so the list is not
  // headed as the AEGIS's own dice.
  it('heads the faces as the dice rolled at each range, not only the AEGIS\'s (N6)', () => {
    render(<WolfAttackStatusView view={{ ...declared, lockedDice: [
      { range: 'long', dice: [{ actionId: 'gorgoneion-missile-array-long', sourceId: 'gorgoneion-missile-array',
        faces: [6, 2, 3], hits: 1, damagePerHit: 1 }] },
    ] }} />);
    expect(screen.getByRole('heading', { name: 'Dice rolled at each range' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: /AEGIS dice/i })).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Locked dice' }))
      .toHaveTextContent('Long Range: Gorgoneion Missile Array rolled 6, 2, 3: 1 hit of 1 damage.');
  });

  // Batch D risk review 4, D4-4: an operator who passes a range with nothing to
  // roll commits an empty lock. The heading appears only once a die line exists.
  it('shows no dice heading for a passed range with nothing rolled, and shows it once a later range rolls (D4-4)', () => {
    const { unmount } = render(<WolfAttackStatusView view={{ ...declared, lockedDice: [{ range: 'long', dice: [] }] }} />);
    expect(screen.queryByRole('heading', { name: 'Dice rolled at each range' })).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Locked dice' })).not.toBeInTheDocument();
    unmount();
    render(<WolfAttackStatusView view={{ ...declared, currentStep: 'short-range', range: 'short', lockedDice: [
      { range: 'long', dice: [] },
      { range: 'medium', dice: [{ actionId: 'aegis-point-defence-lasers-medium', sourceId: 'aegis-point-defence-lasers',
        faces: [3, 4], hits: 1, damagePerHit: 1 }] },
    ] }} />);
    expect(screen.getByRole('heading', { name: 'Dice rolled at each range' })).toBeVisible();
    expect(screen.getByRole('list', { name: 'Locked dice' }))
      .toHaveTextContent('Medium Range: Point-defence lasers rolled 3, 4: 1 hit of 1 damage.');
  });

  // Batch D risk review 3, N7: at Short Range each fighter rolls one die, and a 1 or
  // a 2 destroys that fighter (Fighter Wing sheet). The faces line says so; Medium
  // Range fighter dice and other sources cost nothing.
  it('says each Short Range fighter 1 or 2 cost a fighter, and nothing else does (N7)', () => {
    render(<WolfAttackStatusView view={{ ...declared, currentStep: 'short-range', range: 'short', lockedDice: [
      { range: 'medium', dice: [{ actionId: 'aegis-alpha-wing-medium-0', sourceId: 'aegis-alpha-wing',
        faces: [1], hits: 0, damagePerHit: 1 }] },
      { range: 'short', dice: [
        { actionId: 'aegis-alpha-wing-short-0', sourceId: 'aegis-alpha-wing', faces: [2], hits: 0, damagePerHit: 1 },
        { actionId: 'aegis-alpha-wing-short-1', sourceId: 'aegis-alpha-wing', faces: [5], hits: 1, damagePerHit: 1 },
        { actionId: 'aegis-bravo-wing-short', sourceId: 'aegis-bravo-wing', faces: [1, 2, 4, 5], hits: 2, damagePerHit: 1 },
        { actionId: 'aegis-point-defence-lasers-short', sourceId: 'aegis-point-defence-lasers', faces: [1, 3], hits: 1,
          damagePerHit: 1 },
      ] },
    ] }} />);
    const lines = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(lines).toContain('Medium Range: Alpha Fighter Wing rolled 1: 0 hits of 1 damage.');
    expect(lines).toContain('Short Range: Alpha Fighter Wing rolled 2: 0 hits of 1 damage. ' +
      'Each 1 or 2 at Short Range destroys a fighter: 1 fighter lost.');
    expect(lines).toContain('Short Range: Alpha Fighter Wing rolled 5: 1 hit of 1 damage.');
    expect(lines).toContain('Short Range: Bravo Fighter Wing rolled 1, 2, 4, 5: 2 hits of 1 damage. ' +
      'Each 1 or 2 at Short Range destroys a fighter: 2 fighters lost.');
    expect(lines).toContain('Short Range: Point-defence lasers rolled 1, 3: 1 hit of 1 damage.');
  });

  // Batch D risk review 4, D4-1: the PDF Escort Wing's fighters follow the same
  // Short Range rule as the AEGIS wings (a 1 or 2 destroys that fighter), and the
  // server takes the fighter, so its faces line says so too. Medium Range costs nothing.
  it('says a PDF Escort Wing 1 or 2 at Short Range cost a fighter (D4-1)', () => {
    render(<WolfAttackStatusView view={{ ...declared, currentStep: 'short-range', range: 'short', lockedDice: [
      { range: 'medium', dice: [{ actionId: 'pdf-escort-wing-medium-0', sourceId: 'pdf-escort-wing',
        faces: [2], hits: 0, damagePerHit: 1 }] },
      { range: 'short', dice: [
        { actionId: 'pdf-escort-wing-short-0', sourceId: 'pdf-escort-wing', faces: [2], hits: 0, damagePerHit: 1 },
        { actionId: 'pdf-escort-wing-short-1', sourceId: 'pdf-escort-wing', faces: [5], hits: 1, damagePerHit: 1 },
      ] },
    ] }} />);
    const lines = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(lines).toContain('Medium Range: PDF Escort Wing rolled 2: 0 hits of 1 damage.');
    expect(lines).toContain('Short Range: PDF Escort Wing rolled 2: 0 hits of 1 damage. ' +
      'Each 1 or 2 at Short Range destroys a fighter: 1 fighter lost.');
    expect(lines).toContain('Short Range: PDF Escort Wing rolled 5: 1 hit of 1 damage.');
  });

  // #659 (D4-1 follow-up): the Maliades sheet costs the Maliades 1 damage for each
  // 1, 2 or 3 at Medium Range and each 1 at Short Range, and the server applies that
  // `selfDamage` from the locked die. The faces line says so; other faces cost nothing.
  it('says when a Maliades face damaged the Maliades itself, at Medium and Short Range', () => {
    render(<WolfAttackStatusView view={{ ...declared, currentStep: 'short-range', range: 'short', lockedDice: [
      { range: 'medium', dice: [{ actionId: 'maliades-medium-0', sourceId: 'maliades',
        faces: [3], hits: 0, damagePerHit: 1 }] },
      { range: 'short', dice: [
        { actionId: 'maliades-short-0', sourceId: 'maliades', faces: [1], hits: 0, damagePerHit: 1 },
        { actionId: 'maliades-short-1', sourceId: 'maliades', faces: [2], hits: 1, damagePerHit: 1 },
      ] },
    ] }} />);
    const lines = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(lines).toContain('Medium Range: Maliades rolled 3: 0 hits of 1 damage. ' +
      'Each 1, 2 or 3 at Medium Range damages the Maliades: 1 damage to the Maliades.');
    expect(lines).toContain('Short Range: Maliades rolled 1: 0 hits of 1 damage. ' +
      'Each 1 at Short Range damages the Maliades: 1 damage to the Maliades.');
    expect(lines).toContain('Short Range: Maliades rolled 2: 1 hit of 1 damage.');
  });

  it('says nothing about Maliades damage for a Medium Range hit', () => {
    render(<WolfAttackStatusView view={{ ...declared, lockedDice: [
      { range: 'medium', dice: [{ actionId: 'maliades-medium-0', sourceId: 'maliades',
        faces: [4], hits: 1, damagePerHit: 1 }] },
    ] }} />);
    expect(screen.getByRole('list', { name: 'Locked dice' }))
      .toHaveTextContent(/^Medium Range: Maliades rolled 4: 1 hit of 1 damage\.$/);
  });

  // Batch D risk review 3, N5: the cards are on the battle table before the
  // Gorgoneion chooses its Force Field, but no target is known yet.
  it('lists the Wolf cards without a target before Targeting, and says when the targets come (N5)', () => {
    render(<WolfAttackStatusView view={{ ...declared, currentStep: 'targeting', range: null, contacts: [
      { contactId: 'contact-1', wolfShipId: 'wolf-cruiser', damageCapacity: 3, damageLeft: 3, destroyed: false },
      { contactId: 'contact-2', wolfShipId: 'wolf-fighter-wing', damageCapacity: 1, damageLeft: 1, destroyed: false },
    ] as unknown as NonNullable<WolfAttackMemberView['contacts']> }} />);
    const board = screen.getByRole('list', { name: 'Wolf contacts' });
    expect(board).toHaveTextContent('Wolf contact 1 — Wolf Cruiser — target set at Targeting — 3 of 3 damage left');
    expect(board).toHaveTextContent('Wolf contact 2 — Wolf Fighter Wing — target set at Targeting — 1 of 1 damage left');
    expect(board).not.toHaveTextContent(/attacking|undefined/i);
  });
});

// #617: players read the Wolf attack times as clock times, the way the app shows other clock
// times, not as raw ISO timestamps that split mid-token on a narrow phone. Each <time> keeps
// the ISO instant in `dateTime` for machines.
describe('Wolf attack times (#617)', () => {
  const isoInstant = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
  const clockTime = /^\d{1,2}[:.]\d{2}[:.]\d{2}(\s?[AaPp]\.?\s?[Mm]\.?)?$/u;

  // The headline time: the deadline while the attack runs; once it resolves, when the resolution
  // committed (its own damage records, 09:58), never the stale deadline (10:00).
  it.each([
    ['declared', 'boarding', 'Current deadline', '2026-10-04T10:00:00.000Z'],
    ['resolved', 'resolved', 'Resolution committed', '2026-10-04T09:58:00.000Z'],
  ] as const)('shows the %s headline time and each committed time as a clock time',
    (status, currentStep, label, headline) => {
      const { container } = render(<WolfAttackStatusView view={{ ...view, status, currentStep }} />);
      const region = screen.getByRole('region', { name: 'Wolf attack status' });
      expect(region).toHaveTextContent(label);
      expect(region.textContent).not.toMatch(isoInstant);
      const times = [...container.querySelectorAll('time')];
      expect(times.map((time) => time.dateTime).sort()).toEqual([
        '2026-10-04T09:58:00.000Z', '2026-10-04T09:59:00.000Z', '2026-10-04T09:59:00.000Z',
        '2026-10-04T09:59:00.000Z', headline].sort());
      expect(screen.getByText(new RegExp(`^${label}`)).querySelector('time')?.dateTime).toBe(headline);
      for (const time of times) expect(time.textContent).toMatch(clockTime);
    });

  // A resolved view whose results hold no resolution record (only later aftermath lines) shows the
  // label with no time, rather than the deadline under a "committed" label.
  it('shows "Resolution committed" with no time when no resolution record carries one', () => {
    render(<WolfAttackStatusView view={{ ...view, status: 'resolved', currentStep: 'resolved',
      results: view.results.filter((result) => result.sourceId !== 'wolf-attack-damage') }} />);
    const headline = screen.getByText(/Resolution committed/);
    expect(headline).toHaveTextContent(/^Resolution committed$/);
    expect(headline.querySelector('time')).toBeNull();
  });
});

// #617: each committed result names its source and target the way the rest of the app does
// (the DRADIS source names, ship names, the published Wolf contact name), never a raw source or
// ship id such as "wolf-attack-damage → aegis damage record". Only values already in the view show.
describe('Wolf attack result names (#617)', () => {
  const line = (sourceId: string, targetId: string | null, contactReference: string) => ({ range: 'boarding' as const,
    sourceId, targetId, bearing: null, contactReference, effect: 'Committed effect', outcome: { damage: 1 },
    serverTime: '2026-10-04T09:58:00.000Z' });

  it('reads the source and target by their readable names', () => {
    render(<WolfAttackStatusView view={{ ...view, results: [
      line('wolf-attack-damage', 'refinery-124', 'refinery-124 damage record'),
      line('wolf-boarding', 'aegis', 'aegis boarding parties'),
      line('doctor-medical-aid', 'aegis', 'aegis medical-aid result'),
      line('warrior-salvage-drones', 'dione', 'dione materials'),
      line('capybara-scrap-collection-macaw', 'aegis', 'aegis Scrap opportunity'),
      { ...line('aegis-missile-launchers', 'contact-3', 'Wolf contact 3'), range: 'long' as const },
    ] }} />);
    const items = within(screen.getByRole('list', { name: 'Committed attack results' })).getAllByRole('listitem')
      .map((item) => item.textContent);
    for (const name of ['Wolf attack → Refinery 124', 'Wolf boarding parties → AEGIS', 'Doctor // Medical Aid → AEGIS',
      'Warrior // Salvage Drones → Dione', 'Macaw // Scrap collection → AEGIS',
      'AEGIS // Missile launchers → Wolf contact 3']) {
      expect(items.some((text) => text?.includes(name)), name).toBe(true);
    }
    expect(screen.getByRole('list', { name: 'Committed attack results' }).textContent).not.toMatch(
      /wolf-attack-damage|wolf-boarding|doctor-medical-aid|warrior-salvage-drones|capybara-scrap|aegis-missile|refinery-124|damage record|medical-aid result|contact-3/);
  });
});

// #617 attack-status follow-up 1: while the attack runs, the headline deadline also says how long
// is left, counted from the projection's server time when this device clock runs behind it. Once
// the attack resolves there is no countdown and no timer.
describe('Wolf attack time left (#617)', () => {
  it('shows the time left beside the current deadline and counts it down', () => {
    // The projection was written at 09:59:05; this device reads 09:57:00, over two minutes behind.
    vi.useFakeTimers({ now: new Date('2026-10-04T09:57:00.000Z') });
    try {
      const rendered = render(<WolfAttackStatusView view={{ ...view, status: 'declared', currentStep: 'boarding',
        serverTime: '2026-10-04T09:59:05.000Z' }} />);
      const headline = screen.getByText(/^Current deadline/);
      expect(headline).toHaveTextContent(/^Current deadline \/\/ .+ \/\/ under a minute left$/);
      expect(headline.closest('[aria-live]')).toBeNull();
      act(() => { vi.advanceTimersByTime(60_000); });
      expect(headline).toHaveTextContent(/\/\/ deadline reached, awaiting the server$/);
      rendered.unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('shows no countdown and runs no timer once the attack resolves', () => {
    vi.useFakeTimers({ now: new Date('2026-10-04T09:57:00.000Z') });
    try {
      render(<WolfAttackStatusView view={view} />);
      expect(screen.getByRole('region', { name: 'Wolf attack status' })).not.toHaveTextContent(/left|deadline reached/);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

// #596 round 2 (review S4a): every player reads which holder each boarding die and each lost team belongs to.
it('#596 reads a boarding holder line as written, never its source id', () => {
  const effect = 'F.S. Philia, docked at the AEGIS: 2 Security Teams defended, dice 1, 6; 1 lost';
  render(<WolfAttackStatusView view={{ ...view, status: 'resolved', currentStep: 'resolved', range: null,
    results: [{ range: 'boarding', sourceId: 'boarding-holder-philia', targetId: 'aegis', bearing: null,
      contactReference: 'F.S. Philia Security Teams', effect, outcome: { securityCasualties: 1 },
      serverTime: '2026-10-04T09:58:00.000Z' }] }} />);
  const results = screen.getByRole('list', { name: 'Committed attack results' });
  expect(results).toHaveTextContent(effect);
  expect(results).not.toHaveTextContent('boarding-holder-philia');
  expect(results).not.toHaveTextContent('Committed effect recorded');
});
