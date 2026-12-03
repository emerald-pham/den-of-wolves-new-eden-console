// Mounts the real station chooser (Roles) under the real station-loss notice,
// as App shows them after a station is lost with a queued action not completed,
// for the rendered reachability check in station-reselect-notice.browser.test.mjs
// (#461 story 49).
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import CommunicationError from '../src/components/CommunicationError';
import SessionMode from '../src/routes/SessionMode';
import { DEFAULT_ACTIVE_ROLE_IDS } from '../src/data/roles';
import { useSessionStore } from '../src/store/useSessionStore';
import '../src/index.css';

export function mountStationReselectNotice(host: HTMLElement): void {
  const now = new Date().toISOString();
  const store = useSessionStore.getState();
  store.setIdentity({
    id: 'reselect', name: 'Reselect review', joinCode: '4821', phase: 'active', ownerUid: 'gm1',
    createdAt: now, updatedAt: now, currentTurn: 2, activeRoleIds: [...DEFAULT_ACTIVE_ROLE_IDS],
  }, {
    uid: 'reselect-player', sessionId: 'reselect', displayName: 'Returning player', role: 'player', seatId: null,
    activeConsoleRoleId: null, joinedAt: now,
  });
  store.setConnection('live');
  store.setSessionSnapshotFreshness('server');
  store.setCommunicationError({
    kind: 'station-selection-required', code: 'permission-denied',
    message: 'Your previous station is no longer available. Return to station select and reselect your role.',
    issuedAt: now, queuedCommandNotCompleted: true,
  });
  createRoot(host).render(
    React.createElement(MemoryRouter, { initialEntries: ['/console'] },
      React.createElement(SessionMode, { mode: 'console' }),
      React.createElement(CommunicationError)),
  );
}
