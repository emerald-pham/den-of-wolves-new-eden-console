import { act, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import PdfNewsRelayAuditLog from './PdfNewsRelayAuditLog';
import type { PdfNewsRelayAudit } from '@/lib/firestore';
import { useSessionStore } from '@/store/useSessionStore';

it('shows the facilitator each P.D.F. relay with its time, Colonel role, group, text and Press hand-off', () => {
  let push: (audits: readonly PdfNewsRelayAudit[] | null) => void = () => undefined;
  const stop = vi.fn();
  const subscribe = vi.fn((_sessionId: string, onAudits: typeof push) => { push = onAudits; return stop; });
  const view = render(<PdfNewsRelayAuditLog sessionId="s1" subscribe={subscribe} />);

  const log = screen.getByRole('region', { name: 'P.D.F. news relay record' });
  act(() => push([]));
  expect(within(log).getByText('No P.D.F. Colonel relay has been sent.')).toBeVisible();
  act(() => push([{ requestId: 'relay-1', actorRoleId: 'refinery-124-pdf-colonel', groupId: 'fleet-2', cycle: 4,
    text: 'Raiders sighted near the refinery.', handedToPress: true, createdAt: '2026-11-05T20:00:00.000Z' }]));
  const entry = within(log).getByRole('listitem');
  expect(entry).toHaveTextContent(/cycle 4 \/\/ P\.D\.F\. Colonel \/\/ Part of the fleet \/\/ Raiders/i);
  expect(entry).toHaveTextContent('Raiders sighted near the refinery.');
  expect(entry).toHaveTextContent(/handed to the Press/i);
  expect(within(entry).getByText((_, element) => element?.tagName === 'TIME')).toHaveAttribute('datetime', '2026-11-05T20:00:00.000Z');
  act(() => push(null));
  expect(within(log).getByRole('status')).toHaveTextContent(/unavailable/i);
  view.unmount();
  expect(stop).toHaveBeenCalledOnce();
  expect(subscribe).toHaveBeenCalledWith('s1', expect.any(Function));
});

it('reopens after an expired facilitator’s listener is denied and shows the relay record after the next accepted resume', () => {
  useSessionStore.getState().reset();
  useSessionStore.setState({ me: { uid: 'gm', sessionId: 's1', role: 'gm', connectionGeneration: 2 } as never });
  // A fake listener: a denied read reports the record unavailable and ends; it delivers nothing more.
  const listeners: Array<{ push: (audits: readonly PdfNewsRelayAudit[] | null) => void; ended: boolean }> = [];
  const subscribe = (_sessionId: string, push: (audits: readonly PdfNewsRelayAudit[] | null) => void) => {
    const listener = { push, ended: false };
    listeners.push(listener);
    return () => { listener.ended = true; };
  };
  const deliver = (audits: readonly PdfNewsRelayAudit[] | null) => listeners.filter((listener) => !listener.ended)
    .forEach((listener) => { listener.push(audits); if (audits === null) listener.ended = true; });
  render(<PdfNewsRelayAuditLog sessionId="s1" subscribe={subscribe} />);
  act(() => deliver([]));

  act(() => deliver(null));
  act(() => useSessionStore.setState((state) => ({ me: { ...state.me!, connectionGeneration: 3 } as never })));
  act(() => deliver([{ requestId: 'relay-2', actorRoleId: 'refinery-124-pdf-colonel', groupId: 'fleet-2', cycle: 5,
    text: 'Relay sent while the facilitator was away.', handedToPress: false, createdAt: '2026-11-05T21:00:00.000Z' }]));

  const log = screen.getByRole('region', { name: 'P.D.F. news relay record' });
  expect(within(log).getByRole('listitem')).toHaveTextContent('Relay sent while the facilitator was away.');
  expect(within(log).queryByRole('status')).not.toBeInTheDocument();
});

it('retries a record the facilitator is not entitled to at most once per accepted resume', () => {
  useSessionStore.getState().reset();
  useSessionStore.setState({
    session: { id: 's1', updatedAt: '2026-11-05T20:00:00.000Z' } as never,
    me: { uid: 'gm', sessionId: 's1', role: 'gm', displayName: 'Facilitator', connectionGeneration: 2 } as never,
  });
  // A fake listener the rules always deny: each read attempt reports the record unavailable and ends.
  const attempts: string[] = [];
  const subscribe = (sessionId: string, push: (audits: readonly PdfNewsRelayAudit[] | null) => void) => {
    attempts.push(sessionId);
    push(null);
    return () => undefined;
  };
  render(<PdfNewsRelayAuditLog sessionId="s1" subscribe={subscribe} />);
  expect(screen.getByRole('status')).toHaveTextContent(/unavailable/i);

  // Ordinary session and facilitator updates do not retry the denied read.
  act(() => useSessionStore.setState((state) => ({
    session: { ...state.session!, updatedAt: '2026-11-05T20:05:00.000Z' },
    me: { ...state.me!, displayName: 'Renamed facilitator' },
  })));
  expect(attempts).toEqual(['s1']);

  // The next accepted resume retries it once.
  act(() => useSessionStore.setState((state) => ({ me: { ...state.me!, connectionGeneration: 3 } as never })));
  expect(attempts).toEqual(['s1', 's1']);
  expect(screen.getByRole('status')).toHaveTextContent(/unavailable/i);
});

it('says the relay record is still loading, not that no relay was sent, until the record arrives (#672 N3)', () => {
  let push: (audits: readonly PdfNewsRelayAudit[] | null) => void = () => undefined;
  const subscribe = (_sessionId: string, onAudits: typeof push) => { push = onAudits; return () => undefined; };
  render(<PdfNewsRelayAuditLog sessionId="s1" subscribe={subscribe} />);

  const log = screen.getByRole('region', { name: 'P.D.F. news relay record' });
  expect(within(log).queryByText('No P.D.F. Colonel relay has been sent.')).not.toBeInTheDocument();
  expect(within(log).getByRole('status')).toHaveTextContent('Checking the relay record…');

  act(() => push([]));
  expect(within(log).getByText('No P.D.F. Colonel relay has been sent.')).toBeVisible();
  expect(within(log).queryByText('Checking the relay record…')).not.toBeInTheDocument();
});

it('names each relay\'s part of the fleet by its ships, never by its internal group id (#617 P6)', () => {
  useSessionStore.getState().reset();
  const relay = (requestId: string, groupId: string, text: string): PdfNewsRelayAudit => ({ requestId,
    actorRoleId: 'refinery-124-pdf-colonel', groupId, cycle: 3, text, handedToPress: false,
    createdAt: '2026-11-05T20:00:00.000Z' });
  const relays = [relay('relay-1', 'fleet-1', 'Docking ring secure.'), relay('relay-2', 'fleet-2', 'Curfew lifted.'),
    relay('relay-3', 'fleet-3', 'Signal from a part no longer listed.')];
  let push: (audits: readonly PdfNewsRelayAudit[] | null) => void = () => undefined;
  const subscribe = (_sessionId: string, onAudits: typeof push) => { push = onAudits; return () => undefined; };
  const setFleet = (shipFleetGroupIds: Record<string, string>) => act(() => useSessionStore.setState({
    session: { id: 's1', activeVesselIds: ['aegis', 'shepherd', 'refinery-124'], shipFleetGroupIds } as never,
  }));
  setFleet({ aegis: 'fleet-1', shepherd: 'fleet-2', 'refinery-124': 'fleet-1' });
  render(<PdfNewsRelayAuditLog sessionId="s1" subscribe={subscribe} />);
  act(() => push(relays));

  const log = screen.getByRole('region', { name: 'P.D.F. news relay record' });
  const entries = () => within(log).getAllByRole('listitem');
  expect(entries()[0]).toHaveTextContent('Cycle 3 // P.D.F. Colonel // Part with AEGIS and Refinery 124 // Docking ring secure.');
  expect(entries()[1]).toHaveTextContent('Cycle 3 // P.D.F. Colonel // Part with Shepherd // Curfew lifted.');
  expect(entries()[2]).toHaveTextContent('Cycle 3 // P.D.F. Colonel // Part of the fleet // Signal from a part no longer listed.');
  expect(log).not.toHaveTextContent(/fleet-\d/i);

  // Once the parts rejoin, a part that holds every ship reads as the whole fleet.
  setFleet({ aegis: 'fleet-1', shepherd: 'fleet-1', 'refinery-124': 'fleet-1' });
  expect(entries()[0]).toHaveTextContent('Cycle 3 // P.D.F. Colonel // Whole fleet // Docking ring secure.');
  expect(entries()[1]).toHaveTextContent('Cycle 3 // P.D.F. Colonel // Part of the fleet // Curfew lifted.');
  expect(log).not.toHaveTextContent(/fleet-\d/i);
});

it('names a relay by the ships its part held when it was sent, whatever the fleet looks like now (#672)', () => {
  useSessionStore.getState().reset();
  const relay = (requestId: string, text: string, part: Partial<PdfNewsRelayAudit>): PdfNewsRelayAudit => ({ requestId,
    actorRoleId: 'refinery-124-pdf-colonel', groupId: 'fleet-1', cycle: 3, text, handedToPress: false,
    createdAt: '2026-11-05T20:00:00.000Z', ...part });
  let push: (audits: readonly PdfNewsRelayAudit[] | null) => void = () => undefined;
  const subscribe = (_sessionId: string, onAudits: typeof push) => { push = onAudits; return () => undefined; };
  // Now the parts have rejoined: fleet-1 holds every ship in play.
  useSessionStore.setState({ session: { id: 's1', activeVesselIds: ['aegis', 'shepherd', 'refinery-124'],
    shipFleetGroupIds: { aegis: 'fleet-1', shepherd: 'fleet-1', 'refinery-124': 'fleet-1' } } as never });
  render(<PdfNewsRelayAuditLog sessionId="s1" subscribe={subscribe} />);
  act(() => push([
    relay('relay-1', 'Sent while split.', { partShipIds: ['refinery-124', 'aegis'], wholeFleet: false }),
    relay('relay-2', 'Sent while whole.', { partShipIds: ['aegis', 'shepherd', 'refinery-124'], wholeFleet: true }),
    relay('relay-3', 'Sent before ships were stored.', {}),
  ]));

  const entries = within(screen.getByRole('region', { name: 'P.D.F. news relay record' })).getAllByRole('listitem');
  expect(entries[0]).toHaveTextContent('Cycle 3 // P.D.F. Colonel // Part with AEGIS and Refinery 124 // Sent while split.');
  expect(entries[1]).toHaveTextContent('Cycle 3 // P.D.F. Colonel // Whole fleet // Sent while whole.');
  // An older record keeps today's naming, from the group's ships now.
  expect(entries[2]).toHaveTextContent('Cycle 3 // P.D.F. Colonel // Whole fleet // Sent before ships were stored.');
});
