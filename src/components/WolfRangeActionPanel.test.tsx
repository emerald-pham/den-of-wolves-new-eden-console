import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { WolfRangeActionChoiceView } from '@/types/game';
import { WolfRangeActionPanelView } from './WolfRangeActionPanel';

const pendingView: WolfRangeActionChoiceView = {
  type: 'wolf-range-action-choice-view', sessionId: 'session-1', turn: 1, revision: 8,
  currentStep: 'medium-range', range: 'medium-range', choiceStatus: 'pending',
  deadlineAt: '2026-10-03T12:10:00.000Z',
  eligibleActions: [
    { actionId: 'aegis-missile-launchers-medium', sourceId: 'aegis-missile-launchers', range: 'medium-range' },
    { actionId: 'aegis-point-defence-lasers-medium', sourceId: 'aegis-point-defence-lasers', range: 'medium-range' },
  ],
  hitSlots: [],
  contacts: [
    { contactId: 'contact-1', targetShipId: 'aegis', available: true },
    { contactId: 'contact-2', targetShipId: 'dione', available: true },
    { contactId: 'contact-3', targetShipId: 'icebreaker', available: false },
  ],
};

// The server keeps committed support actions in this projection so they resolve
// in the shared range lock; they are not additional EO-selectable weapons.
it('submits only selectable AEGIS weapons when committed support actions share the range view', async () => {
  const user = userEvent.setup();
  const onUseActions = vi.fn();
  const view: WolfRangeActionChoiceView = {
    ...pendingView,
    currentStep: 'long-range',
    range: 'long-range',
    eligibleActions: [
      { actionId: 'aegis-missile-launchers-long', sourceId: 'aegis-missile-launchers', range: 'long-range' },
      { actionId: 'gorgoneion-missile-array-long', sourceId: 'gorgoneion-missile-array', range: 'long-range' },
      { actionId: 'boa-long-range', sourceId: 'boa', range: 'long-range' },
    ],
  };
  render(<WolfRangeActionPanelView view={view} onUseActions={onUseActions}
    onPass={vi.fn()} onAssignTargets={vi.fn()} />);

  await user.click(screen.getByRole('checkbox', { name: /missile launchers/i }));
  expect(screen.queryByRole('checkbox', { name: /gorgoneion missile array/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('checkbox', { name: /boa scrap strike/i })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /use selected actions/i }));
  expect(onUseActions).toHaveBeenCalledWith(['aegis-missile-launchers-long']);
});

it('requires a deliberate use or pass choice and explains the authoritative deadline', async () => {
  const user = userEvent.setup();
  const onUseActions = vi.fn();
  const onPass = vi.fn();
  render(<WolfRangeActionPanelView view={pendingView} onUseActions={onUseActions} onPass={onPass} onAssignTargets={vi.fn()} />);

  expect(screen.getByText(/no automatic pass is applied at the deadline/i)).toBeInTheDocument();
  // #617: the deadline reads as a clock time; the ISO instant stays in dateTime.
  expect(document.querySelector('time[datetime="2026-10-03T12:10:00.000Z"]')?.textContent)
    .toMatch(/^\d{1,2}[:.]\d{2}[:.]00(\s?[AaPp]\.?\s?[Mm]\.?)?$/u);
  expect(screen.queryByText(/2026-10-03T12:10/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /use selected actions/i })).toBeDisabled();
  expect(screen.getByRole('button', { name: /pass this range/i })).toBeEnabled();

  await user.click(screen.getByRole('checkbox', { name: /missile launchers/i }));
  await user.click(screen.getByRole('button', { name: /use selected actions/i }));
  expect(onUseActions).toHaveBeenCalledWith(['aegis-missile-launchers-medium']);
  await user.click(screen.getByRole('button', { name: /pass this range/i }));
  expect(onPass).toHaveBeenCalledTimes(1);
});

it('restores fixed hit counts, hides unavailable contacts, and requires distinct targets per action', async () => {
  const user = userEvent.setup();
  const onAssignTargets = vi.fn();
  render(<WolfRangeActionPanelView
    view={{ ...pendingView, choiceStatus: 'targets-required', hitSlots: [
      { actionId: 'aegis-missile-launchers-medium', count: 2 },
    ] }}
    onUseActions={vi.fn()} onPass={vi.fn()} onAssignTargets={onAssignTargets}
  />);

  expect(screen.getByText(/dice are already locked/i)).toBeInTheDocument();
  expect(screen.getByText(/2 hits/i)).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: /contact-3/i })).not.toBeInTheDocument();
  const first = screen.getByRole('combobox', { name: /missile launchers hit 1/i });
  const second = screen.getByRole('combobox', { name: /missile launchers hit 2/i });
  await user.selectOptions(first, 'contact-1');
  await user.selectOptions(second, 'contact-1');
  expect(screen.getByRole('button', { name: /commit target assignments/i })).toBeDisabled();
  await user.selectOptions(second, 'contact-2');
  await user.click(screen.getByRole('button', { name: /commit target assignments/i }));

  expect(onAssignTargets).toHaveBeenCalledWith([
    { actionId: 'aegis-missile-launchers-medium', contactIds: ['contact-1', 'contact-2'] },
  ]);
  expect(screen.getByText(/targets never cause another roll/i)).toBeInTheDocument();
  expect(first).toBeInTheDocument();
  fireEvent.blur(first);
});

it('commits only distinct live contacts and clearly records over-limit hits as unused', async () => {
  const user = userEvent.setup();
  const onAssignTargets = vi.fn();
  render(<WolfRangeActionPanelView
    view={{ ...pendingView, choiceStatus: 'targets-required', hitSlots: [
      { actionId: 'aegis-missile-launchers-medium', count: 5 },
    ], contacts: [
      { contactId: 'contact-1', targetShipId: 'aegis', available: true },
      { contactId: 'contact-2', targetShipId: 'dione', available: false },
    ] }}
    onUseActions={vi.fn()} onPass={vi.fn()} onAssignTargets={onAssignTargets}
  />);

  expect(screen.getByLabelText(/missile launchers hit 1/i)).toBeInTheDocument();
  expect(screen.queryByLabelText(/missile launchers hit 2/i)).not.toBeInTheDocument();
  expect(screen.getByText(/4 hits have no additional distinct live legal contact/i)).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText(/missile launchers hit 1/i), 'contact-1');
  await user.click(screen.getByRole('button', { name: /commit target assignments/i }));

  expect(onAssignTargets).toHaveBeenCalledWith([
    { actionId: 'aegis-missile-launchers-medium', contactIds: ['contact-1'] },
  ]);
});

it('allows an empty assignment only when every target is unavailable', async () => {
  const user = userEvent.setup();
  const onAssignTargets = vi.fn();
  render(<WolfRangeActionPanelView
    view={{ ...pendingView, choiceStatus: 'targets-required', hitSlots: [
      { actionId: 'aegis-point-defence-lasers-medium', count: 2 },
    ], contacts: [{ contactId: 'contact-1', targetShipId: 'aegis', available: false }] }}
    onUseActions={vi.fn()} onPass={vi.fn()} onAssignTargets={onAssignTargets}
  />);

  expect(screen.getByText(/no live legal contacts remain/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /commit target assignments/i })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: /commit target assignments/i }));
  expect(onAssignTargets).toHaveBeenCalledWith([
    { actionId: 'aegis-point-defence-lasers-medium', contactIds: [] },
  ]);
});

it('presents a locked AEGIS fighter Short hit as an automatic target slot', async () => {
  const user = userEvent.setup();
  const onAssignTargets = vi.fn();
  render(<WolfRangeActionPanelView
    view={{ ...pendingView, range: 'short-range', currentStep: 'short-range', choiceStatus: 'targets-required',
      eligibleActions: [
        { actionId: 'aegis-alpha-wing-short-0', sourceId: 'aegis-alpha-wing', range: 'short-range' },
      ],
      hitSlots: [{ actionId: 'aegis-alpha-wing-short-0', count: 1 }],
    }}
    onUseActions={vi.fn()} onPass={vi.fn()} onAssignTargets={onAssignTargets}
  />);

  expect(screen.getByText('Alpha Fighter Wing // 1 hits')).toBeInTheDocument();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  await user.selectOptions(screen.getByRole('combobox', { name: /alpha fighter wing hit 1/i }), 'contact-1');
  await user.click(screen.getByRole('button', { name: /commit target assignments/i }));
  expect(onAssignTargets).toHaveBeenCalledWith([
    { actionId: 'aegis-alpha-wing-short-0', contactIds: ['contact-1'] },
  ]);
});

it('keeps a Wing Commander Medium fighter target fixed during EO hit assignment', async () => {
  const user = userEvent.setup();
  const onAssignTargets = vi.fn();
  render(<WolfRangeActionPanelView
    view={{ ...pendingView, choiceStatus: 'targets-required', hitSlots: [
      { actionId: 'aegis-alpha-wing-medium-0', count: 1 },
    ], eligibleActions: [
      { actionId: 'aegis-alpha-wing-medium-0', sourceId: 'aegis-alpha-wing', range: 'medium-range' },
    ] }}
    onUseActions={vi.fn()} onPass={vi.fn()} onAssignTargets={onAssignTargets}
  />);

  expect(screen.getByText(/target set by the Wing Commander/i)).toBeInTheDocument();
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  const commit = screen.getByRole('button', { name: /commit target assignments/i });
  expect(commit).toBeEnabled();
  await user.click(commit);
  expect(onAssignTargets).toHaveBeenCalledWith([]);
});

it('guides the EO through remaining Short Wing damage and labels a three-damage Highwall hit', () => {
  const shortView = {
    ...pendingView,
    range: 'short-range' as const,
    currentStep: 'short-range' as const,
    choiceStatus: 'targets-required' as const,
    eligibleActions: [
      { actionId: 'highwall-short-range', sourceId: 'highwall', range: 'short-range' as const },
      { actionId: 'gorgoneion-missile-array-short', sourceId: 'gorgoneion-missile-array', range: 'short-range' as const },
    ],
    hitSlots: [
      { actionId: 'highwall-short-range', count: 1, damagePerHit: 3 },
      { actionId: 'gorgoneion-missile-array-short', count: 2, damagePerHit: 1 },
    ],
    contacts: [
      { contactId: 'contact-1', targetShipId: 'aegis', available: true, requiredCoverageDamage: 2 },
      { contactId: 'contact-2', targetShipId: 'dione', available: true, requiredCoverageDamage: null },
    ],
  } as unknown as WolfRangeActionChoiceView;
  render(<WolfRangeActionPanelView view={shortView} onUseActions={vi.fn()} onPass={vi.fn()} onAssignTargets={vi.fn()} />);

  expect(screen.getByText(/cover first.*2 damage remains/i)).toBeInTheDocument();
  expect(screen.getByText(/available after all fighter wings are covered/i)).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: /highwall cannon hit 1/i })).toBeInTheDocument();
  expect(screen.getByText(/highwall cannon.*3 damage per hit/i)).toBeInTheDocument();
});

// Table parity C3: the operator chooses among Wolf contacts. Name each one in
// plain words (which fleet ship it is attacking), say what the locked hits are,
// and say plainly that Wolf ship types and damage taken are not shown yet.
it('explains each Wolf contact and the locked hits in plain words beside the target choice', () => {
  const view: WolfRangeActionChoiceView = {
    ...pendingView,
    currentStep: 'long-range', range: 'long-range', choiceStatus: 'targets-required',
    eligibleActions: [{ actionId: 'aegis-missile-launchers-long', sourceId: 'aegis-missile-launchers', range: 'long-range' }],
    hitSlots: [{ actionId: 'aegis-missile-launchers-long', count: 1, damagePerHit: 2 }],
  };
  render(<WolfRangeActionPanelView view={view} onUseActions={vi.fn()} onPass={vi.fn()} onAssignTargets={vi.fn()} />);

  expect(screen.getByRole('option', { name: 'Wolf contact 2 — attacking DIONE' })).toHaveValue('contact-2');
  expect(screen.queryByRole('option', { name: /^contact-/ })).not.toBeInTheDocument();
  expect(screen.getByText('Each Wolf contact is one Wolf ship, named by the fleet ship it is attacking.'))
    .toBeVisible();
  // The hits the locked dice scored are already listed per weapon (legend and damage per hit), so no second count.
  expect(screen.getByText('Missile launchers deals 2 damage per hit.')).toBeVisible();
  expect(screen.getByText('Wolf ship types and the damage each has taken are not shown on this console yet.'))
    .toBeVisible();
});

// #659 E4: beside each weapon the operator reads its dice, threshold and damage at
// this range (AEGIS Battle Sheet), and why a Battle Sheet weapon is not offered.
it('states each weapon\'s dice, threshold, damage and target limit beside its choice (#659 E4)', () => {
  render(<WolfRangeActionPanelView
    view={{ ...pendingView, eligibleActions: [
      { actionId: 'aegis-missile-launchers-medium', sourceId: 'aegis-missile-launchers', range: 'medium-range',
        dice: { count: 4, successAt: 5, damagePerHit: 1 }, maxTargets: 4 },
      { actionId: 'aegis-point-defence-lasers-medium', sourceId: 'aegis-point-defence-lasers', range: 'medium-range',
        dice: { count: 2, successAt: 4, damagePerHit: 1 }, maxTargets: 3 },
    ], unavailableWeapons: [] }}
    onUseActions={vi.fn()} onPass={vi.fn()} onAssignTargets={vi.fn()} />);

  expect(screen.getByRole('checkbox', { name: /missile launchers/i }).closest('label'))
    .toHaveTextContent('Roll 4 dice; each roll of 5+ deals 1 damage, each hit on a different target, up to 4 targets.');
  // Batch D risk review 3, N8: two dice can hit at most two different targets, so the
  // upgraded lasers' third target is never promised (the printed "+1 target" is an open rules question).
  expect(screen.getByRole('checkbox', { name: /point-defence lasers/i }).closest('label'))
    .toHaveTextContent('Roll 2 dice; each roll of 4+ deals 1 damage, each hit on a different target, up to 2 targets.');
  expect(screen.getByRole('checkbox', { name: /point-defence lasers/i }).closest('label'))
    .not.toHaveTextContent(/up to 3 targets/);
});

it('states a fixed-damage weapon\'s damage beside its choice (#659 E4)', () => {
  render(<WolfRangeActionPanelView
    view={{ ...pendingView, currentStep: 'long-range', range: 'long-range', eligibleActions: [
      { actionId: 'aegis-missile-launchers-long', sourceId: 'aegis-missile-launchers', range: 'long-range',
        fixedDamage: 3, maxTargets: 1 },
    ], unavailableWeapons: [{ sourceId: 'aegis-point-defence-lasers', reason: 'no-action-at-range' }] }}
    onUseActions={vi.fn()} onPass={vi.fn()} onAssignTargets={vi.fn()} />);

  expect(screen.getByRole('checkbox', { name: /missile launchers/i }).closest('label'))
    .toHaveTextContent('No dice: 3 damage to 1 target.');
  expect(screen.getByText('Point-defence lasers: no Long Range action on the AEGIS Battle Sheet.')).toBeVisible();
});

it('says why no AEGIS weapon can be selected at this range (#659 E4)', () => {
  render(<WolfRangeActionPanelView
    view={{ ...pendingView, eligibleActions: [], unavailableWeapons: [
      { sourceId: 'aegis-missile-launchers', reason: 'uncharged' },
      { sourceId: 'aegis-point-defence-lasers', reason: 'damaged' },
    ] }}
    onUseActions={vi.fn()} onPass={vi.fn()} onAssignTargets={vi.fn()} />);

  expect(screen.getByText(/No selectable AEGIS weapons at Medium Range\. You can still pass this range\./)).toBeVisible();
  expect(screen.getByText('Missile launchers: not charged. Weapons are charged during maintenance.')).toBeVisible();
  expect(screen.getByText('Point-defence lasers: damaged, so it cannot fire until it is repaired.')).toBeVisible();
});

// #659 E5 / C3-L: once the attacked part has the Wolf cards, each target choice names
// the Wolf ship type and damage left, the board says what destroying it does at this
// range, and the locked faces appear only after the lock.
const cruiserContacts = [
  { contactId: 'contact-1', wolfShipId: 'wolf-fighter-wing', targetShipId: 'aegis', damageCapacity: 1,
    damageLeft: 1, destroyed: false, rangeEffect: { canBeDamaged: true, ifDestroyed: { kind: 'no-effect' } } },
  { contactId: 'contact-2', wolfShipId: 'wolf-cruiser', targetShipId: 'dione', damageCapacity: 3,
    damageLeft: 2, destroyed: false, rangeEffect: { canBeDamaged: true, ifDestroyed: { kind: 'target-damage', amount: 1 } } },
  { contactId: 'contact-3', wolfShipId: 'wolf-destroyer', targetShipId: 'icebreaker', damageCapacity: 2,
    damageLeft: 0, destroyed: true, rangeEffect: { canBeDamaged: true, ifDestroyed: { kind: 'target-damage', amount: 1 } } },
] as const;
const mediumFaces = [{ range: 'medium', dice: [
  { actionId: 'aegis-missile-launchers-medium', sourceId: 'aegis-missile-launchers', faces: [6, 2, 5, 1], hits: 2, damagePerHit: 1 },
] }] as const;

it('names each contact\'s Wolf ship type, damage left and effect at this range once the cards are public (#659 E5)', () => {
  render(<WolfRangeActionPanelView
    view={{ ...pendingView, choiceStatus: 'targets-required',
      hitSlots: [{ actionId: 'aegis-missile-launchers-medium', count: 2, damagePerHit: 1 }] }}
    memberContacts={cruiserContacts} lockedDice={mediumFaces}
    onUseActions={vi.fn()} onPass={vi.fn()} onAssignTargets={vi.fn()} />);

  expect(screen.getAllByRole('option', { name: 'Wolf contact 2 — Wolf Cruiser, 2 of 3 damage left — attacking DIONE' })[0])
    .toHaveValue('contact-2');
  const board = screen.getByRole('list', { name: 'Wolf contacts' });
  expect(board).toHaveTextContent('Wolf contact 2 — Wolf Cruiser — attacking DIONE — 2 of 3 damage left');
  expect(board).toHaveTextContent('If destroyed at Medium Range: 1 damage to DIONE.');
  expect(board).toHaveTextContent('If destroyed at Medium Range: no effect.');
  expect(board).toHaveTextContent('Wolf contact 3 — Wolf Destroyer — attacking ICEBREAKER — destroyed');
  expect(screen.queryByText(/not shown on this console yet/i)).not.toBeInTheDocument();
  expect(screen.getByRole('list', { name: 'Locked dice' }))
    .toHaveTextContent('Missile launchers rolled 6, 2, 5, 1: 2 hits of 1 damage.');
});

it('shows no faces while the use/pass choice is still open (#659 C3-L)', () => {
  render(<WolfRangeActionPanelView view={pendingView} memberContacts={cruiserContacts}
    lockedDice={[{ range: 'long', dice: [{ actionId: 'aegis-missile-launchers-long', sourceId: 'aegis-missile-launchers',
      faces: [], hits: 1, damagePerHit: 3 }] }]}
    onUseActions={vi.fn()} onPass={vi.fn()} onAssignTargets={vi.fn()} />);

  expect(screen.queryByRole('list', { name: 'Locked dice' })).not.toBeInTheDocument();
  expect(screen.queryByText(/rolled/i)).not.toBeInTheDocument();
  expect(screen.getByRole('list', { name: 'Wolf contacts' })).toHaveTextContent('Wolf contact 2 — Wolf Cruiser');
});

// Batch D risk review 3, N2, as ruled for review 4, D4-3 (coordinator decision,
// recorded as an assumption): the operator's own range view already applies a
// pending Commander dial, while the attacked part's cards keep the committed target
// until the range commits. Both operator panels (the Executive Officer's and an
// operating Admiral's) show the committed target with a plain "Commander dial
// pending" note, the same target the attack status panel beside them shows. The
// uncommitted dial target is never shown, on the board or in a target choice.
const dialledView: WolfRangeActionChoiceView = { ...pendingView,
  contacts: [
    { contactId: 'contact-1', targetShipId: 'aegis', available: true },
    { contactId: 'contact-2', targetShipId: 'aegis', available: true },
    { contactId: 'contact-3', targetShipId: 'icebreaker', available: false },
  ] };
const DIAL_NOTE = 'Commander dial pending: the new target shows when this range commits.';

it('shows the committed target and a Commander dial pending note while a dial is pending (N2, D4-3)', () => {
  render(<WolfRangeActionPanelView
    view={{ ...dialledView, choiceStatus: 'targets-required',
      hitSlots: [{ actionId: 'aegis-missile-launchers-medium', count: 2, damagePerHit: 1 }] }}
    memberContacts={cruiserContacts} lockedDice={mediumFaces}
    onUseActions={vi.fn()} onPass={vi.fn()} onAssignTargets={vi.fn()} />);

  const cards = within(screen.getByRole('list', { name: 'Wolf contacts' })).getAllByRole('listitem');
  expect(cards[1]).toHaveTextContent('Wolf contact 2 — Wolf Cruiser — attacking DIONE — 2 of 3 damage left');
  expect(cards[1]).toHaveTextContent('If destroyed at Medium Range: 1 damage to DIONE.');
  expect(cards[1]).toHaveTextContent(DIAL_NOTE);
  expect(cards[1]).not.toHaveTextContent(/AEGIS/);
  expect(cards[0]).toHaveTextContent('Wolf contact 1 — Wolf Fighter Wing — attacking AEGIS');
  expect(cards[0]).not.toHaveTextContent(/Commander dial/);
  expect(screen.getAllByRole('option', {
    name: 'Wolf contact 2 — Wolf Cruiser, 2 of 3 damage left — attacking DIONE — Commander dial pending',
  })[0]).toHaveValue('contact-2');
  expect(screen.queryByRole('option', { name: /Wolf contact 2 .*attacking AEGIS/ })).not.toBeInTheDocument();
  expect(screen.getAllByRole('option', { name: 'Wolf contact 1 — Wolf Fighter Wing, 1 of 1 damage left — attacking AEGIS' })[0])
    .toHaveValue('contact-1');
});

it('shows the same note on the use or pass choice before the dice lock (D4-3)', () => {
  render(<WolfRangeActionPanelView view={dialledView} memberContacts={cruiserContacts}
    onUseActions={vi.fn()} onPass={vi.fn()} onAssignTargets={vi.fn()} />);

  const cards = within(screen.getByRole('list', { name: 'Wolf contacts' })).getAllByRole('listitem');
  expect(cards[1]).toHaveTextContent('Wolf contact 2 — Wolf Cruiser — attacking DIONE');
  expect(cards[1]).toHaveTextContent(DIAL_NOTE);
  expect(screen.getAllByText(/Commander dial pending/)).toHaveLength(1);
});

it('shows no Commander dial note when the operator\'s targets match the cards (D4-3)', () => {
  render(<WolfRangeActionPanelView view={pendingView} memberContacts={cruiserContacts}
    onUseActions={vi.fn()} onPass={vi.fn()} onAssignTargets={vi.fn()} />);

  expect(screen.getByRole('list', { name: 'Wolf contacts' })).toHaveTextContent('Wolf contact 2 — Wolf Cruiser — attacking DIONE');
  expect(screen.queryByText(/Commander dial/)).not.toBeInTheDocument();
});

// #617 attack-status follow-up 1: the deadline also says how long is left, ticking without a
// live announcement, and claims no outcome once it passes.
it('shows the time left beside the attack deadline and counts it down', () => {
  vi.useFakeTimers({ now: new Date('2026-10-03T12:07:30.000Z') });
  try {
    const view = render(<WolfRangeActionPanelView view={pendingView} onUseActions={vi.fn()} onPass={vi.fn()}
      onAssignTargets={vi.fn()} serverTime="2026-10-03T12:07:00.000Z" />);
    const line = view.container.querySelector('time[datetime="2026-10-03T12:10:00.000Z"]')!.closest('p')!;
    expect(line).toHaveTextContent(/^Attack deadline .+ \/\/ 2 min left$/);
    expect(line.closest('[aria-live]')).toBeNull();
    act(() => { vi.advanceTimersByTime(91_000); });
    expect(line).toHaveTextContent(/\/\/ under a minute left$/);
    act(() => { vi.advanceTimersByTime(59_000); });
    expect(line).toHaveTextContent(/\/\/ deadline reached, awaiting the server$/);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});
