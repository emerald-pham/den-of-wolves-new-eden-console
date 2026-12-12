import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import PopulationAlert from './PopulationAlert';

vi.mock('@/lib/sessionService', () => ({ dismissPopulationAlert: vi.fn() }));
const { dismissPopulationAlert } = await import('@/lib/sessionService');

beforeEach(() => {
  vi.mocked(dismissPopulationAlert).mockReset();
  vi.mocked(dismissPopulationAlert).mockResolvedValue(undefined);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Table', joinCode: '4821', phase: 'active', ownerUid: 'u1',
    populationAlerts: {
      capybara: {
        population: 15000, shipId: 'capybara', shipName: 'Capybara', targetGmInstanceIds: ['gm-1'],
        createdAt: '2026-09-05T12:00:00.000Z',
      },
    },
    createdAt: '2026-09-05T00:00:00.000Z', updatedAt: '2026-09-05T00:00:00.000Z',
  }, {
    uid: 'u1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null,
    joinedAt: '2026-09-05T00:00:00.000Z',
  });
  useSessionStore.getState().setGmInstance({
    id: 'gm-1', sessionId: 's1', uid: 'u1', name: 'Bridge', deviceLabel: 'Test',
    claimedAt: '2026-09-05T00:00:00.000Z',
  });
});

it('blocks an active GM with a fullscreen alert until they dismiss it', async () => {
  const user = userEvent.setup();
  render(<PopulationAlert />);

  const alert = screen.getByRole('alertdialog', { name: /survivor population threshold reached/i });
  expect(alert).toHaveTextContent(/capybara.*15,000/i);
  await user.click(screen.getByRole('button', { name: /dismiss population alert/i }));
  expect(dismissPopulationAlert).toHaveBeenCalledWith('capybara');
});

it('lets the GM retry when acknowledgement cannot reach the server', async () => {
  vi.mocked(dismissPopulationAlert).mockRejectedValueOnce(new Error('offline'));
  const user = userEvent.setup();
  render(<PopulationAlert />);

  const button = screen.getByRole('button', { name: /dismiss population alert/i });
  await user.click(button);
  expect(button).toBeEnabled();
});

// 0.6.3 typography review N1 and N8 (#617): in short landscape, focusing Dismiss scrolled the overlay so the title began
// above the screen, and closing an alert that opened while nothing had focus sent focus, and the page, to the first page
// control ("Back to role selection"). Dismiss takes focus without scrolling anything, and on close focus returns to a
// control on screen, again without scrolling.
function rectAt(top: number): DOMRect {
  return { top, bottom: top + 40, left: 0, right: 200, width: 200, height: 40, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
}

it('takes focus on Dismiss without scrolling the alert or the page', () => {
  const focus = vi.spyOn(HTMLElement.prototype, 'focus');
  render(<PopulationAlert />);
  const dismiss = screen.getByRole('button', { name: /dismiss population alert/i });
  expect(dismiss).toHaveFocus();
  expect(focus.mock.contexts.at(-1)).toBe(dismiss);
  expect(focus.mock.calls.at(-1)?.[0]).toMatchObject({ preventScroll: true });
  focus.mockRestore();
});

it('returns focus, without scrolling, to a control on screen when it closes after opening with nothing focused', async () => {
  render(
    <>
      <main>
        <button type="button">Back to role selection</button>
        <button type="button">Ship on screen</button>
      </main>
      <PopulationAlert />
    </>,
  );
  const [back, onScreen] = [screen.getByText('Back to role selection'), screen.getByText('Ship on screen')];
  vi.spyOn(back, 'getBoundingClientRect').mockReturnValue(rectAt(-600));
  vi.spyOn(onScreen, 'getBoundingClientRect').mockReturnValue(rectAt(200));
  const focus = vi.spyOn(HTMLElement.prototype, 'focus');
  const session = { ...useSessionStore.getState().session! };
  delete session.populationAlerts;
  act(() => useSessionStore.getState().setSession(session));
  await act(async () => { await Promise.resolve(); });
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(onScreen).toHaveFocus();
  expect(focus.mock.calls.at(-1)?.[0]).toMatchObject({ preventScroll: true });
  focus.mockRestore();
});
