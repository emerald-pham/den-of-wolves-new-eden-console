import { describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useSessionStore } from '@/store/useSessionStore';
import type { WolfAttackMemberView } from '@/types/game';
import WolfAttackStatusPanel, { WolfAttackStatusView } from './WolfAttackStatusPanel';

const view: WolfAttackMemberView = {
  type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 's1', attackId: 'wolf-attack-7',
  turn: 7, revision: 9, status: 'resolved', phase: 'active', currentStep: 'resolved', range: null,
  remainingThreatCount: 3, returningThreatCount: 1,
  deadlineAt: '2026-10-04T10:00:00.000Z', serverTime: '2026-10-04T09:59:00.000Z',
  visibility: 'members', redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'],
  results: [
    { range: 'boarding', sourceId: 'wolf-attack-damage', targetId: 'aegis', bearing: null,
      contactReference: 'AEGIS damage record', effect: 'Wolf attack applies 3 damage to AEGIS',
      outcome: { damage: 3, destroyed: false, populationLoss: 250 }, serverTime: '2026-10-04T09:58:00.000Z' },
    { range: 'boarding', sourceId: 'doctor-medical-aid', targetId: 'aegis', bearing: null,
      contactReference: 'AEGIS medical-aid result', effect: 'Doctor Medical Aid prevents 1 casualty',
      outcome: { casualtiesPrevented: 1, foodSpent: 0, waterSpent: 0 }, serverTime: '2026-10-04T09:59:00.000Z' },
    { range: 'boarding', sourceId: 'warrior-salvage-drones', targetId: 'aegis', bearing: null,
      contactReference: 'AEGIS materials', effect: 'Warrior Salvage Drones salvage from attack damage',
      outcome: { materialsGained: 2 }, serverTime: '2026-10-04T09:59:00.000Z' },
    { range: 'boarding', sourceId: 'capybara-scrap-collection', targetId: 'aegis', bearing: null,
      contactReference: 'AEGIS scrap opportunity', effect: 'Macaw collected the attack Scrap',
      outcome: { scrapGained: 1 }, serverTime: '2026-10-04T09:59:00.000Z' },
  ],
};

describe('Wolf aftermath status presenter', () => {
  it('shows combat, Doctor, salvage, and Scrap outcomes without exposing private draws', () => {
    render(<WolfAttackStatusView view={view} />);

    expect(screen.getByText(/3 damage.*250 population lost/i)).toBeVisible();
    expect(screen.getByText(/1 casualty prevented/i)).toBeVisible();
    expect(screen.getByText(/2 materials recovered/i)).toBeVisible();
    expect(screen.getByText(/1 Scrap collected/i)).toBeVisible();
    expect(screen.getByText(/3 remaining hostile ships.*1 returning next attack/i)).toBeVisible();
    expect(screen.queryByText(/damage dice|A♥|fighter-bay-alpha/i)).not.toBeInTheDocument();
  });
});

describe('Wolf aftermath status panel', () => {
  it('reopens after an expired member’s listener is denied and shows the aftermath after the next accepted resume', () => {
    useSessionStore.getState().reset();
    useSessionStore.setState({ me: { uid: 'u1', sessionId: 's1', role: 'player', connectionGeneration: 2 } as never });
    // A fake listener: a denied read reports no view and ends; it delivers nothing more.
    const listeners: Array<{ publish: (next: WolfAttackMemberView | null) => void; ended: boolean }> = [];
    const subscribe = (_sessionId: string, publish: (next: WolfAttackMemberView | null) => void) => {
      const listener = { publish, ended: false };
      listeners.push(listener);
      return () => { listener.ended = true; };
    };
    const deliver = (next: WolfAttackMemberView | null) => listeners.filter((listener) => !listener.ended)
      .forEach((listener) => { listener.publish(next); if (next === null) listener.ended = true; });
    render(<WolfAttackStatusPanel sessionId="s1" subscribe={subscribe} />);
    act(() => deliver({ ...view, status: 'declared', currentStep: 'boarding', results: [] }));

    act(() => deliver(null));
    act(() => useSessionStore.setState((state) => ({ me: { ...state.me!, connectionGeneration: 3 } as never })));
    act(() => deliver(view));

    expect(screen.getByText(/3 damage.*250 population lost/i)).toBeVisible();
  });
});

// Table parity C3: when the facilitator releases a range nobody could assign,
// the attacked part reads how many locked AEGIS hits went unassigned and why.
describe('Wolf range release result', () => {
  it('tells the attacked part that locked AEGIS hits went unassigned with no Battle Sheet operator', () => {
    render(<WolfAttackStatusView view={{ ...view, results: [
      { range: 'long', sourceId: 'aegis-missile-launchers', targetId: null, bearing: null,
        contactReference: 'No Battle Sheet operator', effect: '2 locked AEGIS hits unassigned',
        outcome: { damage: 0 }, serverTime: '2026-10-04T09:58:00.000Z' },
    ] }} />);

    expect(screen.getByText('Missile launchers: 2 locked AEGIS hits unassigned. Nobody held the AEGIS ' +
      'Battle Sheet to choose targets, so the facilitator released the range. These hits dealt no damage.'))
      .toBeVisible();
  });
});

// Table parity (A4): the AEGIS Battle Sheet goes to the battle table with the
// AEGIS (Player's Guide, "Wolf Attacks"; AEGIS Battle Sheet). A part without the
// AEGIS fights without it, and its attack view says why. The reader's own part
// is all this reveals.
describe('Wolf attack on a part without the AEGIS', () => {
  const declared: WolfAttackMemberView = { ...view, status: 'declared', currentStep: 'long-range', range: 'long',
    results: [] };
  const line = 'AEGIS is not with your part of the fleet, so this attack has no AEGIS Battle Sheet: ' +
    'no AEGIS weapons, Command and Control or Battle Sheet boarding re-rolls.';
  const seed = (partShipIds: readonly string[] | undefined) => {
    useSessionStore.getState().reset();
    useSessionStore.setState({
      me: { uid: 'u1', sessionId: 's1', role: 'player', connectionGeneration: 2 } as never,
      session: { id: 's1', activeVesselIds: ['aegis', 'dione', 'shepherd', 'quellon'],
        ...(partShipIds ? { fleetPartitionRevision: 2, broadcastAudience: { vesselIds: partShipIds } } : {}) } as never,
    });
  };
  const subscribe = (_sessionId: string, publish: (next: WolfAttackMemberView | null) => void) => {
    publish(declared);
    return () => undefined;
  };

  it('tells the attacked part why no AEGIS weapons fire', () => {
    seed(['shepherd', 'quellon']);
    render(<WolfAttackStatusPanel sessionId="s1" subscribe={subscribe} />);
    expect(screen.getByRole('region', { name: 'Wolf attack status' })).toHaveTextContent(line);
  });

  it('says nothing about the AEGIS when it is with the reader or the fleet is not split', () => {
    seed(['aegis', 'dione']);
    const { unmount } = render(<WolfAttackStatusPanel sessionId="s1" subscribe={subscribe} />);
    expect(screen.getByRole('region', { name: 'Wolf attack status' })).not.toHaveTextContent('AEGIS is not with');
    unmount();
    seed(undefined);
    render(<WolfAttackStatusPanel sessionId="s1" subscribe={subscribe} />);
    expect(screen.getByRole('region', { name: 'Wolf attack status' })).not.toHaveTextContent('AEGIS is not with');
  });
});
