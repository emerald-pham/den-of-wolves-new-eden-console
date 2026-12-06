import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { WolfBoardingDefenceChoiceView } from '@/types/game';
import { WolfBoardingDefencePanelView } from './WolfBoardingDefencePanel';

const pending: WolfBoardingDefenceChoiceView = {
  type: 'wolf-boarding-defence-choice-view', sessionId: 's1', turn: 1, revision: 12,
  targetShipId: 'aegis', boardingParties: 3, availableSecurityTeams: 2,
  choiceStatus: 'pending', deadlineAt: '2026-10-03T12:10:00.000Z',
};

it('requires a real target-crew choice from zero through current Security Team inventory', async () => {
  const user = userEvent.setup();
  const onChoose = vi.fn();
  render(<WolfBoardingDefencePanelView view={pending} onChoose={onChoose} />);

  expect(screen.getByText(/3 surviving boarding parties/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /commit defence/i })).toBeDisabled();
  const choice = screen.getByRole('combobox', { name: /security teams committed/i });
  expect(choice).toHaveValue('');
  expect(screen.getByRole('option', { name: '0 teams' })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: '2 teams' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: '3 teams' })).not.toBeInTheDocument();

  await user.selectOptions(choice, '0');
  await user.click(screen.getByRole('button', { name: /commit defence/i }));
  expect(onChoose).toHaveBeenCalledWith(0);
});

it('shows the committed defence after reconnect without reopening the choice', () => {
  render(<WolfBoardingDefencePanelView
    view={{ ...pending, choiceStatus: 'committed', chosenSecurityTeams: 2 }}
    onChoose={vi.fn()}
  />);

  expect(screen.getByText(/2 security teams committed/i)).toBeInTheDocument();
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /commit defence/i })).not.toBeInTheDocument();
});

it('explains when the current ship defence stage has not opened yet', () => {
  render(<WolfBoardingDefencePanelView
    view={{ type: 'wolf-boarding-defence-choice-unavailable', sessionId: 's1', reason: 'not-your-choice' }}
    onChoose={vi.fn()}
  />);

  expect(screen.getByRole('status')).toHaveTextContent(/this ship.s defence choice is not open yet/i);
  expect(screen.queryByRole('button', { name: /commit defence/i })).not.toBeInTheDocument();
});

// #617: the attack deadline reads as a clock time, not a raw ISO timestamp that splits on a
// narrow phone; the ISO instant stays in dateTime for machines.
it('shows the attack deadline as a clock time', () => {
  const { container } = render(<WolfBoardingDefencePanelView view={pending} onChoose={vi.fn()} />);
  const deadline = container.querySelector('time');
  expect(deadline?.dateTime).toBe('2026-10-03T12:10:00.000Z');
  expect(deadline?.textContent).toMatch(/^\d{1,2}[:.]\d{2}[:.]00(\s?[AaPp]\.?\s?[Mm]\.?)?$/u);
  expect(container.textContent).not.toMatch(/2026-10-03T12:10/);
});

// #617 attack-status follow-up 1: the deadline also says how long is left, ticking without a
// live announcement, and claims no outcome once it passes.
it('shows the time left beside the attack deadline and counts it down', () => {
  vi.useFakeTimers({ now: new Date('2026-10-03T12:07:30.000Z') });
  try {
    const view = render(<WolfBoardingDefencePanelView view={pending} onChoose={vi.fn()}
      serverTime="2026-10-03T12:07:00.000Z" />);
    const line = view.container.querySelector('time')!.closest('p')!;
    expect(line).toHaveTextContent(/^Attack deadline .+ \/\/ 2 min left$/);
    expect(line.closest('[aria-live]')).toBeNull();
    act(() => { vi.advanceTimersByTime(150_000); });
    expect(line).toHaveTextContent(/\/\/ deadline reached, awaiting the server$/);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});

it('counts from the server reference when this device clock runs behind it', () => {
  vi.useFakeTimers({ now: new Date('2026-10-03T12:07:30.000Z') });
  try {
    const { container } = render(<WolfBoardingDefencePanelView view={pending} onChoose={vi.fn()}
      serverTime="2026-10-03T12:09:10.000Z" />);
    expect(container.querySelector('time')!.closest('p')).toHaveTextContent(/\/\/ under a minute left$/);
  } finally { vi.useRealTimers(); }
});

// #596 (596-A4..A6): the Security Teams of a craft docked at the boarded ship can defend it. The crew reads
// where each team is, chooses how many from each holder, and reads that a team lost comes off its own holder.
it('#596 offers the docked craft teams beside the ship\'s own, saying where each comes from', async () => {
  const user = userEvent.setup();
  const onChoose = vi.fn();
  render(<WolfBoardingDefencePanelView onChoose={onChoose} view={{ ...pending, availableSecurityTeams: 4,
    dockedCraftSecurityTeams: [{ shuttleId: 'philia', securityTeams: 3 }] }} />);

  expect(screen.getByText(/7 Security Teams can defend this ship: 4 aboard the AEGIS and 3 aboard the F\.S\. Philia, docked here\./i))
    .toBeInTheDocument();
  expect(screen.getByText(/each team defends for its own holder: survivors return to it, and a team lost is lost from it/i))
    .toBeInTheDocument();
  const ship = screen.getByRole('combobox', { name: /security teams committed from the aegis/i });
  const philia = screen.getByRole('combobox', { name: /security teams committed from the f\.s\. philia, docked here/i });
  expect(ship.querySelectorAll('option[value]:not([value=""])')).toHaveLength(5);
  expect(philia.querySelectorAll('option[value]:not([value=""])')).toHaveLength(4);

  const commit = screen.getByRole('button', { name: /commit defence/i });
  expect(commit).toBeDisabled();
  expect(commit).toHaveAccessibleDescription(/choose a number of teams from each holder/i);
  await user.selectOptions(ship, '2');
  expect(commit).toBeDisabled();
  await user.selectOptions(philia, '1');
  expect(commit).toBeEnabled();
  await user.click(commit);
  expect(onChoose).toHaveBeenCalledWith(2, { philia: 1 });
});

it('#596 says why Commit defence waits before any number is chosen', () => {
  render(<WolfBoardingDefencePanelView view={pending} onChoose={vi.fn()} />);

  expect(screen.getByRole('button', { name: /commit defence/i }))
    .toHaveAccessibleDescription(/choose a number of teams/i);
});

// #596 round 2 (596-A8): teams kept aboard a docked craft stay out of the fight, the Militia Leader's front line
// included, and the crew reads that before choosing.
it('#596 says teams kept aboard a docked craft stay out of the fight, and where front-line losses fall', () => {
  render(<WolfBoardingDefencePanelView onChoose={vi.fn()} view={{ ...pending, availableSecurityTeams: 4,
    dockedCraftSecurityTeams: [{ shuttleId: 'philia', securityTeams: 3 }] }} />);

  expect(screen.getByText(/teams kept aboard a docked craft stay out of the fight\. losses at the rosal militia leader’s front line fall on the aegis’s own teams first, then on the craft teams committed\./i))
    .toBeInTheDocument();
});

// #596 round 2 (review N1): only the ship's own teams are offered while the craft records cannot be read.
it('#596 tells the crew why no docked craft teams are offered while the craft records cannot be read', () => {
  render(<WolfBoardingDefencePanelView onChoose={vi.fn()} view={{ ...pending, availableSecurityTeams: 4,
    craftSecurityTeamsUnavailable: true }} />);

  expect(screen.getByText(/the craft records cannot be read right now, so only the aegis’s own security teams are offered\./i))
    .toBeInTheDocument();
});
