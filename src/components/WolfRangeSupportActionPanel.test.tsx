import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { WolfRangeSupportActionChoiceView } from '@/types/game';
import { WolfRangeSupportActionPanelView } from './WolfRangeSupportActionPanel';

function supportView(
  sourceId: WolfRangeSupportActionChoiceView['sourceId'],
): WolfRangeSupportActionChoiceView {
  const actorRoleId = sourceId === 'highwall' ? 'icebreaker-miner'
    : sourceId === 'boa' ? 'capybara-recycler' : 'gorgoneion-captain';
  return {
    type: 'wolf-range-support-action-choice-view', sessionId: 'session-1', attackId: 'attack-1',
    turn: 4, revision: 19, range: 'short-range', sourceId, actorRoleId, choiceStatus: 'pending',
    eligible: true, actionAvailable: true, ...(sourceId === 'boa' ? { scrapAvailable: 2 } : {}),
    deadlineAt: '2026-10-03T12:10:00.000Z', contacts: [
      { contactId: 'contact-1', targetShipId: 'aegis', available: true },
      { contactId: 'contact-2', targetShipId: 'wolf-fighter-wing', available: false },
    ],
  };
}

it('offers a source action or a deliberate pass using the current range choice', () => {
  const onUse = vi.fn();
  const onPass = vi.fn();
  render(<WolfRangeSupportActionPanelView view={supportView('highwall')} onUse={onUse} onPass={onPass} />);

  expect(screen.getByText(/three damage/i)).toBeInTheDocument();
  expect(screen.queryByText(/attack-1/i)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /use Highwall Cannon/i }));
  fireEvent.click(screen.getByRole('button', { name: /pass this range/i }));
  expect(onUse).toHaveBeenCalledTimes(1);
  expect(onPass).toHaveBeenCalledTimes(1);
});

it('requires an available opaque contact before the Boa spends Scrap', () => {
  const onUse = vi.fn();
  const view = supportView('boa');
  render(<WolfRangeSupportActionPanelView view={view} onUse={onUse} onPass={vi.fn()} />);

  expect(screen.getByText(/one Scrap/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /use Boa Scrap Strike/i })).toBeDisabled();
  expect(screen.queryByRole('option', { name: /contact-2/i })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox', { name: /boa target/i }), { target: { value: 'contact-1' } });
  fireEvent.click(screen.getByRole('button', { name: /use Boa Scrap Strike/i }));
  expect(onUse).toHaveBeenCalledWith('contact-1');
});

// #645 (0.6.1): the Boa's target choice names the contact as the attack results do, never its id.
it('names each Boa target by its Wolf contact number and the ship it attacks', () => {
  render(<WolfRangeSupportActionPanelView view={supportView('boa')} onUse={vi.fn()} onPass={vi.fn()} />);

  expect(screen.getByRole('option', { name: 'Wolf contact 1 — AEGIS' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: /contact-1/ })).not.toBeInTheDocument();
});

// #617: the attack deadline reads as a clock time, not a raw ISO timestamp that splits on a
// narrow phone; the ISO instant stays in dateTime for machines.
it('shows the attack deadline as a clock time', () => {
  const { container } = render(<WolfRangeSupportActionPanelView view={supportView('highwall')} onUse={vi.fn()} onPass={vi.fn()} />);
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
    const view = render(<WolfRangeSupportActionPanelView view={supportView('highwall')} onUse={vi.fn()} onPass={vi.fn()}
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
