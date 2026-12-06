import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ConsoleAccessContext } from '@/lib/consoleAccess';
import { useSessionStore } from '@/store/useSessionStore';
import JumpDriveConsole from './JumpDriveConsole';

vi.mock('@/lib/sessionService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/sessionService')>();
  return {
    ...actual,
    jumpShip: vi.fn(),
    createJumpShipAttempt: vi.fn((shipId: string, destination: string | undefined, options?: {
      readonly emergency?: boolean; readonly failureRequestId?: string; readonly blind?: true;
    }) => ({
      sessionId: 's1', shipId, ...(destination === undefined ? {} : { destination }),
      requestId: '30400000-0000-4000-8000-000000000001', expectedRevision: 3,
      instanceId: 'bridge',
      ...(options?.emergency ? { emergency: true } : {}),
      ...(options?.failureRequestId ? { failureRequestId: options.failureRequestId } : {}),
      ...(options?.blind ? { blind: true as const } : {}),
    })),
  };
});

const { jumpShip } = await import('@/lib/sessionService');
const jumpAttempt = {
  sessionId: 's1',
  shipId: 'aegis',
  destination: '1000',
  requestId: '30400000-0000-4000-8000-000000000001',
  expectedRevision: 3,
  instanceId: 'bridge',
};
const { createJumpShipAttempt } = await import('@/lib/sessionService');

function renderConsole(props: Partial<ComponentProps<typeof JumpDriveConsole>> = {}) {
  return render(
    <ConsoleAccessContext.Provider value={{ writable: true, roleId: 'aegis' }}>
      <JumpDriveConsole
        shipId="aegis"
        shipName="AEGIS"
        currentCoordinate="0000"
        fuel={4}
        jumpCosts={[2, 3, 6]}
        charged
        damaged={false}
        upgraded={false}
        {...props}
      />
    </ConsoleAccessContext.Provider>,
  );
}

beforeEach(() => {
  useSessionStore.getState().reset();
  vi.mocked(jumpShip).mockReset();
  vi.mocked(jumpShip).mockResolvedValue({
    status: 'jumped',
    shipId: 'aegis',
    origin: '0000',
    destination: '5143',
    length: 'short',
    fuelCost: 2,
    remainingFuel: 2,
  });
vi.mocked(createJumpShipAttempt).mockReset().mockImplementation((shipId, destination, options) => ({
    sessionId: 's1', shipId, ...(destination === undefined ? {} : { destination }),
    requestId: '30400000-0000-4000-8000-000000000001', expectedRevision: 3,
    instanceId: 'bridge',
    ...(options?.emergency ? { emergency: true } : {}),
    ...(options?.failureRequestId ? { failureRequestId: options.failureRequestId } : {}),
    ...(options?.blind ? { blind: true as const } : {}),
  }));
});

it('edits four digits, locks the destination, powers the rail, and submits the jump', async () => {
  const user = userEvent.setup();
  renderConsole();

  await user.click(screen.getByRole('button', { name: 'Increase coordinate digit 1' }));
  await user.click(screen.getByRole('button', { name: 'Increase coordinate digit 1' }));
  expect(screen.getByLabelText('Locked destination coordinates')).toHaveTextContent('2000');

  await user.click(screen.getByRole('button', { name: /lock destination coordinates/i }));
  expect(screen.getByRole('button', { name: /unlock destination coordinates/i })).toBeInTheDocument();

  const power = screen.getByRole('slider', { name: /jump drive power/i });
  fireEvent.change(power, { target: { value: '100' } });
  expect(power).toHaveValue('100');
  expect(screen.getByRole('button', { name: /jump to 2000/i })).toBeEnabled();

  await user.click(screen.getByRole('button', { name: /jump to 2000/i }));
  expect(jumpShip).toHaveBeenCalledWith(expect.objectContaining({ shipId: 'aegis', destination: '2000' }));
});

it('completes denial, uncertain retry, and success through the keyboard with stable recovery focus', async () => {
  const user = userEvent.setup();
  const deniedAttempt = { ...jumpAttempt, requestId: '30400000-0000-4000-8000-000000000011' };
  const uncertainAttempt = { ...jumpAttempt, requestId: '30400000-0000-4000-8000-000000000012' };
  vi.mocked(createJumpShipAttempt)
    .mockReturnValueOnce(deniedAttempt)
    .mockReturnValueOnce(uncertainAttempt);
  let rejectFirstAttempt!: (reason: { code: string; message: string }) => void;
  vi.mocked(jumpShip)
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectFirstAttempt = reject; }))
    .mockRejectedValueOnce({ code: 'functions/unavailable', message: 'Connection unavailable.' })
    .mockResolvedValueOnce({
      status: 'jumped', shipId: 'aegis', origin: '0000', destination: '2000',
      length: 'short', fuelCost: 2, remainingFuel: 2,
    });
  renderConsole();

  expect(screen.getByRole('group', { name: 'Coordinate digit controls' })).toBeInTheDocument();
  expect(screen.getByLabelText('Locked destination coordinates'))
    .toHaveAttribute('aria-live', 'polite');
  expect(screen.getByLabelText('Locked destination coordinates'))
    .toHaveAttribute('aria-atomic', 'true');

  const tabStops = [
    screen.getByRole('button', { name: 'Increase coordinate digit 1' }),
    screen.getByRole('button', { name: 'Decrease coordinate digit 1' }),
    screen.getByRole('button', { name: 'Increase coordinate digit 2' }),
    screen.getByRole('button', { name: 'Decrease coordinate digit 2' }),
    screen.getByRole('button', { name: 'Increase coordinate digit 3' }),
    screen.getByRole('button', { name: 'Decrease coordinate digit 3' }),
    screen.getByRole('button', { name: 'Increase coordinate digit 4' }),
    screen.getByRole('button', { name: 'Decrease coordinate digit 4' }),
    screen.getByRole('button', { name: 'Enable blind jump' }),
    screen.getByRole('button', { name: 'Lock destination coordinates' }),
  ];
  await user.tab();
  expect(tabStops[0]).toHaveFocus();
  await user.keyboard('{Enter}{Enter}');
  expect(screen.getByLabelText('Locked destination coordinates')).toHaveTextContent('2000');
  for (const stop of tabStops.slice(1)) {
    await user.tab();
    expect(stop).toHaveFocus();
  }
  await user.keyboard('{Enter}');
  expect(screen.getByRole('button', { name: 'Unlock destination coordinates' })).toHaveFocus();

  await user.tab();
  const powerRail = screen.getByRole('slider', { name: 'Jump drive power' });
  expect(powerRail).toHaveFocus();
  fireEvent.change(powerRail, { target: { value: '100' } });
  expect(powerRail).toHaveValue('100');
  await user.tab();
  const launch = screen.getByRole('button', { name: 'Jump to 2000' });
  expect(launch).toHaveFocus();
  await user.keyboard('{Enter}');

  const pending = screen.getByRole('button', { name: 'Jumping…' });
  expect(pending).toBeDisabled();
  expect(jumpShip).toHaveBeenCalledTimes(1);
  // Native browsers blur a focused button when it becomes disabled. JSDOM
  // retains focus unless we reproduce that browser transition explicitly.
  document.body.setAttribute('tabindex', '-1');
  document.body.focus();
  document.body.removeAttribute('tabindex');
  expect(document.body).toHaveFocus();
  await act(async () => {
    rejectFirstAttempt({ code: 'functions/permission-denied', message: 'Not authorized.' });
  });
  expect(await screen.findByText(/jump request rejected.*authority or drive conditions changed/i)).toBeInTheDocument();

  const afterDenial = screen.getByRole('button', { name: 'Jump to 2000' });
  expect(afterDenial).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(await screen.findByText(/jump status unconfirmed.*retry.*same request/i)).toBeInTheDocument();

  const retry = screen.getByRole('button', { name: 'Retry jump confirmation' });
  expect(retry).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(await screen.findByText(/jump complete.*0000 → 2000/i)).toBeInTheDocument();
  expect(createJumpShipAttempt).toHaveBeenCalledTimes(2);
  expect(jumpShip).toHaveBeenNthCalledWith(1, deniedAttempt);
  expect(jumpShip).toHaveBeenNthCalledWith(2, uncertainAttempt);
  expect(jumpShip).toHaveBeenNthCalledWith(3, uncertainAttempt);
});

it('shows the Demo boundary without exposing any executable jump control', () => {
  renderConsole({ demoMode: true } as unknown as Partial<ComponentProps<typeof JumpDriveConsole>>);

  expect(screen.getByRole('status')).toHaveTextContent('Jumps are unavailable in Demo mode.');
  expect(screen.queryByRole('button', { name: /lock destination coordinates/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /blind jump/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('slider', { name: /jump drive power/i })).not.toBeInTheDocument();
  expect(jumpShip).not.toHaveBeenCalled();
});

it('keeps focus on another view when a pending jump ends', async () => {
  const user = userEvent.setup();
  let reject!: (reason: { code: string }) => void;
  vi.mocked(jumpShip).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
  renderConsole();
  render(<button type="button">Other view</button>);
  await user.click(screen.getByRole('button', { name: 'Increase coordinate digit 1' }));
  await user.click(screen.getByRole('button', { name: 'Lock destination coordinates' }));
  fireEvent.change(screen.getByRole('slider', { name: 'Jump drive power' }), { target: { value: '100' } });
  await user.click(screen.getByRole('button', { name: 'Jump to 1000' }));
  const other = screen.getByRole('button', { name: 'Other view' });
  other.focus();
  await act(async () => reject({ code: 'functions/permission-denied' }));
  expect(await screen.findByText(/jump request rejected/i)).toBeVisible();
  expect(other).toHaveFocus();
});

it('submits blind travel without a candidate and retries the same request until the server reveals arrival', async () => {
  const user = userEvent.setup();
  const blindAttempt = {
    sessionId: 's1', shipId: 'aegis', blind: true as const,
    requestId: '30400000-0000-4000-8000-000000000007', expectedRevision: 3, instanceId: 'bridge',
  };
  vi.mocked(createJumpShipAttempt).mockReturnValue(blindAttempt);
  vi.mocked(jumpShip)
    .mockRejectedValueOnce({ code: 'functions/unavailable' })
    .mockResolvedValueOnce({
      status: 'jumped', shipId: 'aegis', origin: '0000', destination: '1413',
      length: 'short', fuelCost: 2, remainingFuel: 2,
    });
  renderConsole();

  await user.click(screen.getByRole('button', { name: 'Enable blind jump' }));
  expect(screen.getByLabelText('Blind destination hidden until server resolution')).toHaveTextContent('BLIND');
  await user.click(screen.getByRole('button', { name: 'Arm blind jump' }));
  fireEvent.change(screen.getByRole('slider', { name: /jump drive power/i }), { target: { value: '100' } });
  await user.click(screen.getByRole('button', { name: 'Blind jump' }));

  expect(createJumpShipAttempt).toHaveBeenCalledWith('aegis', undefined, { blind: true });
  expect(jumpShip).toHaveBeenNthCalledWith(1, blindAttempt);
  expect(await screen.findByRole('button', { name: 'Retry blind-jump confirmation' })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: 'Retry blind-jump confirmation' }));

  expect(createJumpShipAttempt).toHaveBeenCalledTimes(1);
  expect(jumpShip).toHaveBeenNthCalledWith(2, blindAttempt);
  expect(await screen.findByText(/blind jump complete.*0000 → 1413/i)).toBeInTheDocument();
  expect(screen.getByLabelText('Locked destination coordinates')).toHaveTextContent('1413');
});

it('scrambles blind digits in four staggered updates every 500 ms and clears timers on resolution', async () => {
  vi.useFakeTimers();
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.51);
  let resolveJump!: (reply: {
    status: 'jumped'; shipId: string; origin: string; destination: string;
    length: 'short'; fuelCost: number; remainingFuel: number;
  }) => void;
  vi.mocked(jumpShip).mockReturnValueOnce(new Promise((resolve) => { resolveJump = resolve; }));
  const { container, unmount } = renderConsole();
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Enable blind jump' }));
    fireEvent.click(screen.getByRole('button', { name: 'Arm blind jump' }));
    fireEvent.change(screen.getByRole('slider', { name: /jump drive power/i }), { target: { value: '100' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Blind jump' }));
      await Promise.resolve();
    });

    const readout = () => container.querySelector('[data-blind-digit-readout]');
    expect(readout()?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByLabelText('Blind destination pending server selection')).toHaveTextContent('BLIND');
    expect(readout()?.textContent).toBe('0000');
    await act(async () => { vi.advanceTimersByTime(24); });
    expect(readout()?.textContent).toBe('0000');
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(readout()?.textContent).toBe('5000');
    await act(async () => { vi.advanceTimersByTime(75); });
    expect(readout()?.textContent).toBe('5500');
    await act(async () => { vi.advanceTimersByTime(75); });
    expect(readout()?.textContent).toBe('5550');
    await act(async () => { vi.advanceTimersByTime(75); });
    expect(readout()?.textContent).toBe('5555');
    expect(readout()?.textContent).toMatch(/^[0-9]{4}$/);
    await act(async () => { vi.advanceTimersByTime(249); });
    expect(readout()?.textContent).toBe('5555');
    random.mockReturnValue(0.11);
    await act(async () => { vi.advanceTimersByTime(1); });
    await act(async () => { vi.advanceTimersByTime(4); });
    expect(readout()?.textContent).toBe('5555');
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(readout()?.textContent).toBe('1555');
    expect(readout()?.textContent).toMatch(/^[0-9]{4}$/);

    await act(async () => {
      resolveJump({
        status: 'jumped', shipId: 'aegis', origin: '0000', destination: '1413',
        length: 'short', fuelCost: 2, remainingFuel: 2,
      });
      await Promise.resolve();
    });
    expect(screen.getByLabelText('Locked destination coordinates')).toHaveTextContent('1413');
    expect(vi.getTimerCount()).toBe(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    random.mockRestore();
    vi.useRealTimers();
  }
});

it('uses a stable readable blind-jump display when reduced motion is enabled', async () => {
  const originalMatchMedia = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockReturnValue({
      matches: true, media: '(prefers-reduced-motion: reduce)', onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(),
      removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    }),
  });
  vi.useFakeTimers();
  const random = vi.spyOn(Math, 'random');
  vi.mocked(jumpShip).mockReturnValueOnce(new Promise(() => undefined));
  try {
    renderConsole();
    fireEvent.click(screen.getByRole('button', { name: 'Enable blind jump' }));
    fireEvent.click(screen.getByRole('button', { name: 'Arm blind jump' }));
    fireEvent.change(screen.getByRole('slider', { name: /jump drive power/i }), { target: { value: '100' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Blind jump' }));
      await Promise.resolve();
    });
    const readout = screen.getByLabelText('Blind destination pending server selection');
    expect(readout).toHaveTextContent('BLIND');
    expect(document.querySelector('[data-blind-digit-readout]')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(1_000); });
    expect(random).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    random.mockRestore();
    vi.useRealTimers();
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: originalMatchMedia });
  }
});

it('offers an emergency jump at pursuit 10 without requiring the drive power rail', async () => {
  const user = userEvent.setup();
  renderConsole({ pursuitValue: 10, pursuitEmergencyWindowStatus: 'offered' });

  await user.click(screen.getByRole('button', { name: 'Increase coordinate digit 1' }));
  await user.click(screen.getByRole('button', { name: /lock destination coordinates/i }));
  expect(screen.getByRole('slider', { name: /jump drive power/i })).toHaveValue('0');

  await user.click(screen.getByRole('button', { name: /emergency jump to 1000/i }));
  expect(jumpShip).toHaveBeenCalledWith(expect.objectContaining({
    shipId: 'aegis', destination: '1000', emergency: true,
  }));
});

it('keeps an uncertain emergency request on its emergency retry control', async () => {
  const user = userEvent.setup();
  vi.mocked(createJumpShipAttempt).mockReturnValue({ ...jumpAttempt, emergency: true });
  vi.mocked(jumpShip).mockRejectedValueOnce({ code: 'functions/unavailable' });
  renderConsole({ pursuitValue: 10, pursuitEmergencyWindowStatus: 'offered' });

  await user.click(screen.getByRole('button', { name: 'Increase coordinate digit 1' }));
  await user.click(screen.getByRole('button', { name: /lock destination coordinates/i }));
  fireEvent.change(screen.getByRole('slider', { name: /jump drive power/i }), { target: { value: '100' } });
  await user.click(screen.getByRole('button', { name: /emergency jump to 1000/i }));

  expect(screen.getByRole('button', { name: /emergency jump pending/i })).toBeDisabled();
  expect(screen.getByRole('button', { name: /retry emergency jump confirmation/i })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: /retry emergency jump confirmation/i }));
  expect(jumpShip).toHaveBeenNthCalledWith(2, expect.objectContaining({ emergency: true }));
});

it('keeps an uncertain emergency retry available after the fresh projection marks it used', async () => {
  const user = userEvent.setup();
  vi.mocked(createJumpShipAttempt).mockReturnValue({ ...jumpAttempt, emergency: true });
  vi.mocked(jumpShip).mockRejectedValueOnce({ code: 'functions/unavailable' });
  const view = renderConsole({ pursuitValue: 10, pursuitEmergencyWindowStatus: 'offered' });

  await user.click(screen.getByRole('button', { name: 'Increase coordinate digit 1' }));
  await user.click(screen.getByRole('button', { name: /lock destination coordinates/i }));
  await user.click(screen.getByRole('button', { name: /emergency jump to 1000/i }));

  view.rerender(
    <ConsoleAccessContext.Provider value={{ writable: true, roleId: 'aegis' }}>
      <JumpDriveConsole
        shipId="aegis" shipName="AEGIS" currentCoordinate="0000" fuel={0}
        jumpCosts={[2, 3, 6]} charged={false} damaged={false} upgraded={false}
        pursuitValue={10} emergencyJumpUsed lastFailureRequestId="jump-failure"
        pursuitEmergencyWindowStatus="offered"
      />
    </ConsoleAccessContext.Provider>,
  );

  expect(screen.getByRole('button', { name: /retry emergency jump confirmation/i })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: /retry emergency jump confirmation/i }));
  expect(jumpShip).toHaveBeenNthCalledWith(2, expect.objectContaining({
    requestId: jumpAttempt.requestId, emergency: true,
  }));
});

it('waits for the facilitator offer before enabling pursuit-10 emergency jump', () => {
  renderConsole({ pursuitValue: 10, pursuitEmergencyWindowStatus: 'awaiting-gm-decision' });

  expect(screen.getByRole('status', { name: 'Pursuit emergency decision' }))
    .toHaveTextContent(/the facilitator decides whether to offer an emergency jump/i);
  expect(screen.queryByRole('button', { name: /emergency jump to/i })).not.toBeInTheDocument();
});

// Table parity E7 (#659): the facilitator may decline, which ends the game, so
// the waiting line must not promise an offer.
it('says the pursuit emergency offer is the facilitator\'s choice and what a decline does', () => {
  renderConsole({ pursuitValue: 10, pursuitEmergencyWindowStatus: 'awaiting-gm-decision' });

  const decision = screen.getByRole('status', { name: 'Pursuit emergency decision' });
  expect(decision).toHaveTextContent(/pursuit track reached 10/i);
  expect(decision).toHaveTextContent(/if the facilitator declines, the game ends in failure/i);
  expect(decision).not.toHaveTextContent(/waiting for the facilitator to offer/i);
});

// Table parity E2 (#659): the emergency jump states its printed cost and limit
// beside the button, and why it is open now.
it('describes the emergency jump cost, its once-per-game limit and the pursuit offer that opened it', () => {
  renderConsole({ fuel: 4, pursuitValue: 10, pursuitEmergencyWindowStatus: 'offered' });

  const button = screen.getByRole('button', { name: /emergency jump to/i });
  expect(button).toHaveAccessibleDescription(/once per game for this ship/i);
  expect(button).toHaveAccessibleDescription(/no drive charge/i);
  expect(button).toHaveAccessibleDescription(/spends all 4 fuel aboard/i);
  expect(button).toHaveAccessibleDescription(/damages the jump drive/i);
  expect(button).toHaveAccessibleDescription(/half of the ship.s other undamaged consoles, rounded up/i);
  expect(button).toHaveAccessibleDescription(/facilitator offered it because the pursuit track reached 10/i);
});

it('says a failed jump opened the emergency jump', () => {
  renderConsole({ lastFailureRequestId: 'jump-failure' });

  expect(screen.getByRole('button', { name: /emergency jump to/i }))
    .toHaveAccessibleDescription(/open because this ship.s last jump failed/i);
});

it('says why the emergency jump is refused once this ship has used it', () => {
  renderConsole({ pursuitValue: 10, pursuitEmergencyWindowStatus: 'offered', emergencyJumpUsed: true });

  expect(screen.queryByRole('button', { name: /emergency jump to/i })).not.toBeInTheDocument();
  expect(screen.getByRole('note', { name: 'Emergency jump' }))
    .toHaveTextContent(/this ship has already used its one emergency jump this game/i);
});

it('does not show a pursuit-10 emergency action before a facilitator offer exists', () => {
  renderConsole({ pursuitValue: 10 });

  expect(screen.queryByRole('button', { name: /emergency jump to/i })).not.toBeInTheDocument();
});

it('shows the effective fuel bands after the Jump Drive upgrade', () => {
  renderConsole({ upgraded: true });

  expect(screen.getByLabelText('Jump drive telemetry')).toHaveTextContent('Cost bands // S 1 // M 2 // L 5');
});

it('allows local coordinate preview without exposing a jump mutation', async () => {
  const user = userEvent.setup();
  render(
    <ConsoleAccessContext.Provider value={{ writable: false }}>
      <JumpDriveConsole
        shipId="aegis" shipName="AEGIS" currentCoordinate="0000" fuel={4}
        jumpCosts={[2, 3, 6]} charged damaged={false} upgraded={false} presentationOnly
      />
    </ConsoleAccessContext.Provider>,
  );

  await user.click(screen.getByRole('button', { name: /increase coordinate digit 1/i }));
  await user.click(screen.getByRole('button', { name: /lock destination coordinates/i }));

  expect(screen.getByLabelText('Locked destination coordinates')).toHaveTextContent('1000');
  expect(screen.getByRole('button', { name: /unlock destination coordinates/i })).toBeEnabled();
  expect(screen.getByRole('button', { name: /jump to 1000/i })).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent(/presentation preview.*local controls only/i);
  expect(jumpShip).not.toHaveBeenCalled();
});

it('prefers a newer server lockout projection to the local reply projection', async () => {
  const user = userEvent.setup();
  const localLockout = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const serverLockout = new Date(Date.now() + 20 * 60 * 1000).toISOString();
  vi.mocked(jumpShip).mockResolvedValueOnce({
    status: 'integrity-lockout',
    shipId: 'aegis',
    origin: '0000',
    destination: '2000',
    integrityLockedUntil: localLockout,
    state: { integrityLockedUntil: localLockout },
  });
  const view = renderConsole({ integrityLockedUntil: undefined });

  await user.click(screen.getByRole('button', { name: /increase coordinate digit 1/i }));
  await user.click(screen.getByRole('button', { name: /lock destination coordinates/i }));
  fireEvent.change(screen.getByRole('slider', { name: /jump drive power/i }), { target: { value: '100' } });
  await user.click(screen.getByRole('button', { name: /jump to 1000/i }));

  view.rerender(
    <ConsoleAccessContext.Provider value={{ writable: true, roleId: 'aegis' }}>
      <JumpDriveConsole
        shipId="aegis"
        shipName="AEGIS"
        currentCoordinate="0000"
        fuel={4}
        jumpCosts={[2, 3, 6]}
        charged
        damaged={false}
        upgraded={false}
        integrityLockedUntil={serverLockout}
      />
    </ConsoleAccessContext.Provider>,
  );

  expect(screen.getByRole('status', { name: /jump drive integrity locked/i })).toHaveTextContent(
    /20:\d{2} until drive integrity reestablishes/i,
  );
});

it('reports a stale server result as stale instead of a drive failure', async () => {
  const user = userEvent.setup();
  vi.mocked(jumpShip).mockResolvedValueOnce({
    status: 'stale',
    shipId: 'aegis',
    currentRevision: 4,
    revision: 4,
  });
  renderConsole();

  await user.click(screen.getByRole('button', { name: /increase coordinate digit 1/i }));
  await user.click(screen.getByRole('button', { name: /lock destination coordinates/i }));
  fireEvent.change(screen.getByRole('slider', { name: /jump drive power/i }), { target: { value: '100' } });
  await user.click(screen.getByRole('button', { name: /jump to 1000/i }));

  expect(await screen.findByText(/jump not committed.*live ship state changed/i)).toBeInTheDocument();
});

it('retries an uncertain jump with the same exact command identity', async () => {
  const user = userEvent.setup();
  vi.mocked(createJumpShipAttempt).mockReturnValue(jumpAttempt);
  vi.mocked(jumpShip)
    .mockRejectedValueOnce({ code: 'functions/unavailable' })
    .mockResolvedValueOnce({
      status: 'jumped', shipId: 'aegis', origin: '0000', destination: '2000',
      length: 'short', fuelCost: 2, remainingFuel: 2,
    });
  renderConsole();

  await user.click(screen.getByRole('button', { name: /increase coordinate digit 1/i }));
  await user.click(screen.getByRole('button', { name: /lock destination coordinates/i }));
  fireEvent.change(screen.getByRole('slider', { name: /jump drive power/i }), { target: { value: '100' } });
  await user.click(screen.getByRole('button', { name: /jump to 1000/i }));

  expect(await screen.findByText(/jump status unconfirmed.*retry.*same request/i)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /retry jump confirmation/i }));

  expect(createJumpShipAttempt).toHaveBeenCalledTimes(1);
  expect(jumpShip).toHaveBeenNthCalledWith(1, expect.objectContaining({
    requestId: '30400000-0000-4000-8000-000000000001', expectedRevision: 3,
  }));
  expect(jumpShip).toHaveBeenNthCalledWith(2, expect.objectContaining({
    requestId: '30400000-0000-4000-8000-000000000001', expectedRevision: 3,
  }));
});

it.each([
  ['a cancelled callable response', { code: 'functions/cancelled', message: 'Request cancelled.' }],
  ['an unclassified transport error', new Error('Connection closed before acknowledgement.')],
])('retains the exact jump attempt after %s', async (_label, failure) => {
  const user = userEvent.setup();
  vi.mocked(createJumpShipAttempt).mockReturnValue(jumpAttempt);
  vi.mocked(jumpShip)
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce({
      status: 'jumped', shipId: 'aegis', origin: '0000', destination: '1000',
      length: 'short', fuelCost: 2, remainingFuel: 2,
    });
  renderConsole();

  await user.click(screen.getByRole('button', { name: /increase coordinate digit 1/i }));
  await user.click(screen.getByRole('button', { name: /lock destination coordinates/i }));
  fireEvent.change(screen.getByRole('slider', { name: /jump drive power/i }), { target: { value: '100' } });
  await user.click(screen.getByRole('button', { name: /jump to 1000/i }));

  expect(await screen.findByText(/jump status unconfirmed.*retry.*same request/i)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /retry jump confirmation/i }));

  expect(createJumpShipAttempt).toHaveBeenCalledTimes(1);
  expect(jumpShip).toHaveBeenNthCalledWith(1, jumpAttempt);
  expect(jumpShip).toHaveBeenNthCalledWith(2, jumpAttempt);
});

it('clears the attempt after a structured callable denial', async () => {
  const user = userEvent.setup();
  const retryAttempt = { ...jumpAttempt, requestId: '30400000-0000-4000-8000-000000000002' };
  vi.mocked(createJumpShipAttempt)
    .mockReturnValueOnce(jumpAttempt)
    .mockReturnValueOnce(retryAttempt);
  vi.mocked(jumpShip)
    .mockRejectedValueOnce({ code: 'functions/permission-denied', message: 'Not authorized.' })
    .mockResolvedValueOnce({
      status: 'jumped', shipId: 'aegis', origin: '0000', destination: '1000',
      length: 'short', fuelCost: 2, remainingFuel: 2,
    });
  renderConsole();

  await user.click(screen.getByRole('button', { name: /increase coordinate digit 1/i }));
  await user.click(screen.getByRole('button', { name: /lock destination coordinates/i }));
  fireEvent.change(screen.getByRole('slider', { name: /jump drive power/i }), { target: { value: '100' } });
  await user.click(screen.getByRole('button', { name: /jump to 1000/i }));

  expect(await screen.findByText(/jump request rejected.*authority or drive conditions changed/i)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /jump to 1000/i }));

  expect(createJumpShipAttempt).toHaveBeenCalledTimes(2);
  expect(jumpShip).toHaveBeenNthCalledWith(1, jumpAttempt);
  expect(jumpShip).toHaveBeenNthCalledWith(2, retryAttempt);
});

it('shows the server-owned one-hour integrity lockout and disables the drive', () => {
  renderConsole({ integrityLockedUntil: new Date(Date.now() + 60 * 60 * 1000).toISOString() });

  expect(screen.getByRole('status', { name: /jump drive integrity locked/i })).toHaveTextContent(
    /jump drive integrity locked/i,
  );
  expect(screen.getByRole('button', { name: /lock destination coordinates/i })).toBeDisabled();
  expect(screen.getByRole('slider', { name: /jump drive power/i })).toBeDisabled();
});

it('keeps players waiting until the facilitator offers the pursuit emergency jump', () => {
  renderConsole({
    pursuitValue: 10,
    pursuitEmergencyWindowStatus: 'awaiting-gm-decision',
  } as Partial<ComponentProps<typeof JumpDriveConsole>>);

  expect(screen.getByRole('status', { name: /pursuit emergency/i }))
    .toHaveTextContent(/the facilitator decides whether to offer an emergency jump/i);
  expect(screen.queryByRole('button', { name: /emergency jump to/i })).not.toBeInTheDocument();
});

it('offers the emergency drive only after the facilitator decision is live', () => {
  renderConsole({
    pursuitValue: 10,
    pursuitEmergencyWindowStatus: 'offered',
  } as Partial<ComponentProps<typeof JumpDriveConsole>>);

  expect(screen.getByRole('button', { name: /emergency jump to/i })).toBeInTheDocument();
});

it('explains coordinate lock, power and charge requirements before departure', () => {
  renderConsole();
  expect(screen.getByRole('button', { name: 'Lock destination coordinates' }))
    .toHaveAccessibleDescription(/lock the destination.*power to 100%.*does not launch/i);
  expect(screen.getByRole('slider', { name: 'Jump drive power' }))
    .toHaveAccessibleDescription(/charge the drive during maintenance/i);
  expect(screen.getByRole('button', { name: 'Jump to 0000' }))
    .toHaveAccessibleDescription(/short.*medium.*long.*one-hour integrity lock/i);
  expect(jumpShip).not.toHaveBeenCalled();
});

it('describes hidden server selection instead of coordinate confirmation in blind mode', async () => {
  renderConsole();
  await userEvent.setup().click(screen.getByRole('button', { name: 'Enable blind jump' }));
  const launch = screen.getByRole('button', { name: 'Blind jump' });
  expect(launch).toHaveAccessibleDescription(/arm blind jump.*server chooses.*hidden until/i);
  expect(launch).not.toHaveAccessibleDescription(/confirm the destination|lock the destination/i);
});

// #659 (risk review 6 N3): once the facilitator offers the emergency jump, the server
// refuses every ordinary or blind jump on the paused part until pursuit drops below
// 10. The ordinary launch says so beside it instead of staying enabled.
it('refuses the ordinary jump while the emergency jump offer stands, and says why', async () => {
  const user = userEvent.setup();
  renderConsole({ pursuitValue: 10, pursuitEmergencyWindowStatus: 'offered' });

  await user.click(screen.getByRole('button', { name: 'Increase coordinate digit 1' }));
  await user.click(screen.getByRole('button', { name: /lock destination coordinates/i }));
  fireEvent.change(screen.getByRole('slider', { name: /jump drive power/i }), { target: { value: '100' } });

  const launch = screen.getByRole('button', { name: 'Jump to 1000' });
  expect(launch).toBeDisabled();
  expect(launch).toHaveAccessibleDescription(
    /ordinary and blind jumps are refused until pursuit drops below 10; only the offered emergency jump can launch/i,
  );
  expect(screen.getByRole('button', { name: /emergency jump to 1000/i })).toBeEnabled();
});

it('keeps the ordinary jump refused during the offer even after this ship used its emergency jump', async () => {
  const user = userEvent.setup();
  renderConsole({ pursuitValue: 10, pursuitEmergencyWindowStatus: 'offered', emergencyJumpUsed: true });

  await user.click(screen.getByRole('button', { name: 'Increase coordinate digit 1' }));
  await user.click(screen.getByRole('button', { name: /lock destination coordinates/i }));
  fireEvent.change(screen.getByRole('slider', { name: /jump drive power/i }), { target: { value: '100' } });

  expect(screen.getByRole('button', { name: 'Jump to 1000' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Jump to 1000' }))
    .toHaveAccessibleDescription(/ordinary and blind jumps are refused until pursuit drops below 10/i);
});

// #665 review 9 N7: a crew member's list applies the Level 5 Planet only to systems the ship
// already knows, so the console says unexplored systems show the usual reduction, naming none.
it('qualifies a crew member\'s emergency destinations for unexplored systems without naming any (#665 N7)', () => {
  const destinations = [{ coordinate: '5143', pursuitValue: 9 }, { coordinate: '6964', pursuitValue: 6 }];
  const crew = renderConsole({ pursuitValue: 10, pursuitEmergencyWindowStatus: 'offered',
    emergencyDestinations: destinations, emergencyDestinationsFromCrewChart: true });
  expect(screen.getByRole('group', { name: 'Pursuit after an emergency jump' }))
    .toHaveTextContent('Unexplored systems show the usual reduction.');
  crew.unmount();

  // The facilitator's list comes from the labelled chart, so it carries no such qualifier.
  renderConsole({ pursuitValue: 10, pursuitEmergencyWindowStatus: 'offered', emergencyDestinations: destinations });
  expect(screen.getByRole('group', { name: 'Pursuit after an emergency jump' }))
    .not.toHaveTextContent(/unexplored/i);
});

// #617 round 2 (617-A1 extension, 0.5.99): the integrity lockout counts down from the session's
// server-time floor, like every other countdown; the server still refuses a jump while it is locked.
it('counts the integrity lockout from the server-time floor when this device clock runs behind', () => {
  vi.useFakeTimers({ now: new Date('2026-09-07T12:00:00.000Z') });
  try {
    useSessionStore.setState({ session: { updatedAt: '2026-09-07T12:05:00.000Z' } as never });
    renderConsole({ integrityLockedUntil: '2026-09-07T12:10:00.000Z' });
    expect(screen.getByRole('status', { name: /jump drive integrity locked/i }))
      .toHaveTextContent('05:00 until drive integrity reestablishes');
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(screen.getByRole('status', { name: /jump drive integrity locked/i }))
      .toHaveTextContent('04:59 until drive integrity reestablishes');
  } finally {
    vi.useRealTimers();
  }
});

// #617 round 4: an ordinary player jump closes with the Coordination window on the server clock
// (#679), though the airspace stays lifted until the cycle advances. The console counts it on the
// session's server-time floor and says why beside the launch control.
it('closes an ordinary jump with the Coordination window on the server-time floor and says why (#617)', async () => {
  const user = userEvent.setup();
  const now = Date.now();
  // This device still reads 30 s of Coordination; the server last wrote the session 90 s ahead.
  useSessionStore.setState({
    session: {
      id: 's1', currentTurn: 3, updatedAt: new Date(now + 90_000).toISOString(),
      turnPhase: {
        turn: 3, teamPhaseEndsAt: new Date(now - 600_000).toISOString(),
        openAirspaceEndsAt: new Date(now + 30_000).toISOString(),
        airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
      },
    } as never,
    me: { uid: 'captain-1', sessionId: 's1', role: 'player' } as never,
  });
  renderConsole();
  await user.click(screen.getByRole('button', { name: 'Increase coordinate digit 1' }));
  await user.click(screen.getByRole('button', { name: /lock destination coordinates/i }));
  fireEvent.change(screen.getByRole('slider', { name: /jump drive power/i }), { target: { value: '100' } });
  const launch = screen.getByRole('button', { name: /jump to 1000/i });
  expect(launch).toBeDisabled();
  expect(launch).toHaveAccessibleDescription(
    /Coordination window closed \/\/ Jumps are only available during Coordination Phase\. Wait for the next cycle\./,
  );
  expect(screen.getByText('Coordination window closed // Jumps are only available during Coordination Phase. Wait for the next cycle.')).toBeVisible();
});

// #617 round 5 (review C-S2, C-S3, C-N5): each exemption from the closed Coordination window, and
// the failure-based emergency jump that #679 now closes for a player.
const CLOSED_NOTICE = 'Coordination window closed // Jumps are only available during Coordination Phase. Wait for the next cycle.';
function seatOnTheServerFloor(role: 'player' | 'gm', closed: boolean, overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  // Closed: this device still reads 30 s of Coordination; the server last wrote the session 90 s ahead.
  useSessionStore.setState({
    session: {
      id: 's1', currentTurn: 3, updatedAt: new Date(closed ? now + 90_000 : now).toISOString(),
      turnPhase: {
        turn: 3, teamPhaseEndsAt: new Date(now - 600_000).toISOString(),
        openAirspaceEndsAt: new Date(now + 30_000).toISOString(),
        airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
      },
      ...overrides,
    } as never,
    me: { uid: 'captain-1', sessionId: 's1', role } as never,
  });
}
async function lockAndPower(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Increase coordinate digit 1' }));
  await user.click(screen.getByRole('button', { name: /lock destination coordinates/i }));
  fireEvent.change(screen.getByRole('slider', { name: /jump drive power/i }), { target: { value: '100' } });
}

it('keeps the facilitator\'s jump open after the Coordination window closes (#617)', async () => {
  const user = userEvent.setup();
  seatOnTheServerFloor('gm', true);
  renderConsole();
  await lockAndPower(user);
  expect(screen.getByRole('button', { name: /jump to 1000/i })).toBeEnabled();
  expect(screen.queryByText(CLOSED_NOTICE)).not.toBeInTheDocument();
});

it('keeps the exact retry of an uncertain jump open after the Coordination window closes (#617)', async () => {
  const user = userEvent.setup();
  vi.mocked(jumpShip).mockRejectedValueOnce({ code: 'functions/unavailable' });
  seatOnTheServerFloor('player', false);
  renderConsole();
  await lockAndPower(user);
  await user.click(screen.getByRole('button', { name: /jump to 1000/i }));
  act(() => seatOnTheServerFloor('player', true));
  expect(screen.getByRole('button', { name: 'Retry jump confirmation' })).toBeEnabled();
});

it('keeps the facilitator-offered pursuit emergency jump open after the Coordination window closes (#617)', async () => {
  const user = userEvent.setup();
  seatOnTheServerFloor('player', true);
  renderConsole({ pursuitValue: 10, pursuitEmergencyWindowStatus: 'offered' });
  await lockAndPower(user);
  expect(screen.getByRole('button', { name: /emergency jump to 1000/i })).toBeEnabled();
});

it('closes a player\'s failure-based emergency jump with the Coordination window and says why (#617 C-S3)', async () => {
  const user = userEvent.setup();
  seatOnTheServerFloor('player', true);
  renderConsole({ lastFailureRequestId: 'jump-failure' });
  await lockAndPower(user);
  const emergency = screen.getByRole('button', { name: /emergency jump to 1000/i });
  expect(emergency).toBeDisabled();
  // #617 round 7: the emergency jump gives its own closed reason, not the general jump notice.
  expect(emergency).toHaveAccessibleDescription(new RegExp(EMERGENCY_CLOSED_NOTICE.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')));
});

it('keeps the exact retry of an uncertain failure-based emergency jump open after the window closes (#617 C-S3)', async () => {
  const user = userEvent.setup();
  vi.mocked(createJumpShipAttempt).mockReturnValue({ ...jumpAttempt, emergency: true, failureRequestId: 'jump-failure' });
  vi.mocked(jumpShip).mockRejectedValueOnce({ code: 'functions/unavailable' });
  seatOnTheServerFloor('player', false);
  renderConsole({ lastFailureRequestId: 'jump-failure' });
  await lockAndPower(user);
  await user.click(screen.getByRole('button', { name: /emergency jump to 1000/i }));
  act(() => seatOnTheServerFloor('player', true));
  expect(screen.getByRole('button', { name: /retry emergency jump confirmation/i })).toBeEnabled();
});

it('does not call Cycle 0 a closed Coordination window (#617 C-N5)', async () => {
  seatOnTheServerFloor('player', true, { currentTurn: 0, turnPhase: undefined });
  renderConsole();
  expect(screen.queryByText(CLOSED_NOTICE)).not.toBeInTheDocument();
});

// #617 round 6 (review R5-N1): the shared closed-window notice names no closed jump when the only
// jump left open is the facilitator-offered pursuit emergency jump or the retry of a pending one.
it('shows no closed-window notice beside the offered pursuit emergency jump (#617)', async () => {
  const user = userEvent.setup();
  seatOnTheServerFloor('player', true);
  renderConsole({ pursuitValue: 10, pursuitEmergencyWindowStatus: 'offered' });
  await lockAndPower(user);
  expect(screen.getByRole('button', { name: /emergency jump to 1000/i })).toBeEnabled();
  expect(screen.queryByText(CLOSED_NOTICE)).not.toBeInTheDocument();
});

it('shows no closed-window notice beside the retry of a pending jump after an earlier failure (#617)', async () => {
  const user = userEvent.setup();
  vi.mocked(jumpShip).mockRejectedValueOnce({ code: 'functions/unavailable' });
  seatOnTheServerFloor('player', false);
  renderConsole({ lastFailureRequestId: 'jump-failure' });
  await lockAndPower(user);
  await user.click(screen.getByRole('button', { name: /^jump to 1000/i }));
  act(() => seatOnTheServerFloor('player', true));
  expect(screen.getByRole('button', { name: 'Retry jump confirmation' })).toBeEnabled();
  expect(screen.queryByText(CLOSED_NOTICE)).not.toBeInTheDocument();
});

// #617 round 7: while a pending ordinary jump keeps its retry open, the failure-based emergency jump
// is still closed by the window, so it says why beside itself without the general notice.
const EMERGENCY_CLOSED_NOTICE = 'Coordination window closed // An emergency jump after a failed jump is only available during Coordination Phase. Wait for the next cycle.';
it('says why the failure-based emergency jump is closed beside the retry of a pending jump (#617)', async () => {
  const user = userEvent.setup();
  vi.mocked(jumpShip).mockRejectedValueOnce({ code: 'functions/unavailable' });
  seatOnTheServerFloor('player', false);
  renderConsole({ lastFailureRequestId: 'jump-failure' });
  await lockAndPower(user);
  await user.click(screen.getByRole('button', { name: /^jump to 1000/i }));
  act(() => seatOnTheServerFloor('player', true));
  expect(screen.getByRole('button', { name: 'Retry jump confirmation' })).toBeEnabled();
  const emergency = screen.getByRole('button', { name: /emergency jump to 1000/i });
  expect(emergency).toBeDisabled();
  expect(screen.getByText(EMERGENCY_CLOSED_NOTICE)).toBeVisible();
  expect(emergency).toHaveAccessibleDescription(new RegExp(EMERGENCY_CLOSED_NOTICE.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')));
  expect(screen.queryByText(CLOSED_NOTICE)).not.toBeInTheDocument();
});
