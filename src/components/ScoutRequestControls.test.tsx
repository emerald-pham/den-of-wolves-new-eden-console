import { act, render as renderBase, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import {
  createInMemoryCommandTransport,
  type CommandHandler,
  type InMemoryCommandTransport,
} from '@/lib/inMemoryCommandTransport';
import { scoutEntitlementDefinition, type ScoutEntitlementId } from '@/lib/scoutRequestAuthority';
import ScoutRequestControls from './ScoutRequestControls';

// The panel records requests through its command client's transport, never the Functions SDK.
vi.mock('firebase/functions', () => ({ httpsCallable: () => {
  throw new Error('The scouting request panel must not call the Functions SDK directly.');
} }));
// Request authority is isolated from the separately tested report delivery adapter.
vi.mock('./ScoutReportController', () => ({ default: ({ entitlementId }: { entitlementId: string }) =>
  <section aria-label={`Private ${entitlementId} report adapter`} /> }));

function setOwner(entitlementId: string): void {
  const current = useSessionStore.getState();
  const session = current.session!;
  const mapping = {
    starlight: ['wing-commander', 'aegis'],
    hummingbird: ['quellon-explorer', 'quellon'],
    endeavour: ['shepherd-scientist', 'shepherd'],
    'comms-officer': ['comms-officer', 'aegis'],
  } as const;
  const [ownerRoleId] = mapping[entitlementId as keyof typeof mapping];
  const replacement = entitlementId === 'comms-officer';
  current.setSession({ ...session, activeVesselIds: ['aegis', 'quellon', 'shepherd'] });
  current.setMe({
    ...current.me!, role: 'player', assignedRoleId: replacement ? 'wing-commander' : ownerRoleId,
    seatId: replacement ? 'wing-commander' : ownerRoleId,
    replacementRoleId: replacement ? 'comms-officer' : null,
    activeConsoleRoleId: replacement ? null : ownerRoleId,
  });
}

let transport: InMemoryCommandTransport;
let commands: CommandClient;

function render(ui: ReactElement) {
  return renderBase(ui, { wrapper: ({ children }: { children: ReactNode }) =>
    <CommandClientContext.Provider value={commands}>{children}</CommandClientContext.Provider> });
}

/** The in-memory server's receipt for the scouting request it received, in the current cycle. */
function receipt(payload: Readonly<Record<string, unknown>>, status = 'requested'): Record<string, unknown> {
  const entitlement = scoutEntitlementDefinition(payload.entitlementId as ScoutEntitlementId)!;
  return {
    status, resolution: 'pending', requestId: payload.requestId, sessionId: payload.sessionId,
    cycle: useSessionStore.getState().session?.currentTurn, entitlementId: payload.entitlementId,
    source: entitlement.source, ownerRoleId: entitlement.ownerRoleId, anchorShipId: entitlement.anchorShipId,
    receivingShipId: entitlement.anchorShipId, targetCoordinate: payload.targetCoordinate,
  };
}

const answerWithReceipt: CommandHandler = (_callable, payload) => receipt(payload);

/** Answer successive requests in order; later requests get an ordinary receipt. */
function answerInOrder(...answers: CommandHandler[]): void {
  transport.handle((callable, payload) => (answers.shift() ?? answerWithReceipt)(callable, payload));
}

/** A server answer that waits for the test to settle it. */
function deferredAnswer(pending: Promise<void>): CommandHandler {
  return (_callable, payload) => pending.then(() => receipt(payload));
}

function sent(): readonly Readonly<Record<string, unknown>>[] {
  return transport.calls.filter((call) => call.callable === 'requestScout').map((call) => call.payload);
}

function deferredRequest(): {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
  readonly reject: (reason?: unknown) => void;
} {
  let resolvePromise!: (value: void | PromiseLike<void>) => void;
  let rejectPromise!: (reason?: unknown) => void;
  const promise = new Promise<void>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return { promise, resolve: () => resolvePromise(), reject: rejectPromise };
}

beforeEach(() => {
  transport = createInMemoryCommandTransport(answerWithReceipt);
  commands = createCommandClient(transport);
  sessionStorage.clear();
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(
    {
      id: 's1', name: 'Table', joinCode: '4821', phase: 'active', currentTurn: 2,
      activeRoleIds: ['wing-commander', 'quellon-explorer', 'shepherd-scientist'],
      activeVesselIds: ['aegis', 'quellon', 'shepherd'],
      turnPhase: {
        turn: 2, teamPhaseEndsAt: '2099-01-01T00:00:00.000Z',
        openAirspaceEndsAt: '2099-01-01T00:10:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
      },
      ownerUid: 'gm1', createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      uid: 'u1', sessionId: 's1', displayName: 'Operator', role: 'player', seatId: 'wing-commander',
      assignedRoleId: 'wing-commander', replacementRoleId: null,
      activeConsoleRoleId: 'wing-commander', joinedAt: '2026-01-01T00:00:00.000Z',
    },
  );
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('records only a coordinate request and awaits automatic private delivery', async () => {
  const user = userEvent.setup();
  setOwner('starlight');
  render(<ScoutRequestControls entitlementId="starlight" />);

  const controls = screen.getByRole('region', { name: 'Starlight scouting request' });
  expect(controls).toHaveTextContent('Coordination');
  expect(within(controls).getByLabelText('Printed system coordinate')).toHaveAttribute('inputmode', 'numeric');
  expect(controls).not.toHaveTextContent(/chart fact|organiser reveal|system name/i);

  await user.type(within(controls).getByLabelText('Printed system coordinate'), '5143');
  await user.click(within(controls).getByRole('button', { name: 'Record request' }));

  await waitFor(() => expect(sent()).toEqual([{
    sessionId: 's1', entitlementId: 'starlight', targetCoordinate: '5143', requestId: expect.any(String),
  }]));
  expect(await within(controls).findByRole('status')).toHaveTextContent(/request recorded.*automatically/i);
});

it.each([
  [
    'starlight',
    /no more than two jumps from AEGIS's current position on the printed chart/i,
    /second, distinct request in the same cycle requires Starlight to be fuelled in AEGIS's shuttle bay during that cycle/i,
  ],
  [
    'hummingbird',
    /no more than three jumps from Quellon's current position on the printed chart/i,
    /one request per cycle/i,
  ],
] as const)(
  'shows the %s printed-chart range and cycle procedure before submission',
  (entitlementId, rangeGuidance, cycleGuidance) => {
    setOwner(entitlementId);
    render(<ScoutRequestControls entitlementId={entitlementId} />);

    const label = entitlementId === 'starlight' ? 'Starlight' : 'Hummingbird';
    const controls = screen.getByRole('region', { name: `${label} scouting request` });
    const rangeCopy = within(controls).getByText(rangeGuidance);
    expect(rangeCopy).toBeVisible();
    expect(within(controls).getByText(cycleGuidance)).toBeVisible();
    expect(rangeCopy.id).toMatch(/\S/);
    const coordinate = within(controls).getByLabelText('Printed system coordinate');
    expect(coordinate.getAttribute('aria-describedby')?.split(/\s+/)).toContain(rangeCopy.id);
    expect(within(controls).getByRole('button', { name: 'Record request' })).toBeVisible();
    expect(sent()).toEqual([]);
  },
);

it.each(['endeavour', 'comms-officer'] as const)(
  'shows the source-specific range and cadence for %s',
  (entitlementId) => {
    setOwner(entitlementId);
    render(<ScoutRequestControls entitlementId={entitlementId} />);

    const label = entitlementId === 'endeavour' ? 'Endeavour' : 'Comms Officer';
    const controls = screen.getByRole('region', { name: `${label} scouting request` });
    expect(controls).toHaveTextContent('Enter a printed four-digit system coordinate to record a request.');
    expect(controls).toHaveTextContent('One request per cycle.');
    const procedure = within(controls).getByText(entitlementId === 'endeavour'
      ? /any printed system.*unlimited range/i
      : /no more than one jump from AEGIS/i);
    expect(within(controls).getByLabelText('Printed system coordinate')
      .getAttribute('aria-describedby')?.split(/\s+/)).toContain(procedure.id);
  },
);

it('keeps the exact command identity and coordinate when the caller retries', async () => {
  const user = userEvent.setup();
  setOwner('hummingbird');
  answerInOrder(() => {
    throw Object.assign(new Error('The connection closed before confirmation.'), { code: 'functions/unavailable' });
  }, (_callable, payload) => receipt(payload, 'replayed'));
  render(<ScoutRequestControls entitlementId="hummingbird" />);

  const controls = screen.getByRole('region', { name: 'Hummingbird scouting request' });
  await user.type(within(controls).getByLabelText('Printed system coordinate'), '5143');
  await user.click(within(controls).getByRole('button', { name: 'Record request' }));
  expect(await within(controls).findByRole('alert')).toBeVisible();
  const retryButton = within(controls).getByRole('button', { name: 'Retry same request' });
  expect(within(controls).getByLabelText('Printed system coordinate')).toBeDisabled();
  await user.click(retryButton);

  await waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent()[1]).toEqual(sent()[0]);
  expect(await within(controls).findByRole('status')).toHaveTextContent(/request recorded/i);
});

it('records one Scientist scout request when Record request is tapped twice before the server answers', async () => {
  const user = userEvent.setup();
  const pending = deferredRequest();
  answerInOrder(deferredAnswer(pending.promise));
  setOwner('endeavour');
  render(<ScoutRequestControls entitlementId="endeavour" />);

  const controls = screen.getByRole('region', { name: 'Endeavour scouting request' });
  await user.type(within(controls).getByLabelText('Printed system coordinate'), '5143');
  await user.click(within(controls).getByRole('button', { name: 'Record request' }));
  await user.click(within(controls).getByRole('button', { name: /Record(ing)? request/ }));
  expect(sent()).toHaveLength(1);

  await act(async () => { pending.resolve(); await Promise.resolve(); });
  expect(await within(controls).findByRole('status')).toHaveTextContent(/request recorded/i);
  expect(sent()).toHaveLength(1);
});

it.each([
  ['Scientist', 'endeavour', 'Endeavour'],
  ['Wing Commander Starlight', 'starlight', 'Starlight'],
] as const)('restores the unsent %s scout coordinate after a station reselect without replaying an old request', async (
  _owner, entitlementId, craftName,
) => {
  const user = userEvent.setup();
  setOwner(entitlementId);
  answerInOrder(() => { throw new Error('The connection closed before confirmation.'); });
  const firstRequest = render(<ScoutRequestControls entitlementId={entitlementId} />);
  const controls = screen.getByRole('region', { name: `${craftName} scouting request` });
  const coordinate = within(controls).getByLabelText('Printed system coordinate');
  await user.type(coordinate, '5143');
  await user.click(within(controls).getByRole('button', { name: 'Record request' }));
  expect(await within(controls).findByRole('button', { name: 'Retry same request' })).toBeVisible();
  const submittedCommand = sent()[0];

  firstRequest.unmount();
  act(() => {
    useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, activeConsoleRoleId: null });
  });
  setOwner(entitlementId);
  render(<ScoutRequestControls entitlementId={entitlementId} />);

  const restoredControls = screen.getByRole('region', { name: `${craftName} scouting request` });
  expect(within(restoredControls).getByLabelText('Printed system coordinate')).toHaveValue('5143');
  expect(within(restoredControls).getByRole('button', { name: 'Record request' })).toBeEnabled();
  expect(sent()).toHaveLength(1);

  await user.click(within(restoredControls).getByRole('button', { name: 'Record request' }));
  await waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent()[1]).toMatchObject({ targetCoordinate: submittedCommand?.targetCoordinate });
  expect(sent()[1]?.requestId).not.toBe(submittedCommand?.requestId);
});

it('allows correction after a definitive server rejection and starts a new request', async () => {
  const user = userEvent.setup();
  setOwner('starlight');
  answerInOrder(() => {
    throw Object.assign(new Error('Coordinate is not printed.'), { code: 'functions/invalid-argument' });
  });
  render(<ScoutRequestControls entitlementId="starlight" />);

  const controls = screen.getByRole('region', { name: 'Starlight scouting request' });
  const coordinate = within(controls).getByLabelText('Printed system coordinate');
  await user.type(coordinate, '9999');
  await user.click(within(controls).getByRole('button', { name: 'Record request' }));

  expect(await within(controls).findByRole('alert')).toHaveTextContent(/server rejected.*printed coordinate/i);
  expect(coordinate).toBeEnabled();
  expect(within(controls).getByRole('button', { name: 'Record request' })).toBeEnabled();
  const rejectedRequestId = sent()[0]?.requestId;

  await user.clear(coordinate);
  await user.type(coordinate, '5143');
  await user.click(within(controls).getByRole('button', { name: 'Record request' }));

  await waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent()[1]).toEqual(expect.objectContaining({
    targetCoordinate: '5143', requestId: expect.any(String),
  }));
  expect(sent()[1]?.requestId).not.toBe(rejectedRequestId);
  expect(await within(controls).findByRole('status')).toHaveTextContent(/request recorded/i);
});

it.each(['session', 'uid', 'cycle'] as const)(
  'does not reuse a retained retry after the %s authority changes', async (changedAuthority) => {
    const user = userEvent.setup();
    setOwner('hummingbird');
    answerInOrder(() => { throw new Error('The connection closed before confirmation.'); });
    render(<ScoutRequestControls entitlementId="hummingbird" />);

    const controls = screen.getByRole('region', { name: 'Hummingbird scouting request' });
    const coordinate = within(controls).getByLabelText('Printed system coordinate');
    await user.type(coordinate, '5143');
    await user.click(within(controls).getByRole('button', { name: 'Record request' }));
    expect(await within(controls).findByRole('button', { name: 'Retry same request' })).toBeVisible();
    const firstRequestId = sent()[0]?.requestId;

    act(() => {
      const current = useSessionStore.getState();
      if (changedAuthority === 'session') {
        current.setSession({ ...current.session!, id: 's2' });
        current.setMe({ ...current.me!, sessionId: 's2' });
      } else if (changedAuthority === 'uid') {
        current.setMe({ ...current.me!, uid: 'u2' });
      } else {
        const session = current.session!;
        current.setSession({
          ...session,
          currentTurn: 3,
          turnPhase: { ...session.turnPhase!, turn: 3 },
        });
      }
    });

    expect(coordinate).toBeEnabled();
    const newRequestButton = within(controls).getByRole('button', { name: 'Record request' });
    expect(newRequestButton).toBeEnabled();
    await user.click(newRequestButton);

    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]?.requestId).not.toBe(firstRequestId);
  },
);

it.each(['resolve', 'reject'] as const)(
  'ignores a late %s from before the scouting role was lost and reacquired', async (settlement) => {
    const user = userEvent.setup();
    const firstRequest = deferredRequest();
    const secondRequest = deferredRequest();
    answerInOrder(deferredAnswer(firstRequest.promise), deferredAnswer(secondRequest.promise));
    setOwner('hummingbird');
    render(<ScoutRequestControls entitlementId="hummingbird" />);

    const controls = screen.getByRole('region', { name: 'Hummingbird scouting request' });
    const coordinate = within(controls).getByLabelText('Printed system coordinate');
    await user.type(coordinate, '5143');
    await user.click(within(controls).getByRole('button', { name: 'Record request' }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    const oldRequestId = sent()[0]?.requestId;

    await act(async () => {
      const current = useSessionStore.getState();
      current.setMe({
        ...current.me!, assignedRoleId: 'wing-commander', seatId: 'wing-commander',
        activeConsoleRoleId: 'wing-commander',
      });
      await Promise.resolve();
    });
    expect(screen.queryByRole('region', { name: 'Hummingbird scouting request' }))
      .not.toBeInTheDocument();

    await act(async () => {
      setOwner('hummingbird');
      await Promise.resolve();
    });
    const renewedControls = screen.getByRole('region', { name: 'Hummingbird scouting request' });
    expect(renewedControls).toBeVisible();
    await user.click(within(renewedControls).getByRole('button', { name: 'Record request' }));
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]?.requestId).not.toBe(oldRequestId);
    expect(within(renewedControls).getByRole('button', { name: 'Recording request…' })).toBeDisabled();

    await act(async () => {
      if (settlement === 'resolve') firstRequest.resolve();
      else firstRequest.reject(Object.assign(new Error('The connection closed before confirmation.'), {
        code: 'functions/unavailable',
      }));
      await Promise.resolve();
    });

    expect(within(renewedControls).queryByRole('status')).not.toBeInTheDocument();
    expect(within(renewedControls).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(renewedControls).getByRole('button', { name: 'Recording request…' })).toBeDisabled();

    await act(async () => {
      secondRequest.resolve();
      await Promise.resolve();
    });
    expect(await within(renewedControls).findByRole('status')).toHaveTextContent(/request recorded/i);
  },
);

it('shows the form only for the exact replacement assignment and gates Team phase', async () => {
  setOwner('comms-officer');
  const { rerender } = render(<ScoutRequestControls entitlementId="comms-officer" />);
  const controls = screen.getByRole('region', { name: 'Comms Officer scouting request' });

  act(() => {
    useSessionStore.getState().setSession({
      ...useSessionStore.getState().session!,
      turnPhase: {
        ...useSessionStore.getState().session!.turnPhase!,
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      },
    });
  });
  rerender(<ScoutRequestControls entitlementId="comms-officer" />);
  expect(within(controls).getByRole('button', { name: 'Record request' })).toBeDisabled();
  expect(within(controls).getByText(/available during an active coordination/i)).toBeVisible();

  act(() => {
    useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, replacementRoleId: 'doctor' });
  });
  rerender(<ScoutRequestControls entitlementId="comms-officer" />);
  expect(screen.queryByRole('region', { name: 'Comms Officer scouting request' })).not.toBeInTheDocument();
  expect(sent()).toEqual([]);
});

it('shows static client copy instead of the server text when the server refuses a request', async () => {
  const user = userEvent.setup();
  setOwner('starlight');
  answerInOrder(() => {
    throw Object.assign(new Error('scoutRequests/aegis cadence ledger shard 7 rejected u1'), {
      code: 'functions/permission-denied',
    });
  });
  render(<ScoutRequestControls entitlementId="starlight" />);

  const controls = screen.getByRole('region', { name: 'Starlight scouting request' });
  await user.type(within(controls).getByLabelText('Printed system coordinate'), '5143');
  await user.click(within(controls).getByRole('button', { name: 'Record request' }));

  expect(await within(controls).findByRole('alert')).toHaveTextContent(
    'The request was not confirmed. Retry the same request to preserve its identity.',
  );
  expect(sent()).toHaveLength(1);
  expect(controls).not.toHaveTextContent(/shard 7/);
});

// #679 round 4: the server refuses a new scouting request once the Coordination deadline passes,
// though the airspace stays lifted until the cycle advances. The console counts the deadline on
// the session's server-time floor, closes a new request and says why beside it. The exact retry of
// an uncertain request keeps its timing, so the player can still learn what the server recorded.
const SCOUT_CLOSED = 'Coordination window closed // Scouting requests are only available during Coordination Phase. Wait for the next cycle.';
const escaped = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'));

function closeScoutCoordination(): void {
  const session = useSessionStore.getState().session!;
  const now = Date.now();
  // This device still reads 30 s of Coordination; the server last wrote the session 90 s ahead.
  useSessionStore.getState().setSession({
    ...session,
    updatedAt: new Date(now + 90_000).toISOString(),
    turnPhase: { ...session.turnPhase!, teamPhaseEndsAt: new Date(now - 600_000).toISOString(),
      openAirspaceEndsAt: new Date(now + 30_000).toISOString() },
  });
}

it('closes a new scouting request with the Coordination window on the server-time floor and says why (#679)', async () => {
  const user = userEvent.setup();
  setOwner('starlight');
  closeScoutCoordination();
  render(<ScoutRequestControls entitlementId="starlight" />);

  const controls = screen.getByRole('region', { name: 'Starlight scouting request' });
  await user.type(within(controls).getByLabelText('Printed system coordinate'), '5143');
  const record = within(controls).getByRole('button', { name: 'Record request' });
  expect(record).toBeDisabled();
  expect(record).toHaveAccessibleDescription(escaped(SCOUT_CLOSED));
  expect(within(controls).getByText(SCOUT_CLOSED)).toBeVisible();
  expect(controls).not.toHaveTextContent('Coordination phase available.');
  await user.click(record);
  expect(sent()).toEqual([]);
});

it('still sends the exact retry of an uncertain scouting request after the Coordination window closes (#679)', async () => {
  const user = userEvent.setup();
  setOwner('hummingbird');
  answerInOrder(() => {
    throw Object.assign(new Error('The connection closed before confirmation.'), { code: 'functions/unavailable' });
  }, (_callable, payload) => receipt(payload, 'replayed'));
  render(<ScoutRequestControls entitlementId="hummingbird" />);

  const controls = screen.getByRole('region', { name: 'Hummingbird scouting request' });
  await user.type(within(controls).getByLabelText('Printed system coordinate'), '5143');
  await user.click(within(controls).getByRole('button', { name: 'Record request' }));
  expect(await within(controls).findByRole('alert')).toBeVisible();
  act(() => closeScoutCoordination());
  const retry = within(controls).getByRole('button', { name: 'Retry same request' });
  expect(retry).toBeEnabled();
  expect(within(controls).queryByText(SCOUT_CLOSED)).not.toBeInTheDocument();
  await user.click(retry);

  await waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent()[1]).toEqual(sent()[0]);
});

// #660 (0.6.0) refusal display audit: the console cannot see a spent or
// out-of-range scout or a mutinous home ship before it sends. When the server
// refuses for one of those reasons the console says so in its own words, and the
// player can correct the coordinate; the server text never shows.
it.each([
  ['a target out of range or a spent cycle', { commandError: 'conflict', reason: 'scout-target-unavailable' },
    'That system is out of this scout’s range, or its request for this cycle is already used.'],
  ['a mutinous home ship', { commandError: 'conflict', reason: 'ship-in-mutiny' },
    'This ship is in mutiny. It can’t act until the facilitator installs a new captain.'],
] as const)('says why the server refused a request for %s, and allows a new one (#660)', async (_label, details, line) => {
  const user = userEvent.setup();
  setOwner('starlight');
  answerInOrder(() => {
    throw Object.assign(new Error('private server text'), { code: 'functions/failed-precondition', details });
  });
  render(<ScoutRequestControls entitlementId="starlight" />);

  const controls = screen.getByRole('region', { name: 'Starlight scouting request' });
  const coordinate = within(controls).getByLabelText('Printed system coordinate');
  await user.type(coordinate, '5143');
  await user.click(within(controls).getByRole('button', { name: 'Record request' }));

  expect(await within(controls).findByRole('alert')).toHaveTextContent(line);
  expect(controls).not.toHaveTextContent(/not confirmed|private server text/);
  expect(coordinate).toBeEnabled();
  expect(within(controls).getByRole('button', { name: 'Record request' })).toBeEnabled();
});

// #660 round 2 (review N1): a scout shuttle docked with a ship in another part of
// a split fleet records nothing. The console says so in its own words and never
// says anything about that ship, such as a mutiny; nothing was recorded, so the
// player may send a new request once the shuttle docks in their part.
it('says the shuttle is docked with another part of the fleet, not that a ship is in mutiny (#660)', async () => {
  const user = userEvent.setup();
  setOwner('starlight');
  answerInOrder(() => {
    throw Object.assign(new Error('private server text'), {
      code: 'functions/permission-denied',
      details: { commandError: 'unauthorized', reason: 'fleet-part-shuttle-away' },
    });
  });
  render(<ScoutRequestControls entitlementId="starlight" />);

  const controls = screen.getByRole('region', { name: 'Starlight scouting request' });
  const coordinate = within(controls).getByLabelText('Printed system coordinate');
  await user.type(coordinate, '5143');
  await user.click(within(controls).getByRole('button', { name: 'Record request' }));

  expect(await within(controls).findByRole('alert')).toHaveTextContent(
    'Your shuttle is docked with another part of the fleet. It records scouting requests only while docked in your part of the fleet.',
  );
  expect(controls).not.toHaveTextContent(/mutiny|not confirmed|private server text/);
  expect(coordinate).toBeEnabled();
  expect(within(controls).getByRole('button', { name: 'Record request' })).toBeEnabled();
});

// #660 round 2 (review SF2): a server from before 0.6.0 checks the fleet's pause
// before its exact replay, so after a Functions-only rollback a pause refusal
// can answer the retry of a request that was already recorded. The console says
// why, keeps the same request, and sends it unchanged once the pause lifts.
it.each([
  ['a pursuit emergency pause', { commandError: 'invalid-phase', reason: 'pursuit-emergency-window' },
    'Gameplay is paused while the facilitator decides whether to offer an emergency jump.'],
  ['a split fleet ruling pause', { commandError: 'invalid-phase', reason: 'fleet-ruling-pause' },
    'Gameplay is paused for the whole fleet while the facilitator makes a ruling.'],
] as const)('says the fleet is paused for %s and keeps the same request to retry (#660)', async (_label, details, line) => {
  const user = userEvent.setup();
  setOwner('starlight');
  answerInOrder(() => {
    throw Object.assign(new Error('private server text'), { code: 'functions/failed-precondition', details });
  }, (_callable, payload) => receipt(payload, 'replayed'));
  render(<ScoutRequestControls entitlementId="starlight" />);

  const controls = screen.getByRole('region', { name: 'Starlight scouting request' });
  const coordinate = within(controls).getByLabelText('Printed system coordinate');
  await user.type(coordinate, '5143');
  await user.click(within(controls).getByRole('button', { name: 'Record request' }));

  expect(await within(controls).findByRole('alert')).toHaveTextContent(line);
  expect(controls).not.toHaveTextContent(/not confirmed|private server text/);
  expect(coordinate).toBeDisabled();
  expect(coordinate).toHaveValue('5143');
  const retry = within(controls).getByRole('button', { name: 'Retry same request' });
  expect(retry).toBeEnabled();
  await user.click(retry);

  await waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent()[1]).toEqual(sent()[0]);
});

// #660 (0.6.0 census): the console says ahead of time why a new request is closed, beside the
// control, as the other consoles do: while a pursuit emergency holds the fleet (679-A7), and
// while the member scope shows its scout craft docked with another part of a split fleet, as
// ShuttleConsole reads it. The server replays an exact retry before either check, so the retry
// of an uncertain request stays open.
const PAUSE_AWAITING = 'Gameplay is paused while the facilitator decides whether to offer an emergency jump.';
const PAUSE_RULING = 'Gameplay is paused for the whole fleet while the facilitator makes a ruling.';
// #660 round 2 (review N4): the member scope leaves out a shuttle docked with another part and one
// in flight for another part's departure alike, so the line says neither "docked" nor "in flight".
const SCOUT_CRAFT_AWAY = 'Your shuttle is with another part of the fleet. ' +
  'It records scouting requests only while it is with your part of the fleet.';

function holdFleet(fields: Record<string, unknown>): void {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, ...fields } as typeof session);
}
const pursuitPause = { pursuitEmergencyWindow: {
  type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 2, openedAt: '2026-01-01T00:00:00.000Z' } };
/** A split fleet whose reader's part holds AEGIS and Quellon, with the craft the member scope names. */
const splitPart = (craftIds: readonly string[]) => ({
  fleetPartitionRevision: 1,
  memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis', 'quellon'], craftIds },
});

it.each([
  ['a pursuit emergency pause', pursuitPause, PAUSE_AWAITING],
  ['a ruling that holds another part of a split fleet', { ...splitPart(['starlight']), fleetPausedForRulingElsewhere: true }, PAUSE_RULING],
  ['its shuttle with another part of a split fleet', splitPart(['hummingbird']), SCOUT_CRAFT_AWAY],
] as const)('closes a new scouting request during %s and says why beside it (#660)', async (_label, fields, line) => {
  const user = userEvent.setup();
  setOwner('starlight');
  holdFleet(fields);
  render(<ScoutRequestControls entitlementId="starlight" />);

  const controls = screen.getByRole('region', { name: 'Starlight scouting request' });
  await user.type(within(controls).getByLabelText('Printed system coordinate'), '5143');
  const record = within(controls).getByRole('button', { name: 'Record request' });
  expect(record).toBeDisabled();
  expect(record).toHaveAccessibleDescription(escaped(line));
  expect(within(controls).getByText(line)).toBeVisible();
  expect(controls).not.toHaveTextContent('Coordination phase available.');
  await user.click(record);
  expect(sent()).toEqual([]);
});

it('never calls a shuttle the member scope leaves out docked, since it may be in flight for another part (#660)', async () => {
  setOwner('hummingbird');
  holdFleet(splitPart([]));
  render(<ScoutRequestControls entitlementId="hummingbird" />);

  const controls = screen.getByRole('region', { name: 'Hummingbird scouting request' });
  expect(within(controls).getByRole('button', { name: 'Record request' })).toBeDisabled();
  expect(within(controls).getByRole('note')).toHaveTextContent('Your shuttle is with another part of the fleet.');
  expect(controls).not.toHaveTextContent(/docked/i);
});

it('keeps a new scouting request open while the member scope names its shuttle in the reader\'s part (#660)', async () => {
  const user = userEvent.setup();
  setOwner('starlight');
  holdFleet(splitPart(['starlight', 'hummingbird']));
  render(<ScoutRequestControls entitlementId="starlight" />);

  const controls = screen.getByRole('region', { name: 'Starlight scouting request' });
  await user.type(within(controls).getByLabelText('Printed system coordinate'), '5143');
  expect(within(controls).getByRole('button', { name: 'Record request' })).toBeEnabled();
  expect(controls).not.toHaveTextContent(/another part of the fleet|Gameplay is paused/);
});

// #660 round 2 (review N4): the part line needs a split fleet and a scout craft. An unsplit fleet's
// member scope that leaves a craft out (an ended role) and the Comms Officer, who has no craft,
// keep a new request open.
it.each([
  ['a whole fleet whose member scope leaves the shuttle out', 'hummingbird', 'Hummingbird',
    { memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis', 'quellon', 'shepherd'], craftIds: [] } }],
  ['the Comms Officer, who has no craft, on a split fleet', 'comms-officer', 'Comms Officer', splitPart([])],
] as const)('keeps a new scouting request open for %s (#660)', async (_label, entitlementId, label, fields) => {
  const user = userEvent.setup();
  setOwner(entitlementId);
  holdFleet(fields);
  render(<ScoutRequestControls entitlementId={entitlementId} />);

  const controls = screen.getByRole('region', { name: `${label} scouting request` });
  await user.type(within(controls).getByLabelText('Printed system coordinate'), '5143');
  expect(within(controls).getByRole('button', { name: 'Record request' })).toBeEnabled();
  expect(controls).not.toHaveTextContent(/another part of the fleet/);
});

it.each([
  ['a pursuit emergency pause', pursuitPause, PAUSE_AWAITING],
  ['its shuttle with another part of a split fleet', splitPart([]), SCOUT_CRAFT_AWAY],
] as const)('still sends the exact retry of an uncertain scouting request during %s (#660)', async (_label, fields, line) => {
  const user = userEvent.setup();
  setOwner('hummingbird');
  answerInOrder(() => {
    throw Object.assign(new Error('The connection closed before confirmation.'), { code: 'functions/unavailable' });
  }, (_callable, payload) => receipt(payload, 'replayed'));
  render(<ScoutRequestControls entitlementId="hummingbird" />);

  const controls = screen.getByRole('region', { name: 'Hummingbird scouting request' });
  await user.type(within(controls).getByLabelText('Printed system coordinate'), '5143');
  await user.click(within(controls).getByRole('button', { name: 'Record request' }));
  expect(await within(controls).findByRole('alert')).toBeVisible();
  act(() => holdFleet(fields));
  const retry = within(controls).getByRole('button', { name: 'Retry same request' });
  expect(retry).toBeEnabled();
  expect(within(controls).queryByText(line)).not.toBeInTheDocument();
  await user.click(retry);

  await waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent()[1]).toEqual(sent()[0]);
});
