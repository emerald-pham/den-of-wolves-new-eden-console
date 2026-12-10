import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const source = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
const permissionedDismantlingSource = readFileSync(
  new URL('./permissionedDismantlingCallable.ts', import.meta.url), 'utf8');
const sameTableTradeSource = readFileSync(
  new URL('./sameTableTradeCallable.ts', import.meta.url), 'utf8');
const voyage33MovementSource = readFileSync(
  new URL('./voyage33MovementCallable.ts', import.meta.url), 'utf8');
const gorgoneionSupportSource = readFileSync(new URL('./gorgoneionMissionSupportCallable.ts', import.meta.url), 'utf8');
const missionLifecycleSource = readFileSync(new URL('./awayMissionLifecycleCallable.ts', import.meta.url), 'utf8');
const smallShipJumpSource = readFileSync(new URL('./smallShipJump.ts', import.meta.url), 'utf8');
const turnInterstitialSource = readFileSync(new URL('./turnInterstitialCallable.ts', import.meta.url), 'utf8');
const unionCraftSetupSource = readFileSync(new URL('./unionCraftSetupCallable.ts', import.meta.url), 'utf8');
const candidatePathsSource = readFileSync(new URL('./candidatePaths.ts', import.meta.url), 'utf8');
const candidatePathsCallableSource = readFileSync(new URL('./candidatePathsCallable.ts', import.meta.url), 'utf8');
const boaMissionReclamationSource = readFileSync(
  new URL('./boaMissionReclamationCallable.ts', import.meta.url), 'utf8');
function sourceFunctionIn(sourceText: string, name: string): string {
  const start = sourceText.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`Missing actual terminal authority helper: ${name}`);
  const end = sourceText.indexOf('\nfunction ', start + 1);
  return sourceText.slice(start, end < 0 ? undefined : end);
}
function sourceFunction(name: string): string {
  return sourceFunctionIn(source, name);
}
const rangeStateGuard = sourceFunction('requireWolfRangeState');
const boardingSnapshotGuard = sourceFunction('wolfBoardingProtocolSnapshot') + sourceFunction('wolfBoardingDefenceInputs');
const callablePattern = /export const (\w+) = onCall/g;
const matches = [...source.matchAll(callablePattern)];
const highwallWindowGuardStart = source.indexOf('function requireLiveHighwallMiningWindow(');
const highwallWindowGuardEnd = source.indexOf('\nfunction highwallCargo(', highwallWindowGuardStart);
const highwallWindowGuard = source.slice(highwallWindowGuardStart, highwallWindowGuardEnd);

const terminalFreezeExemptions = new Set([
  // Session lifecycle, authentication, presence, and GM administration remain
  // available so a terminal session can be inspected and closed safely.
  'createSession', 'joinSession', 'resumeSession', 'loginGmAccess', 'logoutGmAccess',
  'claimGmInstance', 'setGmShipConsoleWriteGrant', 'listGmInstances', 'kickGmInstance',
  'releaseGmInstance', 'kickPlayer', 'getSessionPresence', 'refreshPresence',
  'disconnectFromSession', 'elevateToGm',
  // Setup and casting commands have their own pre-game windows. Legacy setup
  // shims always reject, and debrief mode is intentionally available afterward.
  'confirmSetup', 'setFacilitatorResponsibility', 'startGame', 'setShipPreference',
  'assignRole', 'releaseRole', 'assignLoyalty', 'setCapybaraEnabled', 'setDioneEnabled',
  'setActiveRoleEnabled', 'setActiveRoleConfiguration', 'applyRolePreset',
  'claimSeat', 'releaseSeat', 'startSinglePlayerDemo', 'setDebriefMode',
  // Server-owned terminal lifecycle: entering debrief from an authoritative
  // failure is only legal after gameplay has frozen.
  'beginSessionDebrief', 'closeSession',
  // Read-only authority projections do not mutate gameplay state.
  'getCommissarPurgeAuthority', 'getCurrentMemberSession', 'getWolfRangeActionChoice',
  'getWolfForceFieldChoice', 'getWolfBoardingDefenceChoice',
  'getWolfAmnestyView',
  // The Deep Nebula workspace is a read-only projection that must keep each
  // ship's committed attempt readable after a candidate ending closes play.
  'getNebulaJumpWorkspace',
  // The candidate workspace read keeps original Ring/Nebula/Station results
  // readable after the ending; it never writes.
  'readCandidateWorkspace',
  // The current GM's read of a committed secret mission roll. Its only write
  // replaces an old member pointer with the redacted projection, which must
  // stay possible after the game ends.
  'readAwayMissionSecretRoll',
  // The session-wide form of that pointer redaction (#461).
  'redactLegacyAwayMissionPointers',
  // #620: the current GM's read of the ships a facilitator delivery may target.
  // It writes nothing; the facilitatorDropOff command it informs keeps its own guards.
  'readFacilitatorDropOffShips',
  // Current-GM acknowledgement only records handling of a prior committed
  // sabotage clue and emits its decorative notice; it must remain drainable
  // from the terminal/debrief view without reopening gameplay mutations.
  'acknowledgeWolfHackingAlert',
]);

const terminalGuardDelegates: Readonly<Record<string, {
  readonly target: string;
  readonly source: string;
  readonly guard: string;
}>> = {
  commitAegisEnrichedWarheadChoice: {
    target: 'aegisEnrichedWarheadStartInputs(session, state)',
    source: sourceFunction('aegisEnrichedWarheadStartInputs'),
    guard: 'requireActiveGameplayPhase(session);',
  },
  assignWolfRangeTargets: {
    target: 'requireWolfRangeState(session, state, range)', source: rangeStateGuard,
    guard: 'requireActiveGameplayPhase(session);',
  },
  ...Object.fromEntries([
    'getWolfFighterRangeActionChoice', 'commitWolfFighterRangeActionChoice',
    'getWolfEscortRangeActionChoice', 'commitWolfEscortRangeActionChoice',
    'getWolfRangeSupportActionChoice',
  ].map(name => [name, {
    target: 'requireWolfRangeState(session, attack, range)', source: rangeStateGuard,
    guard: 'requireActiveGameplayPhase(session);',
  }])),
  ...Object.fromEntries(['commitWolfBoardingDefenceChoice', 'getWolfBoardingSpecialChoice'].map(name => [name, {
    // #628: the snapshot also takes the current Battle Sheet operator; #596 (596-A3): and the players whose
    // presence lapsed (0.5.97: any boarding holder, not only the operator).
    target: 'wolfBoardingProtocolSnapshot(session, state, players.docs, groups.docs, battleSheetOperator,\n      lapsedUids)',
    source: boardingSnapshotGuard, guard: 'requireActiveGameplayPhase(session);',
  }])),
  setUnionCraftStartingHost: {
    target: 'createUnionCraftStartingHostHandler({', source: unionCraftSetupSource,
    guard: 'deps.requireCastingWindow(session);',
  },
  commitWolfRangeActionChoice: {
    target: 'requireWolfRangeState(session, state, range)',
    source: source.slice(source.indexOf('function requireWolfRangeState('), source.indexOf('function ', source.indexOf('function requireWolfRangeState(') + 9)),
    guard: 'requireActiveGameplayPhase(session);',
  },
  clearTurnAdvanceInterstitial: {
    target: 'createTurnInterstitialHandler({', source: turnInterstitialSource,
    guard: 'deps.requireActiveGameplayPhase(session);',
  },
  getGorgoneionMissionSupportProjection: {
    target: 'gorgoneionMissionSupportCallables.getGorgoneionMissionSupportProjection(request)',
    source: gorgoneionSupportSource, guard: "session.get('phase') !== 'active'",
  },
  applyGorgoneionMissionSupport: {
    target: 'gorgoneionMissionSupportCallables.applyGorgoneionMissionSupport(request)',
    source: gorgoneionSupportSource, guard: "session.get('phase') !== 'active'",
  },
  commitAwayMissionLifecycleCommand: {
    target: 'awayMissionLifecycleCallables.commitAwayMissionLifecycleCommand(request)',
    source: missionLifecycleSource, guard: "sessionData.phase !== 'active'",
  },
  getSmallShipJumpWorkspace: {
    target: 'smallShipJumpCallables.getSmallShipJumpWorkspace(request)',
    source: smallShipJumpSource, guard: 'requireActiveSession(session);',
  },
  readBoaMissionReclamationWorkspace: {
    target: 'boaMissionReclamationCallables.readBoaMissionReclamationWorkspace({ auth: request.auth, data: request.data })',
    source: sourceFunctionIn(boaMissionReclamationSource, 'requireBoaActor'),
    guard: "session.get('phase') !== 'active'",
  },
  chooseBoaMissionReclamationOpportunity: {
    target: 'boaMissionReclamationCallables.chooseBoaMissionReclamationOpportunity({ auth: request.auth, data: request.data })',
    source: sourceFunctionIn(boaMissionReclamationSource, 'requireBoaActor'),
    guard: "session.get('phase') !== 'active'",
  },
  jumpSmallShip: {
    target: 'smallShipJumpCallables.jumpSmallShip(request)',
    source: smallShipJumpSource, guard: 'requireActiveSession(session);',
  },
  // A fresh candidate action needs the active phase; an exact original receipt
  // still replays after the ending.
  executeCandidateAction: {
    target: 'candidateCallables.execute(request)',
    source: candidatePathsSource, guard: "if (a.phase !== 'active' || !a.coordination)",
  },
  selectCandidateEdition: {
    target: 'candidateCallables.selectEdition(request)',
    source: candidatePathsCallableSource, guard: "if (world.a.phase !== 'active')",
  },
  readFleetGroupMessages: { target: 'groupNoteAuthority(', source, guard: 'requireActiveGameplayPhase(session);' },
  sendFleetGroupMessage: { target: 'groupNoteAuthority(', source, guard: 'requireActiveGameplayPhase(session);' },
  relayPdfColonelNews: { target: 'groupNoteAuthority(', source, guard: 'requireActiveGameplayPhase(session);' },
  proposePermissionedDismantling: {
    target: 'permissionedDismantlingCallables.proposePermissionedDismantling(request)',
    source: permissionedDismantlingSource,
    guard: 'requireActiveSession(session);',
  },
  consentToPermissionedDismantling: {
    target: 'permissionedDismantlingCallables.consentToPermissionedDismantling(request)',
    source: permissionedDismantlingSource,
    guard: 'requireActiveSession(session);',
  },
  declinePermissionedDismantling: {
    target: 'permissionedDismantlingCallables.declinePermissionedDismantling(request)',
    source: permissionedDismantlingSource,
    guard: 'requireActiveSession(session);',
  },
  revokePermissionedDismantlingConsent: {
    target: 'permissionedDismantlingCallables.revokePermissionedDismantlingConsent(request)',
    source: permissionedDismantlingSource,
    guard: 'requireActiveSession(session);',
  },
  applyPermissionedDismantling: {
    target: 'permissionedDismantlingCallables.applyPermissionedDismantling(request)',
    source: permissionedDismantlingSource,
    guard: 'requireActiveSession(session);',
  },
  attestPlayerHeldTokenBaseline: {
    target: 'sameTableTradeCallables.attestPlayerHeldTokenBaseline(request)',
    source: sameTableTradeSource,
    guard: "dependencies.requireNonterminalSessionPhase(sessionSnapshot.get('phase'));",
  },
  createSameTableTradeOffer: {
    target: 'sameTableTradeCallables.createSameTableTradeOffer(request)',
    source: sameTableTradeSource,
    guard: "dependencies.requireNonterminalSessionPhase(sessionSnapshot.get('phase'));",
  },
  acceptSameTableTradeOffer: {
    target: 'sameTableTradeCallables.acceptSameTableTradeOffer(request)',
    source: sameTableTradeSource,
    guard: "dependencies.requireNonterminalSessionPhase(sessionSnapshot.get('phase'));",
  },
  dockVoyage33: {
    target: 'voyage33MovementCallables.dockVoyage33(request)',
    source: voyage33MovementSource,
    guard: "session.get('phase') !== 'active'",
  },
  jumpVoyage33: {
    target: 'voyage33MovementCallables.jumpVoyage33(request)',
    source: voyage33MovementSource,
    guard: "session.get('phase') !== 'active'",
  },
};

function callableBody(index: number): string {
  const start = matches[index]!.index;
  const end = matches[index + 1]?.index ?? source.length;
  return source.slice(start, end);
}

/**
 * #660 census N3: a callable's own `onCall` body, ending at its closing `});`. `callableBody` runs to the next
 * exported callable, so it also holds any helper defined in between (for `revealAndroidProof`, the fleet note
 * authority and its guard), and a pin read from it can pass with the callable's own guard deleted.
 */
function ownCallableBody(index: number): string {
  const start = matches[index]!.index;
  const end = source.indexOf('\n});\n', start);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

it('classifies every callable and requires terminal guards on normal gameplay paths', () => {
  const unclassified: string[] = [];
  const unguarded: string[] = [];
  const acceptedGuards = [
    'requireActiveGameplayPhase(',
    'requireActionPhase(',
    'requireSmallShipDockingPhase(',
    "get('phase') !== 'active'",
    'validateWolfAttackDeclaration(',
    'requireLiveHighwallMiningWindow(',
  ];

  matches.forEach((match, index) => {
    const name = match[1]!;
    const body = callableBody(index);
    if (terminalFreezeExemptions.has(name)) return;
    const delegatedGuard = terminalGuardDelegates[name];
    if (delegatedGuard) {
      if (!body.includes(delegatedGuard.target)) unclassified.push(name);
      if (!delegatedGuard.source.includes(delegatedGuard.guard)) unguarded.push(name);
      return;
    }
    if (!acceptedGuards.some((guard) => body.includes(guard))) {
      unclassified.push(name);
      unguarded.push(name);
    }
  });

  expect(unclassified, 'New callables must be classified or terminal-guarded').toEqual([]);
  expect(unguarded, 'Normal gameplay callables must reject terminal phases').toEqual([]);
});

it('keeps every delegated callable backed by a transaction-level terminal guard', () => {
  expect(permissionedDismantlingSource.match(/requireActiveSession\(session\);/g)).toHaveLength(5);
  expect(sameTableTradeSource.match(
    /dependencies\.requireNonterminalSessionPhase\(sessionSnapshot\.get\('phase'\)\);/g,
  )).toHaveLength(3);
  expect(sourceFunction('wolfBoardingProtocolSnapshot')).toContain('wolfBoardingDefenceInputs(session, state)');
  expect(sourceFunction('requireCastingWindow')).toContain("!['lobby', 'casting'].includes(String(session.get('phase')))");
  expect(callableBody(matches.findIndex(match => match[1] === 'setUnionCraftStartingHost')))
    .toContain('requireCastingWindow,');
});

it('requires the Highwall mining window guard to reject non-active sessions', () => {
  expect(highwallWindowGuard).toContain("session.get('phase') !== 'active'");
});

it('routes both Voyage movement commands through a terminal-phase guard', () => {
  for (const [name, target] of [
    ['dockVoyage33', 'voyage33MovementCallables.dockVoyage33(request)'],
    ['jumpVoyage33', 'voyage33MovementCallables.jumpVoyage33(request)'],
  ] as const) {
    const index = matches.findIndex((match) => match[1] === name);
    expect(index).toBeGreaterThanOrEqual(0);
    expect(callableBody(index)).toContain(target);
  }
  expect(voyage33MovementSource).toContain("session.get('phase') !== 'active'");
});

it.each([
  'setFacilitatorCensusNote',
  'authorArbourVision',
  'authorFacilitatorRuleCall',
  'revealAndroidProof',
  'replayTurnStartAnnouncement',
  'beginOpenAirspacePhase',
  'extendAirspaceWindow',
  'setEmergencyTimerPaused',
  'unlockPressAirspace',
])('%s uses the shared terminal-phase guard directly', (name) => {
  const index = matches.findIndex((match) => match[1] === name);
  expect(index).toBeGreaterThanOrEqual(0);
  // #660 census N3: read the callable's own body, not the helpers after it.
  expect(ownCallableBody(index)).toContain('requireActiveGameplayPhase(');
});

it('keeps fleet note reads and writes routed through the actual active-game authority helper', () => {
  const start = source.indexOf('async function groupNoteAuthority(');
  const end = source.indexOf('function storedGroupNotes(', start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(source.slice(start, end)).toContain('requireActiveGameplayPhase(session);');
  for (const name of ['readFleetGroupMessages', 'sendFleetGroupMessage', 'relayPdfColonelNews']) {
    expect(callableBody(matches.findIndex(match => match[1] === name))).toContain('await groupNoteAuthority(');
  }
});

it('routes both Boa mission-reclamation paths through their live-phase actor guard', () => {
  const readStart = boaMissionReclamationSource.indexOf('readBoaMissionReclamationWorkspace: async (');
  const chooseStart = boaMissionReclamationSource.indexOf('chooseBoaMissionReclamationOpportunity: async (');
  expect(readStart).toBeGreaterThanOrEqual(0);
  expect(chooseStart).toBeGreaterThan(readStart);
  const guardCall = 'requireBoaActor(session, actor, group, actorUid)';
  expect(boaMissionReclamationSource.slice(readStart, chooseStart)).toContain(guardCall);
  expect(boaMissionReclamationSource.slice(chooseStart)).toContain(guardCall);
  expect(sourceFunctionIn(boaMissionReclamationSource, 'requireBoaActor'))
    .toContain("session.get('phase') !== 'active'");
});
