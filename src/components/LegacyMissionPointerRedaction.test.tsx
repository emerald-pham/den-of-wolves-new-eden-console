import { act, render } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import LegacyMissionPointerRedaction from './LegacyMissionPointerRedaction';

// #461: a live facilitator's mission console asks the server once per session
// and facilitator instance to redact every pre-0.5.77 card K pointer, so no
// mission's secret roll has to be opened first. It shows nothing.
let transport: InMemoryCommandTransport;

function seed(role: 'gm' | 'player', sessionId = 's1', instanceId = 'bridge') {
  const store = useSessionStore.getState();
  store.reset();
  store.setSession({ id: sessionId, phase: 'active' } as never);
  store.setMe({ uid: 'u1', sessionId, role } as never);
  if (role === 'gm') store.setGmInstance({ id: instanceId, sessionId, uid: 'u1' } as never);
  useSessionStore.setState({ connection: 'live', sessionSnapshotFreshness: 'server' });
}

function mount() {
  return render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <LegacyMissionPointerRedaction />
  </CommandClientContext.Provider>);
}

beforeEach(() => {
  transport = createInMemoryCommandTransport((callable, payload) => {
    if (callable !== 'redactLegacyAwayMissionPointers') throw new Error(`Unexpected ${callable}`);
    return { sessionId: payload.sessionId, redactedPointers: 2 };
  });
});

it('asks once per session and facilitator instance, and renders nothing', async () => {
  seed('gm', 'redaction-once');
  const first = mount();
  await act(async () => { await Promise.resolve(); });
  expect(first.container).toBeEmptyDOMElement();
  first.unmount();
  mount();
  await act(async () => { await Promise.resolve(); });

  expect(transport.calls).toEqual([{ callable: 'redactLegacyAwayMissionPointers',
    payload: { sessionId: 'redaction-once', instanceId: 'bridge' } }]);
});

it('never asks for a player console', async () => {
  seed('player', 'redaction-player');
  mount();
  await act(async () => { await Promise.resolve(); });

  expect(transport.calls).toEqual([]);
});
