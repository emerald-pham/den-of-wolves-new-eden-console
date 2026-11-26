// Mounts the two real console notices the way App does, as siblings in the app
// root, for the rendered no-overlap check in console-notices.browser.test.mjs.
// The check's Vite server stubs the turn-phase transport so the airspace notice
// appears without a fleet link.
import React from 'react';
import { createRoot } from 'react-dom/client';
import CommunicationError from '../src/components/CommunicationError';
import TurnPhaseCoordinator from '../src/components/TurnPhaseCoordinator';
import { useSessionStore } from '../src/store/useSessionStore';
import '../src/index.css';
import '../src/routes/arrival.css';

export function mountConsoleNotices(host: HTMLElement): void {
  const now = Date.now();
  const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();
  const store = useSessionStore.getState();
  store.setIdentity({
    id: 'notices', name: 'Notice review', joinCode: '4821', phase: 'active', ownerUid: 'notice-player',
    createdAt: at(-60 * 60_000), updatedAt: at(-60 * 60_000), currentTurn: 2,
    turnPhase: {
      turn: 2,
      // The window closed while this console slept, so the handoff is refused as lapsed.
      teamPhaseEndsAt: at(-30 * 60_000),
      openAirspaceEndsAt: at(-15 * 60_000),
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  }, {
    uid: 'notice-player', sessionId: 'notices', displayName: 'Notice reviewer', role: 'player', seatId: null,
    joinedAt: at(-60 * 60_000),
  });
  store.setConnection('live');
  store.setCommunicationError({
    kind: 'unavailable-service', code: 'unavailable',
    message: 'The fleet service is temporarily unavailable. Reconnect and retry.',
  });
  createRoot(host).render(
    React.createElement('div', { 'data-motion': 'full' },
      React.createElement(CommunicationError),
      React.createElement(TurnPhaseCoordinator)),
  );
}
