import { render, screen, waitFor } from '@testing-library/react';
import { ClientGuardError } from '@/lib/clientGuardError';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import {
  GmWolfAmnestyPanel,
  WolfAmnestyCaptainPanel,
  WolfCommanderAddressAmnestyPanel,
} from './WolfCommanderAmnestyPanels';

const mocks = vi.hoisted(() => ({
  get: vi.fn(), address: vi.fn(), offer: vi.fn(), respond: vi.fn(), consequence: vi.fn(),
}));

vi.mock('@/lib/sessionService', () => ({
  getWolfAmnestyView: mocks.get,
  publishWolfCommanderAddress: mocks.address,
  createWolfAmnestyOffer: mocks.offer,
  respondToWolfAmnesty: mocks.respond,
  recordWolfAmnestyConsequence: mocks.consequence,
}));

const currentOffer = {
  type: 'wolf-amnesty-offer' as const,
  offerId: 'amnesty-4-a', cycle: 4, revision: 1, targetShipId: 'dione',
  condition: 'surrender-by-medium-jump-to-0101' as const,
  responseDeadline: new Date(Date.now() + 60_000).toISOString(), status: 'offered' as const,
};

function setCommander(): void {
  useSessionStore.getState().setIdentity(
    { id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', currentTurn: 4,
      activeVesselIds: ['dione', 'aegis'], ownerUid: 'gm1',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
    { uid: 'u1', sessionId: 's1', displayName: 'Commander', role: 'player', seatId: null,
      assignedRoleId: null, replacementRoleId: 'wolf-commander', fleetGroupId: 'fleet-1',
      joinedAt: '2026-01-01T00:00:00.000Z' },
  );
}

function setCaptain(): void {
  useSessionStore.getState().setIdentity(
    { id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', currentTurn: 4,
      ownerUid: 'gm1', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
    { uid: 'captain', sessionId: 's1', displayName: 'Dione captain', role: 'player', seatId: null,
      assignedRoleId: 'dione-captain', activeConsoleRoleId: 'dione-captain',
      joinedAt: '2026-01-01T00:00:00.000Z' },
  );
}

function setGm(): void {
  useSessionStore.getState().setIdentity(
    { id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', currentTurn: 4,
      ownerUid: 'gm1', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
    { uid: 'gm1', sessionId: 's1', displayName: 'Facilitator', role: 'gm', seatId: null,
      joinedAt: '2026-01-01T00:00:00.000Z' },
  );
  useSessionStore.getState().setGmInstance({
    id: 'gm-browser', sessionId: 's1', uid: 'gm1', name: 'Bridge', deviceLabel: 'Test',
    claimedAt: '2026-01-01T00:00:00.000Z',
  });
}

beforeEach(() => {
  useSessionStore.getState().reset();
  mocks.get.mockReset().mockResolvedValue({
    type: 'wolf-amnesty-view', sessionId: 's1', offer: null, commanderAddressPublished: false,
  });
  mocks.address.mockReset().mockResolvedValue({ cycle: 4, eventId: 'wolf-commander-address-4',
    expiresAt: new Date(Date.now() + 30_000).toISOString() });
  mocks.offer.mockReset().mockResolvedValue({ status: 'offered', cycle: 4, targetShipId: 'dione', revision: 1 });
  mocks.respond.mockReset().mockResolvedValue({ status: 'accepted-pending-facilitator', revision: 2, response: 'accept' });
  mocks.consequence.mockReset().mockResolvedValue({ status: 'facilitator-ruled', revision: 3,
    ruling: 'The facilitator records the consequence.' });
  setCommander();
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('requires a live address before offering the printed condition to an active ship', async () => {
  const user = userEvent.setup();
  render(<WolfCommanderAddressAmnestyPanel />);

  expect(await screen.findByRole('heading', { name: 'Commander address and amnesty' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Offer amnesty' })).not.toBeInTheDocument();
  await user.type(screen.getByRole('textbox', { name: 'Fleet address' }), 'The fleet has one chance to yield.');
  await user.click(screen.getByRole('button', { name: 'Address fleet for 30 seconds' }));
  await waitFor(() => expect(mocks.address).toHaveBeenCalledWith('The fleet has one chance to yield.', 4));
  expect(await screen.findByText(/Fleet address published for 30 seconds/i)).toBeVisible();

  await user.selectOptions(screen.getByRole('combobox', { name: 'Target ship' }), 'dione');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Response deadline' }), '10');
  await user.click(screen.getByRole('button', { name: 'Offer amnesty' }));
  await waitFor(() => expect(mocks.offer).toHaveBeenCalledWith('dione', 4, 10));
  expect((await screen.findAllByText(/surrender by medium jump to 0101/i)).length).toBeGreaterThanOrEqual(1);
  expect(screen.getByText(/Response due/i)).toBeVisible();
  expect(screen.queryByText(/targetUid|damage capacity|fleet composition/i)).not.toBeInTheDocument();
});

// #672: the private read comes back outdated as often as the panel's re-read budget allows (three reads), so
// the load alert still shows and the committed address must still replace it.
it('shows the committed address when the initial private read loses its authority checkpoint', async () => {
  for (let read = 0; read < 3; read += 1) {
    mocks.get.mockRejectedValueOnce(new ClientGuardError('The session or player authority changed before this private view arrived.'));
  }
  const user = userEvent.setup();
  render(<WolfCommanderAddressAmnestyPanel />);

  expect(await screen.findByRole('alert', {}, { timeout: 3000 }))
    .toHaveTextContent(/authority changed before this private view arrived/i);
  await user.type(screen.getByRole('textbox', { name: 'Fleet address' }), 'The fleet has one chance to yield.');
  await user.click(screen.getByRole('button', { name: 'Address fleet for 30 seconds' }));
  await waitFor(() => expect(mocks.address).toHaveBeenCalledWith('The fleet has one chance to yield.', 4));
  expect(await screen.findByText(/Fleet address published for 30 seconds/i)).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Offer amnesty' })).toBeVisible();
});

it('lets only the target captain answer and leaves the accepted offer pending for the facilitator', async () => {
  setCaptain();
  mocks.get.mockResolvedValue({ type: 'wolf-amnesty-view', sessionId: 's1', offer: currentOffer });
  const user = userEvent.setup();
  render(<WolfAmnestyCaptainPanel shipId="dione" />);

  expect(await screen.findByText(/surrender by medium jump to 0101/i)).toBeVisible();
  expect(screen.getByText(/Response due/i)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Accept offer' }));
  await waitFor(() => expect(mocks.respond).toHaveBeenCalledWith(1, 'accept'));
  expect(await screen.findByText(/awaiting facilitator ruling on the consequence/i)).toBeVisible();
  expect(screen.queryByText(/surrender completed|ship state changed/i)).not.toBeInTheDocument();
});

// #617 round 2 (617-A1 extension, 0.5.99): the response deadline is read from the session's
// server-time floor. This device clock still reads a minute before the deadline, but the session's
// server-written time is a minute past it; the server still refuses a late answer either way.
it('shows the captain an expired offer once the server-time floor has passed its deadline, though this device clock runs behind', async () => {
  useSessionStore.getState().setIdentity(
    { id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', currentTurn: 4, ownerUid: 'gm1',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: new Date(Date.now() + 120_000).toISOString() },
    { uid: 'captain', sessionId: 's1', displayName: 'Dione captain', role: 'player', seatId: null,
      assignedRoleId: 'dione-captain', activeConsoleRoleId: 'dione-captain',
      joinedAt: '2026-01-01T00:00:00.000Z' },
  );
  mocks.get.mockResolvedValue({ type: 'wolf-amnesty-view', sessionId: 's1',
    offer: { ...currentOffer, responseDeadline: new Date(Date.now() + 60_000).toISOString() } });
  render(<WolfAmnestyCaptainPanel shipId="dione" />);

  expect(await screen.findByText(/response deadline passed without a recorded answer/i)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Accept offer' })).not.toBeInTheDocument();
});

it('requires facilitator text for an accepted offer and for an unanswered expired offer', async () => {
  setGm();
  mocks.get.mockResolvedValue({ type: 'wolf-amnesty-view', sessionId: 's1', offer: {
    ...currentOffer, status: 'accepted-pending-facilitator', response: 'accept', targetUid: 'captain',
  } });
  const user = userEvent.setup();
  render(<GmWolfAmnestyPanel />);

  expect(await screen.findByRole('heading', { name: 'Facilitator amnesty ruling' })).toBeVisible();
  const text = 'The Dione crew remains bound by the stated surrender condition.';
  await user.type(screen.getByRole('textbox', { name: 'Facilitator consequence' }), text);
  await user.click(screen.getByRole('button', { name: 'Record facilitator consequence' }));
  await waitFor(() => expect(mocks.consequence).toHaveBeenCalledWith(1, text));
  expect(await screen.findByRole('status')).toHaveTextContent('The facilitator records the consequence.');

  const expired = { ...currentOffer, responseDeadline: new Date(Date.now() - 60_000).toISOString() };
  mocks.get.mockResolvedValue({ type: 'wolf-amnesty-view', sessionId: 's1', offer: expired });
  await user.click(screen.getByRole('button', { name: 'Refresh amnesty record' }));
  expect(await screen.findByText(/no response before the deadline/i)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Record facilitator consequence' })).toBeEnabled();
});

// #672 N10: a second facilitator joining moves the session authority while the GM console reads the
// private amnesty record. That read comes back outdated; the facilitator panel reads it again quietly
// instead of showing an alert, within a small fixed budget.
const OUTDATED_READ = 'The session or player authority changed before this private view arrived.';

it('reads the facilitator amnesty record again, without an alert, when a read comes back outdated', async () => {
  setGm();
  mocks.get.mockRejectedValueOnce(new ClientGuardError(OUTDATED_READ));
  render(<GmWolfAmnestyPanel />);

  expect(await screen.findByText('No current amnesty offer needs a ruling.', {}, { timeout: 3000 })).toBeVisible();
  expect(mocks.get).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('stops re-reading after three outdated facilitator reads and says the record did not load', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    setGm();
    mocks.get.mockRejectedValue(new ClientGuardError(OUTDATED_READ));
    render(<GmWolfAmnestyPanel />);

    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent(OUTDATED_READ);
    expect(mocks.get).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.get).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('button', { name: 'Refresh amnesty record' })).toBeEnabled();
  } finally {
    vi.useRealTimers();
  }
});

// #672 N10 review S1, base-versus-fixed characterization (kills R5 and R6): the facilitator panel re-reads
// only an outdated read. A genuine outage, or the reconnect precheck, alerts after one read and is not retried.
it.each([
  ['a 503 from the service', { code: 'functions/unavailable' }, /fleet service is temporarily unavailable/i],
  ['the reconnect precheck', new ClientGuardError('Reconnect before reading the private amnesty record.'),
    /Reconnect before reading the private amnesty record\./],
] as const)('alerts after one facilitator read, without re-reading, on %s', async (_label, failure, text) => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    setGm();
    mocks.get.mockRejectedValue(failure);
    render(<GmWolfAmnestyPanel />);

    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(mocks.get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.get).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

// #617 round 3 (#645 printed names): a small craft's captain reads their craft by its printed name,
// never its id, both while the private offer loads and in the offer's target line.
it.each([
  ['gorgoneion', 'Gorgoneion'],
  ['macaw', 'S.A.N.S. Macaw'],
])('names the %s captain\'s craft by its printed name, never its id', async (craftId, printed) => {
  useSessionStore.getState().setIdentity(
    { id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', currentTurn: 4,
      ownerUid: 'gm1', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
    { uid: 'captain', sessionId: 's1', displayName: 'Craft captain', role: 'player', seatId: null,
      assignedRoleId: null, replacementRoleId: `${craftId}-captain`, joinedAt: '2026-01-01T00:00:00.000Z' },
  );
  let answer: (view: unknown) => void = () => undefined;
  mocks.get.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  render(<WolfAmnestyCaptainPanel shipId={craftId} />);

  expect(await screen.findByRole('status')).toHaveTextContent(`Checking for a private offer to ${printed}…`);
  answer({ type: 'wolf-amnesty-view', sessionId: 's1', offer: { ...currentOffer, targetShipId: craftId } });
  const target = (await screen.findByText('Target ship')).nextElementSibling;
  expect(target).toHaveTextContent(printed);
  expect(screen.queryByText(new RegExp(`\\b${craftId}\\b`))).not.toBeInTheDocument();
});

// #672 (from the GM join-alert lane): an outdated private read means the session authority moved while it was
// in flight, so reading again is expected. The Commander and captain panels now read again quietly, within the
// same small budget as the facilitator panel (N10), instead of showing an alert after one outdated read.
it('reads the Commander amnesty view again, without an alert, when a read comes back outdated', async () => {
  mocks.get.mockRejectedValueOnce(new ClientGuardError(OUTDATED_READ));
  render(<WolfCommanderAddressAmnestyPanel />);

  expect(await screen.findByRole('button', { name: 'Address fleet for 30 seconds' }, { timeout: 3000 })).toBeVisible();
  await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2), { timeout: 3000 });
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('reads the captain amnesty offer again, without an alert, when a read comes back outdated', async () => {
  setCaptain();
  mocks.get.mockRejectedValueOnce(new ClientGuardError(OUTDATED_READ))
    .mockResolvedValue({ type: 'wolf-amnesty-view', sessionId: 's1', offer: currentOffer });
  render(<WolfAmnestyCaptainPanel shipId="dione" />);

  expect(await screen.findByRole('button', { name: 'Accept offer' }, { timeout: 3000 })).toBeVisible();
  expect(mocks.get).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

// #672 (0.6.1 typography review N8): when the private read fails, the panel could not tell whether an offer
// exists, so it says only that the record could not be read, never that there is no offer or nothing to rule on.
it.each([
  ['captain', () => { setCaptain(); render(<WolfAmnestyCaptainPanel shipId="dione" />); },
    /No private offer is addressed to this ship/],
  ['facilitator', () => { setGm(); render(<GmWolfAmnestyPanel />); },
    /No current amnesty offer needs a ruling/],
] as const)('shows the %s only the reconnect alert, not a "no offer" line, when the private read fails', async (_who, show, noOffer) => {
  mocks.get.mockRejectedValue(new ClientGuardError('Reconnect before reading the private amnesty record.'));
  show();

  expect(await screen.findByRole('alert')).toHaveTextContent('Reconnect before reading the private amnesty record.');
  expect(screen.queryByText(noOffer)).not.toBeInTheDocument();
});

it('still tells the captain no offer is addressed to the ship when the read succeeds with none', async () => {
  setCaptain();
  render(<WolfAmnestyCaptainPanel shipId="dione" />);

  expect(await screen.findByText('No private offer is addressed to this ship.')).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
