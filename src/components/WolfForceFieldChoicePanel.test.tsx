import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { WolfForceFieldChoiceView } from '@/types/game';
import { WolfForceFieldChoicePanelView } from './WolfForceFieldChoicePanel';

const pending: WolfForceFieldChoiceView = {
  type: 'wolf-force-field-choice-view', sessionId: 'session-1', turn: 1, revision: 5,
  attackId: 'attack-1', hostShipId: 'aegis', dockingRevision: 2, fleetGroupId: 'fleet-1',
  choiceStatus: 'pending', targetShipIds: ['aegis', 'dione'], deadlineAt: '2026-10-03T12:10:00.000Z',
};

it('requires the Captain to choose a current group target or explicitly pass before targeting', async () => {
  const user = userEvent.setup();
  const onChoose = vi.fn();
  const onPass = vi.fn();
  render(<WolfForceFieldChoicePanelView view={pending} onChoose={onChoose} onPass={onPass} />);

  expect(screen.getByText(/before targeting rolls are exposed/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /protect selected ship/i })).toBeDisabled();
  expect(screen.getByRole('button', { name: /pass force field/i })).toBeEnabled();
  // #617: the deadline reads as a clock time; the ISO instant stays in dateTime.
  expect(document.querySelector('time[datetime="2026-10-03T12:10:00.000Z"]')?.textContent)
    .toMatch(/^\d{1,2}[:.]\d{2}[:.]00(\s?[AaPp]\.?\s?[Mm]\.?)?$/u);
  expect(screen.queryByText(/2026-10-03T12:10/)).not.toBeInTheDocument();
  expect(screen.queryByText(/dice|composition|facilitator notes/i)).not.toBeInTheDocument();

  await user.click(screen.getByRole('radio', { name: /aegis/i }));
  await user.click(screen.getByRole('button', { name: /protect selected ship/i }));
  expect(onChoose).toHaveBeenCalledWith('aegis');
  await user.click(screen.getByRole('button', { name: /pass force field/i }));
  expect(onPass).toHaveBeenCalledTimes(1);
});

it('shows committed use and pass as final while keeping a disconnected choice pending', () => {
  const { rerender } = render(<WolfForceFieldChoicePanelView view={pending} onChoose={vi.fn()} onPass={vi.fn()} />);
  expect(screen.getByText(/choice is still pending/i)).toBeInTheDocument();

  rerender(<WolfForceFieldChoicePanelView view={{ ...pending, choiceStatus: 'selected', targetShipId: 'dione' }}
    onChoose={vi.fn()} onPass={vi.fn()} />);
  expect(screen.getByText(/force field protects dione/i)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /protect selected ship/i })).not.toBeInTheDocument();

  rerender(<WolfForceFieldChoicePanelView view={{ ...pending, choiceStatus: 'passed', targetShipId: null }}
    onChoose={vi.fn()} onPass={vi.fn()} />);
  expect(screen.getByText(/captain recorded a pass/i)).toBeInTheDocument();
  expect(screen.queryByRole('radio')).not.toBeInTheDocument();
});

// #617 attack-status follow-up 1: the deadline also says how long is left, ticking without a
// live announcement, and claims no outcome once it passes.
it('shows the time left beside the attack deadline and counts it down', () => {
  vi.useFakeTimers({ now: new Date('2026-10-03T12:07:30.000Z') });
  try {
    const view = render(<WolfForceFieldChoicePanelView view={pending} onChoose={vi.fn()} onPass={vi.fn()}
      serverTime="2026-10-03T12:09:10.000Z" />);
    const line = view.container.querySelector('time')!.closest('p')!;
    // The server reference (12:09:10) is ahead of this device clock (12:07:30), so it counts from the server.
    expect(line).toHaveTextContent(/^Attack deadline .+ \/\/ under a minute left$/);
    expect(line.closest('[aria-live]')).toBeNull();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(line).toHaveTextContent(/\/\/ deadline reached, awaiting the server$/);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});

// #645 round 3: the Captain reads the ships travelling with them, never a fleet group.
it('asks the Captain to choose a ship travelling with them and never says fleet group', () => {
  const { rerender } = render(<WolfForceFieldChoicePanelView view={pending} onChoose={vi.fn()} onPass={vi.fn()} />);
  expect(screen.getByText(/Choose one active ship travelling with you or explicitly pass/)).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/fleet group/i);
  rerender(<WolfForceFieldChoicePanelView view={{ type: 'wolf-force-field-choice-unavailable', sessionId: 'session-1',
    reason: 'captain-berth-unavailable' } as never} onChoose={vi.fn()} onPass={vi.fn()} />);
  expect(screen.getByRole('status')).toHaveTextContent('The Captain’s current host and place in the fleet cannot be verified.');
});
