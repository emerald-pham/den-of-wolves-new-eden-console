// Mounts real callable-backed panels for the 200% text checks in
// console-large-text.browser.test.mjs: the candidate discoveries and
// preparation panel inside a ship's identity panel, and the facilitator away
// mission workspace with its secret roll, and the shared focus dialog with a
// role brief's facilitator call (#617). The check's Vite server replaces the
// candidate service with a fixed workspace; GM reads go to an in-memory
// command transport, so no fleet link is needed.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import CandidateRevealPanel from '../src/components/CandidateRevealPanel';
import FocusDialog from '../src/components/FocusDialog';
import GmAwayMissionLifecycleWorkspace from '../src/components/GmAwayMissionLifecycleWorkspace';
import { createCommandClient } from '../src/lib/commandClient';
import { CommandClientContext } from '../src/lib/commandClientContext';
import { createInMemoryCommandTransport } from '../src/lib/inMemoryCommandTransport';
import { useSessionStore } from '../src/store/useSessionStore';
import '../src/index.css';
import '../src/routes/arrival.css';

const STAMP = '2026-12-01T12:00:00.000Z';
const baseSession = {
  id: 's1', name: 'Large text review', joinCode: '1234', phase: 'active', ownerUid: 'owner', currentTurn: 5,
  createdAt: STAMP, updatedAt: STAMP, activeVesselIds: ['aegis', 'refinery-124', 'icebreaker', 'shepherd'],
  activeRoleIds: ['admiral'],
};
const player = {
  uid: 'u1', sessionId: 's1', displayName: 'Reviewer', role: 'player', seatId: 'admiral', assignedRoleId: 'admiral',
  activeConsoleRoleId: 'admiral', fleetGroupId: 'fleet-1', joinedAt: STAMP,
};

function candidateScene(): React.ReactElement {
  const session = { ...baseSession, currentGroupCandidateReveals: { groupId: 'fleet-1', revision: 3, candidateReveals: [
    { code: 'N', title: 'Ancient Jump Ring' }, { code: 'P', title: 'Ancient Space Station' }] } };
  const store = useSessionStore.getState();
  store.setIdentity(session as never, player as never);
  store.setConnection('live');
  store.setSessionSnapshotFreshness('server');
  return (
    <main className="ship-console ship-console--aegis ship-console--gameplay">
      <section className="ship-console__identity" aria-labelledby="ship-name">
        <h1 className="ship-console__name" id="ship-name"
          style={{ '--ship-name-longest-word': 5 } as React.CSSProperties}>AEGIS</h1>
        <CandidateRevealPanel session={session as never} player={player as never} sessionSnapshotFreshness="server" />
      </section>
    </main>
  );
}

function gmSecretRollScene(): React.ReactElement {
  const publicState = {
    missionId: 'mission-1', groupId: 'fleet-1', siteCode: 'K', revision: 4, phase: 'resolved', status: 'resolved',
    overrun: false, missionLeaderUid: 'alice', participantCount: 1,
    opportunities: [{ id: 'K-1', label: 'Derelict reactor salvage' }], requestCounts: [], outcomes: null,
    rewards: [{ opportunityId: 'K-1', branch: 'success', resources: { food: 2 }, effects: [], bulkHaulageApplied: false }],
    specialRewards: null, custody: { status: 'mission-leader', holderUid: 'alice', shipId: null },
    legalDropOffShipIds: ['aegis'],
  };
  const store = useSessionStore.getState();
  store.setSession({ ...baseSession, shipFleetGroupIds: { icebreaker: 'fleet-1', 'refinery-124': 'fleet-2' },
    shipActionClosures: { aegis: { reason: 'reached-new-eden', via: 'ring', cycle: 3 } },
    shipDamage: { shepherd: { destroyed: true, damagedSystemIds: [] } } } as never);
  store.setMe({ uid: 'gm1', sessionId: 's1', role: 'gm' } as never);
  store.setGmInstance({ id: 'bridge', sessionId: 's1', uid: 'gm1', claimedAt: STAMP } as never);
  store.setConnection('live');
  store.setSessionSnapshotFreshness('server');
  store.setGmAwayMissionHandPointers([{ sessionId: 's1', participantUid: 'alice', missionId: 'mission-1',
    handId: 'hand-1', phase: 'resolved', revision: 4, discarded: true, lifecyclePublicState: publicState } as never]);
  return <GmAwayMissionLifecycleWorkspace />;
}

// The role brief's facilitator call: the shared FocusDialog with its own title,
// description and a rule call, as a player reads it.
function focusDialogScene(): React.ReactElement {
  return (
    <FocusDialog
      open
      title="Facilitator call"
      description="New guidance for the role assignment on this current player identity."
      onClose={() => undefined}
    >
      <section>
        <h3>Ration distribution // facilitator ruling</h3>
        <p>Question // Does a destroyed shuttle still count toward the fleet's crew capacity this cycle?</p>
        <p>Source // Facilitator interpretation of the maintenance procedure</p>
        <p>Decision // Crew aboard a destroyed shuttle are removed before rations are distributed.</p>
      </section>
    </FocusDialog>
  );
}

export function mountLargeTextPanel(host: HTMLElement, scene: 'candidate' | 'gm-secret-roll' | 'focus-dialog'): void {
  const transport = createInMemoryCommandTransport(() => {
    throw Object.assign(new Error('No reply in this harness.'), { code: 'functions/unavailable' });
  });
  const ui = scene === 'candidate' ? candidateScene()
    : scene === 'focus-dialog' ? focusDialogScene() : gmSecretRollScene();
  createRoot(host).render(
    <HashRouter>
      <CommandClientContext.Provider value={createCommandClient(transport)}>{ui}</CommandClientContext.Provider>
    </HashRouter>,
  );
}
