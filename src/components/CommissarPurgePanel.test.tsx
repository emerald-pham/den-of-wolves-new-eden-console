import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import CommissarPurgePanel from './CommissarPurgePanel';

const { consentCommissarPurge, applyCommissarPurge, refreshCommissarPurgeAuthority } = vi.hoisted(() => ({
  consentCommissarPurge: vi.fn().mockResolvedValue({ status: 'committed', turn: 1, revision: 0 }),
  applyCommissarPurge: vi.fn().mockResolvedValue({
    status: 'committed', turn: 1, revision: 1, survivorsRemoved: 3000, unrestReduced: 1,
  }),
  refreshCommissarPurgeAuthority: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/lib/sessionService', () => ({ consentCommissarPurge, applyCommissarPurge, refreshCommissarPurgeAuthority }));

const baseSession = {
  id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', currentTurn: 1,
  activeRoleIds: ['icebreaker-captain'], activeVesselIds: ['aegis', 'icebreaker', 'dione'],
  vesselActionRevisions: { aegis: 0, icebreaker: 0, dione: 0 },
  shipSurvivors: { icebreaker: 40000 }, shipUnrest: { icebreaker: 2 },
  createdAt: '2026-09-13T00:00:00.000Z', updatedAt: '2026-09-13T00:00:00.000Z',
};

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(baseSession as never, {
    uid: 'u1', sessionId: 's1', displayName: 'Player', role: 'player', seatId: null,
    assignedRoleId: 'icebreaker-captain', activeConsoleRoleId: 'icebreaker-captain',
    replacementRoleId: null, joinedAt: '2026-09-13T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  consentCommissarPurge.mockClear();
  applyCommissarPurge.mockClear();
  refreshCommissarPurgeAuthority.mockReset().mockResolvedValue(null);
});

it('offers captain consent as an accessible 44px action and activates it with Enter', async () => {
  const user = userEvent.setup();
  render(<CommissarPurgePanel shipId="icebreaker" />);
  const button = screen.getByRole('button', { name: /consent to commissar purge/i });
  expect(button).toBeVisible();
  expect(button).toHaveAttribute('type', 'button');
  button.focus();
  await user.keyboard('{Enter}');
  expect(consentCommissarPurge).toHaveBeenCalledWith('icebreaker');
});

it('does not request or show player-only authority for a GM viewing a captain console', () => {
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, role: 'gm' });
  render(<CommissarPurgePanel shipId="icebreaker" />);
  expect(screen.queryByRole('region', { name: 'Commissar purge' })).not.toBeInTheDocument();
  expect(refreshCommissarPurgeAuthority).not.toHaveBeenCalled();
});

it('lets the replacement select a consented active ship and submit the purge with Enter', async () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected session fixture.');
  useSessionStore.getState().setIdentity({
    ...session,
  }, {
    ...useSessionStore.getState().me!, replacementRoleId: 'commissar', activeConsoleRoleId: null,
  });
  useSessionStore.getState().setCommissarPurgeAuthority({
    sessionId: 's1', role: 'commissar', revision: 0,
    consents: { icebreaker: { turn: 1, vesselRevision: 0 } }, ledger: {},
  } as never);
  const authority = useSessionStore.getState().commissarPurgeAuthority;
  refreshCommissarPurgeAuthority.mockImplementation(async () => {
    useSessionStore.getState().setCommissarPurgeAuthority(authority);
    return authority;
  });
  const user = userEvent.setup();
  render(<CommissarPurgePanel shipId="icebreaker" />);
  expect(screen.getByRole('combobox', { name: /target ship/i })).toBeVisible();
  const button = screen.getByRole('button', { name: /purge survivors and reduce unrest/i });
  await waitFor(() => expect(button).not.toBeDisabled());
  button.focus();
  await user.keyboard('{Enter}');
  expect(applyCommissarPurge).toHaveBeenCalledWith('icebreaker');
});

it('shows a plain unavailable state after the once-per-cycle receipt is present', async () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected session fixture.');
  useSessionStore.getState().setIdentity({
    ...session,
  }, {
    ...useSessionStore.getState().me!, replacementRoleId: 'commissar', activeConsoleRoleId: null,
  });
  useSessionStore.getState().setCommissarPurgeAuthority({
    sessionId: 's1', role: 'commissar', revision: 1,
    consents: { icebreaker: { turn: 1, vesselRevision: 0 } },
    ledger: { icebreaker: { turn: 1, revision: 1 } },
  } as never);
  const authority = useSessionStore.getState().commissarPurgeAuthority;
  refreshCommissarPurgeAuthority.mockImplementation(async () => {
    useSessionStore.getState().setCommissarPurgeAuthority(authority);
    return authority;
  });
  render(<CommissarPurgePanel shipId="icebreaker" />);
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/already used its purge this cycle/i));
  expect(screen.getByRole('button', { name: /purge survivors/i })).toBeDisabled();
});

const ARRIVALS = [
  ['ring', 'Icebreaker reached New Eden through the Ancient Jump Ring in Cycle 1'],
  ['nebula', 'Icebreaker reached New Eden through the Deep Nebula in Cycle 1'],
] as const;

it.each(ARRIVALS)(
  'shows the Commissar a consent given before a %s arrival as no longer usable, with the reason (#595)',
  async (via, reason) => {
    const session = useSessionStore.getState().session;
    if (!session) throw new Error('Expected session fixture.');
    useSessionStore.getState().setIdentity({
      ...session, shipActionClosures: { icebreaker: { reason: 'reached-new-eden', via, cycle: 1 } },
    } as never, {
      ...useSessionStore.getState().me!, replacementRoleId: 'commissar', activeConsoleRoleId: null,
    });
    const authority = {
      sessionId: 's1', role: 'commissar', revision: 0,
      consents: { icebreaker: { turn: 1, vesselRevision: 0 } }, ledger: {},
    } as never;
    refreshCommissarPurgeAuthority.mockImplementation(async () => {
      useSessionStore.getState().setCommissarPurgeAuthority(authority);
      return authority;
    });
    render(<CommissarPurgePanel shipId="icebreaker" />);
    await waitFor(() => expect(screen.getByRole('status'))
      .toHaveTextContent(`Consent for Icebreaker can no longer be used // ${reason}`));
    expect(screen.getByRole('button', { name: /purge survivors/i })).toBeDisabled();
  },
);

it.each(ARRIVALS)(
  'shows the captain their consent given before a %s arrival as no longer usable, with the reason (#595)',
  async (via, reason) => {
    const session = useSessionStore.getState().session;
    if (!session) throw new Error('Expected session fixture.');
    useSessionStore.getState().setIdentity({
      ...session, shipActionClosures: { icebreaker: { reason: 'reached-new-eden', via, cycle: 1 } },
    } as never, useSessionStore.getState().me!);
    const authority = {
      sessionId: 's1', role: 'captain', shipId: 'icebreaker', captainRoleId: 'icebreaker-captain',
      consented: true, consentTurn: 1, consentVesselRevision: 0, usedThisTurn: false,
    } as never;
    refreshCommissarPurgeAuthority.mockImplementation(async () => {
      useSessionStore.getState().setCommissarPurgeAuthority(authority);
      return authority;
    });
    render(<CommissarPurgePanel shipId="icebreaker" />);
    await waitFor(() => expect(screen.getByRole('status'))
      .toHaveTextContent(`Consent for Icebreaker can no longer be used // ${reason}`));
    expect(screen.getByRole('button', { name: /consent/i })).toBeDisabled();
  },
);

it('tells the captain of an arrived ship that no new consent is possible, with the reason (#595)', () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected session fixture.');
  useSessionStore.getState().setIdentity({
    ...session, shipActionClosures: { icebreaker: { reason: 'reached-new-eden', via: 'ring', cycle: 1 } },
  } as never, useSessionStore.getState().me!);
  render(<CommissarPurgePanel shipId="icebreaker" />);
  expect(screen.getByRole('status')).toHaveTextContent(
    'Icebreaker can no longer consent to a purge // Icebreaker reached New Eden through the Ancient Jump Ring in Cycle 1');
  expect(screen.getByRole('button', { name: /consent to commissar purge/i })).toBeDisabled();
});

it('leaves the hosting console\'s closure line to the console and names another target ship\'s own reason', async () => {
  const user = userEvent.setup();
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected session fixture.');
  useSessionStore.getState().setIdentity({
    ...session, shipActionClosures: {
      icebreaker: { reason: 'reached-new-eden', via: 'ring', cycle: 1 },
      dione: { reason: 'reached-new-eden', via: 'nebula', cycle: 1 },
    },
  } as never, { ...useSessionStore.getState().me!, replacementRoleId: 'commissar', activeConsoleRoleId: null });
  render(<CommissarPurgePanel shipId="icebreaker" closureStated />);

  expect(screen.getByRole('status')).toHaveTextContent(/^Icebreaker can no longer receive a purge\.$/);
  await user.selectOptions(screen.getByRole('combobox', { name: 'Target ship' }), 'dione');
  expect(screen.getByRole('status')).toHaveTextContent(
    'Dione can no longer receive a purge // Dione reached New Eden through the Deep Nebula in Cycle 1');
  expect(screen.getByRole('button', { name: /purge survivors/i })).toBeDisabled();
});

describe('a consent bound to the unrest and survivors it was given at (#623)', () => {
  // Maintenance changed Icebreaker's resources after the captain consented,
  // so its vessel revision moved from 0 to 3 while unrest and survivors did not.
  const movedOn = (extra: Record<string, unknown> = {}) => ({
    ...useSessionStore.getState().session!, vesselActionRevisions: { aegis: 0, icebreaker: 3, dione: 0 }, ...extra,
  });

  it('keeps the Commissar purge available after a write that left unrest and survivors alone', async () => {
    useSessionStore.getState().setIdentity(movedOn() as never, {
      ...useSessionStore.getState().me!, replacementRoleId: 'commissar', activeConsoleRoleId: null,
    });
    const authority = {
      sessionId: 's1', role: 'commissar', revision: 3, ledger: {},
      consents: { icebreaker: { turn: 1, captainRoleId: 'icebreaker-captain', vesselRevision: 0, unrest: 2, survivors: 40000 } },
    } as never;
    refreshCommissarPurgeAuthority.mockImplementation(async () => {
      useSessionStore.getState().setCommissarPurgeAuthority(authority);
      return authority;
    });
    render(<CommissarPurgePanel shipId="icebreaker" />);
    await waitFor(() => expect(screen.getByRole('button', { name: /purge survivors/i })).not.toBeDisabled());
    expect(screen.getByRole('status')).toHaveTextContent(/^Consent recorded for Icebreaker/);
  });

  it('names the consent the captain gave, not the ship\'s live revision (R-N2)', async () => {
    useSessionStore.getState().setIdentity(movedOn() as never, useSessionStore.getState().me!);
    const authority = {
      sessionId: 's1', role: 'captain', revision: 3, shipId: 'icebreaker', captainRoleId: 'icebreaker-captain',
      consented: true, consentTurn: 1, consentVesselRevision: 0, consentUnrest: 2, consentSurvivors: 40000,
      usedThisTurn: false,
    } as never;
    refreshCommissarPurgeAuthority.mockImplementation(async () => {
      useSessionStore.getState().setCommissarPurgeAuthority(authority);
      return authority;
    });
    render(<CommissarPurgePanel shipId="icebreaker" />);
    await waitFor(() => expect(screen.getByRole('status'))
      .toHaveTextContent(/^Consent recorded for Icebreaker this cycle\.$/));
  });

  it('shows the captain their consent still stands after a write that left unrest and survivors alone', async () => {
    useSessionStore.getState().setIdentity(movedOn() as never, useSessionStore.getState().me!);
    const authority = {
      sessionId: 's1', role: 'captain', revision: 3, shipId: 'icebreaker', captainRoleId: 'icebreaker-captain',
      consented: true, consentTurn: 1, consentVesselRevision: 0, consentUnrest: 2, consentSurvivors: 40000,
      usedThisTurn: false,
    } as never;
    refreshCommissarPurgeAuthority.mockImplementation(async () => {
      useSessionStore.getState().setCommissarPurgeAuthority(authority);
      return authority;
    });
    render(<CommissarPurgePanel shipId="icebreaker" />);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/^Consent recorded for Icebreaker/));
    expect(screen.getByRole('button', { name: 'Consent recorded' })).toBeDisabled();
  });

  it('asks for consent again once the ship’s unrest changed', async () => {
    useSessionStore.getState().setIdentity(movedOn({ shipUnrest: { icebreaker: 3 } }) as never, {
      ...useSessionStore.getState().me!, replacementRoleId: 'commissar', activeConsoleRoleId: null,
    });
    const authority = {
      sessionId: 's1', role: 'commissar', revision: 3, ledger: {},
      consents: { icebreaker: { turn: 1, captainRoleId: 'icebreaker-captain', vesselRevision: 3, unrest: 2, survivors: 40000 } },
    } as never;
    refreshCommissarPurgeAuthority.mockImplementation(async () => {
      useSessionStore.getState().setCommissarPurgeAuthority(authority);
      return authority;
    });
    render(<CommissarPurgePanel shipId="icebreaker" />);
    await waitFor(() => expect(refreshCommissarPurgeAuthority).toHaveBeenCalled());
    await waitFor(() => expect(useSessionStore.getState().commissarPurgeAuthority).not.toBeNull());
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for Icebreaker captain consent.');
    expect(screen.getByRole('button', { name: /purge survivors/i })).toBeDisabled();
  });
});
