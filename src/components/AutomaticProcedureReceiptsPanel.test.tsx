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
  expect(choice).toHaveTextContent('host ship');
  expect(choice).toHaveTextContent('Icebreaker');
  expect(choice).toHaveTextContent('Reactor, Storage');
  const result = within(receipt).getByRole('group', { name: 'Committed result' });
  expect(result).toHaveTextContent('materials remaining');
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

// #645 round 3: every receipt key the server writes reads by its printed name, nested structures read as
// short summaries, and keys that only repeat the receipt's own identity are left out.
function receiptRows(name: RegExp, group: 'Choice' | 'Committed result'): Record<string, string> {
  const list = within(within(screen.getByRole('article', { name })).getByRole('group', { name: group }));
  return Object.fromEntries(list.queryAllByRole('term').map((term) => [term.textContent ?? '', term.nextElementSibling?.textContent ?? '']));
}

it('prints fighter wings, resources, research tracks, fleet parts and recorded choices by their printed names', () => {
  const holderUid = '08pgaaRmydGHjeJQndyxdOvRmnvO';
  render(<AutomaticProcedureReceiptsPanel sessionId="s1" isGm
    players={[{ uid: holderUid, displayName: 'Alice', assignedRoleId: 'wing-commander' }]}
    facilitators={[{ uid: 'gm-1', name: 'Bridge' }]}
    shipFleetGroupIds={{ aegis: 'fleet-2', dione: 'fleet-1' }} activeVesselIds={['aegis', 'dione']} />);
  const publish = mocks.subscribeGmActionAuditDetails.mock.calls[0]![1] as
    (details: readonly GmActionAuditDetail[]) => void;
  act(() => publish([
    { requestId: 'wing-1', action: 'fighter-wing-count', actorUid: 'gm-1', revision: 7, resolutionSource: 'facilitator',
      choice: { wingId: 'fighter-wing-bravo', count: 3 },
      result: { status: 'committed', sessionId: 's1', requestId: 'wing-1', wingId: 'fighter-wing-bravo', count: 3, capacity: 6,
        actorUid: holderUid, actorRoleId: 'wing-commander', vesselId: 'aegis', turn: 4, phase: 'active', revision: 7,
        idempotencyKey: 'wing-1', auditId: 'fighter-count-wing-1' } },
    { requestId: 'adjust-1', action: 'ship-resource-adjustment', actorUid: 'gm-1', revision: 2, resolutionSource: 'facilitator',
      choice: { shipId: 'dione', resourceId: 'securityTeams', delta: -1 }, result: { amount: 2 } },
    { requestId: 'ring-1', action: 'ring-passage', actorUid: holderUid, revision: 3, resolutionSource: 'server-rules',
      choice: { code: 'N', coordinate: '4521', groupId: 'fleet-2', action: 'ring-passage', shipId: null, amount: null,
        trackIds: ['jump-drive'], shuttleId: null },
      result: { type: 'candidate-action-result', status: 'committed', sessionId: 's1', requestId: 'ring-1', revision: 3,
        code: 'N', action: 'ring-passage', summary: 'The fleet crossed the Ring.', outcome: 'crossed',
        calculation: { source: 'home-v1.1-candidate-N', cycle: 4, requiredChoice: 'opposite-side-sabotage', leftBehindShipIds: ['dione'] } } },
    { requestId: 'call-1', action: 'facilitator-rule-call', actorUid: 'gm-1', revision: 2, resolutionSource: 'facilitator',
      choice: { ambiguity: 'Can the Pallas move?', source: 'Rulebook', decision: 'Yes.', audience: 'selected-player',
        recipientUid: holderUid, supersedesCallId: null },
      result: { status: 'committed', sessionId: 's1', callId: 'call-1', revision: 2, audience: 'selected-player',
        recipientUid: holderUid, actorUid: 'gm-1', label: 'FACILITATOR RULE CALL' } },
  ]));

  expect(receiptRows(/Fighter wing count/, 'Choice')).toEqual({ wing: 'Fighter Wing Bravo', count: '3' });
  expect(receiptRows(/Fighter wing count/, 'Committed result')).toEqual({ status: 'committed', wing: 'Fighter Wing Bravo',
    count: '3', capacity: '6', actor: 'Alice (AEGIS Wing Commander)', 'actor role': 'AEGIS Wing Commander', vessel: 'AEGIS',
    cycle: '4', phase: 'active', 'reply revision': '7' });
  expect(receiptRows(/Ship resource adjustment/, 'Choice')).toEqual({ ship: 'Dione', resource: 'Security Teams', delta: '-1' });
  expect(receiptRows(/Ring passage/, 'Choice')).toEqual({ code: 'N', coordinate: '4521', 'fleet group': 'Part with AEGIS',
    action: 'ring passage', ship: 'none', amount: 'none', 'research tracks': 'Jump Drive', shuttle: 'none' });
  expect(receiptRows(/Ring passage/, 'Committed result')).toEqual({ status: 'committed', 'reply revision': '3', code: 'N',
    action: 'ring passage', summary: 'The fleet crossed the Ring.', outcome: 'crossed',
    calculation: 'source: home-v1.1-candidate-N; cycle: 4; required choice: opposite side sabotage; left behind ships: Dione' });
  expect(receiptRows(/Facilitator rule call/, 'Choice')).toMatchObject({ audience: 'selected player',
    recipient: 'Alice (AEGIS Wing Commander)', 'supersedes call': 'none' });
  expect(receiptRows(/Facilitator rule call/, 'Committed result')).toEqual({ status: 'committed', 'reply revision': '2',
    audience: 'selected player', recipient: 'Alice (AEGIS Wing Commander)', actor: 'facilitator // Bridge' });
});

it('summarises scavenged stores, counter steps and a damage card instead of printing raw structures', () => {
  render(<AutomaticProcedureReceiptsPanel sessionId="s1" isGm facilitators={[{ uid: 'gm-1', id: 'bridge', name: 'Bridge laptop' }]} />);
  const publish = mocks.subscribeGmActionAuditDetails.mock.calls[0]![1] as
    (details: readonly GmActionAuditDetail[]) => void;
  act(() => publish([
    { requestId: 'scavenge-1', action: 'ship-store-scavenge', actorUid: 'gm-1', revision: 4, resolutionSource: 'facilitator',
      choice: { sourceShipId: 'dione', allocations: JSON.stringify({ aegis: { fuel: 2, water: 1 } }) },
      result: { status: 'committed', sourceShipId: 'dione', requestId: 'scavenge-1',
        transfers: [{ recipientShipId: 'aegis', resources: { fuel: 2, water: 1 } }],
        inventories: { aegis: { ore: 0, fuel: 5, food: 3, water: 4, materials: 2, securityTeams: 1 } },
        revisions: { aegis: 3, dione: 4 } } },
    { requestId: 'batch-1', action: 'ship-counter-batch', actorUid: 'gm-1', revision: 5, resolutionSource: 'facilitator',
      choice: { shipId: 'aegis', counter: 'resource', steps: '1,1,-1', resourceId: 'water', publicNote: 'Rationing.' },
      result: { amount: 5, appliedSteps: [1, 1, -1], alertRaised: false, instanceId: 'bridge', expectedRevision: 3 } },
    { requestId: 'damage-2', action: 'ship-damage', actorUid: 'gm-1', revision: 6, resolutionSource: 'server-random',
      choice: { shipId: 'aegis' },
      result: { card: { card: 'A♥', systemId: 'reactor', systemName: 'Reactor', recycleAfterResolution: true },
        recycled: true, destroyed: false } },
  ]));

  expect(receiptRows(/Ship store scavenge/, 'Choice')).toEqual({ 'source ship': 'Dione',
    allocations: 'AEGIS: Strytium Fuel 2, Water 1' });
  expect(receiptRows(/Ship store scavenge/, 'Committed result')).toEqual({ status: 'committed', 'source ship': 'Dione',
    transfers: 'AEGIS: Strytium Fuel 2, Water 1',
    inventories: 'AEGIS: Strytium Ore 0, Strytium Fuel 5, Food 3, Water 4, Materials 2, Security Teams 1',
    revisions: 'AEGIS: 3; Dione: 4' });
  expect(receiptRows(/Ship counter batch/, 'Choice')).toEqual({ ship: 'AEGIS', counter: 'resource', steps: '+1, +1, -1',
    resource: 'Water', 'public note': 'Rationing.' });
  expect(receiptRows(/Ship counter batch/, 'Committed result')).toEqual({ amount: '5', 'applied steps': '+1, +1, -1',
    'alert raised': 'no', 'facilitator console': 'Bridge laptop', 'expected revision': '3' });
  expect(receiptRows(/Ship damage/, 'Committed result')).toEqual({
    card: 'A♥ on Reactor, recycled after resolution', recycled: 'yes', destroyed: 'no' });
});
