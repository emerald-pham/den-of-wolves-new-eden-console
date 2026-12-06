// Mounts real callable-backed panels for the 200% text checks in
// console-large-text.browser.test.mjs: the candidate discoveries and
// preparation panel inside a ship's identity panel, and the facilitator away
// mission workspace with its secret roll, and the shared focus dialog with a
// role brief's facilitator call (#617), and the AEGIS Battle Sheet panels the
// Admiral or Executive Officer reads, the Wolf Commander's targeting panel and
// the facilitator's attack decision summary, from prepared views (typography
// review 0.5.90), and the crew's Deep Nebula long jump with its Nebula
// preparation note (#613). The check's Vite server replaces the
// candidate service with a fixed workspace; GM reads go to an in-memory
// command transport, so no fleet link is needed. The pursuit tracker scenes
// show its word states (#655) in a ship console's status rail, which a saved
// offline view cannot, because the pursuit value arrives only from the fleet.
// The Boa's Scrap Strike source choice (#617) sits in the Boa shuttle console's
// workspace, from a prepared view: its choice needs a live Wolf attack member view.
// The Dione's Maliades Medium and Short Range choices (#617) come from prepared views, and
// the facilitator's failed-jump adjudication reads its list from the check's stubbed service.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import AegisBattleSheetNotice from '../src/components/AegisBattleSheetNotice';
import { AegisCommandAndControlPanelView } from '../src/components/AegisCommandAndControlPanel';
import { AegisEnrichedWarheadPanelView } from '../src/components/AegisEnrichedWarheadPanel';
import CandidateRevealPanel from '../src/components/CandidateRevealPanel';
import FocusDialog from '../src/components/FocusDialog';
import GmAwayMissionLifecycleWorkspace from '../src/components/GmAwayMissionLifecycleWorkspace';
import GmWolfDecisionSummary from '../src/components/GmWolfDecisionSummary';
import NebulaJumpPanel from '../src/components/NebulaJumpPanel';
import PursuitTracker from '../src/components/PursuitTracker';
import { WolfCommanderTargetingPanelView } from '../src/components/WolfCommanderTargetingPanel';
import { WolfRangeActionPanelView } from '../src/components/WolfRangeActionPanel';
import { WolfRangeSupportActionPanelView } from '../src/components/WolfRangeSupportActionPanel';
import { DioneMaliadesRangeActionPanelView } from '../src/components/DioneMaliadesRangeActions';
import JumpFailureAdjudicationPanel from '../src/components/JumpFailureAdjudicationPanel';
import { createCommandClient } from '../src/lib/commandClient';
import { CommandClientContext } from '../src/lib/commandClientContext';
import { createInMemoryCommandTransport } from '../src/lib/inMemoryCommandTransport';
import { useSessionStore } from '../src/store/useSessionStore';
import type { WolfRangeActionChoiceView } from '../src/types/game';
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

// The crew's Deep Nebula long jump inside a ship's identity panel, as ShipConsole
// places it: one ship already lost with its open face (613-A-parity), and the
// reader's own ship still to jump. Its workspace read comes from the in-memory transport.
const NEBULA_WORKSPACE = {
  type: 'nebula-jump-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 5, coordinate: '0408', edition: 'home',
  ships: [
    { shipId: 'refinery-124', status: 'lost', canAttempt: false, result: { outcome: 'lost', face: 2, fuelSpent: 6, cycle: 4 } },
    { shipId: 'aegis', status: 'awaiting', canAttempt: true, fuelCost: 6, revision: 2 },
  ],
};
function nebulaScene(): React.ReactElement {
  const session = { ...baseSession, currentGroupCandidateReveals: { groupId: 'fleet-1', revision: 3, candidateReveals: [
    { code: 'O', title: 'Deep Nebula' }] } };
  const store = useSessionStore.getState();
  store.setIdentity(session as never, player as never);
  store.setConnection('live');
  store.setSessionSnapshotFreshness('server');
  return (
    <main className="ship-console ship-console--aegis ship-console--gameplay">
      <section className="ship-console__identity" aria-labelledby="ship-name">
        <h1 className="ship-console__name" id="ship-name"
          style={{ '--ship-name-longest-word': 5 } as React.CSSProperties}>AEGIS</h1>
        <NebulaJumpPanel />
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

// The AEGIS Battle Sheet as the Admiral reads it with no Executive Officer seated
// (#628), inside the ship console's identity panel as ShipConsole places it, then
// the Wolf Commander's targeting panel inside a role brief, as RoleBrief places it
// for the replacement Commander, and the facilitator's decision summary.
// Callbacks do nothing: these views only show prepared choices.
function battleSheetScene(): React.ReactElement {
  const ignore = () => undefined;
  const deadlineAt = '2026-12-01T12:10:00.000Z';
  const range: WolfRangeActionChoiceView = {
    type: 'wolf-range-action-choice-view', sessionId: 's1', turn: 2, revision: 4, currentStep: 'long-range',
    range: 'long-range', choiceStatus: 'pending', deadlineAt,
    eligibleActions: [{ actionId: 'missile-long', sourceId: 'aegis-missile-launchers', range: 'long-range' }],
    hitSlots: [], contacts: [
      { contactId: 'contact-1', targetShipId: 'aegis', available: true },
      { contactId: 'contact-2', targetShipId: 'dione', available: true },
    ],
  };
  const players = [{ uid: 'admiral-1', displayName: 'Rowan Admiral', sessionId: 's1', role: 'player' as const,
    seatId: 'admiral', joinedAt: STAMP }];
  return (
    <>
      <main className="ship-console ship-console--aegis ship-console--gameplay">
        <section className="ship-console__identity" aria-labelledby="ship-name">
          <h1 className="ship-console__name" id="ship-name"
            style={{ '--ship-name-longest-word': 5 } as React.CSSProperties}>AEGIS</h1>
          <AegisBattleSheetNotice />
          <AegisEnrichedWarheadPanelView view={{ type: 'aegis-enriched-warhead-view', sessionId: 's1', attackId: 'attack-1',
            turn: 2, revision: 4, choiceStatus: 'pending', eligible: true, oreCost: 5 }}
            onChoose={ignore} onRefresh={ignore} />
          <AegisCommandAndControlPanelView view={{ type: 'aegis-command-and-control-view', sessionId: 's1', turn: 2,
            revision: 4, eligible: true, commanderAssigned: true, rerollsFinalized: true, targets: [
              { rosterIndex: 0, shipId: 'wolf-fighter-wing' }, { rosterIndex: 1, shipId: 'wolf-assault-transport' },
              { rosterIndex: 2, shipId: 'wolf-cruiser' }] }}
            onRedirect={ignore} onPass={ignore} onRefresh={ignore} />
          <WolfRangeActionPanelView view={range} onUseActions={ignore} onPass={ignore} onAssignTargets={ignore} />
          <WolfRangeActionPanelView view={{ ...range, revision: 5, choiceStatus: 'targets-required',
            hitSlots: [{ actionId: 'missile-long', count: 2 }] }}
            onUseActions={ignore} onPass={ignore} onAssignTargets={ignore} />
        </section>
      </main>
      <div className="role-brief-screen">
        <article className="role-brief cic-frame">
          <WolfCommanderTargetingPanelView view={{ type: 'wolf-commander-targeting-view', sessionId: 's1', turn: 2,
            revision: 3, currentStep: 'targeting', rerollsFinalized: false, rolls: [
              { rosterIndex: 0, shipId: 'wolf-fighter-wing', die: 2, target: 'dione' },
              { rosterIndex: 1, shipId: 'wolf-assault-transport', die: 5, target: 'shepherd' }],
            eligibleRerollIndexes: [0, 1], rerolledIndexes: [] }}
            onReroll={ignore} onFinish={ignore} onRefresh={ignore} />
        </article>
      </div>
      <GmWolfDecisionSummary currentStep="long-range" players={players} available summary={{
        battleSheetOperator: 'admiral',
        enrichedWarheads: { status: 'pending', actors: [{ uid: 'admiral-1', connected: true }] },
        commander: { status: 'committed', actors: [] },
        commandAndControl: { status: 'unavailable', actors: [], reason: 'no-current-admiral' },
        forceField: { status: 'pending' },
        range: { range: 'long-range', status: 'pending', actors: [{ uid: 'admiral-1', connected: true }], actionCount: 1 },
      }} />
    </>
  );
}

// The Boa holder's Medium Range Scrap Strike choice, as ShuttleConsoleTemplate places it in
// the Boa console's workspace, with live contacts to target.
function boaSupportScene(): React.ReactElement {
  const ignore = () => undefined;
  return (
    <main className="ship-console ship-console--gameplay shuttle-console">
      <section className="ship-console__identity" aria-labelledby="shuttle-name">
        <h1 className="ship-console__name" id="shuttle-name"
          style={{ '--ship-name-longest-word': 3 } as React.CSSProperties}>BOA</h1>
      </section>
      <section className="console-workspace" aria-label="Boa workspace">
        <WolfRangeSupportActionPanelView onUse={ignore} onPass={ignore} view={{
          type: 'wolf-range-support-action-choice-view', sessionId: 's1', attackId: 'attack-1', turn: 2, revision: 4,
          range: 'medium-range', sourceId: 'boa', actorRoleId: 'capybara-recycler', choiceStatus: 'pending',
          eligible: true, actionAvailable: true, scrapAvailable: 3, deadlineAt: '2026-12-01T12:10:00.000Z',
          contacts: [
            { contactId: 'local-contact-1', targetShipId: 'aegis', available: true },
            { contactId: 'local-contact-2', targetShipId: 'refinery-124', available: true },
          ] }} />
      </section>
    </main>
  );
}

// The Dione's Maliades Medium and Short Range choices, as the Escort Wing range panel places
// them in the Dione console, with three contacts to target.
function maliadesRangeScene(): React.ReactElement {
  const ignore = () => undefined;
  const targets = [
    { instanceId: 'local-contact-1', label: 'Wolf raider contact 1', targetNumber: 4 },
    { instanceId: 'local-contact-2', label: 'Wolf raider contact 2', targetNumber: 5 },
    { instanceId: 'local-wing-1', label: 'Wolf fighter wing 1', targetNumber: 3 },
  ];
  const view = (range: 'medium-range' | 'short-range') => ({ type: 'dione-maliades-range-action-view' as const,
    sessionId: 's1', attackId: 'attack-1', turn: 2, revision: 4, range, choiceStatus: 'pending' as const, damage: 0,
    destroyed: false, launched: true, targets });
  return (
    <main className="ship-console ship-console--gameplay">
      <section className="ship-console__identity" aria-labelledby="ship-name">
        <h1 className="ship-console__name" id="ship-name"
          style={{ '--ship-name-longest-word': 5 } as React.CSSProperties}>DIONE</h1>
      </section>
      <section className="console-workspace" aria-label="Dione workspace">
        <DioneMaliadesRangeActionPanelView writable view={view('medium-range')}
          onResolveMedium={ignore} onResolveShort={ignore} />
        <DioneMaliadesRangeActionPanelView writable view={view('short-range')}
          onResolveMedium={ignore} onResolveShort={ignore} />
      </section>
    </main>
  );
}

// The facilitator's failed-jump adjudication in the facilitator console; its list comes from
// the check's stubbed service once Check failed jumps is pressed.
function jumpFailureScene(): React.ReactElement {
  return (
    <main className="gm-console">
      <JumpFailureAdjudicationPanel active />
    </main>
  );
}

type TrackerScene = 'tracker-holding' | 'tracker-deciding' | 'tracker-offered';

function trackerScene(scene: TrackerScene) {
  return (
    <main className="ship-console ship-console--aegis">
      <aside className="ship-console__instruments" aria-label="AEGIS instruments">
        <PursuitTracker currentTurn={3} shipId="aegis" shipName="AEGIS" shipCoordinate="1096"
          pursuitDistance={1} pursuitValue={scene === 'tracker-holding' ? 6 : 10}
          emergencyWindowStatus={scene === 'tracker-deciding' ? 'awaiting-gm-decision'
            : scene === 'tracker-offered' ? 'offered' : undefined}
          pursuitSiteRule={scene === 'tracker-holding' ? 'holds' : undefined} />
      </aside>
    </main>
  );
}

export function mountLargeTextPanel(host: HTMLElement,
  scene: 'candidate' | 'gm-secret-roll' | 'focus-dialog' | 'battle-sheet' | 'nebula' | 'boa-support'
    | 'maliades-range' | 'jump-failure' | TrackerScene): void {
  const transport = createInMemoryCommandTransport((callable) => {
    if (scene === 'nebula' && callable === 'getNebulaJumpWorkspace') return NEBULA_WORKSPACE;
    throw Object.assign(new Error('No reply in this harness.'), { code: 'functions/unavailable' });
  });
  const ui = scene.startsWith('tracker-') ? trackerScene(scene as TrackerScene)
    : scene === 'candidate' ? candidateScene()
    : scene === 'nebula' ? nebulaScene()
    : scene === 'boa-support' ? boaSupportScene()
    : scene === 'maliades-range' ? maliadesRangeScene()
    : scene === 'jump-failure' ? jumpFailureScene()
    : scene === 'focus-dialog' ? focusDialogScene()
      : scene === 'battle-sheet' ? battleSheetScene() : gmSecretRollScene();
  createRoot(host).render(
    <HashRouter>
      <CommandClientContext.Provider value={createCommandClient(transport)}>{ui}</CommandClientContext.Provider>
    </HashRouter>,
  );
}
