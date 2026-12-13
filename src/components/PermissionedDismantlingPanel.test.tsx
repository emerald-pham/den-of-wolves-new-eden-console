import { act, render as renderView, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import { useSessionStore } from '@/store/useSessionStore';
import { heldCoordinationPhase } from '@/test/heldCoordinationPhase';
import { FLEET_PAUSE_AWAITING, pursuitEmergencyPause } from '@/test/pursuitEmergencyPause';
import type { GameSession, TurnPhase } from '@/types/game';

const mocks = vi.hoisted(() => ({
  subscribe: vi.fn(),
}));

// Every dismantling action spec stays real and is sent through the in-memory command transport.
vi.mock('@/lib/permissionedDismantlingService', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  subscribePermissionedDismantlingInbox: mocks.subscribe,
}));

import PermissionedDismantlingPanel from './PermissionedDismantlingPanel';

let transport: InMemoryCommandTransport;
let commands: CommandClient;

function Commands({ children }: Readonly<{ children: ReactNode }>) {
  return <CommandClientContext.Provider value={commands}>{children}</CommandClientContext.Provider>;
}

/** Every panel sends through the test's command client. */
function render(ui: ReactElement) {
  return renderView(ui, { wrapper: Commands });
}

/** Payloads of one dismantling callable that reached the in-memory server. */
function sent(callable: string) {
  return transport.calls.filter((call) => call.callable === callable).map((call) => call.payload);
}

/** The in-memory server's reply to each dismantling decision for a request. */
function dismantlingReply(callable: string, payload: Readonly<Record<string, unknown>>) {
  switch (callable) {
    case 'proposePermissionedDismantling':
      return { status: 'proposed', sessionId: payload.sessionId, proposalId: payload.proposalId, craftId: payload.craftId,
        targetShipId: payload.targetShipId, targetConsoleId: payload.targetConsoleId, targetRevision: 9,
        controlRevision: payload.expectedControlRevision, materialGain: 3 };
    case 'consentToPermissionedDismantling':
      return { status: 'consented', consentStatus: 'granted', sessionId: payload.sessionId, proposalId: payload.proposalId,
        consentId: payload.consentId, targetRevision: payload.expectedTargetRevision };
    case 'declinePermissionedDismantling':
      return { status: 'declined', sessionId: payload.sessionId, proposalId: payload.proposalId };
    default:
      return applied(payload, pendingInbox, { materialGain: 3, materialsAfter: 8 });
  }
}

/** The current craft holder, docked at the target ship in a live session. */
function installHolder(uid: string, craftId: string, shipId: string, assignedRoleId: string): void {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', createdAt: '', updatedAt: '',
  }, {
    uid, sessionId: 's1', displayName: 'Holder', role: 'player', seatId: null,
    assignedRoleId, activeConsoleRoleId: assignedRoleId, joinedAt: '',
  });
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    shuttleControl: { [craftId]: { shuttleId: craftId, ownerRoleId: assignedRoleId, ownerUid: uid, holderUid: uid, revision: 4 } },
    shuttleDockings: [{ shuttleId: craftId, shipId, dockedAt: 'SESSION START' }],
  } as unknown as GameSession);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

/** The applied wire reply the apply callable returns for a request. */
const applied = (payload: Readonly<Record<string, unknown>>, inbox: Readonly<{
  targetShipId: string; targetConsoleId: string; targetRevision: number;
}>, reward: Readonly<Record<string, number>>) => ({
  status: 'applied', sessionId: payload.sessionId, requestId: payload.requestId, proposalId: payload.proposalId,
  consentId: payload.consentId, targetShipId: inbox.targetShipId, targetConsoleId: inbox.targetConsoleId,
  targetRevision: inbox.targetRevision + 1, ...reward,
});

const pendingInbox = {
  type: 'permissioned-dismantling-inbox' as const,
  sessionId: 's1', targetShipId: 'dione', proposalId: 'proposal-1', proposerUid: 'engineer',
  craftId: 'philia' as const, targetConsoleId: 'reactor', targetRevision: 9, materialGain: 3 as const,
  status: 'pending' as const, consentId: null, materialsAfter: null,
  updatedAt: new Date('2026-09-30T17:00:00.000Z'),
};

beforeEach(() => {
  transport = createInMemoryCommandTransport(dismantlingReply);
  commands = createCommandClient(transport);
  installHolder('engineer', 'philia', 'dione', 'dione-engineer');
  mocks.subscribe.mockReset().mockImplementation((_sessionId, _shipId, handlers) => {
    handlers.onInbox(pendingInbox);
    return vi.fn();
  });
  vi.stubGlobal('crypto', { randomUUID: vi.fn(() => 'stable-request-id') });
  sessionStorage.clear();
});

it('lets the current docked craft holder choose an undamaged target system and retry with one stable proposal id', async () => {
  const user = userEvent.setup();
  mocks.subscribe.mockImplementation((_sessionId, _shipId, handlers) => {
    handlers.onInbox({ ...pendingInbox, proposalId: 'stable-request-id' });
    return vi.fn();
  });
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="engineer" craftId="philia"
    targetShipId="dione" targetSystems={[{ id: 'reactor', name: 'Reactor' }, { id: 'storage', name: 'Storage' }]}
    damagedSystemIds={['storage']} connection="live" canAct />);

  const panel = screen.getByRole('region', { name: /permissioned dismantling proposal/i });
  expect(within(panel).getByRole('option', { name: 'Storage // already damaged' })).toBeDisabled();
  await user.selectOptions(within(panel).getByLabelText('Undamaged target console'), 'reactor');
  await user.click(within(panel).getByRole('button', { name: /request target-player permission/i }));

  // The proposal id is the idempotency key; the callable takes no request id.
  await waitFor(() => expect(sent('proposePermissionedDismantling')).toEqual([{
    sessionId: 's1', proposalId: 'stable-request-id', craftId: 'philia', targetShipId: 'dione', targetConsoleId: 'reactor',
    expectedControlRevision: 4,
  }]));
  expect(await within(panel).findByText(/awaiting the dione player/i)).toBeInTheDocument();
  expect(mocks.subscribe).toHaveBeenCalledWith('s1', 'dione', expect.any(Object));
});

it('shows the exact request to the target player, permits consent, then allows the proposer to apply it', async () => {
  const user = userEvent.setup();
  let handlers: { onInbox: (value: unknown) => void } | undefined;
  mocks.subscribe.mockImplementation((_sessionId, _shipId, value) => {
    handlers = value;
    return vi.fn();
  });
  const targetView = render(<PermissionedDismantlingPanel mode="target" sessionId="s1" targetShipId="dione" />);
  await waitFor(() => expect(mocks.subscribe).toHaveBeenCalled());
  await act(async () => handlers?.onInbox(pendingInbox));
  expect(screen.getByText(/philia.*reactor.*3 materials/i)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /grant permission/i }));
  await waitFor(() => expect(sent('consentToPermissionedDismantling')).toEqual([{
    sessionId: 's1', proposalId: 'proposal-1', consentId: 'stable-request-id', expectedTargetRevision: 9,
  }]));

  targetView.unmount();
  sessionStorage.setItem('permissioned-dismantling:v1:s1:engineer:philia', JSON.stringify({
    proposalId: 'proposal-1', craftId: 'philia', targetShipId: 'dione', targetConsoleId: 'reactor',
  }));
  mocks.subscribe.mockImplementation((_sessionId, _shipId, value) => {
    value.onInbox({ ...pendingInbox, status: 'consented', consentId: 'stable-request-id' });
    return vi.fn();
  });
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="engineer" craftId="philia"
    targetShipId="dione" targetSystems={[{ id: 'reactor', name: 'Reactor' }]}
    damagedSystemIds={[]} connection="live" canAct />);
  await user.click(await screen.findByRole('button', { name: /apply consented dismantling/i }));
  await waitFor(() => expect(sent('applyPermissionedDismantling')).toEqual([{
    sessionId: 's1', requestId: 'stable-request-id', proposalId: 'proposal-1', consentId: 'stable-request-id',
    expectedTargetRevision: 9,
  }]));
});

it('keeps controls unavailable when the live facilitator link or current authority is missing', () => {
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="engineer" craftId="philia"
    targetShipId="dione" targetSystems={[{ id: 'reactor', name: 'Reactor' }]}
    damagedSystemIds={[]} connection="offline" canAct={false} />);
  expect(screen.getByRole('button', { name: /request target-player permission/i })).toBeDisabled();
  expect(screen.getByText(/offline.*reconnect/i)).toBeInTheDocument();
});

it('does not claim that no request is pending while the target inbox is offline', () => {
  render(<PermissionedDismantlingPanel mode="target" sessionId="s1" targetShipId="dione"
    connection="offline" canAct={false} />);
  expect(screen.getByText(/offline.*reconnect/i)).toBeInTheDocument();
  expect(screen.queryByText(/no permissioned dismantling request is pending/i)).not.toBeInTheDocument();
});

it('does not allow a revoked approval to be reused for the old request', () => {
  mocks.subscribe.mockImplementation((_sessionId, _shipId, handlers) => {
    handlers.onInbox({ ...pendingInbox, status: 'revoked', consentId: 'old-consent' });
    return vi.fn();
  });
  render(<PermissionedDismantlingPanel mode="target" sessionId="s1" targetShipId="dione" />);
  expect(screen.queryByRole('button', { name: /grant permission/i })).not.toBeInTheDocument();
  expect(screen.getByText(/previous consent was revoked.*new request/i)).toBeInTheDocument();
});

it('lets the target player decline a pending request and closes the old request', async () => {
  const user = userEvent.setup();
  let handlers: { onInbox: (value: unknown) => void } | undefined;
  mocks.subscribe.mockImplementation((_sessionId, _shipId, value) => {
    handlers = value;
    return vi.fn();
  });
  render(<PermissionedDismantlingPanel mode="target" sessionId="s1" targetShipId="dione" />);
  await waitFor(() => expect(mocks.subscribe).toHaveBeenCalled());
  await act(async () => handlers?.onInbox(pendingInbox));

  await user.click(screen.getByRole('button', { name: /decline request/i }));
  await waitFor(() => expect(sent('declinePermissionedDismantling')).toEqual([{ sessionId: 's1', proposalId: 'proposal-1' }]));

  await act(async () => handlers?.onInbox({ ...pendingInbox, status: 'declined' }));
  expect(screen.queryByRole('button', { name: /grant permission/i })).not.toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent(/request declined.*new request/i);
});

it('explains that permission hands execution back to the craft holder', async () => {
  render(<PermissionedDismantlingPanel mode="target" sessionId="s1" targetShipId="dione" />);
  expect(await screen.findByRole('button', { name: 'Grant permission' })).toHaveAccessibleDescription(
    /does not damage.*craft holder acts next.*3 materials/i,
  );
  expect(screen.getByRole('button', { name: 'Decline request' })).toHaveAccessibleDescription(
    /ends this request.*new proposal/i,
  );
  expect(transport.calls).toEqual([]);
});

it('describes the proposal handoff before the craft holder sends it', () => {
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="engineer" craftId="philia"
    targetShipId="dione" targetSystems={[{ id: 'reactor', name: 'Reactor' }]}
    damagedSystemIds={[]} connection="live" canAct />);
  expect(screen.getByRole('button', { name: 'Request target-player permission' })).toHaveAccessibleDescription(
    /target-ship player acts next.*does not damage/i,
  );
  expect(transport.calls).toEqual([]);
});

const macawInbox = {
  type: 'permissioned-dismantling-inbox' as const,
  sessionId: 's1', targetShipId: 'capybara', proposalId: 'macaw-proposal', proposerUid: 'captain',
  craftId: 'macaw' as const, targetConsoleId: 'advanced-hydroponics', targetRevision: 2, scrapGain: 1 as const,
  status: 'pending' as const, consentId: null, scrapAfter: null,
  updatedAt: new Date('2026-09-30T17:00:00.000Z'),
};

/** Macaw dismantles only in a live Coordination window, as its repairs do (#679 round 9). */
function setMacawCycle(turnPhase: TurnPhase): void {
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, currentTurn: turnPhase.turn, turnPhase,
  } as GameSession);
}

const liveCoordination: TurnPhase = {
  turn: 3, teamPhaseEndsAt: '2099-09-30T16:45:00.000Z', openAirspaceEndsAt: '2099-09-30T17:15:00.000Z',
  airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
};

it('offers Macaw dismantling for one Capybara Scrap and shows the committed Scrap balance', async () => {
  const user = userEvent.setup();
  sessionStorage.setItem('permissioned-dismantling:v1:s1:captain:macaw', JSON.stringify({
    proposalId: 'macaw-proposal', craftId: 'macaw', targetShipId: 'capybara', targetConsoleId: 'advanced-hydroponics',
  }));
  let handlers: { onInbox: (value: unknown) => void } | undefined;
  mocks.subscribe.mockImplementation((_sessionId, _shipId, value) => {
    handlers = value;
    value.onInbox({ ...macawInbox, status: 'consented', consentId: 'consent-macaw' });
    return vi.fn();
  });
  installHolder('captain', 'macaw', 'capybara', 'capybara-captain');
  setMacawCycle(liveCoordination);
  transport.handle((_callable, payload) => applied(payload, macawInbox, { scrapGain: 1, scrapAfter: 4 }));
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="captain" craftId="macaw"
    targetShipId="capybara" targetSystems={[{ id: 'advanced-hydroponics', name: 'Advanced Hydroponics' }]}
    damagedSystemIds={[]} connection="live" canAct />);

  const panel = screen.getByRole('region', { name: /permissioned dismantling proposal/i });
  expect(within(panel).getByText(/instead of repairing.*1 scrap.*capybara/i)).toBeInTheDocument();
  expect(within(panel).getByText(/another player on that ship.*not you/i)).toBeInTheDocument();
  expect(within(panel).queryByText(/3 materials/i)).not.toBeInTheDocument();

  await user.click(await within(panel).findByRole('button', { name: /apply consented dismantling/i }));
  expect(await within(panel).findByText('Applied // Advanced Hydroponics damaged // 1 Scrap // Capybara now has 4.')).toBeInTheDocument();

  await act(async () => handlers?.onInbox({ ...macawInbox, status: 'applied', consentId: 'consent-macaw', scrapAfter: 4 }));
  expect(within(panel).getByText('Applied // Advanced Hydroponics damaged // 1 Scrap // Capybara balance 4.')).toBeInTheDocument();
});

it('asks a different Capybara player to decide a host request and never lets the Macaw holder approve it', async () => {
  mocks.subscribe.mockImplementation((_sessionId, _shipId, handlers) => {
    handlers.onInbox(macawInbox);
    return vi.fn();
  });
  const holderView = render(<PermissionedDismantlingPanel mode="target" sessionId="s1" targetShipId="capybara"
    currentPlayerUid="captain" />);
  expect(screen.getByText('S.A.N.S. Macaw // Advanced Hydroponics // +1 Scrap to the Capybara // target revision 2')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /grant permission/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /decline request/i })).not.toBeInTheDocument();
  expect(screen.getByText(/you sent this request.*another capybara player/i)).toBeInTheDocument();

  holderView.unmount();
  render(<PermissionedDismantlingPanel mode="target" sessionId="s1" targetShipId="capybara"
    currentPlayerUid="recycler" />);
  expect(screen.getByRole('button', { name: 'Grant permission' })).toHaveAccessibleDescription(
    /does not damage.*macaw holder acts next.*1 scrap to the capybara/i,
  );
});

it('shows normalised copy instead of the server text when applying the consented request is rejected', async () => {
  const user = userEvent.setup();
  sessionStorage.setItem('permissioned-dismantling:v1:s1:engineer:philia', JSON.stringify({
    proposalId: 'proposal-1', craftId: 'philia', targetShipId: 'dione', targetConsoleId: 'reactor',
  }));
  mocks.subscribe.mockImplementation((_sessionId, _shipId, value) => {
    value.onInbox({ ...pendingInbox, status: 'consented', consentId: 'consent-1' });
    return vi.fn();
  });
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: target revision 9 != 10'), { code: 'functions/permission-denied' });
  });
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="engineer" craftId="philia"
    targetShipId="dione" targetSystems={[{ id: 'reactor', name: 'Reactor' }]}
    damagedSystemIds={[]} connection="live" canAct />);
  const panel = screen.getByRole('region', { name: /permissioned dismantling proposal/i });
  await user.click(await within(panel).findByRole('button', { name: /apply consented dismantling/i }));

  expect(await within(panel).findByText('This command is not available to the current station.')).toBeInTheDocument();
  expect(within(panel).queryByText(/raw server detail/)).not.toBeInTheDocument();
});

it('shows normalised copy instead of the server text when the target player’s consent is rejected', async () => {
  const user = userEvent.setup();
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: consent revision 9 != 10'), { code: 'functions/failed-precondition' });
  });
  render(<PermissionedDismantlingPanel mode="target" sessionId="s1" targetShipId="dione" />);
  await user.click(await screen.findByRole('button', { name: /grant permission/i }));

  expect(await screen.findByText('The command could not be completed. Refresh the live state and try again.'))
    .toBeInTheDocument();
  expect(screen.queryByText(/raw server detail/)).not.toBeInTheDocument();
});

it('shows the client guard copy, not outage copy, when the craft is no longer docked at the target ship (C4)', async () => {
  const user = userEvent.setup();
  installHolder('engineer', 'philia', 'aegis', 'dione-engineer');
  sessionStorage.setItem('permissioned-dismantling:v1:s1:engineer:philia', JSON.stringify({
    proposalId: 'proposal-1', craftId: 'philia', targetShipId: 'dione', targetConsoleId: 'reactor',
  }));
  mocks.subscribe.mockImplementation((_sessionId, _shipId, value) => {
    value.onInbox({ ...pendingInbox, status: 'consented', consentId: 'consent-1' });
    return vi.fn();
  });
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="engineer" craftId="philia"
    targetShipId="dione" targetSystems={[{ id: 'reactor', name: 'Reactor' }]}
    damagedSystemIds={[]} connection="live" canAct />);
  const panel = screen.getByRole('region', { name: /permissioned dismantling proposal/i });
  await user.click(await within(panel).findByRole('button', { name: /apply consented dismantling/i }));

  expect(await within(panel).findByText('The engineering craft must be docked at the exact target ship.')).toBeInTheDocument();
  expect(transport.calls).toEqual([]);
});

// #645 round 3: the proposer reads the target ship and console by their printed names, never their ids.
it('names the target ship and console by their printed names while the request waits', async () => {
  const user = userEvent.setup();
  mocks.subscribe.mockImplementation((_sessionId, _shipId, handlers) => {
    handlers.onInbox({ ...pendingInbox, proposalId: 'stable-request-id' });
    return vi.fn();
  });
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="engineer" craftId="philia"
    targetShipId="dione" targetSystems={[{ id: 'reactor', name: 'Reactor' }, { id: 'storage', name: 'Storage' }]}
    damagedSystemIds={['storage']} connection="live" canAct />);
  const panel = screen.getByRole('region', { name: /permissioned dismantling proposal/i });
  await user.selectOptions(within(panel).getByLabelText('Undamaged target console'), 'reactor');
  await user.click(within(panel).getByRole('button', { name: /request target-player permission/i }));
  expect(await within(panel).findByText('Awaiting the Dione player’s approval for Reactor // target revision 9.')).toBeVisible();
  expect(within(panel).getByText(/^Request sent at target revision 9; waiting for the Dione player\.$/)).toBeVisible();
});

// #645 (0.5.99): the target player reads the requesting craft and the console by their printed names.
it('names the craft and console to the target player, pending and applied, never by their ids', async () => {
  let handlers: { onInbox: (value: unknown) => void } | undefined;
  mocks.subscribe.mockImplementation((_sessionId, _shipId, value) => {
    handlers = value;
    value.onInbox(macawInbox);
    return vi.fn();
  });
  render(<PermissionedDismantlingPanel mode="target" sessionId="s1" targetShipId="capybara" currentPlayerUid="recycler" />);
  const panel = screen.getByRole('region', { name: 'Permissioned dismantling request' });
  expect(within(panel).getByText('S.A.N.S. Macaw // Advanced Hydroponics // +1 Scrap to the Capybara // target revision 2'))
    .toBeVisible();

  await act(async () => handlers?.onInbox({ ...macawInbox, status: 'applied', consentId: 'consent-macaw', scrapAfter: 4 }));
  expect(within(panel).getByText('Applied // Advanced Hydroponics damaged // 1 Scrap added to the Capybara (balance 4).'))
    .toBeVisible();
  expect(panel.textContent).not.toMatch(/advanced-hydroponics|macaw \/\//);
});

// #645 (0.5.99): the proposer's applied lines name the damaged console as the request did.
it('names the damaged console in the proposer applied lines, never by its id', async () => {
  const user = userEvent.setup();
  sessionStorage.setItem('permissioned-dismantling:v1:s1:engineer:philia', JSON.stringify({
    proposalId: 'proposal-1', craftId: 'philia', targetShipId: 'dione', targetConsoleId: 'reactor',
  }));
  let handlers: { onInbox: (value: unknown) => void } | undefined;
  mocks.subscribe.mockImplementation((_sessionId, _shipId, value) => {
    handlers = value;
    value.onInbox({ ...pendingInbox, status: 'consented', consentId: 'consent-1' });
    return vi.fn();
  });
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="engineer" craftId="philia"
    targetShipId="dione" targetSystems={[{ id: 'reactor', name: 'Reactor' }]}
    damagedSystemIds={[]} connection="live" canAct />);
  const panel = screen.getByRole('region', { name: /permissioned dismantling proposal/i });
  await user.click(await within(panel).findByRole('button', { name: /apply consented dismantling/i }));
  expect(await within(panel).findByText('Applied // Reactor damaged // 3 materials // target now has 8.')).toBeVisible();

  await act(async () => handlers?.onInbox({ ...pendingInbox, status: 'applied', consentId: 'consent-1', materialsAfter: 8 }));
  expect(within(panel).getByText('Applied // Reactor damaged // 3 materials // target balance 8.')).toBeVisible();
  expect(panel.textContent).not.toMatch(/reactor damaged/);
});

// #679 round 9: the server applies Macaw dismantling only in a live Coordination window, which a
// hold with time left keeps open past the original deadline. The apply control mirrors it and says
// why beside itself once the window is closed.
const MACAW_WINDOW_CLOSED =
  'Coordination window closed // Macaw dismantling is only available during Coordination Phase. Wait for the next cycle.';

function renderConsentedMacaw(turnPhase: TurnPhase) {
  sessionStorage.setItem('permissioned-dismantling:v1:s1:captain:macaw', JSON.stringify({
    proposalId: 'macaw-proposal', craftId: 'macaw', targetShipId: 'capybara', targetConsoleId: 'advanced-hydroponics',
  }));
  mocks.subscribe.mockImplementation((_sessionId, _shipId, value) => {
    value.onInbox({ ...macawInbox, status: 'consented', consentId: 'consent-macaw' });
    return vi.fn();
  });
  installHolder('captain', 'macaw', 'capybara', 'capybara-captain');
  setMacawCycle(turnPhase);
  transport.handle((_callable, payload) => applied(payload, macawInbox, { scrapGain: 1, scrapAfter: 4 }));
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="captain" craftId="macaw"
    targetShipId="capybara" targetSystems={[{ id: 'advanced-hydroponics', name: 'Advanced Hydroponics' }]}
    damagedSystemIds={[]} connection="live" canAct />);
  return screen.getByRole('region', { name: /permissioned dismantling proposal/i });
}

it('applies Macaw dismantling while a hold keeps Coordination time left past the original deadline (#679)', async () => {
  const user = userEvent.setup();
  const panel = renderConsentedMacaw(heldCoordinationPhase(3, 300_000));

  const apply = await within(panel).findByRole('button', { name: /apply consented dismantling/i });
  expect(apply).toBeEnabled();
  expect(within(panel).queryByText(MACAW_WINDOW_CLOSED)).not.toBeInTheDocument();
  await user.click(apply);
  expect(await within(panel).findByText('Applied // Advanced Hydroponics damaged // 1 Scrap // Capybara now has 4.'))
    .toBeInTheDocument();
});

it.each([
  ['the held window has no time left', heldCoordinationPhase(3, 0)],
  ['the deadline has passed', { ...liveCoordination, openAirspaceEndsAt: '2000-01-01T00:00:00.000Z' }],
  ['the phase clock cannot be read', { ...liveCoordination, openAirspaceEndsAt: 'not-a-timestamp' }],
  ['a Wolf attack keeps the airspace restricted past the Coordination deadline', {
    ...liveCoordination, openAirspaceEndsAt: '2000-01-01T00:00:00.000Z',
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  }],
] as const)('closes the Macaw apply control with its reason once %s (#679)', async (_label, turnPhase) => {
  const user = userEvent.setup();
  const panel = renderConsentedMacaw(turnPhase as TurnPhase);

  const apply = await within(panel).findByRole('button', { name: /apply consented dismantling/i });
  expect(apply).toBeDisabled();
  expect(within(panel).getByText(MACAW_WINDOW_CLOSED)).toBeVisible();
  expect(apply).toHaveAccessibleDescription(MACAW_WINDOW_CLOSED);
  await user.click(apply);
  expect(sent('applyPermissionedDismantling')).toEqual([]);
});

// #679 R89-S1: before Coordination opens in this cycle the consent still holds, as it carries the
// cycle, so the note says when the apply opens rather than telling the player to wait a cycle.
const MACAW_WINDOW_AHEAD = 'Macaw dismantling opens during Coordination Phase.';

it.each([
  ['the fleet is in Team Phase', {
    ...liveCoordination, teamPhaseEndsAt: '2099-09-30T16:45:00.000Z',
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  }],
  ['a Wolf attack keeps Coordination airspace restricted', {
    ...liveCoordination, teamPhaseEndsAt: '2000-01-01T00:00:00.000Z',
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  }],
] as const)('says the Macaw apply opens during Coordination Phase while %s (#679)', async (_label, turnPhase) => {
  const user = userEvent.setup();
  const panel = renderConsentedMacaw(turnPhase as TurnPhase);

  const apply = await within(panel).findByRole('button', { name: /apply consented dismantling/i });
  expect(apply).toBeDisabled();
  expect(within(panel).getByText(MACAW_WINDOW_AHEAD)).toBeVisible();
  expect(apply).toHaveAccessibleDescription(MACAW_WINDOW_AHEAD);
  expect(within(panel).queryByText(/Wait for the next cycle/)).not.toBeInTheDocument();
  await user.click(apply);
  expect(sent('applyPermissionedDismantling')).toEqual([]);
});

it('leaves an engineering dismantling apply untimed, as the server does (#679)', async () => {
  sessionStorage.setItem('permissioned-dismantling:v1:s1:engineer:philia', JSON.stringify({
    proposalId: 'proposal-1', craftId: 'philia', targetShipId: 'dione', targetConsoleId: 'reactor',
  }));
  mocks.subscribe.mockImplementation((_sessionId, _shipId, value) => {
    value.onInbox({ ...pendingInbox, status: 'consented', consentId: 'consent-1' });
    return vi.fn();
  });
  setMacawCycle(heldCoordinationPhase(3, 0));
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="engineer" craftId="philia"
    targetShipId="dione" targetSystems={[{ id: 'reactor', name: 'Reactor' }]}
    damagedSystemIds={[]} connection="live" canAct />);
  const panel = screen.getByRole('region', { name: /permissioned dismantling proposal/i });

  expect(await within(panel).findByRole('button', { name: /apply consented dismantling/i })).toBeEnabled();
  expect(within(panel).queryByText(/Coordination window closed/)).not.toBeInTheDocument();
});

it('closes the Macaw apply control with its reason when the deadline passes while it is shown (#679)', () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  try {
    vi.setSystemTime(Date.parse(liveCoordination.openAirspaceEndsAt) - 1_000);
    const panel = renderConsentedMacaw(liveCoordination);
    const apply = within(panel).getByRole('button', { name: /apply consented dismantling/i });
    expect(apply).toBeEnabled();

    act(() => { vi.advanceTimersByTime(1_000); });
    expect(apply).toBeDisabled();
    expect(within(panel).getByText(MACAW_WINDOW_CLOSED)).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

it('closes the Macaw apply control with its reason when the phase belongs to another cycle (#679)', async () => {
  const panel = renderConsentedMacaw(liveCoordination);
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, currentTurn: 4,
  } as GameSession));

  const apply = await within(panel).findByRole('button', { name: /apply consented dismantling/i });
  expect(apply).toBeDisabled();
  expect(within(panel).getByText(MACAW_WINDOW_CLOSED)).toBeVisible();
});

it('keeps the closed Macaw apply note when a restricted phase belongs to another cycle (#679)', async () => {
  const panel = renderConsentedMacaw({
    ...liveCoordination, airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  });
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, currentTurn: 4,
  } as GameSession));

  const apply = await within(panel).findByRole('button', { name: /apply consented dismantling/i });
  expect(apply).toBeDisabled();
  expect(within(panel).getByText(MACAW_WINDOW_CLOSED)).toBeVisible();
  expect(within(panel).queryByText(MACAW_WINDOW_AHEAD)).not.toBeInTheDocument();
});

// #679 round 10: while a pursuit emergency holds the fleet the server refuses a Macaw request, its
// consent and its apply, so each control closes with the server's line beside it. Engineering
// dismantling has no such check and stays open.
function pauseFleetForPursuitEmergency(): void {
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, ...pursuitEmergencyPause(),
  } as GameSession));
}

it('closes the Macaw apply control with the fleet pause reason while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  const panel = renderConsentedMacaw(liveCoordination);
  pauseFleetForPursuitEmergency();

  const apply = await within(panel).findByRole('button', { name: /apply consented dismantling/i });
  expect(apply).toBeDisabled();
  expect(apply).toHaveAccessibleDescription(FLEET_PAUSE_AWAITING);
  expect(within(panel).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  await user.click(apply);
  expect(sent('applyPermissionedDismantling')).toEqual([]);
});

it('closes a new Macaw request with the fleet pause reason while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  mocks.subscribe.mockImplementation(() => vi.fn());
  installHolder('captain', 'macaw', 'capybara', 'capybara-captain');
  setMacawCycle(liveCoordination);
  pauseFleetForPursuitEmergency();
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="captain" craftId="macaw"
    targetShipId="capybara" targetSystems={[{ id: 'advanced-hydroponics', name: 'Advanced Hydroponics' }]}
    damagedSystemIds={[]} connection="live" canAct />);
  const panel = screen.getByRole('region', { name: /permissioned dismantling proposal/i });

  expect(within(panel).getByRole('combobox')).toBeDisabled();
  const request = within(panel).getByRole('button', { name: 'Request target-player permission' });
  expect(request).toBeDisabled();
  expect(request).toHaveAccessibleDescription(expect.stringContaining(FLEET_PAUSE_AWAITING));
  expect(within(panel).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  await user.click(request);
  expect(sent('proposePermissionedDismantling')).toEqual([]);
});

it('closes consent to a Macaw request with the fleet pause reason while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  mocks.subscribe.mockImplementation((_sessionId, _shipId, handlers) => {
    handlers.onInbox(macawInbox);
    return vi.fn();
  });
  pauseFleetForPursuitEmergency();
  render(<PermissionedDismantlingPanel mode="target" sessionId="s1" targetShipId="capybara"
    currentPlayerUid="recycler" />);

  const grant = screen.getByRole('button', { name: 'Grant permission' });
  expect(grant).toBeDisabled();
  expect(grant).toHaveAccessibleDescription(expect.stringContaining(FLEET_PAUSE_AWAITING));
  expect(screen.getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  await user.click(grant);
  expect(sent('consentToPermissionedDismantling')).toEqual([]);
  expect(screen.getByRole('button', { name: 'Decline request' })).toBeEnabled();
});

// #679 round 11: the server now pauses engineering dismantling for a pursuit emergency too (it had
// no pause check in round 10, when this row said it stayed open), so consent closes with the
// server's line and declining stays open, as for the Macaw.
it('closes consent to an engineering request with the fleet pause reason while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  pauseFleetForPursuitEmergency();
  render(<PermissionedDismantlingPanel mode="target" sessionId="s1" targetShipId="dione" currentPlayerUid="target" />);

  const grant = screen.getByRole('button', { name: 'Grant permission' });
  expect(grant).toBeDisabled();
  expect(grant).toHaveAccessibleDescription(expect.stringContaining(FLEET_PAUSE_AWAITING));
  expect(screen.getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  await user.click(grant);
  expect(sent('consentToPermissionedDismantling')).toEqual([]);
  expect(screen.getByRole('button', { name: 'Decline request' })).toBeEnabled();
});

it('closes a new engineering request with the fleet pause reason while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  pauseFleetForPursuitEmergency();
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="engineer" craftId="philia"
    targetShipId="dione" targetSystems={[{ id: 'reactor', name: 'Reactor' }]}
    damagedSystemIds={[]} connection="live" canAct />);
  const panel = screen.getByRole('region', { name: /permissioned dismantling proposal/i });

  expect(within(panel).getByRole('combobox')).toBeDisabled();
  const request = within(panel).getByRole('button', { name: 'Request target-player permission' });
  expect(request).toBeDisabled();
  expect(request).toHaveAccessibleDescription(expect.stringContaining(FLEET_PAUSE_AWAITING));
  expect(within(panel).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  await user.click(request);
  expect(sent('proposePermissionedDismantling')).toEqual([]);
});

it('closes an engineering apply with the fleet pause reason while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  sessionStorage.setItem('permissioned-dismantling:v1:s1:engineer:philia', JSON.stringify({
    proposalId: 'proposal-1', craftId: 'philia', targetShipId: 'dione', targetConsoleId: 'reactor',
  }));
  mocks.subscribe.mockImplementation((_sessionId, _shipId, value) => {
    value.onInbox({ ...pendingInbox, status: 'consented', consentId: 'consent-1' });
    return vi.fn();
  });
  pauseFleetForPursuitEmergency();
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="engineer" craftId="philia"
    targetShipId="dione" targetSystems={[{ id: 'reactor', name: 'Reactor' }]}
    damagedSystemIds={[]} connection="live" canAct />);
  const panel = screen.getByRole('region', { name: /permissioned dismantling proposal/i });

  const apply = await within(panel).findByRole('button', { name: /apply consented dismantling/i });
  expect(apply).toBeDisabled();
  expect(apply).toHaveAccessibleDescription(FLEET_PAUSE_AWAITING);
  expect(within(panel).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  await user.click(apply);
  expect(sent('applyPermissionedDismantling')).toEqual([]);
});

// #679 round 12: the server replays a request or consent committed before a pursuit emergency
// pause, so each exact-retry control stays open during it, as the shuttle cargo exact retry does;
// a new request and a first consent stay closed.
it('keeps the exact retry of a Macaw request open while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  mocks.subscribe.mockImplementation(() => vi.fn());
  installHolder('captain', 'macaw', 'capybara', 'capybara-captain');
  setMacawCycle(liveCoordination);
  sessionStorage.setItem('permissioned-dismantling:v1:s1:captain:macaw', JSON.stringify({
    proposalId: 'macaw-proposal', craftId: 'macaw', targetShipId: 'capybara', targetConsoleId: 'advanced-hydroponics',
  }));
  pauseFleetForPursuitEmergency();
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="captain" craftId="macaw"
    targetShipId="capybara" targetSystems={[{ id: 'advanced-hydroponics', name: 'Advanced Hydroponics' }]}
    damagedSystemIds={[]} connection="live" canAct />);
  const panel = screen.getByRole('region', { name: /permissioned dismantling proposal/i });

  const retry = within(panel).getByRole('button', { name: 'Retry the same permission request' });
  expect(retry).toBeEnabled();
  await user.click(retry);
  await waitFor(() => expect(sent('proposePermissionedDismantling')).toHaveLength(1));
  expect(sent('proposePermissionedDismantling')[0]).toMatchObject({
    proposalId: 'macaw-proposal', craftId: 'macaw', targetShipId: 'capybara', targetConsoleId: 'advanced-hydroponics',
  });
});

it('keeps the exact retry of a Macaw consent open while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  mocks.subscribe.mockImplementation((_sessionId, _shipId, handlers) => {
    handlers.onInbox(macawInbox);
    return vi.fn();
  });
  let attempts = 0;
  transport.handle((callable, payload) => {
    attempts += 1;
    if (attempts === 1) {
      // #679 round 13 (R1012-N1): an unknown outcome, which the server may replay. A confirmed
      // refusal (failed-precondition, as this row first used) proves nothing committed, so its
      // retry now closes with the pause line; the next row holds that.
      throw Object.assign(new Error('raw transport detail'), { code: 'functions/unavailable' });
    }
    return dismantlingReply(callable, payload);
  });
  render(<PermissionedDismantlingPanel mode="target" sessionId="s1" targetShipId="capybara"
    currentPlayerUid="recycler" />);
  await user.click(screen.getByRole('button', { name: 'Grant permission' }));
  const retry = await screen.findByRole('button', { name: 'Retry this consent decision' });
  pauseFleetForPursuitEmergency();

  expect(retry).toBeEnabled();
  await user.click(retry);
  await waitFor(() => expect(sent('consentToPermissionedDismantling')).toHaveLength(2));
  expect(sent('consentToPermissionedDismantling')[1]).toEqual(sent('consentToPermissionedDismantling')[0]);
});

// #679 round 13 (R1012-N1): as AllyRepairPanel does, a retry stays open during the pause only while
// the last outcome is unknown. A confirmed refusal proves nothing committed, so the server would
// treat a retry as new and refuse it with the pause line; the console closes it with that line.
it('closes the consent retry after a confirmed refusal while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  mocks.subscribe.mockImplementation((_sessionId, _shipId, handlers) => {
    handlers.onInbox(macawInbox);
    return vi.fn();
  });
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail'), { code: 'functions/failed-precondition' });
  });
  render(<PermissionedDismantlingPanel mode="target" sessionId="s1" targetShipId="capybara"
    currentPlayerUid="recycler" />);
  await user.click(screen.getByRole('button', { name: 'Grant permission' }));
  const retry = await screen.findByRole('button', { name: 'Retry this consent decision' });
  pauseFleetForPursuitEmergency();

  expect(retry).toBeDisabled();
  expect(retry).toHaveAccessibleDescription(expect.stringContaining(FLEET_PAUSE_AWAITING));
  await user.click(retry);
  expect(sent('consentToPermissionedDismantling')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Decline request' })).toBeEnabled();
});

const engineeringProposer = () => render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1"
  currentPlayerUid="engineer" craftId="philia" targetShipId="dione" targetSystems={[{ id: 'reactor', name: 'Reactor' }]}
  damagedSystemIds={[]} connection="live" canAct />);

it('closes the request retry after a confirmed refusal while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  mocks.subscribe.mockImplementation(() => vi.fn());
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail'), { code: 'functions/failed-precondition' });
  });
  engineeringProposer();
  const panel = screen.getByRole('region', { name: /permissioned dismantling proposal/i });
  await user.selectOptions(within(panel).getByLabelText('Undamaged target console'), 'reactor');
  await user.click(within(panel).getByRole('button', { name: 'Request target-player permission' }));
  const retry = await within(panel).findByRole('button', { name: 'Retry the same permission request' });
  await waitFor(() => expect(retry).toBeEnabled());
  pauseFleetForPursuitEmergency();

  expect(retry).toBeDisabled();
  expect(retry).toHaveAccessibleDescription(expect.stringContaining(FLEET_PAUSE_AWAITING));
  await user.click(retry);
  expect(sent('proposePermissionedDismantling')).toHaveLength(1);
});

it('keeps the request retry open after an unknown outcome while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  mocks.subscribe.mockImplementation(() => vi.fn());
  let attempts = 0;
  transport.handle((callable, payload) => {
    attempts += 1;
    if (attempts === 1) throw Object.assign(new Error('raw transport detail'), { code: 'functions/unavailable' });
    return dismantlingReply(callable, payload);
  });
  engineeringProposer();
  const panel = screen.getByRole('region', { name: /permissioned dismantling proposal/i });
  await user.selectOptions(within(panel).getByLabelText('Undamaged target console'), 'reactor');
  await user.click(within(panel).getByRole('button', { name: 'Request target-player permission' }));
  const retry = await within(panel).findByRole('button', { name: 'Retry the same permission request' });
  await waitFor(() => expect(retry).toBeEnabled());
  pauseFleetForPursuitEmergency();

  expect(retry).toBeEnabled();
  await user.click(retry);
  await waitFor(() => expect(sent('proposePermissionedDismantling')).toHaveLength(2));
  expect(sent('proposePermissionedDismantling')[1]).toEqual(sent('proposePermissionedDismantling')[0]);
});

// #679 round 13 (R1012-N2): revoking a consent only withdraws a request, so the server allows it
// during a pursuit emergency pause and the console keeps Revoke open.
it('keeps revoking a consent open while a pursuit emergency holds the fleet (#679)', async () => {
  const user = userEvent.setup();
  mocks.subscribe.mockImplementation((_sessionId, _shipId, handlers) => {
    handlers.onInbox({ ...macawInbox, status: 'consented', consentId: 'macaw-consent' });
    return vi.fn();
  });
  pauseFleetForPursuitEmergency();
  render(<PermissionedDismantlingPanel mode="target" sessionId="s1" targetShipId="capybara"
    currentPlayerUid="recycler" />);

  const revoke = screen.getByRole('button', { name: 'Revoke consent' });
  expect(revoke).toBeEnabled();
  await user.click(revoke);
  await waitFor(() => expect(sent('revokePermissionedDismantlingConsent')).toHaveLength(1));
});

// 0.6.3 (#691 review N4): the Macaw dismantles against the same allowance its repairs use: two
// consoles on one ship, each console once, and a second ship only when fuelled. The panel closes a
// request and an apply the server would refuse, with the reason next to the control.
const MACAW_NEEDS_FUEL = 'Macaw has already worked on another ship this cycle. ' +
  'Dismantling on a second ship needs fuel from Team Phase maintenance.';
const MACAW_SHIP_FULL = 'Macaw has already used both of its consoles on this ship this cycle. Its allowance resets next cycle.';
const MACAW_CONSOLE_USED = 'Macaw has already repaired or dismantled this console this cycle. Choose another console.';
const MACAW_SHIPS_USED = 'Macaw has already worked on two ships this cycle. Its allowance resets next cycle.';

function setMacawAllowance(macawRepairs: unknown, fuelled: boolean): void {
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, macawRepairs, shuttleFuelled: { macaw: fuelled },
  } as GameSession);
}

function renderMacawProposer() {
  render(<PermissionedDismantlingPanel mode="proposer" sessionId="s1" currentPlayerUid="captain" craftId="macaw"
    targetShipId="capybara" targetSystems={[
      { id: 'advanced-hydroponics', name: 'Advanced Hydroponics' }, { id: 'reactor', name: 'Reactor' },
    ]} damagedSystemIds={[]} connection="live" canAct />);
  return screen.getByRole('region', { name: /permissioned dismantling proposal/i });
}

it.each([
  ['an unfuelled second ship', { cycle: 3, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['reactor'] }] },
    false, MACAW_NEEDS_FUEL],
  ['both consoles used on this ship', { cycle: 3, revision: 2, hosts: [{ shipId: 'capybara', systemIds: ['storage', 'jump-drive'] }] },
    true, MACAW_SHIP_FULL],
  ['two other ships used while fuelled', { cycle: 3, revision: 2, hosts: [
    { shipId: 'icebreaker', systemIds: ['reactor'] }, { shipId: 'dione', systemIds: ['reactor'] }] },
  true, MACAW_SHIPS_USED],
])('closes a new Macaw request for %s with its reason beside the control (#691)', async (_label, ledger, fuelled, reason) => {
  const user = userEvent.setup();
  mocks.subscribe.mockImplementation(() => vi.fn());
  installHolder('captain', 'macaw', 'capybara', 'capybara-captain');
  setMacawCycle(liveCoordination);
  setMacawAllowance(ledger, fuelled);
  const panel = renderMacawProposer();
  // A chosen console leaves the allowance as the only reason the request is closed.
  await user.selectOptions(within(panel).getByRole('combobox'), 'reactor');

  const request = within(panel).getByRole('button', { name: 'Request target-player permission' });
  expect(request).toBeDisabled();
  expect(request).toHaveAccessibleDescription(expect.stringContaining(reason));
  expect(within(panel).getByText(reason)).toBeVisible();
  await user.click(request);
  expect(sent('proposePermissionedDismantling')).toEqual([]);
});

it('opens a Macaw request on a second ship once Macaw is fuelled, and ignores a ledger from an earlier cycle (#691)', async () => {
  const user = userEvent.setup();
  mocks.subscribe.mockImplementation(() => vi.fn());
  installHolder('captain', 'macaw', 'capybara', 'capybara-captain');
  setMacawCycle(liveCoordination);
  setMacawAllowance({ cycle: 3, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['reactor'] }] }, true);
  const view = renderMacawProposer();
  await user.selectOptions(within(view).getByRole('combobox'), 'reactor');
  expect(within(view).getByRole('button', { name: 'Request target-player permission' })).toBeEnabled();
  expect(view).not.toHaveTextContent(MACAW_NEEDS_FUEL);

  setMacawAllowance({ cycle: 2, revision: 2, hosts: [
    { shipId: 'icebreaker', systemIds: ['reactor'] }, { shipId: 'dione', systemIds: ['reactor'] }] }, false);
  await waitFor(() => expect(within(view).getByRole('button', { name: 'Request target-player permission' })).toBeEnabled());
  expect(view).not.toHaveTextContent(MACAW_SHIPS_USED);
});

it('closes a Macaw request for a console Macaw already used this cycle, and opens it for another console (#691)', async () => {
  const user = userEvent.setup();
  mocks.subscribe.mockImplementation(() => vi.fn());
  installHolder('captain', 'macaw', 'capybara', 'capybara-captain');
  setMacawCycle(liveCoordination);
  setMacawAllowance({ cycle: 3, revision: 1, hosts: [{ shipId: 'capybara', systemIds: ['advanced-hydroponics'] }] }, false);
  const panel = renderMacawProposer();

  await user.selectOptions(within(panel).getByRole('combobox'), 'advanced-hydroponics');
  const request = within(panel).getByRole('button', { name: 'Request target-player permission' });
  expect(request).toBeDisabled();
  expect(request).toHaveAccessibleDescription(expect.stringContaining(MACAW_CONSOLE_USED));
  await user.selectOptions(within(panel).getByRole('combobox'), 'reactor');
  expect(within(panel).getByRole('button', { name: 'Request target-player permission' })).toBeEnabled();
  expect(panel).not.toHaveTextContent(MACAW_CONSOLE_USED);
});

it('closes the consented Macaw apply for an unfuelled second ship with its reason (#691)', async () => {
  const user = userEvent.setup();
  sessionStorage.setItem('permissioned-dismantling:v1:s1:captain:macaw', JSON.stringify({
    proposalId: 'macaw-proposal', craftId: 'macaw', targetShipId: 'capybara', targetConsoleId: 'advanced-hydroponics',
  }));
  mocks.subscribe.mockImplementation((_sessionId, _shipId, value) => {
    value.onInbox({ ...macawInbox, status: 'consented', consentId: 'consent-macaw' });
    return vi.fn();
  });
  installHolder('captain', 'macaw', 'capybara', 'capybara-captain');
  setMacawCycle(liveCoordination);
  setMacawAllowance({ cycle: 3, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['reactor'] }] }, false);
  const panel = renderMacawProposer();

  const apply = within(panel).getByRole('button', { name: 'Apply consented dismantling' });
  expect(apply).toBeDisabled();
  expect(apply).toHaveAccessibleDescription(expect.stringContaining(MACAW_NEEDS_FUEL));
  await user.click(apply);
  expect(sent('applyPermissionedDismantling')).toEqual([]);
});

// 0.6.4 (0.6.3 lane risk review N6): the consented apply names every reason it is closed for, as the request button
// does, so a screen reader hears the allowance as well as the fleet pause.
it('describes a consented Macaw apply by both the fleet pause and the allowance when both close it (#691)', async () => {
  sessionStorage.setItem('permissioned-dismantling:v1:s1:captain:macaw', JSON.stringify({
    proposalId: 'macaw-proposal', craftId: 'macaw', targetShipId: 'capybara', targetConsoleId: 'advanced-hydroponics',
  }));
  mocks.subscribe.mockImplementation((_sessionId, _shipId, value) => {
    value.onInbox({ ...macawInbox, status: 'consented', consentId: 'consent-macaw' });
    return vi.fn();
  });
  installHolder('captain', 'macaw', 'capybara', 'capybara-captain');
  setMacawCycle(liveCoordination);
  setMacawAllowance({ cycle: 3, revision: 1, hosts: [{ shipId: 'icebreaker', systemIds: ['reactor'] }] }, false);
  const panel = renderMacawProposer();
  pauseFleetForPursuitEmergency();

  const apply = await within(panel).findByRole('button', { name: 'Apply consented dismantling' });
  expect(apply).toBeDisabled();
  expect(apply).toHaveAccessibleDescription(expect.stringContaining(FLEET_PAUSE_AWAITING));
  expect(apply).toHaveAccessibleDescription(expect.stringContaining(MACAW_NEEDS_FUEL));
});
