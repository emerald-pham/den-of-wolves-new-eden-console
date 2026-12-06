import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { GmActionAuditDetail } from '@/lib/firestore';

const mocks = vi.hoisted(() => ({
  subscribeGmActionAuditDetails: vi.fn(),
  stop: vi.fn(),
}));

vi.mock('@/lib/firestore', () => ({
  subscribeGmActionAuditDetails: mocks.subscribeGmActionAuditDetails,
}));

import AutomaticProcedureReceiptsPanel from './AutomaticProcedureReceiptsPanel';

const repair: GmActionAuditDetail = {
  requestId: 'repair-1', action: 'blacksmith-repair', actorUid: 'holder', revision: 2,
  resolutionSource: 'server-rules',
  choice: { hostShipId: 'icebreaker', systemIds: ['reactor', 'storage'] },
  result: { status: 'committed', systemIds: ['reactor', 'storage'], materialsRemaining: 1 },
  createdAt: '2026-11-14T12:00:00.000Z',
};

beforeEach(() => {
  mocks.subscribeGmActionAuditDetails.mockReset().mockReturnValue(mocks.stop);
  mocks.stop.mockReset();
});

afterEach(cleanup);

it('shows the facilitator each automatic choice, calculation and committed consequence', () => {
  render(<AutomaticProcedureReceiptsPanel sessionId="s1" isGm />);
  expect(mocks.subscribeGmActionAuditDetails).toHaveBeenCalledWith('s1', expect.any(Function));
  const publish = mocks.subscribeGmActionAuditDetails.mock.calls[0]![1] as
    (details: readonly GmActionAuditDetail[]) => void;

  expect(screen.getByRole('status')).toHaveTextContent('No automatic procedure receipts yet.');
  act(() => publish([repair]));

  const receipt = screen.getByRole('article', { name: /Blacksmith repair/ });
  expect(receipt).toHaveTextContent('server rules');
  expect(receipt).toHaveTextContent('revision 2');
  const choice = within(receipt).getByRole('group', { name: 'Choice' });
  expect(choice).toHaveTextContent('hostShipId');
  expect(choice).toHaveTextContent('icebreaker');
  expect(choice).toHaveTextContent('reactor, storage');
  const result = within(receipt).getByRole('group', { name: 'Committed result' });
  expect(result).toHaveTextContent('materialsRemaining');
  expect(result).toHaveTextContent('1');
});

it('does not open the facilitator receipt read for a non-GM device and stops on unmount', () => {
  const { unmount, rerender } = render(<AutomaticProcedureReceiptsPanel sessionId="s1" isGm={false} />);
  expect(mocks.subscribeGmActionAuditDetails).not.toHaveBeenCalled();
  expect(screen.queryByRole('region', { name: 'Automatic procedure receipts' })).toBeNull();

  rerender(<AutomaticProcedureReceiptsPanel sessionId="s1" isGm />);
  expect(mocks.subscribeGmActionAuditDetails).toHaveBeenCalledTimes(1);
  unmount();
  expect(mocks.stop).toHaveBeenCalledTimes(1);
});

it('tells the committed audit revision apart from the revision a damage reply reports', () => {
  render(<AutomaticProcedureReceiptsPanel sessionId="s1" isGm />);
  const publish = mocks.subscribeGmActionAuditDetails.mock.calls[0]![1] as
    (details: readonly GmActionAuditDetail[]) => void;
  act(() => publish([{
    requestId: 'damage-1', action: 'ship-damage', actorUid: 'gm-1', revision: 1,
    resolutionSource: 'server-random',
    choice: { shipId: 'aegis' },
    result: { card: { card: '10♥', systemId: 'reactor' }, destroyed: false, turn: 3, revision: 0 },
  }]));

  const receipt = screen.getByRole('article', { name: /Ship damage/ });
  expect(receipt).toHaveTextContent('committed revision 1');
  const result = within(receipt).getByRole('group', { name: 'Committed result' });
  expect(within(result).getByText('reply revision').nextElementSibling).toHaveTextContent('0');
  expect(within(result).getByText('cycle').nextElementSibling).toHaveTextContent('3');
  expect(result).not.toHaveTextContent(/\bturn\b/);
});

// #645: the facilitator holds the roster, so the actor reads by name and role; the uid is never shown.
it('names the actor from the roster in its own element, never by the case-sensitive uid', () => {
  const actorUid = '08pgaaRmydGHjeJQndyxdOvRmnvO';
  render(<AutomaticProcedureReceiptsPanel sessionId="s1" isGm players={[{ uid: actorUid, displayName: 'Alice',
    assignedRoleId: 'dione-engineer' }]} />);
  const publish = mocks.subscribeGmActionAuditDetails.mock.calls[0]![1] as
    (details: readonly GmActionAuditDetail[]) => void;
  act(() => publish([{ ...repair, actorUid }]));

  const receipt = screen.getByRole('article', { name: /Blacksmith repair/ });
  const actor = within(receipt).getByText('Alice (Dione Engineer)', { selector: '.automatic-receipts-panel__identifier' });
  expect(actor.textContent).toBe('Alice (Dione Engineer)');
  expect(receipt).not.toHaveTextContent(actorUid);
});

it('files facilitator rulings under their own heading, apart from automatic procedures (#115)', () => {
  render(<AutomaticProcedureReceiptsPanel sessionId="s1" isGm />);
  const publish = mocks.subscribeGmActionAuditDetails.mock.calls[0]![1] as
    (details: readonly GmActionAuditDetail[]) => void;
  const rulings: GmActionAuditDetail[] = Array.from({ length: 3 }, (_, index) => ({
    requestId: `click-${index}`, action: 'ship-resource-adjustment', actorUid: 'gm-1', revision: index + 1,
    resolutionSource: 'facilitator', choice: { shipId: 'aegis', resourceId: 'fuel', delta: 1 }, result: { amount: index },
  }));
  act(() => publish([...rulings, repair]));

  const automatic = screen.getByRole('region', { name: 'Automatic procedures' });
  const facilitator = screen.getByRole('region', { name: 'Facilitator rulings' });
  expect(within(automatic).getByRole('article', { name: /Blacksmith repair/ })).toBeInTheDocument();
  expect(within(automatic).queryByRole('article', { name: /Ship resource adjustment/ })).toBeNull();
  expect(within(facilitator).getAllByRole('article', { name: /Ship resource adjustment/ })).toHaveLength(3);
  expect(within(facilitator).queryByRole('article', { name: /Blacksmith repair/ })).toBeNull();
});

it('says which audience has nothing yet when only rulings have arrived (#115)', () => {
  render(<AutomaticProcedureReceiptsPanel sessionId="s1" isGm />);
  const publish = mocks.subscribeGmActionAuditDetails.mock.calls[0]![1] as
    (details: readonly GmActionAuditDetail[]) => void;
  act(() => publish([{
    requestId: 'click-1', action: 'ship-unrest-adjustment', actorUid: 'gm-1', revision: 1,
    resolutionSource: 'facilitator', choice: { shipId: 'aegis', delta: 1 }, result: { amount: 2 },
  }]));

  expect(within(screen.getByRole('region', { name: 'Automatic procedures' }))
    .getByText('No automatic procedure receipts yet.')).toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'Facilitator rulings' }))
    .getByRole('article', { name: /Ship unrest adjustment/ })).toBeInTheDocument();
});

// #645 round 2: a receipt's choice and committed result read as the facilitator's printed labels:
// ships and consoles by their printed names, people by name and role, yes or no; never a raw key or id.
it('prints each choice and committed result by its printed names, never by raw keys or ids', () => {
  const holderUid = '08pgaaRmydGHjeJQndyxdOvRmnvO';
  render(<AutomaticProcedureReceiptsPanel sessionId="s1" isGm players={[{ uid: holderUid, displayName: 'Alice',
    assignedRoleId: 'icebreaker-engineer' }]} />);
  const publish = mocks.subscribeGmActionAuditDetails.mock.calls[0]![1] as
    (details: readonly GmActionAuditDetail[]) => void;
  act(() => publish([{
    ...repair,
    result: { status: 'committed', systemIds: ['reactor', 'storage'], materialsRemaining: 1, holderUid,
      card: { card: '10♥', systemId: 'jump-drive' }, destroyed: false },
  }]));

  const receipt = screen.getByRole('article', { name: /Blacksmith repair/ });
  const choice = within(receipt).getByRole('group', { name: 'Choice' });
  expect(within(choice).getByText('host ship').nextElementSibling?.textContent).toBe('Icebreaker');
  expect(within(choice).getByText('systems').nextElementSibling?.textContent).toBe('Reactor, Storage');
  const result = within(receipt).getByRole('group', { name: 'Committed result' });
  expect(within(result).getByText('systems').nextElementSibling?.textContent).toBe('Reactor, Storage');
  expect(within(result).getByText('materials remaining').nextElementSibling?.textContent).toBe('1');
  expect(within(result).getByText('holder').nextElementSibling?.textContent).toBe('Alice (Icebreaker Engineer)');
  expect(within(result).getByText('card').nextElementSibling?.textContent).toBe('card: 10♥; system: Jump Drive');
  expect(within(result).getByText('destroyed').nextElementSibling?.textContent).toBe('no');
  expect(receipt).not.toHaveTextContent(/[a-z]+(?:Id|Ids|Uid|Remaining)\b|icebreaker|reactor|jump-drive/);
  expect(receipt).not.toHaveTextContent(holderUid);
});
