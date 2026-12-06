import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { WolfAttackGmAftermathView, projectWolfAttackGmAftermathView, type WolfAttackGmAftermathViewModel }
  from './WolfAttackGmAftermathView';
import type { WolfAttackDeclarationState } from '@/types/game';

const view: WolfAttackGmAftermathViewModel = {
  attackId: 'wolf-attack-7', turn: 7,
  damage: [{ shipId: 'aegis', amount: 3, populationBefore: 2_500, populationAfter: 2_000,
    destroyed: false, damagedSystemIds: ['storage'], draws: [
      { card: 'A♥', systemName: 'Fighter Bay Alpha', recycled: false, casualty: true, destroyed: false },
      { card: '6♥', systemName: 'Armoured Hull I', recycled: true, casualty: false, destroyed: false },
    ] }],
  doctor: { selectedShipIds: ['aegis'], mitigated: [{ shipId: 'aegis', casualtiesBefore: 1,
    casualtiesAfter: 0, casualtiesPrevented: 1, foodSpent: 0, waterSpent: 0 }] },
  warriorSalvage: { hostShipId: 'aegis', damageDice: [5, 6], materialsGained: 2 },
  scrapClaims: { aegis: { shuttleId: 'macaw', scrap: 1 } },
  returningInstanceIds: ['2:wolf-fighter-wing'],
  survivingWolfShips: [{ instanceId: '3:wolf-fighter-wing', shipId: 'fighter-wing', target: 'dione' }],
  pendingWork: { doctorShipIds: [], salvageAvailable: false, scrapShipIds: [], carriedPickups: [],
    damagedSystems: [{ shipId: 'aegis', systemIds: ['storage'] }],
    survivingThreatInstanceIds: ['3:wolf-fighter-wing'] },
};

describe('GM aftermath receipt view', () => {
  it('presents committed damage, card recycling, casualties, recovery actions, and next work', () => {
    render(<WolfAttackGmAftermathView view={view} />);

    const receipt = screen.getByRole('region', { name: 'Private Wolf aftermath receipt' });
    expect(within(receipt).getByText('AEGIS // 3 damage')).toBeVisible();
    expect(within(receipt).getByText(/A♥.*Fighter Bay Alpha.*casualty/i)).toBeVisible();
    expect(within(receipt).getByText(/6♥.*Armoured Hull I.*recycled/i)).toBeVisible();
    expect(within(receipt).getByText(/Doctor Medical Aid.*1 casualty prevented/i)).toBeVisible();
    expect(within(receipt).getByText(/Warrior Salvage Drones.*2 materials/i)).toBeVisible();
    expect(within(receipt).getByText(/Macaw.*1 Scrap.*AEGIS/i)).toBeVisible();
    expect(within(receipt).getByText(/repair storage on AEGIS/i)).toBeVisible();
    expect(within(receipt).getByText('Surviving threat // Wolf contact 4 // Wolf Fighter Wing')).toBeVisible();
    expect(within(receipt).queryByText(/private preparation|damage deck order|facilitator notes/i)).not.toBeInTheDocument();
  });

  it('shows real unresolved aftermath decisions as pending work', () => {
    const withoutCommittedActions = Object.fromEntries(Object.entries(view)
      .filter(([key]) => key !== 'doctor' && key !== 'warriorSalvage')) as unknown as WolfAttackGmAftermathViewModel;
    render(<WolfAttackGmAftermathView view={{ ...withoutCommittedActions, scrapClaims: {},
      pendingWork: { ...view.pendingWork, doctorShipIds: ['aegis'], salvageAvailable: true, scrapShipIds: ['aegis'] },
    }} />);

    const work = screen.getByRole('list', { name: 'Outstanding recovery work' });
    expect(within(work).getByText(/Doctor Medical Aid.*AEGIS/i)).toBeVisible();
    expect(within(work).getByText(/Warrior Salvage Drones/i)).toBeVisible();
    expect(within(work).getByText(/collect Scrap.*AEGIS/i)).toBeVisible();
  });

  it('keeps historical damage draws while projecting pending repairs from the current ship state', () => {
    const state = {
      status: 'resolved', attackId: 'attack-7', turn: 7, memberResults: [],
      calculationReceipt: { fleetDamage: [{ target: 'aegis', amount: 3, populationBefore: 2_500,
        population: 2_000, state: { damagedSystemIds: ['storage'], destroyed: false },
        draws: [{ destroyed: false, casualty: true, recycled: false,
          card: { card: '8♥', systemId: 'storage', systemName: 'Storage' } }] }],
        ranges: [], returningInstanceIds: ['wolf-1'] },
    } as unknown as WolfAttackDeclarationState;
    const projected = projectWolfAttackGmAftermathView(state, {
      aegis: { damagedSystemIds: [], destroyed: false },
    });

    expect(projected?.damage[0]?.damagedSystemIds).toEqual(['storage']);
    expect(projected?.pendingWork.damagedSystems).toEqual([]);
  });
  it('lists a destroyed threshold ship as pending Scrap only while a shuttle is retained from it', () => {
    const state = {
      status: 'resolved', attackId: 'attack-7', turn: 7, memberResults: [],
      calculationReceipt: { fleetDamage: [
        { target: 'aegis', amount: 3, populationBefore: 2_500, population: 2_000,
          state: { damagedSystemIds: ['storage'], destroyed: true }, draws: [] },
        { target: 'dione', amount: 4, populationBefore: 9_000, population: 8_000,
          state: { damagedSystemIds: [], destroyed: true }, draws: [] },
        { target: 'quellon', amount: 2, populationBefore: 4_000, population: 4_000,
          state: { damagedSystemIds: [], destroyed: false }, draws: [] },
      ], ranges: [], returningInstanceIds: [] },
    } as unknown as WolfAttackDeclarationState;
    const custody = {
      shuttleDockings: [],
      shuttleControl: { macaw: { shuttleId: 'macaw', ownerRoleId: 'capybara-captain',
        ownerUid: 'captain', holderUid: 'captain', revision: 3 } },
      retainedShuttles: { macaw: { status: 'retained', shuttleId: 'macaw', ownerRoleId: 'capybara-captain',
        holderUid: 'captain', destroyedHostShipId: 'aegis', controlRevision: 3,
        retainedAt: '2026-10-04T09:59:00.000Z' } },
    } as never;

    expect(projectWolfAttackGmAftermathView(state, undefined, custody)?.pendingWork.scrapShipIds).toEqual(['aegis']);
    expect(projectWolfAttackGmAftermathView(state)?.pendingWork.scrapShipIds).toEqual([]);
    expect(projectWolfAttackGmAftermathView({ ...state,
      aftermath: { scrapClaims: { aegis: { shuttleId: 'macaw', scrap: 1 } } } } as never, undefined, custody)
      ?.pendingWork.scrapShipIds).toEqual([]);
  });
  it('lists carried pickups from earlier attacks, keeping a destroyed ship pending only while a shuttle is retained from it', () => {
    const state = {
      status: 'resolved', attackId: 'attack-9', turn: 9, memberResults: [],
      calculationReceipt: { fleetDamage: [], ranges: [], returningInstanceIds: [] },
    } as unknown as WolfAttackDeclarationState;
    const custody = {
      shuttleDockings: [],
      shuttleControl: { boa: { shuttleId: 'boa', ownerRoleId: 'capybara-recycler',
        ownerUid: 'recycler', holderUid: 'recycler', revision: 4 } },
      retainedShuttles: { boa: { status: 'retained', shuttleId: 'boa', ownerRoleId: 'capybara-recycler',
        holderUid: 'recycler', destroyedHostShipId: 'dione', controlRevision: 4,
        retainedAt: '2026-10-04T09:59:00.000Z' } },
      attackScrapPickups: {
        aegis: [{ attackId: 'attack-7', turn: 7, destroyed: false }],
        dione: [{ attackId: 'attack-8', turn: 8, destroyed: true }],
        quellon: [{ attackId: 'attack-8', turn: 8, destroyed: true }],
      },
    } as never;

    const projected = projectWolfAttackGmAftermathView(state, undefined, custody);
    expect(projected?.pendingWork.carriedPickups).toEqual([
      { shipId: 'aegis', attackId: 'attack-7', turn: 7, destroyed: false },
      { shipId: 'dione', attackId: 'attack-8', turn: 8, destroyed: true },
    ]);
    render(<WolfAttackGmAftermathView view={projected!} />);
    const work = screen.getByRole('list', { name: 'Outstanding recovery work' });
    expect(within(work).getByText('Collect carried Scrap // AEGIS // cycle 7 attack')).toBeVisible();
    expect(within(work).getByText('Collect carried Scrap // DIONE // cycle 8 attack // retained shuttle only')).toBeVisible();
    expect(within(work).queryByText(/QUELLON/)).not.toBeInTheDocument();

    // The raw ledger can still say false after the ship was destroyed: custody then decides.
    const lagging = { ...(custody as object), attackScrapPickups: { quellon: [{ attackId: 'attack-8', turn: 8, destroyed: false }] } };
    expect(projectWolfAttackGmAftermathView(state, { quellon: { damagedSystemIds: [], destroyed: true } }, lagging as never)
      ?.pendingWork.carriedPickups).toEqual([]);
  });
});

// #645 round 3: the facilitator's aftermath names each fleet ship by its printed name in capitals, never its id.
it('names each fleet ship in the aftermath receipt by its printed name', () => {
  const ship = 'refinery-124';
  render(<WolfAttackGmAftermathView view={{
    attackId: 'attack-9', turn: 9,
    damage: [{ shipId: ship, amount: 2, populationBefore: 900, populationAfter: 800, destroyed: false,
      damagedSystemIds: [], draws: [] }],
    doctor: { selectedShipIds: [ship], mitigated: [{ shipId: ship, casualtiesPrevented: 1, foodSpent: 1, waterSpent: 1 }] },
    warriorSalvage: { hostShipId: ship, damageDice: [5], materialsGained: 1 },
    scrapClaims: { [ship]: { shuttleId: 'macaw', scrap: 1 } },
    returningInstanceIds: [], survivingWolfShips: [],
    pendingWork: { doctorShipIds: [ship], salvageAvailable: false, scrapShipIds: [ship],
      carriedPickups: [{ shipId: ship, attackId: 'attack-8', turn: 8, destroyed: false }],
      damagedSystems: [], survivingThreatInstanceIds: [] },
  } as never} />);
  const receipt = screen.getByRole('region', { name: 'Private Wolf aftermath receipt' });
  expect(within(receipt).getByText('REFINERY 124 // 2 damage')).toBeVisible();
  const actions = within(receipt).getByRole('region', { name: 'Committed aftermath actions' });
  expect(actions).toHaveTextContent('Doctor Medical Aid // REFINERY 124 // 1 casualty prevented');
  expect(actions).toHaveTextContent('Warrior Salvage Drones // REFINERY 124 // 1 materials');
  expect(actions).toHaveTextContent('Macaw // 1 Scrap // REFINERY 124');
  const work = within(receipt).getByRole('list', { name: 'Outstanding recovery work' });
  expect(within(work).getByText('Doctor Medical Aid // REFINERY 124')).toBeVisible();
  expect(within(work).getByText('Collect Scrap // REFINERY 124')).toBeVisible();
  expect(within(work).getByText('Collect carried Scrap // REFINERY 124 // cycle 8 attack')).toBeVisible();
  expect(receipt.textContent).not.toMatch(/refinery-124/i);
});

// #645 (0.5.99): the facilitator reads consoles by their printed names and Wolf ships as the
// numbered contacts the attack results use, never a system id or a combat instance id.
it('names damaged consoles and Wolf ships in the aftermath receipt, never by their ids', () => {
  render(<WolfAttackGmAftermathView view={{
    attackId: 'attack-9', turn: 9, damage: [], scrapClaims: {},
    returningInstanceIds: ['2:wolf-fighter-wing'],
    survivingWolfShips: [
      { instanceId: '2:wolf-fighter-wing', shipId: 'wolf-fighter-wing', target: 'aegis' },
      { instanceId: '3:wolf-destroyer', shipId: 'wolf-destroyer', target: 'dione' },
    ],
    pendingWork: { doctorShipIds: [], salvageAvailable: false, scrapShipIds: [], carriedPickups: [],
      damagedSystems: [{ shipId: 'aegis', systemIds: ['jump-drive', 'missile-launchers'] }],
      survivingThreatInstanceIds: ['2:wolf-fighter-wing', '3:wolf-destroyer'] },
  }} />);
  const receipt = screen.getByRole('region', { name: 'Private Wolf aftermath receipt' });
  const work = within(receipt).getByRole('list', { name: 'Outstanding recovery work' });
  expect(within(work).getByText('Repair Jump Drive on AEGIS')).toBeVisible();
  expect(within(work).getByText('Repair Missile Launchers on AEGIS')).toBeVisible();
  expect(within(work).getByText('Surviving threat // Wolf contact 3 // Wolf Fighter Wing')).toBeVisible();
  expect(within(work).getByText('Surviving threat // Wolf contact 4 // Wolf Destroyer')).toBeVisible();
  expect(within(receipt).getByText('Returning Wolves // Wolf contact 3 // Wolf Fighter Wing')).toBeVisible();
  expect(within(receipt).getByText('Surviving Wolf ships // Wolf contact 3 // Wolf Fighter Wing targeting AEGIS'
    + ' // Wolf contact 4 // Wolf Destroyer targeting DIONE')).toBeVisible();
  expect(receipt.textContent).not.toMatch(/jump-drive|missile-launchers|wolf-fighter-wing|wolf-destroyer|\d:wolf/);
});
