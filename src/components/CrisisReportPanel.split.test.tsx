import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import type { CrisisReport } from '@/types/crisis';
import CrisisReportPanel from './CrisisReportPanel';

// While the fleet is split (#649) a report for another part is denied, which
// ends the listener; the panel opens it again so a later report still arrives.

const subscribers = vi.hoisted(() => ({ calls: [] as { next: (report: CrisisReport | null) => void; error?: () => void }[] }));
vi.mock('@/lib/firestore', () => ({
  subscribeCrisisReport: vi.fn((_id: string, next: (report: CrisisReport | null) => void, error?: () => void) => {
    subscribers.calls.push({ next, ...(error ? { error } : {}) }); return vi.fn();
  }),
  subscribeCivilUnrestPublic: vi.fn(() => vi.fn()),
  subscribeCivilUnrestPublicShips: vi.fn(() => vi.fn()),
  subscribeCivilUnrestGrievance: vi.fn(() => vi.fn()),
}));
vi.mock('@/lib/sessionService', () => ({ submitCivilUnrestGrievance: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers();
  subscribers.calls = [];
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Table', joinCode: '1234', phase: 'active', ownerUid: 'gm',
    createdAt: '', updatedAt: '' }, { uid: 'u1', sessionId: 's1', displayName: 'Crew', role: 'player', seatId: null, joinedAt: '' });
});
afterEach(() => vi.useRealTimers());

it('opens the report listener again after the rules end it, and shows a report that later reaches this part', () => {
  render(<CrisisReportPanel />);
  expect(subscribers.calls).toHaveLength(1);

  act(() => { subscribers.calls[0]!.next(null); subscribers.calls[0]!.error?.(); });
  act(() => { vi.advanceTimersByTime(15_000); });
  expect(subscribers.calls).toHaveLength(2);

  act(() => subscribers.calls[1]!.next({ sessionId: 's1', crisisId: 'outbreak-2', state: 'delivered', revision: 3,
    title: 'Disease outbreak', body: 'The outbreak reaches this part.' }));
  expect(screen.getByRole('region', { name: 'Fleet crisis report' })).toHaveTextContent('The outbreak reaches this part.');
});
