import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import CommunicationError from '@/components/CommunicationError';
import { SESSION_STORAGE_KEY, useSessionStore } from '@/store/useSessionStore';
import { caughtErrorMessage } from '@/lib/commandClient';
import { isOutdatedPrivateView } from '@/lib/clientGuardError';
import type { SetupReceipt } from '@/types/game';
import { INITIAL_SHIP_RESOURCES } from '@/data/resources';
import { commandErrorGuidance, normalizeCommandError } from '@/lib/commandErrors';

const authMockState = vi.hoisted(() => ({ uid: 'u1' }));

vi.mock('firebase/auth', () => ({
  signInAnonymously: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('firebase/functions', () => ({
  httpsCallable: vi.fn(),
}));

vi.mock('./firebase', () => ({
  auth: () => ({ currentUser: { uid: authMockState.uid } }),
  functions: vi.fn(() => ({ kind: 'functions' })),
}));

const {
  claimGmInstance,
  CONNECT_RETRY_INTERVAL_MS,
  connectAutomatically,
  connect,
  createSession,
  disconnectFromSession,
  joinSession,
  kickGmInstance,
  kickPlayer,
  loginGmAccess,
  logoutGmAccess,
  popShipConfetti,
  refreshPresence,
  requireStationReselectionForCurrentSession,
  refreshCommissarPurgeAuthority,
  releaseConsoleRole,
  reconcileGmAuthority,
  resumeSession,
  setCapybaraEnabled,
  setDioneEnabled,
  setPressEnabled,
  setDebriefMode,
  setGmControlsLocked,
  advanceTurn,
  acknowledgeWolfHackingAlert,
  calculateArrestPosse,
  authorFacilitatorRuleCall,
  setDiseaseQuarantine,
  startGame,
  replayTurnStartAnnouncement,
  beginOpenAirspacePhase,
  extendAirspaceWindow,
  setEmergencyTimerPaused,
  setWolfAttackWindow,
  advanceWolfAttackToLongRange,
  getDioneMaliadesLaunch,
  launchDioneMaliades,
  getAegisFighterWingLaunch,
  launchAegisFighterWing,
  getPdfEscortWingLaunch,
  passWolfFighterLaunchChoice,
  launchPdfEscortWing,
  setActiveRoleEnabled,
  setActiveRoleConfiguration,
  selectConsoleRole,
  applyRolePreset,
  applyShipCounterSteps,
  adjustShipPopulation,
  adjustShipResource,
  adjustShipUnrest,
  dismissPopulationAlert,
  dismissUnrestAlert,
  exchangeFighterWings,
  buildFighter,
  jumpShip,
  moveShipToLocation,
  startAwayMission,
  setShipConsoleLock,
  startSinglePlayerDemo,
  triggerDradisContact,
  setReplacementEligibility,
  assignReplacementRole,
  fleeDestroyedShip,
  scavengeDestroyedShipStores,
  setFighterWingCount,
  createJumpShipAttempt,
  isJumpShipOutcomeUncertain,
  adjudicateFailedJump,
  createFailedJumpAdjudicationAttempt,
  isFailedJumpOutcomeUncertain,
  listUnresolvedJumpFailures,
  getWolfBoardingDefenceChoice,
  commitWolfBoardingDefenceChoice,
  commitWolfBoardingSpecialChoice,
  getWolfBoardingSpecialChoice,
  commitWolfRangeActionChoice,
  assignWolfRangeTargets,
  getWolfRangeActionChoice,
  getWolfFighterRangeActionChoice,
  commitWolfFighterRangeActionChoice,
  getWolfCommanderCycleAttackDial,
  commitWolfCommanderAttackDial,
  getWolfCommanderRangeTargetDial,
  applyWolfCommanderRangeTargetAdjustment,
  getWolfAttackThreatWindowOptions,
  publishWolfCommanderAddress,
  createWolfAmnestyOffer,
  getWolfAmnestyView,
  respondToWolfAmnesty,
  recordWolfAmnestyConsequence,
  forgetConnectRateLimitHoldsForTests,
} = await import('./sessionService');
const { httpsCallable } = await import('firebase/functions');

// #692 review N6: the rate-limit hold is module state. A case that fails mid-wait would leave it set, and the next
// case for the same session and uid would wait it out instead of resuming; forgetting it after each case keeps a
// failure in its own case.
afterEach(() => forgetConnectRateLimitHoldsForTests());
const { acceptCallableSessionAuthority, sessionSnapshotAuthorityFor } = await import('./firestore');
const { acceptServerSessionAuthority } = await import('./sessionSnapshotAuthority');

describe('Wolf range contact guidance DTO', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(session, { ...player, activeConsoleRoleId: 'executive-officer' });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });

  afterEach(() => vi.restoreAllMocks());

  const shortAssignmentView = {
    type: 'wolf-range-action-choice-view', sessionId: 's1', turn: 1, revision: 9,
    currentStep: 'short-range', range: 'short-range', choiceStatus: 'targets-required',
    deadlineAt: '2026-10-03T12:10:00.000Z',
    eligibleActions: [{ actionId: 'highwall-short-range', sourceId: 'highwall', range: 'short-range' }],
    hitSlots: [{ actionId: 'highwall-short-range', count: 1, damagePerHit: 3 }],
    contacts: [
      { contactId: 'contact-1', targetShipId: 'aegis', available: true, requiredCoverageDamage: 0 },
      { contactId: 'contact-2', targetShipId: 'dione', available: true, requiredCoverageDamage: null },
    ],
  };

  // #659 E4: the operator's view carries each weapon's profile and why a Battle Sheet weapon is not offered.
  it('keeps each weapon\'s dice profile and the reasons a Battle Sheet weapon is not offered (#659 E4)', async () => {
    const pendingMedium = {
      type: 'wolf-range-action-choice-view', sessionId: 's1', turn: 1, revision: 9,
      currentStep: 'medium-range', range: 'medium-range', choiceStatus: 'pending', deadlineAt: '2026-10-03T12:10:00.000Z',
      eligibleActions: [{ actionId: 'aegis-missile-launchers-medium', sourceId: 'aegis-missile-launchers',
        range: 'medium-range', dice: { count: 4, successAt: 5, damagePerHit: 1 }, maxTargets: 4 }],
      unavailableWeapons: [{ sourceId: 'aegis-point-defence-lasers', reason: 'uncharged' }],
      hitSlots: [], contacts: [{ contactId: 'contact-1', targetShipId: 'aegis', available: true }],
    };
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({ data: pendingMedium }));
    await expect(getWolfRangeActionChoice()).resolves.toMatchObject({
      eligibleActions: [{ actionId: 'aegis-missile-launchers-medium', sourceId: 'aegis-missile-launchers',
        range: 'medium-range', dice: { count: 4, successAt: 5, damagePerHit: 1 }, maxTargets: 4 }],
      unavailableWeapons: [{ sourceId: 'aegis-point-defence-lasers', reason: 'uncharged' }],
    });

    vi.mocked(httpsCallable).mockReturnValue(callableReturning({ data: { ...pendingMedium,
      eligibleActions: [{ ...pendingMedium.eligibleActions[0], dice: { count: 4, successAt: 5, damagePerHit: 1, rolls: [6] } }] } }));
    await expect(getWolfRangeActionChoice()).rejects.toThrow(/invalid Wolf range choice view/i);
  });

  // Batch D risk review 3, F2: a newer server may add a top-level field to the
  // range view before this tab reloads. The tab drops it and keeps the choice
  // open, instead of refusing the whole view; known fields keep their exact checks.
  it('drops an unknown top-level field from a newer server and keeps the choice (F2)', async () => {
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({ data: { ...shortAssignmentView, futureHint: 'reload' } }));
    const view = await getWolfRangeActionChoice();
    expect(view).toMatchObject({ range: 'short-range', choiceStatus: 'targets-required' });
    expect(view).not.toHaveProperty('futureHint');

    vi.mocked(httpsCallable).mockReturnValue(callableReturning({ data: { ...shortAssignmentView, futureHint: 'reload',
      hitSlots: [{ actionId: 'highwall-short-range', count: 1, damagePerHit: 3, rolls: [5] }] } }));
    await expect(getWolfRangeActionChoice()).rejects.toThrow(/invalid Wolf range choice view/i);
  });

  it('accepts public damage guidance for Wing-first Short assignments', async () => {
    const callable = callableReturning({ data: shortAssignmentView });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await expect(getWolfRangeActionChoice()).resolves.toMatchObject({
      range: 'short-range',
      hitSlots: [{ actionId: 'highwall-short-range', count: 1, damagePerHit: 3 }],
      contacts: [
        { contactId: 'contact-1', targetShipId: 'aegis', requiredCoverageDamage: 0 },
        { contactId: 'contact-2', targetShipId: 'dione', requiredCoverageDamage: null },
      ],
    });
  });

  it.each([
    { ...shortAssignmentView, hitSlots: [{ actionId: 'highwall-short-range', count: 1, damagePerHit: 0 }] },
    { ...shortAssignmentView, contacts: [{ contactId: 'contact-1', targetShipId: 'aegis', available: true }] },
    { ...shortAssignmentView, contacts: [{ ...shortAssignmentView.contacts[0], requiredCoverageDamage: -1 }] },
  ])('rejects malformed Short damage guidance: %o', async (reply) => {
    const callable = callableReturning({ data: reply });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await expect(getWolfRangeActionChoice()).rejects.toThrow(/invalid Wolf range choice view/i);
  });
});

describe('Wolf Commander cycle and target dial services', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(
      { ...session, phase: 'active', currentTurn: 4 }, { ...player, replacementRoleId: 'wolf-commander' },
    );
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });

  it('reads only authorized group pursuit and commits an attack dial through the Commander callable', async () => {
    const view = {
      type: 'wolf-commander-cycle-dial-view', sessionId: 's1', cycle: 4, navigationRevision: 7,
      status: 'available', groups: [
        { groupId: 'fleet-1', pursuitValue: 2 }, { groupId: 'fleet-2', pursuitValue: 8 },
      ],
    };
    const read = callableReturning({ data: view });
    vi.mocked(httpsCallable).mockReturnValue(read as never);
    await expect(getWolfCommanderCycleAttackDial()).resolves.toEqual(view);
    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'getWolfCommanderCycleAttackDial');
    expect(read).toHaveBeenCalledWith({ sessionId: 's1' });

    const commit = Object.assign(vi.fn(async (payload: Record<string, unknown>) => ({ data: {
      status: 'committed', type: 'wolf-commander-cycle-attack', sessionId: 's1',
      requestId: payload.requestId, cycle: 4, groupId: 'fleet-2', targetGroupPursuit: 8,
      damageCapacity: 18, attackNumber: 4, navigationRevision: 7,
      marker: { type: 'wolf-commander-cycle-attack', cycle: 4, groupId: 'fleet-2',
        targetGroupPursuit: 8, navigationRevision: 7, attackNumber: 4,
        commanderUid: 'u1', requestId: 'commander-dial-cycle-4' }, windowRevision: 9,
    } })), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(commit as never);
    await expect(commitWolfCommanderAttackDial('fleet-2', 4, 7)).resolves.toMatchObject({
      cycle: 4, groupId: 'fleet-2', targetGroupPursuit: 8, damageCapacity: 18,
    });
    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'commitWolfCommanderAttackDial');
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', expectedCycle: 4, expectedNavigationRevision: 7, targetGroupId: 'fleet-2',
      requestId: expect.any(String),
    }));
  });

  it('reads private range targets and submits only a ±1 roster adjustment', async () => {
    const view = {
      type: 'wolf-commander-range-target-dial-view', sessionId: 's1', attackId: 'wolf-attack-1',
      turn: 4, revision: 12, range: 'medium-range', targetGroupId: 'fleet-2',
      ring: [{ targetId: 'aegis', targetNumber: 1 }, { targetId: 'dione', targetNumber: 2 }],
      ships: [{ rosterIndex: 0, shipId: 'wolf-cruiser', currentTarget: 'aegis', currentTargetNumber: 1 }],
      adjustmentUsed: false,
    } as const;
    const read = callableReturning({ data: view });
    vi.mocked(httpsCallable).mockReturnValue(read as never);
    await expect(getWolfCommanderRangeTargetDial()).resolves.toEqual(view);

    const adjustment = Object.assign(vi.fn(async (payload: Record<string, unknown>) => ({ data: {
      status: 'committed', type: 'wolf-commander-range-target-adjustment', sessionId: 's1',
      requestId: payload.requestId, turn: 4, revision: 13, attackId: 'wolf-attack-1',
      range: 'medium-range', rosterIndex: 0, instanceId: '0:wolf-cruiser', shipId: 'wolf-cruiser',
      fromTarget: 'aegis', toTarget: 'dione', fromTargetNumber: 1, toTargetNumber: 2, delta: 1,
    } })), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(adjustment as never);
    await expect(applyWolfCommanderRangeTargetAdjustment(view, 0, 1)).resolves.toMatchObject({
      attackId: 'wolf-attack-1', range: 'medium-range', fromTarget: 'aegis', toTarget: 'dione',
    });
    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'applyWolfCommanderRangeTargetAdjustment');
    expect(adjustment).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', attackId: 'wolf-attack-1', expectedTurn: 4, expectedRevision: 12,
      range: 'medium-range', rosterIndex: 0, delta: 1,
    }));
  });
});

describe('GM Wolf threat source options service', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(
      { ...session, phase: 'active', currentTurn: 3 }, { ...player, role: 'gm' },
    );
    useSessionStore.getState().setGmInstance({
      id: 'gm-1', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: 'Test', claimedAt: 'now',
    });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });

  it('reads canonical scheduled sources for the selected group from the live GM callable', async () => {
    const result = {
      type: 'wolf-attack-threat-window-options', sessionId: 's1', targetGroupId: 'fleet-2', cycle: 3,
      sources: [
        { siteCode: 'L', sourceId: 'arrival-jump-2', sourceCycle: 2, coordinate: '0102' },
        { siteCode: 'M', sourceId: 'arrival-jump-3', sourceCycle: 3, coordinate: '0202' },
      ],
    };
    const call = callableReturning({ data: result });
    vi.mocked(httpsCallable).mockReturnValue(call as never);

    await expect(getWolfAttackThreatWindowOptions('fleet-2')).resolves.toEqual(result);
    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'getWolfAttackThreatWindowOptions');
    expect(call).toHaveBeenCalledWith({ sessionId: 's1', instanceId: 'gm-1', targetGroupId: 'fleet-2' });
  });

  it('rejects malformed or cross-group source options', async () => {
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({ data: {
      type: 'wolf-attack-threat-window-options', sessionId: 's1', targetGroupId: 'fleet-1', cycle: 3,
      sources: [{ siteCode: 'P', sourceId: 'arrival-x', sourceCycle: 3, coordinate: '0101' }],
    } }) as never);
    await expect(getWolfAttackThreatWindowOptions('fleet-2')).rejects.toThrow(/invalid.*threat source options/i);
  });
});

describe('Commander address and private amnesty services', () => {
  afterEach(() => vi.restoreAllMocks());

  it('accepts an addressed message after a fresh same-identity snapshot in the same cycle', async () => {
    useSessionStore.getState().reset();
    const currentSession = { ...session, id: 'commander-refresh-accept', phase: 'active' as const, currentTurn: 4 };
    const commander = {
      ...player, uid: 'commander-refresh-accept-user', sessionId: currentSession.id,
      replacementRoleId: 'wolf-commander',
    };
    useSessionStore.getState().setIdentity(currentSession, commander);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');

    let complete!: (reply: unknown) => void;
    let payload!: Record<string, unknown>;
    const address = Object.assign(vi.fn((received: Record<string, unknown>) => new Promise((resolve) => {
      payload = received;
      complete = resolve;
    })), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(address as never);

    const operation = publishWolfCommanderAddress('Fleet, stand down.', 4);
    await vi.waitFor(() => expect(address).toHaveBeenCalled());

    const authority = sessionSnapshotAuthorityFor(currentSession.id, commander.uid);
    expect(acceptServerSessionAuthority(authority, currentSession, undefined, false, true)).toBe(true);
    useSessionStore.getState().setIdentity({ ...currentSession }, { ...commander });
    complete({ data: {
      type: 'wolf-commander-address-result', status: 'committed', sessionId: currentSession.id,
      requestId: payload.requestId, cycle: 4, actorRoleId: 'wolf-commander',
      eventId: 'wolf-commander-address-4', expiresAt: '2026-10-04T12:00:30.000Z',
    } });

    await expect(operation).resolves.toMatchObject({ cycle: 4, eventId: 'wolf-commander-address-4' });
  });

  it('rejects an address receipt after the authoritative session advances to another cycle', async () => {
    useSessionStore.getState().reset();
    const currentSession = { ...session, id: 'commander-refresh-cycle', phase: 'active' as const, currentTurn: 4 };
    const commander = {
      ...player, uid: 'commander-refresh-cycle-user', sessionId: currentSession.id,
      replacementRoleId: 'wolf-commander',
    };
    useSessionStore.getState().setIdentity(currentSession, commander);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');

    let complete!: (reply: unknown) => void;
    let payload!: Record<string, unknown>;
    const address = Object.assign(vi.fn((received: Record<string, unknown>) => new Promise((resolve) => {
      payload = received;
      complete = resolve;
    })), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(address as never);

    const operation = publishWolfCommanderAddress('Fleet, stand down.', 4);
    await vi.waitFor(() => expect(address).toHaveBeenCalled());

    const nextSession = { ...currentSession, currentTurn: 5 };
    const authority = sessionSnapshotAuthorityFor(currentSession.id, commander.uid);
    expect(acceptServerSessionAuthority(authority, nextSession, undefined, false, true)).toBe(true);
    useSessionStore.getState().setIdentity(nextSession, { ...commander });
    complete({ data: {
      type: 'wolf-commander-address-result', status: 'committed', sessionId: currentSession.id,
      requestId: payload.requestId, cycle: 4, actorRoleId: 'wolf-commander',
      eventId: 'wolf-commander-address-4', expiresAt: '2026-10-04T12:00:30.000Z',
    } });

    await expect(operation).rejects.toThrow(/session or authority changed/i);
  });

  it('publishes an addressed message and creates a condition-bound offer with a response deadline', async () => {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(
      { ...session, phase: 'active', currentTurn: 4 },
      { ...player, replacementRoleId: 'wolf-commander' },
    );
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    const address = Object.assign(vi.fn((payload: Record<string, unknown>) => Promise.resolve({ data: {
      type: 'wolf-commander-address-result', status: 'committed', sessionId: 's1',
      requestId: payload.requestId, cycle: 4, actorRoleId: 'wolf-commander',
      eventId: 'wolf-commander-address-4', expiresAt: '2026-10-04T12:00:30.000Z',
    } })), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(address as never);
    await expect(publishWolfCommanderAddress('Fleet, stand down.', 4)).resolves.toMatchObject({
      cycle: 4, actorRoleId: 'wolf-commander', eventId: 'wolf-commander-address-4',
    });
    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'publishWolfCommanderAddress');
    expect(address).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', expectedCycle: 4, message: 'Fleet, stand down.', requestId: expect.any(String),
    }));

    const offer = callableReturning({ data: {
      type: 'wolf-amnesty-offer', status: 'offered', sessionId: 's1', offerId: 'amnesty-4-a',
      requestId: 'offer-4', cycle: 4, revision: 1, commanderUid: 'u1',
      targetShipId: 'dione', targetUid: 'captain', condition: 'surrender-by-medium-jump-to-0101',
      responseDeadline: '2026-10-04T12:10:00.000Z',
    } });
    vi.mocked(httpsCallable).mockReturnValue(offer as never);
    await expect(createWolfAmnestyOffer('dione', 4, 10)).resolves.toMatchObject({
      status: 'offered', targetShipId: 'dione', revision: 1,
    });
    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'createWolfAmnestyOffer');
    expect(offer).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', expectedCycle: 4, targetShipId: 'dione', responseDeadlineMinutes: 10,
      requestId: expect.any(String),
    }));
  });

  it('reads only the private offer view and sends an explicit target-captain response', async () => {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(
      { ...session, phase: 'active', currentTurn: 4 },
      { ...player, assignedRoleId: 'dione-captain', activeConsoleRoleId: 'dione-captain' },
    );
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    const view = {
      type: 'wolf-amnesty-view', sessionId: 's1', offer: {
        type: 'wolf-amnesty-offer', offerId: 'amnesty-4-a', cycle: 4, revision: 1,
        targetShipId: 'dione', condition: 'surrender-by-medium-jump-to-0101',
        responseDeadline: '2026-10-04T12:10:00.000Z', status: 'offered',
      },
    };
    const read = callableReturning({ data: view });
    vi.mocked(httpsCallable).mockReturnValue(read as never);
    await expect(getWolfAmnestyView()).resolves.toEqual(view);
    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'getWolfAmnestyView');
    expect(read).toHaveBeenCalledWith({ sessionId: 's1' });

    const respond = callableReturning({ data: {
      type: 'wolf-amnesty-offer', status: 'accepted-pending-facilitator', sessionId: 's1',
      requestId: 'response-4', offerId: 'amnesty-4-a', cycle: 4, revision: 2,
      commanderUid: 'commander', targetShipId: 'dione', targetUid: 'u1',
      condition: 'surrender-by-medium-jump-to-0101', responseDeadline: '2026-10-04T12:10:00.000Z',
      response: 'accept',
    } });
    vi.mocked(httpsCallable).mockReturnValue(respond as never);
    await expect(respondToWolfAmnesty(1, 'accept')).resolves.toMatchObject({
      status: 'accepted-pending-facilitator', response: 'accept', revision: 2,
    });
    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'respondToWolfAmnesty');
    expect(respond).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', expectedRevision: 1, answer: 'accept', requestId: expect.any(String),
    }));
  });

  // #672 N10: a second facilitator joining moves the session snapshot authority while the GM console's
  // private amnesty read is in flight. The outdated read is refused, but it is not a service outage, so
  // the shared notice must not tell the facilitator the fleet service is unavailable.
  it('refuses a private amnesty view outdated by an authority move without raising the shared notice', async () => {
    useSessionStore.getState().reset();
    const currentSession = { ...session, id: 'amnesty-authority-moved', phase: 'active' as const, currentTurn: 4 };
    const captain = {
      ...player, uid: 'amnesty-authority-moved-captain', sessionId: currentSession.id,
      assignedRoleId: 'dione-captain', activeConsoleRoleId: 'dione-captain',
    };
    useSessionStore.getState().setIdentity(currentSession, captain);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');

    let complete!: (reply: unknown) => void;
    const read = Object.assign(vi.fn(() => new Promise((resolve) => { complete = resolve; })), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(read as never);

    const operation = getWolfAmnestyView();
    await vi.waitFor(() => expect(read).toHaveBeenCalled());

    const authority = sessionSnapshotAuthorityFor(currentSession.id, captain.uid);
    expect(acceptServerSessionAuthority(authority, { ...currentSession }, undefined, false, true)).toBe(true);
    useSessionStore.getState().setIdentity({ ...currentSession }, { ...captain });
    complete({ data: {
      type: 'wolf-amnesty-view', sessionId: currentSession.id, offer: null,
    } });

    await expect(operation).rejects.toThrow(/authority changed before this private view arrived/i);
    // #672 N10 review S2 (kills G4): the refusal stays the one the facilitator panel re-reads after.
    await expect(operation.catch((cause: unknown) => isOutdatedPrivateView(cause))).resolves.toBe(true);
    expect(useSessionStore.getState().communicationError).toBeNull();
  });

  // #672 N10 review S1, base-versus-fixed characterization (kills G3): the guard hides only outdated reads.
  // A genuine failure while the authority is current still raises the shared notice.
  it('still raises the shared notice when a current private amnesty read genuinely fails', async () => {
    useSessionStore.getState().reset();
    const currentSession = { ...session, id: 'amnesty-genuine-outage', phase: 'active' as const, currentTurn: 4 };
    const captain = {
      ...player, uid: 'amnesty-genuine-outage-captain', sessionId: currentSession.id,
      assignedRoleId: 'dione-captain', activeConsoleRoleId: 'dione-captain',
    };
    useSessionStore.getState().setIdentity(currentSession, captain);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    const outage = Object.assign(vi.fn(() => Promise.reject({ code: 'functions/unavailable' })), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(outage as never);

    await expect(getWolfAmnestyView()).rejects.toMatchObject({ code: 'functions/unavailable' });
    expect(outage).toHaveBeenCalledTimes(1);
    expect(useSessionStore.getState().communicationError).toMatchObject({ kind: 'unavailable-service' });
  });

  it('parses Commander-only address state without exposing it to other offer audiences', async () => {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(
      { ...session, phase: 'active', currentTurn: 4 },
      { ...player, replacementRoleId: 'wolf-commander' },
    );
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    const view = callableReturning({ data: {
      type: 'wolf-amnesty-view', sessionId: 's1', offer: null, commanderAddressPublished: true,
    } });
    vi.mocked(httpsCallable).mockReturnValue(view as never);
    await expect(getWolfAmnestyView()).resolves.toEqual({
      type: 'wolf-amnesty-view', sessionId: 's1', offer: null, commanderAddressPublished: true,
    });
  });

  it('sends a human-authored facilitator consequence without inventing an automatic bargain', async () => {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity({ ...session, phase: 'active', currentTurn: 4 }, { ...player, role: 'gm' });
    useSessionStore.getState().setGmInstance({
      id: 'gm-4', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: 'Test', claimedAt: 'now',
    });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    const text = 'The ship remains under the stated surrender condition pending review.';
    const consequence = callableReturning({ data: {
      type: 'wolf-amnesty-offer', status: 'facilitator-ruled', sessionId: 's1',
      requestId: 'ruling-4', offerId: 'amnesty-4-a', cycle: 4, revision: 3,
      commanderUid: 'commander', targetShipId: 'dione', targetUid: 'captain',
      condition: 'surrender-by-medium-jump-to-0101', responseDeadline: '2026-10-04T12:10:00.000Z',
      response: 'accept', ruling: text,
    } });
    vi.mocked(httpsCallable).mockReturnValue(consequence as never);
    await expect(recordWolfAmnestyConsequence(2, text)).resolves.toMatchObject({
      status: 'facilitator-ruled', ruling: text,
    });
    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'recordWolfAmnestyConsequence');
    expect(consequence).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', instanceId: 'gm-4', expectedRevision: 2, text, requestId: expect.any(String),
    }));
  });
});
const authorityService = await import('./sessionService') as unknown as {
  confirmSetup: (setup: {
    playerCount: number;
    chartId: 'A' | 'B' | 'C';
    lockChart?: boolean;
    expansion: 'base' | 'capybara' | 'none';
    turnLimit: 6 | 7 | 8;
    dioneEnabled: boolean;
    capybaraEnabled: boolean;
    universalArbourEnabled: boolean;
    wolfCultEnabled: boolean;
    activeRoleIds: readonly string[];
  }) => Promise<unknown>;
  claimSeat: (seatId: string) => Promise<unknown>;
  releaseSeat: (seatId: string, reason: string) => Promise<unknown>;
  assignRole: (targetUid: string, roleId: string) => Promise<unknown>;
  releaseRole: (targetUid: string) => Promise<unknown>;
  setFacilitatorResponsibility: (change: {
    responsibility: 'main' | 'assistant';
    mode: 'share' | 'handoff' | 'drop';
    targetInstanceId?: string;
  }) => Promise<unknown>;
};

const session = {
  id: 's1',
  name: 'Table one',
  joinCode: '4821',
  phase: 'lobby' as const,
  ownerUid: 'gm1',
  pressEnabled: true,
  pressAvailabilityRevision: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};
const player = {
  uid: 'u1',
  sessionId: 's1',
  displayName: 'Player',
  role: 'player' as const,
  seatId: null,
  connectionGeneration: 1,
  joinedAt: '2026-01-01T00:00:00.000Z',
};

function callableReturning(value: unknown) {
  return Object.assign(vi.fn().mockResolvedValue(value), { stream: vi.fn() });
}

function counterBatchResponse(
  payload: Record<string, unknown>,
  values: Readonly<Record<string, unknown>> = {},
): { data: Record<string, unknown> } {
  const requestId = String(payload.requestId);
  const expectedRevision = Number(payload.expectedRevision);
  const revision = Number(values.revision ?? expectedRevision + 1);
  return { data: {
    sessionId: payload.sessionId,
    instanceId: payload.instanceId,
    shipId: payload.shipId,
    counter: payload.counter,
    ...(payload.resourceId === undefined ? {} : { resourceId: payload.resourceId }),
    requestId,
    expectedRevision,
    amount: 8,
    ...(values.status === 'stale' ? {} : { appliedSteps: values.appliedSteps ?? payload.steps }),
    alertRaised: false,
    ...(values.status === 'stale' ? { retryBlockedByAlert: false } : {}),
    actorUid: 'u1', actorRoleId: null, vesselId: payload.shipId,
    turn: 1, phase: 'active', revision,
    idempotencyKey: requestId,
    auditId: `counter-batch-${requestId}`,
    ...values,
  } };
}

function callableRejecting(value: unknown) {
  return Object.assign(vi.fn().mockRejectedValue(value), { stream: vi.fn() });
}

function prepareHackingAckGm() {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(session, { ...player, role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'instance-1', sessionId: 's1', uid: player.uid, name: 'Bridge laptop',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

it('sends a revision-bound acknowledgement through the current facilitator instance', async () => {
  prepareHackingAckGm();
  const callable = Object.assign(vi.fn(async (payload: Record<string, unknown>) => ({
    data: {
      status: 'acknowledged', type: 'wolf-hacking-alert-acknowledgement',
      sessionId: payload.sessionId, requestId: payload.requestId,
      alertId: payload.alertId, noticeId: 'notice-000000000001', noticeSequence: 1, revision: 2,
    },
  })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(callable as never);

  await expect(acknowledgeWolfHackingAlert({
    sessionId: 's1', alertId: 'alert-1', revision: 1,
  })).resolves.toMatchObject({ status: 'acknowledged', alertId: 'alert-1', noticeId: 'notice-000000000001', noticeSequence: 1 });
  expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'acknowledgeWolfHackingAlert');
  expect(callable).toHaveBeenCalledWith(expect.objectContaining({
    sessionId: 's1', instanceId: 'instance-1', alertId: 'alert-1', expectedRevision: 1,
    requestId: expect.stringMatching(/^[A-Za-z0-9-]+$/),
  }));
});

it('rejects a late acknowledgement reply after the facilitator role changes', async () => {
  prepareHackingAckGm();
  let complete!: (reply: unknown) => void;
  let payload!: Record<string, unknown>;
  const callable = Object.assign(vi.fn((received: Record<string, unknown>) => new Promise((resolve) => {
    payload = received;
    complete = resolve;
  })), {
    stream: vi.fn(),
  });
  vi.mocked(httpsCallable).mockReturnValue(callable as never);
  const acknowledgement = acknowledgeWolfHackingAlert({
    sessionId: 's1', alertId: 'alert-2', revision: 1,
  });
  await vi.waitFor(() => expect(callable).toHaveBeenCalled());
  useSessionStore.getState().setMe({ ...player, role: 'player' });
  complete({
    data: {
      status: 'acknowledged', type: 'wolf-hacking-alert-acknowledgement',
      sessionId: payload.sessionId, requestId: payload.requestId,
      alertId: payload.alertId, noticeId: 'notice-000000000002', noticeSequence: 2, revision: 2,
    },
  });
  await expect(acknowledgement).rejects.toThrow(/facilitator authority changed/i);
});

it('sends the arrest target and defender count through the current GM callable without suspicion', async () => {
  prepareHackingAckGm();
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 9, entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 14 }],
  });
  const callable = Object.assign(vi.fn(async (payload: Record<string, unknown>) => ({
    data: {
      type: 'arrest-posse-calculation', sessionId: 's1', revision: 1,
      requestId: payload.requestId, targetUid: 'u2', defenders: 2, adjustment: -1,
      requiredPlayers: 5, censusRevision: 9,
    },
  })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(callable as never);

  await expect(calculateArrestPosse('u2', 2, -1, 0)).resolves.toMatchObject({
    type: 'arrest-posse-calculation', sessionId: 's1', revision: 1,
    targetUid: 'u2', defenders: 2, adjustment: -1, requiredPlayers: 5, censusRevision: 9,
  });
  expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'calculateArrestPosse');
  const payload = callable.mock.calls[0]?.[0];
  expect(payload).toMatchObject({
    sessionId: 's1', instanceId: 'instance-1', expectedRevision: 0,
    targetUid: 'u2', defenders: 2, adjustment: -1,
    requestId: expect.stringMatching(/^[A-Za-z0-9-]+$/),
  });
  expect(payload).not.toHaveProperty('suspicion');
});

it('reuses the same calculation request id after an ambiguous callable failure', async () => {
  prepareHackingAckGm();
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 9, entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 14 }],
  });
  const callable = Object.assign(
    vi.fn()
      .mockRejectedValueOnce({ code: 'unavailable' })
      .mockImplementationOnce(async (payload: Record<string, unknown>) => ({
        data: {
          type: 'arrest-posse-calculation', sessionId: 's1', revision: 1,
          requestId: payload.requestId, targetUid: 'u2', defenders: 0,
          requiredPlayers: 4, censusRevision: 9,
        },
      })),
    { stream: vi.fn() },
  );
  vi.mocked(httpsCallable).mockReturnValue(callable as never);

  await expect(calculateArrestPosse('u2', 0, undefined, 0)).rejects.toMatchObject({ code: 'unavailable' });
  await calculateArrestPosse('u2', 0, undefined, 0);
  expect(callable.mock.calls[1]?.[0].requestId).toBe(callable.mock.calls[0]?.[0].requestId);
});

it('rejects a stale arrest calculation reply after GM authority changes', async () => {
  prepareHackingAckGm();
  useSessionStore.getState().setGmLoyaltyCensus({
    revision: 9, entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 14 }],
  });
  let complete!: (reply: unknown) => void;
  let payload!: Record<string, unknown>;
  const callable = Object.assign(vi.fn((received: Record<string, unknown>) => new Promise((resolve) => {
    payload = received;
    complete = resolve;
  })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(callable as never);
  const calculation = calculateArrestPosse('u2', 0, undefined, 0);
  await vi.waitFor(() => expect(callable).toHaveBeenCalled());
  useSessionStore.getState().setMe({ ...player, role: 'player' });
  complete({ data: {
    type: 'arrest-posse-calculation', sessionId: 's1', revision: 1,
    requestId: payload.requestId, targetUid: 'u2', defenders: 0,
    requiredPlayers: 4, censusRevision: 9,
  } });
  await expect(calculation).rejects.toThrow(/facilitator authority changed/i);
});

describe('connect', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('stays offline when a retry runs before browser connectivity returns', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

    await connect();

    expect(useSessionStore.getState().connection).toBe('offline');
  });

  it('validates and refreshes a persisted session on reconnect', async () => {
    useSessionStore.getState().setSession(session);
    useSessionStore.getState().setMe(player);
    const callable = callableReturning({ data: { session, player } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await connect();

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'resumeSession');
    expect(callable).toHaveBeenCalledWith({ sessionId: 's1' });
    expect(useSessionStore.getState().connection).toBe('live');
  });

  it('keeps membership, clears cached private authority, and signals role selection after server station invalidation', async () => {
    const recoverySessionId = 'station-recovery-s1';
    const assignedPlayer = {
      ...player, sessionId: recoverySessionId,
      assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', seatId: 'admiral',
    };
    const activeSession = { ...session, id: recoverySessionId, activeRoleIds: ['admiral'] };
    useSessionStore.getState().setIdentity(activeSession, assignedPlayer);
    useSessionStore.getState().setPrivateLoyalty({ kind: 'wolf-agent', suspicion: 0 });
    useSessionStore.getState().setRoleBrief({
      assignmentUid: player.uid, roleId: 'admiral', roleName: 'Admiral',
      vesselName: 'AEGIS', text: 'Private brief', commonRules: '', setupRevision: 1,
    });
    const resumedPlayer = { ...assignedPlayer, seatId: null, activeConsoleRoleId: null };
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({
      data: {
        session: { ...activeSession, updatedAt: '2026-01-02T00:00:00.000Z' },
        player: resumedPlayer,
        stationSelectionRequired: true,
      },
    }));

    await connect();

    expect(useSessionStore.getState()).toMatchObject({
      session: { id: recoverySessionId },
      me: { uid: 'u1', assignedRoleId: 'admiral', seatId: null, activeConsoleRoleId: null },
      connection: 'live',
      communicationError: {
        kind: 'station-selection-required',
        message: 'Your previous station is no longer available. Return to station select and reselect your role.',
      },
      privateLoyalty: null,
      roleBrief: null,
    });
  });

  it('does not reinterpret a transient reconnect failure as invalid station authority', async () => {
    const transientSessionId = 'transient-resume-s1';
    const assignedPlayer = {
      ...player, sessionId: transientSessionId,
      assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', seatId: 'admiral',
    };
    const transientSession = { ...session, id: transientSessionId };
    useSessionStore.getState().setIdentity(transientSession, assignedPlayer);
    useSessionStore.getState().setPrivateLoyalty({ kind: 'wolf-agent', suspicion: 0 });
    const resume = Object.assign(vi.fn()
      .mockRejectedValueOnce({ code: 'functions/unavailable', message: 'temporary network outage' })
      .mockResolvedValue({
        data: {
          session: { ...transientSession, updatedAt: '2026-01-02T00:00:00.000Z' },
          player: assignedPlayer,
        },
      }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'resumeSession'
      ? resume : callableReturning({ data: {} }));

    await connect();

    expect(useSessionStore.getState()).toMatchObject({
      session: { id: transientSessionId }, me: assignedPlayer, connection: 'offline',
      communicationError: null,
      privateLoyalty: { kind: 'wolf-agent', suspicion: 0 },
    });

    await connect();

    expect(useSessionStore.getState()).toMatchObject({
      session: { id: transientSessionId }, me: assignedPlayer, connection: 'live',
      communicationError: null,
    });
    expect(resume).toHaveBeenCalledTimes(2);
  });

  it('ignores a delayed station invalidation from a superseded reconnect response', async () => {
    const staleResponseSessionId = 'stale-station-response-s1';
    const currentSession = {
      ...session, id: staleResponseSessionId, updatedAt: '2026-01-02T00:00:00.000Z',
    };
    const staleSession = { ...currentSession, updatedAt: '2026-01-01T00:00:00.000Z' };
    const assignedPlayer = {
      ...player, sessionId: staleResponseSessionId,
      assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', seatId: 'admiral',
    };
    useSessionStore.getState().setIdentity(currentSession, assignedPlayer);
    useSessionStore.getState().setPrivateLoyalty({ kind: 'wolf-agent', suspicion: 0 });
    expect(acceptCallableSessionAuthority(currentSession, player.uid)).toBe(true);
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({
      data: {
        session: staleSession, player: { ...assignedPlayer, activeConsoleRoleId: null, seatId: null },
        stationSelectionRequired: true,
      },
    }));

    await connect();

    expect(useSessionStore.getState()).toMatchObject({
      session: currentSession, me: assignedPlayer, connection: 'offline',
      communicationError: null,
      privateLoyalty: { kind: 'wolf-agent', suspicion: 0 },
    });
  });

  it('shows the limiter wait and keeps explicit manual recovery available after the interval', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-23T12:00:00.000Z'));
    useSessionStore.getState().setSession(session);
    useSessionStore.getState().setMe(player);
    const resume = Object.assign(vi.fn()
      .mockRejectedValueOnce({
        code: 'functions/resource-exhausted',
        details: { commandError: 'rate-limited', retryAfterSeconds: 60 },
        message: 'private limiter detail',
      })
      .mockResolvedValue({ data: { session, player } }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'resumeSession'
      ? resume : callableReturning({ data: {} }));

    await connectAutomatically();

    expect(useSessionStore.getState().connection).toBe('offline');
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
    // #692: the app retries the resume by itself, so the wait line says so rather than "then retry".
    expect(useSessionStore.getState().communicationError).toMatchObject({
      kind: 'rate-limited', code: 'resource-exhausted', retryAfterSeconds: 60,
      message: 'Too many reconnect requests reached the fleet link. This console reconnects automatically when the wait ends.',
    });
    expect(useSessionStore.getState().communicationError?.message).not.toContain('private limiter detail');

    vi.advanceTimersByTime(60_000);
    await connect();

    expect(resume).toHaveBeenCalledTimes(2);
    expect(useSessionStore.getState().connection).toBe('live');
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
  });

  // #692 review N9: the first refusal of a window must not replace the reselect instruction, which never clears by
  // itself; the hold is still recorded, so the next automatic attempt waits it out.
  it('keeps the station-loss instruction when a resume is first refused for a rate limit, and still records the hold', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-23T12:00:00.000Z'));
    useSessionStore.getState().setSession(session);
    useSessionStore.getState().setMe(player);
    useSessionStore.getState().setCommunicationError(normalizeCommandError({
      code: 'functions/permission-denied', details: { commandError: 'station-selection-required' },
    }));
    const resume = Object.assign(vi.fn().mockRejectedValue({
      code: 'functions/resource-exhausted',
      details: { commandError: 'rate-limited', retryAfterSeconds: 60 },
    }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'resumeSession'
      ? resume : callableReturning({ data: {} }));

    await connectAutomatically();
    expect(useSessionStore.getState().communicationError?.kind).toBe('station-selection-required');

    vi.advanceTimersByTime(10_000);
    await connectAutomatically();
    expect(resume).toHaveBeenCalledTimes(1);
    expect(useSessionStore.getState().communicationError?.kind).toBe('station-selection-required');
  });

  // #692 review N3: the limiter keeps one budget per callable, so a rate-limited GM instance list inside a reconnect
  // holds only the list. The resume was accepted: the attempt keeps that outcome, raises no resume wait, and leaves
  // the view live with the GM console held for recovery. Later attempts in the list's window resume without listing,
  // and the first reconcile after it lists again.
  it('holds only the GM instance list when it is rate-limited after an accepted resume', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-23T12:00:00.000Z'));
    const sessionId = 'n3-list-hold';
    const own = { ...session, id: sessionId };
    const gmMember = { ...player, sessionId, role: 'gm' as const };
    const gm = { id: 'instance-n3', sessionId, uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z' };
    useSessionStore.getState().setIdentity(own, gmMember);
    useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());
    useSessionStore.getState().setGmInstance(gm);
    const resume = Object.assign(vi.fn().mockResolvedValue({ data: { session: own, player: gmMember } }),
      { stream: vi.fn() });
    const list = Object.assign(vi.fn()
      .mockRejectedValueOnce({
        code: 'functions/resource-exhausted',
        details: { commandError: 'rate-limited', retryAfterSeconds: 30 },
      })
      .mockResolvedValue({ data: { instances: [gm] } }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'resumeSession' ? resume
      : name === 'listGmInstances' ? list : callableReturning({ data: {} }));
    const outcomes: string[] = [];
    const options = {
      onResumeAccepted: () => outcomes.push('accepted'),
      onResumeUnresolved: (reason: string) => outcomes.push(reason),
    };

    await connectAutomatically(options);
    expect(outcomes).toEqual(['accepted']);
    expect(useSessionStore.getState().communicationError?.message ?? '')
      .not.toMatch(/reconnect requests|reconnects automatically/i);
    expect(useSessionStore.getState()).toMatchObject({ connection: 'live', gmRecoveryPending: true });

    vi.advanceTimersByTime(10_000);
    await connectAutomatically(options);
    expect(resume).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenCalledTimes(1);
    await reconcileGmAuthority();
    expect(list).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(20_000);
    await reconcileGmAuthority();
    expect(list).toHaveBeenCalledTimes(2);
    expect(useSessionStore.getState()).toMatchObject({ gmInstance: { id: 'instance-n3' }, gmRecoveryPending: false });
  });

  it('suppresses the App reconnect loop for a cached session without a player projection', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-23T12:00:00.000Z'));
    useSessionStore.getState().setSession(session);
    expect(useSessionStore.getState().me).toBeNull();
    const resume = Object.assign(vi.fn()
      .mockRejectedValueOnce({
        code: 'functions/resource-exhausted',
        details: { commandError: 'rate-limited', retryAfterSeconds: 60 },
      })
      .mockResolvedValue({ data: { session, player } }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'resumeSession'
      ? resume : callableReturning({ data: {} }));

    await connectAutomatically();
    expect(resume).toHaveBeenCalledTimes(1);

    const appReconnectLoop = window.setInterval(() => { void connectAutomatically(); }, CONNECT_RETRY_INTERVAL_MS);
    await vi.advanceTimersByTimeAsync(58_000);
    expect(resume).toHaveBeenCalledTimes(1);
    expect(useSessionStore.getState().communicationError).toMatchObject({
      kind: 'rate-limited', retryAfterSeconds: 2,
    });

    await vi.advanceTimersByTimeAsync(CONNECT_RETRY_INTERVAL_MS);
    window.clearInterval(appReconnectLoop);

    expect(resume).toHaveBeenCalledTimes(2);
    expect(useSessionStore.getState().connection).toBe('live');
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
  });

  it('lets a changed session reconnect immediately while an older session hold remains identity-bound', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-23T12:00:00.000Z'));
    useSessionStore.getState().setSession(session);
    useSessionStore.getState().setMe(player);
    const nextSession = { ...session, id: 's2' };
    const nextPlayer = { ...player, sessionId: 's2' };
    const resume = Object.assign(vi.fn()
      .mockRejectedValueOnce({
        code: 'functions/resource-exhausted',
        details: { commandError: 'rate-limited', retryAfterSeconds: 60 },
      })
      .mockResolvedValueOnce({ data: { session: nextSession, player: nextPlayer } }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'resumeSession'
      ? resume : callableReturning({ data: {} }));

    await connectAutomatically();
    useSessionStore.getState().setIdentity(nextSession, nextPlayer);
    await connectAutomatically();

    expect(resume).toHaveBeenCalledTimes(2);
    expect(resume).toHaveBeenLastCalledWith({ sessionId: 's2' });
    expect(useSessionStore.getState().connection).toBe('live');
    expect(useSessionStore.getState().communicationError).toBeNull();
  });

  it('does not let a stale resume callback clear a newer identity-bound hold', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-23T12:00:00.000Z'));
    const staleSession = { ...session, id: 'stale-a' };
    const stalePlayer = { ...player, sessionId: 'stale-a' };
    useSessionStore.getState().setSession(staleSession);
    useSessionStore.getState().setMe(stalePlayer);
    const nextSession = { ...session, id: 'stale-b' };
    const nextPlayer = { ...player, sessionId: 'stale-b' };
    let finishOldResume!: (value: { data: { session: typeof staleSession; player: typeof stalePlayer } }) => void;
    const oldResume = new Promise<{ data: { session: typeof staleSession; player: typeof stalePlayer } }>((resolve) => {
      finishOldResume = resolve;
    });
    const resume = Object.assign(vi.fn()
      .mockReturnValueOnce(oldResume)
      .mockRejectedValueOnce({
        code: 'functions/resource-exhausted',
        details: { commandError: 'rate-limited', retryAfterSeconds: 60 },
      }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'resumeSession'
      ? resume : callableReturning({ data: {} }));

    const oldAttempt = connectAutomatically();
    await vi.waitFor(() => expect(resume).toHaveBeenCalledTimes(1));
    useSessionStore.getState().setIdentity(nextSession, nextPlayer);
    await connectAutomatically();
    finishOldResume({ data: { session: staleSession, player: stalePlayer } });
    await oldAttempt;

    await connectAutomatically();

    expect(resume).toHaveBeenCalledTimes(2);
    expect(useSessionStore.getState().connection).toBe('offline');
    expect(useSessionStore.getState().communicationError).toMatchObject({
      kind: 'rate-limited', retryAfterSeconds: 60,
    });
  });

  it('does not promote a cache-marked offline connection before authority is accepted', async () => {
    useSessionStore.getState().setSession(session);
    useSessionStore.getState().setMe(player);
    let finishResume!: (value: { data: { session: typeof session; player: typeof player } }) => void;
    const resume = Object.assign(vi.fn(() => new Promise<{ data: { session: typeof session; player: typeof player } }>((resolve) => {
      finishResume = resolve;
    })), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') return resume;
      return callableReturning({ data: {} });
    });

    const connecting = connect();
    await vi.waitFor(() => expect(resume).toHaveBeenCalled());
    act(() => useSessionStore.getState().setConnection('offline'));
    finishResume({ data: { session, player } });
    await connecting;

    expect(useSessionStore.getState().connection).toBe('offline');
  });

  it('does not authorize a mutation while cached state is offline', async () => {
    useSessionStore.getState().setIdentity(
      { ...session, phase: 'casting', currentTurn: 0, setupRevision: 4 },
      { ...player, role: 'gm' },
    );
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setConnection('offline');

    await expect(startGame()).rejects.toThrow('Reconnect before starting the game.');
    expect(httpsCallable).not.toHaveBeenCalledWith(expect.anything(), 'startGame');
  });

  it.each(['unavailable', 'deadline-exceeded', 'resource-exhausted'])('preserves recovery after transient resume %s', async (code) => {
    useSessionStore.getState().setSession(session);
    useSessionStore.getState().setMe(player);
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/roles');
    vi.mocked(httpsCallable).mockReturnValue(
      callableRejecting({ code: `functions/${code}` }),
    );

    await connect();

    expect(useSessionStore.getState().connection).toBe('offline');
    expect(useSessionStore.getState().session).toEqual(session);
    expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY)!).state).toMatchObject({
      session, me: player, mode: 'console', lastRoute: '/roles',
    });
  });

  it('clears a persisted session when membership is no longer valid', async () => {
    useSessionStore.getState().setSession(session);
    useSessionStore.getState().setMe(player);
    vi.mocked(httpsCallable).mockReturnValue(
      callableRejecting({ code: 'functions/permission-denied' }),
    );

    await connect();

    expect(useSessionStore.getState().connection).toBe('live');
    expect(useSessionStore.getState().session).toBeNull();
  });

  it.each(['not-found', 'permission-denied', 'failed-precondition'])('clears persisted identity and route after resume %s', async (code) => {
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setSeats([{
      id: 'seat-1', sessionId: 's1', label: 'Seat 1', status: 'claimed',
      holderUid: 'u1', factionId: null, claimedAt: '2026-01-01T00:00:00.000Z',
    }]);
    useSessionStore.getState().setGmInstance({
      id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setMode('gm');
    useSessionStore.getState().setLastRoute('/gm');
    vi.mocked(httpsCallable).mockReturnValue(
      callableRejecting({ code: `functions/${code}` }),
    );

    await connect();

    expect(useSessionStore.getState()).toMatchObject({
      session: null,
      me: null,
      seats: [],
      gmInstance: null,
      mode: null,
      lastRoute: null,
    });
    expect(JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY)!).state).toMatchObject({
      session: null, me: null, gmInstance: null, mode: null, lastRoute: null,
    });
  });

  it.each(['not-found', 'permission-denied', 'failed-precondition'])('ignores late resume %s for a session already left', async (code) => {
    useSessionStore.getState().setIdentity(session, player);
    let rejectResume!: (cause: unknown) => void;
    const resume = Object.assign(vi.fn(() => new Promise<never>((_resolve, reject) => {
      rejectResume = reject;
    })), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(resume);

    const connecting = connect();
    await vi.waitFor(() => expect(resume).toHaveBeenCalled());
    useSessionStore.getState().disconnect();
    const newerSession = { ...session, id: 'new-session' };
    const newerPlayer = { ...player, sessionId: newerSession.id };
    useSessionStore.getState().setIdentity(newerSession, newerPlayer);
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/roles');
    rejectResume({ code: `functions/${code}` });
    await connecting;

    expect(useSessionStore.getState()).toMatchObject({
      session: newerSession, me: newerPlayer, mode: 'console', lastRoute: '/roles',
      sessionSnapshotFreshness: 'server',
    });
  });

  it('reuses the persisted Press command identity through reconnect retries', async () => {
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().enqueueCommand({
      id: 'press-retry-command', kind: 'popShipConfetti',
      payload: { sessionId: 's1', shipId: 'snn-press-shuttle', roleId: 'press-officer' },
      createdAt: new Date().toISOString(), queuedWithServerAuthority: true,
    });
    const fire = callableReturning({ data: { shipId: 'snn-press-shuttle', status: 'fired' } })
      .mockRejectedValueOnce({ code: 'functions/unavailable' });
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'resumeSession'
      ? callableReturning({ data: { session, player } }) : fire);
    await connect();
    expect(useSessionStore.getState().pendingCommands).toHaveLength(1);
    await connect();
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
    expect(fire).toHaveBeenCalledTimes(2);
    expect(fire.mock.calls[0]?.[0]).toEqual({ sessionId: 's1', shipId: 'snn-press-shuttle',
      roleId: 'press-officer', requestId: 'press-retry-command' });
    expect(fire.mock.calls[1]?.[0]).toEqual(fire.mock.calls[0]?.[0]);
  });

  it('reuses the flee receipt identity after a lost acknowledgement on reconnect', async () => {
    const escapeSession = {
      ...session,
      id: 'escape-s1',
      phase: 'active' as const,
      setupRevision: 7,
      updatedAt: '2026-09-19T12:00:00.000Z',
    };
    const pendingEscape = {
      status: 'pending' as const,
      shipId: 'aegis',
      destructionEventId: 'damage-destroyed-aegis',
      revision: 1,
    };
    const pendingPlayer = {
      ...player,
      sessionId: escapeSession.id,
      seatId: 'admiral',
      escapeState: pendingEscape,
    };
    useSessionStore.getState().setIdentity(escapeSession, pendingPlayer);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');

    const lostAcknowledgement = callableRejecting({ code: 'functions/unavailable' });
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'fleeDestroyedShip'
      ? lostAcknowledgement
      : callableRejecting(new Error(`Unexpected callable ${name}`)));
    const queued = await fleeDestroyedShip();
    expect(queued.status).toBe('queued');
    const stored = useSessionStore.getState().pendingCommands[0];
    expect(stored).toMatchObject({ kind: 'fleeDestroyedShip', queuedWithServerAuthority: true });
    if (!stored || stored.kind !== 'fleeDestroyedShip') throw new Error('Expected queued flee command.');
    const requestId = stored.payload.requestId;
    expect(lostAcknowledgement).toHaveBeenCalledWith({
      sessionId: 'escape-s1', requestId, expectedSetupRevision: 7,
    });

    const fledEscape = { ...pendingEscape, status: 'fled' as const, fleeRequestId: requestId };
    const replay = callableReturning({ data: {
      status: 'replayed', sessionId: 'escape-s1', requestId, targetUid: 'u1', shipId: 'aegis',
      setupRevision: 8, escapeState: fledEscape,
    },
    });
    const resume = callableReturning({ data: {
      session: escapeSession,
      player: { ...pendingPlayer, escapeState: fledEscape, seatId: null, connectionGeneration: 2 },
    } });
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'resumeSession'
      ? resume
      : name === 'fleeDestroyedShip'
        ? replay
        : callableRejecting(new Error(`Unexpected callable ${name}`)));

    await connect();

    expect(resume).toHaveBeenCalled();
    expect(useSessionStore.getState().sessionSnapshotFreshness).toBe('server');
    expect(replay).toHaveBeenCalledWith({
      sessionId: 'escape-s1', requestId, expectedSetupRevision: 7,
    });
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
    expect(useSessionStore.getState().me?.escapeState).toMatchObject({
      status: 'fled', fleeRequestId: requestId,
    });
  });

  it('keeps reconnecting while a transient outbox replay remains queued', async () => {
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().enqueueCommand({
      id: 'command-1', kind: 'kickGmInstance',
      payload: { sessionId: 's1', instanceId: 'instance-1', targetInstanceId: 'instance-2', requestId: 'kick-retry-1' },
      createdAt: new Date().toISOString(),
      queuedWithServerAuthority: true,
    });
    let attempts = 0;
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') return callableReturning({ data: { session, player } });
      if (name === 'kickGmInstance') {
        attempts += 1;
        return attempts === 1
          ? callableRejecting({ code: 'functions/unavailable' })
          : callableReturning({ data: {} });
      }
      return callableRejecting(new Error(`Unexpected callable ${name}`));
    });

    await connect();

    expect(useSessionStore.getState().connection).toBe('offline');
    expect(useSessionStore.getState().pendingCommands).toHaveLength(1);

    await connect();

    expect(useSessionStore.getState().connection).toBe('live');
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
  });

  it('queues a command when callable capacity is temporarily exhausted', async () => {
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    vi.mocked(httpsCallable).mockReturnValue(
      callableRejecting({ code: 'functions/resource-exhausted', message: 'Try again shortly.' }),
    );

    await expect(claimGmInstance('Bridge')).resolves.toBe('queued');

    expect(useSessionStore.getState().connection).toBe('offline');
    expect(useSessionStore.getState().pendingCommands).toEqual([
      expect.objectContaining({ kind: 'claimGmInstance' }),
    ]);
  });

  it('does not queue an explicit rate-limit rejection and preserves its wait hint', async () => {
    useSessionStore.getState().setIdentity(session, { ...player, role: 'gm' });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    vi.mocked(httpsCallable).mockReturnValue(callableRejecting({
      code: 'functions/resource-exhausted',
      details: { commandError: 'rate-limited', retryAfterSeconds: 60 },
      message: 'private limiter details',
    }));

    await expect(claimGmInstance('Bridge')).rejects.toMatchObject({ code: 'functions/resource-exhausted' });

    expect(useSessionStore.getState().connection).toBe('live');
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
    expect(useSessionStore.getState().communicationError).toMatchObject({
      kind: 'rate-limited', retryAfterSeconds: 60,
      message: 'This session is receiving too many requests. Wait for the displayed interval, then retry.',
    });
  });

  it('does not restore a session after a local disconnect races a resume reply', async () => {
    useSessionStore.getState().setIdentity(session, player);
    let markResumeStarted: () => void = () => undefined;
    const resumeStarted = new Promise<void>((resolve) => { markResumeStarted = resolve; });
    let finishResume: (value: { data: { session: typeof session; player: typeof player } }) => void;
    const pendingResume = new Promise<{ data: { session: typeof session; player: typeof player } }>((resolve) => {
      finishResume = resolve;
    });
    const resume = Object.assign(vi.fn(() => {
      markResumeStarted();
      return pendingResume;
    }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') return resume;
      if (name === 'disconnectFromSession') {
        return callableReturning({ data: { sessionId: 's1' } });
      }
      return callableRejecting(new Error(`Unexpected callable ${name}`));
    });

    const connecting = connect();
    await resumeStarted;
    await disconnectFromSession();
    finishResume!({ data: { session, player } });
    await connecting;

    expect(useSessionStore.getState().session).toBeNull();
    expect(useSessionStore.getState().me).toBeNull();
    expect(useSessionStore.getState().connection).toBe('live');
  });
});

describe('joinSession', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stores the player role returned by the authoritative callable', async () => {
    const callable = callableReturning({ data: { session, player } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await joinSession('4821');

    expect(useSessionStore.getState().session).toMatchObject(session);
    expect(useSessionStore.getState().session?.shuttleDockings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ shuttleId: 'snn-press-shuttle', shipId: 'dione' }),
      ]),
    );
    expect(useSessionStore.getState().me).toEqual(player);
  });

  it('seeds the listener authority from an accepted callable reply', async () => {
    const callableSession = { ...session, id: 'join-authority', joinCode: '918204' };
    const callablePlayer = { ...player, sessionId: callableSession.id };
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({
      data: { session: callableSession, player: callablePlayer },
    }));

    await joinSession(callableSession.joinCode);

    expect(sessionSnapshotAuthorityFor(callableSession.id, callablePlayer.uid))
      .toMatchObject({ hasServerSessionAuthority: true });
  });

  it('does not join another session while a current session snapshot is loaded', async () => {
    useSessionStore.getState().setIdentity(session, player);

    await expect(joinSession('918204')).rejects.toThrow('Disconnect from the current session first.');
    expect(httpsCallable).not.toHaveBeenCalled();
  });

  it('does not let a late same-uid join hydrate over the newer displayed session', async () => {
    const sessionA = { ...session, id: 'join-a', joinCode: '111111', updatedAt: '2026-09-11T12:00:00.000Z' };
    const sessionB = { ...session, id: 'join-b', joinCode: '222222', updatedAt: '2026-09-11T12:01:00.000Z' };
    const playerA = { ...player, sessionId: sessionA.id };
    const playerB = { ...player, sessionId: sessionB.id };
    let resolveA!: (value: { data: { session: typeof sessionA; player: typeof playerA } }) => void;
    let resolveB!: (value: { data: { session: typeof sessionB; player: typeof playerB } }) => void;
    const joinA = Object.assign(vi.fn(() => new Promise<{ data: { session: typeof sessionA; player: typeof playerA } }>((resolve) => {
      resolveA = resolve;
    })), { stream: vi.fn() });
    const joinB = Object.assign(vi.fn(() => new Promise<{ data: { session: typeof sessionB; player: typeof playerB } }>((resolve) => {
      resolveB = resolve;
    })), { stream: vi.fn() });
    vi.mocked(httpsCallable)
      .mockReturnValueOnce(joinA as never)
      .mockReturnValueOnce(joinB as never);

    const joiningA = joinSession(sessionA.joinCode);
    await vi.waitFor(() => expect(joinA).toHaveBeenCalled());
    const joiningB = joinSession(sessionB.joinCode);
    await vi.waitFor(() => expect(joinB).toHaveBeenCalled());
    resolveB({ data: { session: sessionB, player: playerB } });
    await joiningB;
    useSessionStore.getState().setMode('gm');
    useSessionStore.getState().setLastRoute('/gm/join-b');
    expect(useSessionStore.getState()).toMatchObject({
      session: sessionB,
      me: playerB,
      sessionSnapshotFreshness: 'server',
      mode: 'gm',
      lastRoute: '/gm/join-b',
    });

    resolveA({ data: { session: sessionA, player: playerA } });
    await joiningA;

    expect(useSessionStore.getState()).toMatchObject({
      session: sessionB,
      me: playerB,
      sessionSnapshotFreshness: 'server',
      mode: 'gm',
      lastRoute: '/gm/join-b',
    });
  });

  it('does not let a late create hydrate over a newer join session', async () => {
    const createdSession = { ...session, id: 'created-a', joinCode: '333333', updatedAt: '2026-09-11T12:00:00.000Z' };
    const joinedSession = { ...session, id: 'joined-b', joinCode: '444444', updatedAt: '2026-09-11T12:01:00.000Z' };
    const createdPlayer = { ...player, sessionId: createdSession.id };
    const joinedPlayer = { ...player, sessionId: joinedSession.id };
    let resolveCreate!: (value: { data: { session: typeof createdSession; player: typeof createdPlayer } }) => void;
    let resolveJoin!: (value: { data: { session: typeof joinedSession; player: typeof joinedPlayer } }) => void;
    const create = Object.assign(vi.fn(() => new Promise<{ data: { session: typeof createdSession; player: typeof createdPlayer } }>((resolve) => {
      resolveCreate = resolve;
    })), { stream: vi.fn() });
    const join = Object.assign(vi.fn(() => new Promise<{ data: { session: typeof joinedSession; player: typeof joinedPlayer } }>((resolve) => {
      resolveJoin = resolve;
    })), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockImplementation((_functions, name) => {
      if (name === 'createSession') return create as never;
      if (name === 'joinSession') return join as never;
      return callableRejecting(new Error(`Unexpected callable ${name}`)) as never;
    });

    const creating = createSession('A');
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    const joining = joinSession(joinedSession.joinCode);
    await vi.waitFor(() => expect(join).toHaveBeenCalled());
    resolveJoin({ data: { session: joinedSession, player: joinedPlayer } });
    await joining;
    useSessionStore.getState().setMode('gm');
    useSessionStore.getState().setLastRoute('/gm/joined-b');

    resolveCreate({ data: { session: createdSession, player: createdPlayer } });
    await creating;

    expect(useSessionStore.getState()).toMatchObject({
      session: joinedSession,
      me: joinedPlayer,
      sessionSnapshotFreshness: 'server',
      mode: 'gm',
      lastRoute: '/gm/joined-b',
    });
  });
});

describe('authoritative session replies', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(session, player);
  });

  afterEach(() => vi.restoreAllMocks());

  it('refuses a resume reply for a different session instead of replacing local identity', async () => {
    const otherSession = { ...session, id: 's2', joinCode: '9999' };
    vi.mocked(httpsCallable).mockReturnValue(
      callableReturning({ data: { session: otherSession, player: { ...player, sessionId: 's2' } } }),
    );

    await expect(resumeSession('s1')).resolves.toBe(false);

    expect(useSessionStore.getState().session).toEqual(session);
    expect(useSessionStore.getState().me).toEqual(player);
  });

  it('continues to accept a resume reply for the displayed session identity', async () => {
    vi.mocked(httpsCallable).mockReturnValue(
      callableReturning({ data: { session, player } }),
    );

    await expect(resumeSession(session.id)).resolves.toBe(true);

    expect(useSessionStore.getState()).toMatchObject({
      session,
      me: player,
      sessionSnapshotFreshness: 'server',
    });
  });

  it('does not call a rejected resume payload a live connection', async () => {
    const otherSession = { ...session, id: 's2', joinCode: '9999' };
    vi.mocked(httpsCallable).mockReturnValue(
      callableReturning({ data: { session: otherSession, player: { ...player, sessionId: 's2' } } }),
    );

    await connect();

    expect(useSessionStore.getState()).toMatchObject({
      connection: 'offline',
      session,
      me: player,
    });
  });

  it('keeps cached freshness and blocks mutations after a stale callable reply', async () => {
    const sessionId = 'stale-callable';
    const newerSession = {
      ...session,
      id: sessionId,
      phase: 'active' as const,
      currentTurn: 1,
      updatedAt: '2026-09-11T12:00:00.000Z',
    };
    const staleSession = {
      ...session,
      id: sessionId,
      updatedAt: '2026-09-11T11:00:00.000Z',
    };
    const gmPlayer = { ...player, role: 'gm' as const, sessionId };
    useSessionStore.getState().setIdentity(newerSession, gmPlayer);
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId, uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setConnection('live');
    const freshReply = callableReturning({ data: { session: newerSession, player: gmPlayer } });
    const staleReply = callableReturning({ data: { session: staleSession, player: gmPlayer } });
    vi.mocked(httpsCallable)
      .mockReturnValueOnce(freshReply)
      .mockReturnValueOnce(staleReply);

    await expect(resumeSession(sessionId)).resolves.toBe(true);
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
    await expect(resumeSession(sessionId)).resolves.toBe(true);

    expect(useSessionStore.getState().session).toMatchObject({
      phase: 'active', currentTurn: 1, updatedAt: newerSession.updatedAt,
    });
    expect(useSessionStore.getState().sessionSnapshotFreshness).toBe('cache');
    await expect(startGame()).rejects.toThrow(/reconnect/i);
    expect(httpsCallable).not.toHaveBeenCalledWith(expect.anything(), 'startGame');
  });

  it('does not promote a stale callable reconnect to live authority', async () => {
    const newerSession = {
      ...session,
      id: 'stale-connect',
      phase: 'active' as const,
      currentTurn: 1,
      updatedAt: '2026-09-11T12:00:00.000Z',
    };
    const staleSession = { ...newerSession, updatedAt: '2026-09-11T11:00:00.000Z' };
    const reconnectPlayer = { ...player, sessionId: newerSession.id };
    useSessionStore.getState().setIdentity(newerSession, reconnectPlayer);
    useSessionStore.getState().setConnection('offline');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    expect(acceptCallableSessionAuthority(newerSession, reconnectPlayer.uid)).toBe(true);
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({
      data: { session: staleSession, player: reconnectPlayer },
    }));

    await connect();

    expect(useSessionStore.getState()).toMatchObject({
      session: newerSession,
      me: reconnectPlayer,
      connection: 'offline',
      sessionSnapshotFreshness: 'cache',
    });
  });
});

it('starts production through one server receipt and hydrates the GM-private setup result', async () => {
  useSessionStore.getState().setIdentity(
    { ...session, phase: 'casting', currentTurn: 0, setupRevision: 4 },
    { ...player, role: 'gm' },
  );
  useSessionStore.getState().setGmInstance({
    id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmSetupReceipt(null);
  const callable = callableReturning({
    data: {
      status: 'committed', sessionId: 's1', requestId: 'start-1', currentTurn: 1,
      setupRevision: 5,
      turnStartAnnouncement: { turn: 1, survivorPopulation: 242_500 },
      turnPhase: {
        turn: 1,
        teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
        openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      },
      setupReceipt: {
        source: 'routine-start', playerCount: 8,
        mode: 'base', rosterIds: ['admiral'], pressEligibility: {},
        excludedGmCount: 1, wolfCount: 1, wolfRule: 'one-wolf-at-8-13',
        selectedWolfRoleIds: ['admiral'], eligibleRoleIds: ['admiral'],
        orderedModifiers: [], resultCount: 8, loyaltySource: 'automatic-default',
        request: {}, expectedSetupRevision: 4, committedSetupRevision: 5,
        actorUid: 'u1', serverTime: '2026-09-09T00:00:00.000Z', event: 'game-started',
      },
    },
  });
  vi.mocked(httpsCallable).mockReturnValue(callable);

  const reply = await startGame();

  expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'startGame');
  expect(callable).toHaveBeenCalledWith(expect.objectContaining({
    sessionId: 's1', instanceId: 'instance-1', expectedSetupRevision: 4,
    requestId: expect.any(String),
  }));
  expect(reply.status).toBe('committed');
  expect(useSessionStore.getState().session).toMatchObject({
    phase: 'active', currentTurn: 1, configurationLocked: true, setupRevision: 5,
    pursuitGroups: { 'fleet-1': 2 },
  });
  expect(useSessionStore.getState().gmSetupReceipt).toMatchObject({
    source: 'routine-start', committedSetupRevision: 5,
  });
});

it('sends the exact source-bound mission start through the current facilitator callable', async () => {
  const currentPhase = {
    turn: 2,
    teamPhaseEndsAt: '2026-01-01T00:00:00.000Z',
    openAirspaceEndsAt: '2026-01-01T00:15:00.000Z',
    airspace: { state: 'lifted' as const, tickerActive: true, pressAccess: true },
  };
  const missionSession = {
    ...session, phase: 'active' as const, currentTurn: 2, setupRevision: 4,
    turnLimit: 6 as const, chartId: 'A' as const, turnPhase: currentPhase,
    turnState: {
      currentTurn: 2, maxTurn: 6 as const, phase: 'coordination' as const,
      phaseRevision: 3, startedAt: currentPhase.teamPhaseEndsAt,
      endsAt: currentPhase.openAirspaceEndsAt,
    },
  };
  useSessionStore.getState().setIdentity(missionSession, { ...player, role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const callable = callableReturning({ data: {
    status: 'committed', sessionId: 's1', requestId: 'mission-start-1',
    opportunityId: 'arrival-fleet-1-A-5143', snapshotId: 'arrival-fleet-1-A-5143',
    missionId: 'mission-arrival-fleet-1-A-5143', groupId: 'fleet-1', coordinate: '5143',
    sourceCycle: 2, participantCount: 1, missionLeaderUid: 'alice',
    expectedSetupRevision: 4, expectedPhaseRevision: 3, expectedCycle: 2,
  } });
  vi.mocked(httpsCallable).mockReturnValue(callable);
  const request = {
    sessionId: 's1', instanceId: 'instance-1', requestId: 'mission-start-1',
    expectedSetupRevision: 4, expectedPhaseRevision: 3, expectedCycle: 2,
    opportunityId: 'arrival-fleet-1-A-5143', groupId: 'fleet-1',
    coordinate: '5143', sourceCycle: 2, participantUids: ['alice'], missionLeaderUid: 'alice',
    chart: 'A' as const,
  };

  await expect(startAwayMission(request)).resolves.toMatchObject({
    status: 'committed', missionId: 'mission-arrival-fleet-1-A-5143',
  });
  expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'dealPrivateInitialCards');
  expect(callable).toHaveBeenCalledWith(request);

  const misbound = callableReturning({ data: {
    status: 'committed', sessionId: 's1', requestId: 'mission-start-misbound',
    opportunityId: request.opportunityId, snapshotId: request.opportunityId,
    missionId: `mission-${request.opportunityId}`, groupId: request.groupId, coordinate: '9997',
    sourceCycle: 2, participantCount: 1, missionLeaderUid: 'alice',
    expectedSetupRevision: 4, expectedPhaseRevision: 3, expectedCycle: 2,
  } });
  vi.mocked(httpsCallable).mockReturnValue(misbound);
  await expect(startAwayMission({ ...request, requestId: 'mission-start-misbound' }))
    .rejects.toThrow(/invalid away-mission start result/i);
});

it('allows only an explicitly persisted exact mission-start retry to reach server replay after CAS advance', async () => {
  const currentPhase = {
    turn: 2,
    teamPhaseEndsAt: '2026-01-01T00:00:00.000Z',
    openAirspaceEndsAt: '2026-01-01T00:15:00.000Z',
    airspace: { state: 'lifted' as const, tickerActive: true, pressAccess: true },
  };
  const missionSession = {
    ...session, phase: 'active' as const, currentTurn: 2, setupRevision: 4,
    turnLimit: 6 as const, chartId: 'A' as const, turnPhase: currentPhase,
    turnState: {
      currentTurn: 2, maxTurn: 6 as const, phase: 'coordination' as const,
      phaseRevision: 3, startedAt: currentPhase.teamPhaseEndsAt,
      endsAt: currentPhase.openAirspaceEndsAt,
    },
  };
  useSessionStore.getState().setIdentity(missionSession, { ...player, role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const request = {
    sessionId: 's1', instanceId: 'instance-1', requestId: 'mission-start-exact-retry',
    expectedSetupRevision: 4, expectedPhaseRevision: 3, expectedCycle: 2,
    opportunityId: 'arrival-fleet-1-A-5143', groupId: 'fleet-1',
    coordinate: '5143', sourceCycle: 2, participantUids: ['alice', 'admiral'],
    missionLeaderUid: 'admiral', chart: 'A' as const,
  };
  const lostAcknowledgement = callableReturning({ data: undefined }).mockRejectedValueOnce(
    new Error('The acknowledgement was lost after submission.'),
  );
  vi.mocked(httpsCallable).mockReturnValue(lostAcknowledgement);
  await expect(startAwayMission(request)).rejects.toThrow(/acknowledgement was lost/i);

  const advancedPhase = {
    ...missionSession.turnPhase, turn: 3,
  };
  const advancedSession = {
    ...missionSession, currentTurn: 3, turnPhase: advancedPhase,
    turnState: { ...missionSession.turnState, currentTurn: 3, phaseRevision: 4 },
  };
  useSessionStore.getState().setIdentity(advancedSession, { ...player, role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const replay = callableReturning({ data: {
    status: 'replayed', sessionId: 's1', requestId: request.requestId,
    opportunityId: request.opportunityId, snapshotId: request.opportunityId,
    missionId: `mission-${request.opportunityId}`, groupId: request.groupId,
    coordinate: request.coordinate, sourceCycle: request.sourceCycle,
    participantCount: 2, missionLeaderUid: 'admiral',
    expectedSetupRevision: 4, expectedPhaseRevision: 3, expectedCycle: 2,
  } });
  vi.mocked(httpsCallable).mockReturnValue(replay);

  await expect(startAwayMission({ ...request, allowReplay: true })).resolves.toMatchObject({ status: 'replayed' });
  expect(replay).toHaveBeenCalledWith(request);
});

it('allows only a saved exact mission-start replay lookup after the session enters terminal debrief', async () => {
  const currentPhase = {
    turn: 2,
    teamPhaseEndsAt: '2026-01-01T00:00:00.000Z',
    openAirspaceEndsAt: '2026-01-01T00:15:00.000Z',
    airspace: { state: 'lifted' as const, tickerActive: true, pressAccess: true },
  };
  const missionSession = {
    ...session, phase: 'active' as const, currentTurn: 2, setupRevision: 4,
    turnLimit: 6 as const, chartId: 'A' as const, turnPhase: currentPhase,
    turnState: {
      currentTurn: 2, maxTurn: 6 as const, phase: 'coordination' as const,
      phaseRevision: 3, startedAt: currentPhase.teamPhaseEndsAt,
      endsAt: currentPhase.openAirspaceEndsAt,
    },
  };
  useSessionStore.getState().setIdentity(missionSession, { ...player, role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const request = {
    sessionId: 's1', instanceId: 'instance-1', requestId: 'mission-start-terminal-retry',
    expectedSetupRevision: 4, expectedPhaseRevision: 3, expectedCycle: 2,
    opportunityId: 'arrival-fleet-1-A-5143', groupId: 'fleet-1',
    coordinate: '5143', sourceCycle: 2, participantUids: ['alice', 'admiral'],
    missionLeaderUid: 'admiral', chart: 'A' as const,
  };
  vi.mocked(httpsCallable).mockReturnValue(callableReturning({ data: undefined }).mockRejectedValueOnce(
    new Error('The acknowledgement was lost after submission.'),
  ));
  await expect(startAwayMission(request)).rejects.toThrow(/acknowledgement was lost/i);

  const terminalSession = { ...missionSession, phase: 'debrief' as const, currentTurn: 6 };
  delete (terminalSession as Partial<typeof terminalSession>).turnPhase;
  delete (terminalSession as Partial<typeof terminalSession>).turnState;
  useSessionStore.getState().setIdentity(terminalSession, { ...player, role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const staleMarkerReplay = callableReturning({ data: {
    status: 'replayed', sessionId: 's1', requestId: request.requestId,
    opportunityId: request.opportunityId, snapshotId: request.opportunityId,
    missionId: `mission-${request.opportunityId}`, groupId: request.groupId,
    coordinate: request.coordinate, sourceCycle: request.sourceCycle,
    participantCount: 2, missionLeaderUid: 'admiral',
    expectedSetupRevision: 4, expectedPhaseRevision: 3, expectedCycle: 2,
    currentSetupRevision: 4, currentPhaseRevision: 4, currentCycle: 3,
  } });
  vi.mocked(httpsCallable).mockReturnValue(staleMarkerReplay);

  await expect(startAwayMission({ ...request, allowReplay: true })).resolves.toMatchObject({
    status: 'replayed', currentPhaseRevision: 4, currentCycle: 3,
  });
  expect(staleMarkerReplay).toHaveBeenCalledWith(request);
  await expect(startAwayMission({ ...request, requestId: 'new-terminal-start' }))
    .rejects.toThrow(/current server-authorized game phase/i);
  expect(staleMarkerReplay).toHaveBeenCalledTimes(1);
});

it('sends replacement eligibility and assignment with both CAS cursors', async () => {
  useSessionStore.getState().setIdentity(
    { ...session, phase: 'active', currentTurn: 1, setupRevision: 4 },
    { ...player, role: 'gm' },
  );
  useSessionStore.getState().setGmInstance({
    id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const callable = callableReturning({
    data: {
      status: 'committed', sessionId: 's1', targetUid: 'u2', revision: 1,
      setupRevision: 5, replacementRoleId: 'wolf-commander', actorUid: 'u1',
      recordedAt: '2026-09-20T17:00:00.000Z',
    },
  });
  vi.mocked(httpsCallable).mockReturnValue(callable);

  await expect(setReplacementEligibility('u2', 'dead', 0, 4)).resolves.toMatchObject({ revision: 1 });
  expect(callable).toHaveBeenCalledWith(expect.objectContaining({
    sessionId: 's1', instanceId: 'instance-1', targetUid: 'u2', reason: 'dead',
    expectedRevision: 0, expectedSetupRevision: 4,
  }));

  await expect(assignReplacementRole('u2', 'wolf-commander', 1, 5)).resolves.toMatchObject({
    replacementRoleId: 'wolf-commander',
  });
  expect(callable).toHaveBeenLastCalledWith(expect.objectContaining({
    sessionId: 's1', instanceId: 'instance-1', targetUid: 'u2',
    replacementRoleId: 'wolf-commander', expectedRevision: 1, expectedSetupRevision: 5,
  }));
});

it('reuses the same start request id after an ambiguous transport failure', async () => {
  useSessionStore.getState().setIdentity(
    { ...session, phase: 'casting', currentTurn: 0, setupRevision: 4 },
    { ...player, role: 'gm' },
  );
  useSessionStore.getState().setGmInstance({
    id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const reply = {
    status: 'replayed' as const, sessionId: 's1', requestId: 'retry-start', currentTurn: 1,
    setupRevision: 5,
    turnStartAnnouncement: { turn: 1, survivorPopulation: 242_500 },
    setupReceipt: {
      source: 'routine-start', playerCount: 8, mode: 'base',
      rosterIds: ['admiral'], pressEligibility: {}, excludedGmCount: 1, wolfCount: 1,
      wolfRule: 'one-wolf-at-8-13', selectedWolfRoleIds: ['admiral'], eligibleRoleIds: ['admiral'],
      orderedModifiers: [], resultCount: 8, loyaltySource: 'automatic-default', request: {},
      expectedSetupRevision: 4, committedSetupRevision: 5, actorUid: 'u1',
      serverTime: '2026-09-09T00:00:00.000Z', event: 'game-started',
    },
  };
  const callable = Object.assign(
    vi.fn()
      .mockRejectedValueOnce({ code: 'functions/unavailable', message: 'Transport interrupted.' })
      .mockResolvedValueOnce({ data: reply }),
    { stream: vi.fn() },
  );
  vi.mocked(httpsCallable).mockReturnValue(callable);

  await expect(startGame()).rejects.toMatchObject({ code: 'functions/unavailable' });
  const firstPayload = callable.mock.calls[0]?.[0] as { requestId: string };
  await expect(startGame()).resolves.toMatchObject({ status: 'replayed' });
  const secondPayload = callable.mock.calls[1]?.[0] as { requestId: string };
  expect(firstPayload.requestId).toBeTruthy();
  expect(secondPayload.requestId).toBe(firstPayload.requestId);
  expect(callable).toHaveBeenCalledTimes(2);
});

it('keeps a structured stale start result out of local Turn 1 hydration', async () => {
  useSessionStore.getState().setIdentity(
    { ...session, phase: 'casting', currentTurn: 0, setupRevision: 4 },
    { ...player, role: 'gm' },
  );
  useSessionStore.getState().setGmInstance({
    id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmSetupReceipt(null);
  const stale = {
    status: 'stale' as const, sessionId: 's1', requestId: 'stale-start',
    expectedSetupRevision: 4, currentSetupRevision: 5,
  };
  const callable = Object.assign(
    vi.fn().mockResolvedValue({ data: stale }),
    { stream: vi.fn() },
  );
  vi.mocked(httpsCallable).mockReturnValue(callable);

  await expect(startGame({ requestId: 'stale-start' })).resolves.toEqual(stale);
  await expect(startGame({ requestId: 'stale-start' })).resolves.toEqual(stale);
  expect(callable).toHaveBeenCalledTimes(2);
  expect(callable.mock.calls[0]?.[0]).toMatchObject({ requestId: 'stale-start' });
  expect(callable.mock.calls[1]?.[0]).toMatchObject({ requestId: 'stale-start' });
  expect(useSessionStore.getState().session).toMatchObject({ phase: 'casting', currentTurn: 0, setupRevision: 4 });
  expect(useSessionStore.getState().gmSetupReceipt).toBeNull();
});

describe('createSession', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('declares support for the six-digit session-code format', async () => {
    const callable = callableReturning({ data: { session, player } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await createSession();

    expect(callable).toHaveBeenCalledWith(expect.objectContaining({
      joinCodeVersion: 2,
      requestId: expect.any(String),
    }));
  });

});

describe('GM instance commands', () => {
  beforeEach(() => {
    authMockState.uid = 'u1';
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });

  afterEach(() => {
    authMockState.uid = 'u1';
    vi.restoreAllMocks();
  });

  it('claims a named GM instance with this browser device information', async () => {
    const instance = {
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    };
    const callable = callableReturning({ data: { instance } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await claimGmInstance('Bridge laptop');

    expect(callable).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1',
      name: 'Bridge laptop',
      instanceId: expect.any(String),
      deviceLabel: expect.any(String),
    }));
    expect(useSessionStore.getState().gmInstance).toEqual(instance);
    expect(useSessionStore.getState().me?.role).toBe('gm');
  });

  it('keeps a same-actor GM claim when live bootstrap authority advances before its reply', async () => {
    const sessionId = 'gm-claim-bootstrap-refresh';
    const beforeSession = {
      ...session,
      id: sessionId,
      updatedAt: '2099-01-01T00:00:00.000Z',
    };
    const actor = { ...player, sessionId };
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(beforeSession, actor);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());

    const authority = sessionSnapshotAuthorityFor(sessionId, actor.uid);
    expect(acceptServerSessionAuthority(authority, beforeSession, undefined, false, true)).toBe(true);
    const startingVersion = authority.authorityVersion;

    let finishClaim!: (value: { data: { instance: unknown } }) => void;
    const callable = Object.assign(vi.fn<(
      payload: { sessionId: string; instanceId: string; name: string; deviceLabel: string; }
    ) => Promise<{ data: { instance: unknown } }>>(() => new Promise<{ data: { instance: unknown } }>((resolve) => {
      finishClaim = resolve;
    })), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(callable as never);
    const claiming = claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(callable).toHaveBeenCalled());

    // During startup, a newer accepted live server projection can arrive before
    // this browser's claim callable returns, while confirming this same actor
    // as the session GM.
    const refreshedSession = {
      ...beforeSession,
      pressAvailabilityRevision: 1,
      updatedAt: '2099-01-01T00:00:01.000Z',
    };
    expect(acceptServerSessionAuthority(authority, refreshedSession, undefined, false, true)).toBe(true);
    expect(authority.authorityVersion).toBe((startingVersion ?? 0) + 1);
    useSessionStore.getState().setSession(refreshedSession);
    useSessionStore.getState().setMe({ ...actor, role: 'gm' });

    const payload = callable.mock.calls[0]?.[0];
    expect(payload).toBeDefined();
    if (!payload) throw new Error('claim payload missing');
    const instance = {
      id: payload.instanceId,
      sessionId,
      uid: actor.uid,
      name: payload.name,
      deviceLabel: payload.deviceLabel,
      claimedAt: '2099-01-01T00:00:02.000Z',
    };
    finishClaim({ data: { instance } });
    await claiming;

    expect(useSessionStore.getState().gmInstance).toEqual(instance);
    expect(useSessionStore.getState().me).toMatchObject({ sessionId, uid: actor.uid, role: 'gm' });
    expect(useSessionStore.getState()).toMatchObject({ connection: 'live', sessionSnapshotFreshness: 'server' });
  });

  it.each([
    'demotion', 'logout', 'replacement', 'foreign-response', 'offline', 'cache', 'foreign-auth',
    'closed', 'authority-invalidated',
  ] as const)(
    'does not apply a refreshed GM claim after the same-actor %s fence',
    async (fence) => {
      const sessionId = `gm-claim-fence-${fence}`;
      const beforeSession = {
        ...session,
        id: sessionId,
        updatedAt: '2099-01-02T00:00:00.000Z',
      };
      const actor = { ...player, sessionId };
      const store = useSessionStore.getState();
      store.reset();
      useSessionStore.getState().setIdentity(beforeSession, actor);
      useSessionStore.getState().setConnection('live');
      useSessionStore.getState().setSessionSnapshotFreshness('server');
      useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());

      const authority = sessionSnapshotAuthorityFor(sessionId, actor.uid);
      expect(acceptServerSessionAuthority(authority, beforeSession, undefined, false, true)).toBe(true);
      let finishClaim!: (value: { data: { instance: unknown } }) => void;
      const callable = Object.assign(vi.fn<(
        payload: { sessionId: string; instanceId: string; name: string; deviceLabel: string; }
      ) => Promise<{ data: { instance: unknown } }>>(() => new Promise<{ data: { instance: unknown } }>((resolve) => {
        finishClaim = resolve;
      })), { stream: vi.fn() });
      vi.mocked(httpsCallable).mockReturnValue(callable as never);
      const claiming = claimGmInstance('Bridge laptop');
      await vi.waitFor(() => expect(callable).toHaveBeenCalled());

      const refreshedSession = {
        ...beforeSession,
        pressAvailabilityRevision: 1,
        updatedAt: '2099-01-02T00:00:01.000Z',
      };
      expect(acceptServerSessionAuthority(authority, refreshedSession, undefined, false, true)).toBe(true);
      useSessionStore.getState().setSession(refreshedSession);
      useSessionStore.getState().setMe({ ...actor, role: 'gm' });

      const payload = callable.mock.calls[0]?.[0];
      expect(payload).toBeDefined();
      if (!payload) throw new Error('claim payload missing');
      const replacement = {
        id: 'replacement-bridge', sessionId, uid: actor.uid, name: 'Replacement',
        deviceLabel: 'Other browser', claimedAt: '2099-01-02T00:00:02.000Z',
      };
      if (fence === 'demotion') useSessionStore.getState().setMe(actor);
      if (fence === 'logout') useSessionStore.getState().clearGmAccess();
      if (fence === 'replacement') useSessionStore.getState().setGmInstance(replacement);
      if (fence === 'offline') useSessionStore.getState().setConnection('offline');
      if (fence === 'cache') useSessionStore.getState().setSessionSnapshotFreshness('cache');
      if (fence === 'foreign-auth') authMockState.uid = 'foreign-uid';
      if (fence === 'closed') useSessionStore.getState().setSession({ ...refreshedSession, phase: 'closed' });
      if (fence === 'authority-invalidated') authority.hasServerSessionAuthority = false;

      const instance = fence === 'foreign-response'
        ? { id: payload.instanceId, sessionId: 'foreign-session', uid: 'foreign-uid',
          name: payload.name, deviceLabel: payload.deviceLabel, claimedAt: '2099-01-02T00:00:02.000Z' }
        : { id: payload.instanceId, sessionId, uid: actor.uid,
          name: payload.name, deviceLabel: payload.deviceLabel, claimedAt: '2099-01-02T00:00:02.000Z' };
      finishClaim({ data: { instance } });
      await claiming;

      expect(useSessionStore.getState().gmInstance).toEqual(fence === 'replacement' ? replacement : null);
      if (fence === 'demotion') expect(useSessionStore.getState().me?.role).toBe('player');
      if (fence === 'logout') expect(useSessionStore.getState().gmAccessAuthenticatedAt).toBeNull();
    },
  );

  it('rejects a cache-derived GM mutation while offline without contacting Firebase', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });

    await expect(kickGmInstance('instance-2')).rejects.toThrow(/reconnect/i);

    expect(httpsCallable).not.toHaveBeenCalled();
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
  });

  it('sends a player kick through the named GM instance', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    const callable = callableReturning({ data: {} });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await kickPlayer('u2');

    expect(callable).toHaveBeenCalledWith({
      sessionId: 's1', instanceId: 'instance-1', targetUid: 'u2', requestId: expect.any(String),
    });
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
  });

  it.each([
    { shown: 'the same session and uid', sessionId: 's1', uid: 'u1', notice: true },
    { shown: 'another session', sessionId: 's2', uid: 'u1', notice: false },
    { shown: 'another uid', sessionId: 's1', uid: 'u2', notice: false },
  ])('records a replayed stale seat reply\'s notice only while $shown is shown (#502)', async ({ sessionId, uid, notice }) => {
    useSessionStore.getState().enqueueCommand({
      id: 'command-stale-seat', kind: 'claimSeat',
      payload: { sessionId: 's1', seatId: 'admiral', expectedSetupRevision: 4, requestId: 'claim-replay-stale' },
      createdAt: new Date().toISOString(),
      queuedWithServerAuthority: true,
    });
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') return callableReturning({ data: { session, player } });
      if (name === 'claimSeat') {
        return Object.assign(vi.fn(async () => {
          // While the replay is in flight the browser comes to show another session or identity.
          if (sessionId !== 's1' || uid !== 'u1') {
            useSessionStore.getState().setIdentity({ ...session, id: sessionId }, { ...player, sessionId, uid });
          }
          return { data: {
            status: 'stale', requestId: 'claim-replay-stale', entity: 'seat', seatId: 'admiral',
            expectedRevision: 4, currentRevision: 5,
          } };
        }), { stream: vi.fn() });
      }
      return callableRejecting(new Error(`Unexpected callable ${name}`));
    });

    await connect();

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'claimSeat');
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
    expect(useSessionStore.getState().communicationError?.code ?? null).toBe(notice ? 'stale' : null);
  });

  it('replays a server-authorized queued command after refreshing the session on reconnect', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().enqueueCommand({
      id: 'command-1', kind: 'kickGmInstance',
      payload: { sessionId: 's1', instanceId: 'instance-1', targetInstanceId: 'instance-2', requestId: 'kick-replay-1' },
      createdAt: new Date().toISOString(),
      queuedWithServerAuthority: true,
    });
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') return callableReturning({ data: { session, player } });
      if (name === 'kickGmInstance') return callableReturning({ data: {} });
      if (name === 'listGmInstances') return callableReturning({ data: { instances: [
        useSessionStore.getState().gmInstance,
      ] } });
      return callableRejecting(new Error(`Unexpected callable ${name}`));
    });

    await connect();

    expect(useSessionStore.getState().pendingCommands).toEqual([]);
    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'kickGmInstance');
    expect(useSessionStore.getState().connection).toBe('live');
  });

  it('reconciles GM authority after a server-authorized resume while reconnecting', async () => {
    const sessionId = 'reconcile-on-connect';
    const reconnectSession = { ...session, id: sessionId };
    const reconnectPlayer = { ...player, sessionId };
    useSessionStore.getState().setIdentity(reconnectSession, reconnectPlayer);
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId, uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') return callableReturning({
        data: { session: reconnectSession, player: reconnectPlayer },
      });
      if (name === 'listGmInstances') return callableReturning({ data: { instances: [] } });
      return callableRejecting(new Error(`Unexpected callable ${name}`));
    });

    await connect();

    expect(useSessionStore.getState().gmInstance).toBeNull();
    expect(useSessionStore.getState().connection).toBe('live');
  });

  it('drops a cache-derived outbox mutation instead of replaying it after reconnect', async () => {
    useSessionStore.getState().setConnection('offline');
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
    useSessionStore.getState().enqueueCommand({
      id: 'cached-command', kind: 'kickGmInstance',
      payload: { sessionId: 's1', instanceId: 'instance-1', targetInstanceId: 'instance-2', requestId: 'kick-conflict-1' },
      createdAt: new Date().toISOString(),
    });
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') return callableReturning({ data: { session, player } });
      if (name === 'kickGmInstance') return callableReturning({ data: {} });
      return callableRejecting(new Error(`Unexpected callable ${name}`));
    });

    await connect();

    expect(httpsCallable).not.toHaveBeenCalledWith(expect.anything(), 'kickGmInstance');
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
    expect(useSessionStore.getState().communicationError).toEqual({
      kind: 'stale-revision',
      code: 'stale',
      message: 'The live session changed before this command committed. Refresh the live state and retry.',
    });
  });

  it('replays receipt-backed Voyage admission with its original identity after reconnect', async () => {
    const payload = {
      sessionId: 's1', instanceId: 'instance-1', requestId: 'voyage-receipt',
      expectedRevision: 2, crisisId: 'approach-1',
    };
    useSessionStore.getState().enqueueCommand({
      id: 'voyage-command', kind: 'admitVoyage33', payload,
      createdAt: new Date().toISOString(), queuedWithServerAuthority: true,
    });
    const admission = vi.fn().mockResolvedValue({ data: { status: 'replayed' } });
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') return callableReturning({ data: { session, player } });
      if (name === 'admitVoyage33') return admission as unknown as ReturnType<typeof httpsCallable>;
      return callableRejecting(new Error(`Unexpected callable ${name}`));
    });
    await connect();
    expect(admission).toHaveBeenCalledExactlyOnceWith(payload);
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
    expect(useSessionStore.getState().communicationError).toBeNull();
  });

  it('does not treat an extra request ID as a receipt contract for an unsupported command kind', async () => {
    useSessionStore.getState().enqueueCommand({
      id: 'unsupported-receipt', kind: 'setActiveRoleEnabled',
      payload: { ...{ requestId: 'unsupported-receipt' }, sessionId: 's1', instanceId: 'instance-1', roleId: 'admiral', enabled: false },
      createdAt: new Date().toISOString(), queuedWithServerAuthority: true,
    });
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') return callableReturning({ data: { session, player } });
      return callableRejecting(new Error(`Unexpected callable ${name}`));
    });
    await connect();
    expect(httpsCallable).not.toHaveBeenCalledWith(expect.anything(), 'setActiveRoleEnabled');
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
    expect(useSessionStore.getState().communicationError?.message).toMatch(/outcome|live state/i);
  });

  it('does not replay a legacy ambiguous kick without a server receipt identity', async () => {
    useSessionStore.getState().enqueueCommand({
      id: 'legacy-kick', kind: 'kickGmInstance',
      payload: { sessionId: 's1', instanceId: 'instance-1', targetInstanceId: 'instance-2' },
      createdAt: new Date().toISOString(), queuedWithServerAuthority: true,
    });
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') return callableReturning({ data: { session, player } });
      return callableRejecting(new Error(`Unexpected callable ${name}`));
    });

    await connect();

    expect(httpsCallable).not.toHaveBeenCalledWith(expect.anything(), 'kickGmInstance');
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
    expect(useSessionStore.getState().communicationError).toEqual({
      kind: 'unknown',
      code: 'command-outcome-unknown',
      message: 'The connection was lost before the server confirmed this command. Review the live state before retrying.',
    });
  });

  it('reports and drops a queued command that conflicts with server state', async () => {
    useSessionStore.getState().enqueueCommand({
      id: 'command-1', kind: 'kickGmInstance',
      payload: { sessionId: 's1', instanceId: 'instance-1', targetInstanceId: 'instance-2', requestId: 'kick-conflict-1' },
      createdAt: new Date().toISOString(),
      queuedWithServerAuthority: true,
    });
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') return callableReturning({ data: { session, player } });
      return callableRejecting({ code: 'functions/failed-precondition', message: 'Already released.' });
    });

    await connect();

    expect(useSessionStore.getState().pendingCommands).toEqual([]);
    expect(useSessionStore.getState().communicationError).toEqual({
      kind: 'unknown',
      code: 'failed-precondition',
      message: 'The command could not be completed. Refresh the live state and try again.',
    });
  });

  it.each(['not-a-date', '2999-01-01T00:00:00.000Z'])('expires a queued command with invalid timestamp %s', async (createdAt) => {
    useSessionStore.getState().enqueueCommand({
      id: 'invalid-time', kind: 'kickGmInstance',
      payload: { sessionId: 's1', instanceId: 'instance-1', targetInstanceId: 'instance-2', requestId: 'invalid-time-receipt' },
      createdAt, queuedWithServerAuthority: true,
    });
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') return callableReturning({ data: { session, player } });
      return callableRejecting(new Error(`Unexpected callable ${name}`));
    });
    await connect();
    expect(httpsCallable).not.toHaveBeenCalledWith(expect.anything(), 'kickGmInstance');
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
    expect(useSessionStore.getState().communicationError).toMatchObject({ code: 'Wolf Intercepted Request Timeout' });
  });

  it('expires offline commands after the fifteen-second reconnect window', async () => {
    // A live server snapshot counts as the connection returning, so a queued
    // action's age is measured up to it. The shared setup takes that snapshot
    // on the real clock before this test reads it, which would leave the action
    // younger than 15_001 ms at the return on a slow runner. Freeze the clock
    // and show the session again so the action is exactly 15_001 ms old then.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-09-23T12:00:00.000Z'));
      const store = useSessionStore.getState();
      store.reset();
      store.setIdentity(session, player);
      store.setConnection('live');
      store.setSessionSnapshotFreshness('server');
      store.enqueueCommand({
        id: 'command-1', kind: 'kickGmInstance',
        payload: { sessionId: 's1', instanceId: 'instance-1', targetInstanceId: 'instance-2' },
        createdAt: new Date(Date.now() - 15_001).toISOString(),
      });
      vi.mocked(httpsCallable).mockImplementation((_, name) => {
        if (name === 'resumeSession') return callableReturning({ data: { session, player } });
        return callableRejecting(new Error(`Unexpected callable ${name}`));
      });

      await connect();

      expect(httpsCallable).not.toHaveBeenCalledWith(expect.anything(), 'kickGmInstance');
      expect(useSessionStore.getState().pendingCommands).toEqual([]);
      // #461 story 17: the notice names the action that did not happen.
      expect(useSessionStore.getState().communicationError).toEqual({
        code: 'Wolf Intercepted Request Timeout',
        message: 'Your queued GM device removal expired before the connection returned and was not sent. Review the live state and enter it again if it is still needed.',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('names a queued grievance that expired while the player was away', async () => {
    useSessionStore.getState().enqueueCommand({
      id: 'grievance-old', kind: 'submitCivilUnrestGrievance',
      payload: { sessionId: 's1', requestId: 'req-grievance-old', crisisId: 'unrest-1', expectedCrisisRevision: 2,
        expectedGrievanceRevision: 0, affectedShipId: 'shepherd', visibility: 'private', text: 'water first' },
      createdAt: new Date(Date.now() - 60_000).toISOString(), queuedWithServerAuthority: true,
    });
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') return callableReturning({ data: { session, player } });
      return callableRejecting(new Error(`Unexpected callable ${name}`));
    });

    await connect();

    expect(httpsCallable).not.toHaveBeenCalledWith(expect.anything(), 'submitCivilUnrestGrievance');
    render(createElement(CommunicationError));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Your queued Civil Unrest grievance expired before the connection returned and was not sent.',
    );
  });

  it('brings a kicked browser back to the server-authoritative role state', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setMode('gm');
    vi.mocked(httpsCallable).mockReturnValue(
      callableReturning({ data: { instances: [] } }),
    );

    await reconcileGmAuthority();

    expect(useSessionStore.getState().gmInstance).toBeNull();
    expect(useSessionStore.getState().mode).toBeNull();
    expect(useSessionStore.getState().lastRoute).toBe('/roles');
  });

  it('sends Capybara availability through the active GM instance', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    const callable = callableReturning({ data: { capybaraEnabled: false } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await setCapybaraEnabled(false);

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'setCapybaraEnabled');
    expect(callable).toHaveBeenCalledWith({
      sessionId: 's1', instanceId: 'instance-1', capybaraEnabled: false,
    });
    expect(useSessionStore.getState().session?.capybaraEnabled).toBe(false);
  });

  it('sends Dione availability through the active GM instance', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    const callable = callableReturning({ data: { dioneEnabled: false } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await setDioneEnabled(false);

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'setDioneEnabled');
    expect(callable).toHaveBeenCalledWith({
      sessionId: 's1', instanceId: 'instance-1', dioneEnabled: false,
    });
    expect(useSessionStore.getState().session?.dioneEnabled).toBe(false);
  });

  it('sends Press availability with the live CAS revision and applies the server result', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setSession({
      ...session,
      pressEnabled: true,
      pressAvailabilityRevision: 4,
    });
    const callable = callableReturning({ data: { pressEnabled: false, revision: 5 } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await expect(setPressEnabled(false)).resolves.toBe('applied');

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'setPressEnabled');
    expect(callable).toHaveBeenCalledWith({
      sessionId: 's1',
      instanceId: 'instance-1',
      requestId: expect.any(String),
      pressEnabled: false,
      expectedRevision: 4,
    });
    expect(useSessionStore.getState().session).toMatchObject({
      pressEnabled: false,
      pressAvailabilityRevision: 5,
    });
  });

  it('does not optimistically overwrite Press authority after a stale rejection', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setSession({
      ...session,
      pressEnabled: true,
      pressAvailabilityRevision: 4,
    });
    vi.mocked(httpsCallable).mockReturnValue(callableRejecting({
      code: 'functions/failed-precondition',
      message: 'Press availability changed. Wait for the live update and try again.',
    }));

    await expect(setPressEnabled(false)).rejects.toMatchObject({ code: 'functions/failed-precondition' });

    expect(useSessionStore.getState().session).toMatchObject({
      pressEnabled: true,
      pressAvailabilityRevision: 4,
    });
  });

  it('sends the GM registration lock through the active GM instance', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    const callable = callableReturning({ data: { gmControlsLocked: true } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await setGmControlsLocked(true);

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'setGmControlsLocked');
    expect(callable).toHaveBeenCalledWith({
      sessionId: 's1', instanceId: 'instance-1', locked: true,
    });
    expect(useSessionStore.getState().session?.gmControlsLocked).toBe(true);
  });

  it('sends finale state through the active GM instance and applies the server result', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    const callable = callableReturning({
      data: { debriefMode: { active: true, revision: 1 } },
    });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await setDebriefMode(true);

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'setDebriefMode');
    expect(callable).toHaveBeenCalledWith({
      sessionId: 's1', instanceId: 'instance-1', active: true,
    });
    expect(useSessionStore.getState().session?.debriefMode).toEqual({ active: true, revision: 1 });

    const retractCallable = callableReturning({
      data: { debriefMode: { active: false, revision: 2 } },
    });
    vi.mocked(httpsCallable).mockReturnValue(retractCallable);

    await setDebriefMode(false);

    expect(httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'setDebriefMode');
    expect(retractCallable).toHaveBeenCalledWith({
      sessionId: 's1', instanceId: 'instance-1', active: false,
    });
    expect(useSessionStore.getState().session?.debriefMode).toEqual({ active: false, revision: 2 });
  });

  it('replays the current transmission locally for this GM only', async () => {
    vi.mocked(httpsCallable).mockReset();
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setSession({
      ...session,
      currentTurn: 1,
      turnStartAnnouncement: { turn: 1, survivorPopulation: 242_500 },
    });

    await replayTurnStartAnnouncement('gm');

    expect(useSessionStore.getState().turnStartReplay).toMatchObject({
      sessionId: 's1', turn: 1, survivorPopulation: 242_500,
    });
    expect(httpsCallable).not.toHaveBeenCalled();
  });

  it('replays the current transmission through the server for everyone', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setSession({
      ...session,
      currentTurn: 2,
      turnStartAnnouncement: { turn: 2, survivorPopulation: 237_000, revision: 3 },
    });
    const callable = callableReturning({
      data: { turnStartAnnouncement: { turn: 2, survivorPopulation: 237_000, revision: 4 } },
    });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await replayTurnStartAnnouncement('everyone');

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'replayTurnStartAnnouncement');
    expect(callable).toHaveBeenCalledWith({ sessionId: 's1', instanceId: 'instance-1' });
    expect(useSessionStore.getState().session?.turnStartAnnouncement).toEqual({
      turn: 2, survivorPopulation: 237_000, revision: 4,
    });
  });

  it('advances the displayed turn through the active GM instance', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setSession({ ...session, currentTurn: 3 });
    const callable = callableReturning({
      data: {
        currentTurn: 4,
        turnStartAnnouncement: { turn: 4, survivorPopulation: 232_501 },
        turnPhase: {
          turn: 4,
          teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
          openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
          airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
        },
        maintenanceCycles: {
          aegis: { step: 0, revision: 8, results: {}, charges: [], refuelled: [] },
        },
        shuttleFuelled: { starlight: false },
      },
    });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await advanceTurn({ overridePhaseTimer: true, requestId: 'advance-ui-1' });

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'advanceTurn');
    expect(callable).toHaveBeenCalledWith({
      sessionId: 's1', instanceId: 'instance-1', requestId: 'advance-ui-1',
      expectedTurn: 3, overridePhaseTimer: true,
    });
    expect(useSessionStore.getState().session?.currentTurn).toBe(4);
    expect(useSessionStore.getState().session?.turnStartAnnouncement).toEqual({
      turn: 4,
      survivorPopulation: 232_501,
    });
    expect(useSessionStore.getState().session?.turnPhase).toEqual({
      turn: 4,
      teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
      openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    });
    expect(useSessionStore.getState().session?.maintenanceCycles).toEqual({
      aegis: { step: 0, revision: 8, results: {}, charges: [], refuelled: [] },
    });
    expect(useSessionStore.getState().session?.shuttleFuelled).toEqual({ starlight: false });
  });

  it('projects the server-owned Demo marker when the sole player starts Cycle 1', async () => {
    useSessionStore.getState().setSession({ ...session, currentTurn: 0 });
    const callable = callableReturning({ data: {
      currentTurn: 1,
      singlePlayerDemo: { status: 'active', finalCycle: 1 },
      turnPhase: {
        turn: 1,
        teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
        openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      },
    } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await startSinglePlayerDemo();

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'startSinglePlayerDemo');
    expect(useSessionStore.getState().session).toMatchObject({
      currentTurn: 1,
      singlePlayerDemo: { status: 'active', finalCycle: 1 },
    });
  });

  it('projects Demo completion without reopening or clearing the Cycle 1 state', async () => {
    const turnPhase = {
      turn: 1,
      teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
      openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
      airspace: { state: 'lifted' as const, tickerActive: true, pressAccess: false },
    };
    const turnState = {
      currentTurn: 1,
      maxTurn: 7 as const,
      phase: 'coordination' as const,
      phaseRevision: 2,
      startedAt: '2026-01-01T00:05:00.000Z',
      endsAt: '2026-01-01T00:20:00.000Z',
    };
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setSession({
      ...session,
      phase: 'active',
      currentTurn: 1,
      singlePlayerDemo: { status: 'active', finalCycle: 1 },
      turnPhase,
      turnState,
    });
    const callable = callableReturning({ data: {
      currentTurn: 1,
      status: 'complete',
      mode: 'demo',
      finalCycle: 1,
      title: 'Demo complete',
      message: 'Demo mode ends after Cycle 1.',
      singlePlayerDemo: { status: 'complete', finalCycle: 1 },
    } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await advanceTurn({ overridePhaseTimer: true, requestId: 'demo-complete-ui' });

    expect(useSessionStore.getState().session).toMatchObject({
      currentTurn: 1,
      phase: 'active',
      singlePlayerDemo: { status: 'complete', finalCycle: 1 },
      turnPhase,
      turnState,
    });
  });

  it('clears a prior turn entity when the accepted phase reply is partial or mismatched', async () => {
    const priorTurnState = {
      currentTurn: 1,
      maxTurn: 7 as const,
      phase: 'team' as const,
      phaseRevision: 1,
      startedAt: '2026-01-01T00:00:00.000Z',
      endsAt: '2026-01-01T00:05:00.000Z',
    };
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setSession({
      ...session,
      currentTurn: 1,
      turnLimit: 7,
      turnPhase: {
        turn: 1,
        teamPhaseEndsAt: priorTurnState.endsAt,
        openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      },
      turnState: priorTurnState,
    });
    const callable = callableReturning({
      data: {
        currentTurn: 1,
        turnPhase: {
          turn: 1,
          teamPhaseEndsAt: priorTurnState.endsAt,
          openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
          airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
        },
        turnState: {
          ...priorTurnState,
          phase: 'coordination',
          startedAt: '2026-01-01T00:04:00.000Z',
          endsAt: '2026-01-01T00:20:00.000Z',
        },
      },
    });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await advanceTurn();

    expect(useSessionStore.getState().session?.turnPhase?.airspace.state).toBe('lifted');
    expect(useSessionStore.getState().session?.turnState).toBeUndefined();

    useSessionStore.getState().setSession({
      ...useSessionStore.getState().session!,
      turnState: priorTurnState,
    });
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({
      data: {
        currentTurn: 1,
        turnPhase: {
          turn: 1,
          teamPhaseEndsAt: priorTurnState.endsAt,
          openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
          airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
        },
      },
    }));

    await advanceTurn();

    expect(useSessionStore.getState().session?.turnState).toBeUndefined();
  });

  it('clears a prior turn entity when an accepted reply omits or malforms its phase', async () => {
    const priorTurnState = {
      currentTurn: 1,
      maxTurn: 7 as const,
      phase: 'team' as const,
      phaseRevision: 1,
      startedAt: '2026-01-01T00:00:00.000Z',
      endsAt: '2026-01-01T00:05:00.000Z',
    };
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setSession({
      ...session,
      currentTurn: 1,
      turnLimit: 7,
      turnState: priorTurnState,
    });
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({
      data: {
        currentTurn: 2,
        turnState: {
          ...priorTurnState,
          currentTurn: 2,
          phaseRevision: 2,
        },
      },
    }));

    await advanceTurn();

    expect(useSessionStore.getState().session?.currentTurn).toBe(2);
    expect(useSessionStore.getState().session?.turnState).toBeUndefined();

    useSessionStore.getState().setSession({
      ...useSessionStore.getState().session!,
      turnState: priorTurnState,
    });
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({
      data: {
        currentTurn: 2,
        turnPhase: {
          turn: 2,
          teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
          openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
          airspace: { state: 'restricted', tickerActive: true },
        },
        turnState: {
          ...priorTurnState,
          currentTurn: 2,
          phaseRevision: 2,
        },
      },
    }));

    await advanceTurn();

    expect(useSessionStore.getState().session?.turnState).toBeUndefined();
  });

  it('skips the Turn 1 fullscreen transmission and clears stale announcement state', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setSession({
      ...session,
      currentTurn: 0,
      turnStartAnnouncement: { turn: 1, survivorPopulation: 242_500 },
    });
    const callable = callableReturning({
      data: {
        currentTurn: 1,
        turnPhase: {
          turn: 1,
          teamPhaseEndsAt: '2026-01-01T00:10:00.000Z',
          openAirspaceEndsAt: '2026-01-01T00:30:00.000Z',
          airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
        },
      },
    });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await advanceTurn({ skipTurnStartAnnouncement: true, requestId: 'advance-ui-skip-1' });

    expect(callable).toHaveBeenCalledWith({
      sessionId: 's1', instanceId: 'instance-1', requestId: 'advance-ui-skip-1',
      expectedTurn: 0, skipTurnStartAnnouncement: true,
    });
    expect(useSessionStore.getState().session?.currentTurn).toBe(1);
    expect(useSessionStore.getState().session?.turnStartAnnouncement).toBeUndefined();
  });

  it('skips the cycle-start transmission even when the reply also clears the pursuit emergency window (#461)', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setSession({ ...session, currentTurn: 0 });
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({
      data: {
        currentTurn: 1,
        pursuitEmergencyWindowCleared: true,
        turnStartAnnouncement: { turn: 1, survivorPopulation: 242_500 },
      },
    }));

    await advanceTurn({ skipTurnStartAnnouncement: true, requestId: 'advance-skip-cleared-1' });

    expect(useSessionStore.getState().session?.currentTurn).toBe(1);
    expect(useSessionStore.getState().session?.turnStartAnnouncement).toBeUndefined();
  });

  it('does not carry the previous cycle entity forward when a phaseless reply clears the pursuit emergency window (#461)', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setSession({
      ...session,
      currentTurn: 1,
      turnLimit: 7,
      turnState: {
        currentTurn: 1, maxTurn: 7, phase: 'team', phaseRevision: 1,
        startedAt: '2026-01-01T00:00:00.000Z', endsAt: '2026-01-01T00:05:00.000Z',
      },
    });
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({
      data: { currentTurn: 2, pursuitEmergencyWindowCleared: true },
    }));

    await advanceTurn();

    expect(useSessionStore.getState().session?.currentTurn).toBe(2);
    expect(useSessionStore.getState().session?.turnState).toBeUndefined();
  });

  it('reconciles a terminal final-turn reply into the player evaluation state', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setSession({
      ...session,
      phase: 'active',
      currentTurn: 6,
      turnLimit: 6,
      turnStartAnnouncement: { turn: 6, survivorPopulation: 242_500 },
      turnPhase: {
        turn: 6,
        teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
        openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
      },
      turnState: {
        currentTurn: 6,
        maxTurn: 6,
        phase: 'coordination',
        phaseRevision: 6,
        startedAt: '2026-01-01T00:00:00.000Z',
        endsAt: '2026-01-01T00:20:00.000Z',
      },
    });
    const callable = callableReturning({
      data: {
        currentTurn: 6,
        phase: 'debrief',
        turnStartAnnouncement: { turn: 6, survivorPopulation: 241_000 },
        turnPhase: {
          turn: 6,
          teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
          openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
          airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
        },
        turnState: {
          currentTurn: 6,
          maxTurn: 6,
          phase: 'coordination',
          phaseRevision: 99,
          startedAt: '2026-01-01T00:05:00.000Z',
          endsAt: '2026-01-01T00:20:00.000Z',
        },
      },
    });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await advanceTurn({ requestId: 'advance-ui-final' });

    expect(callable).toHaveBeenCalledWith({
      sessionId: 's1',
      instanceId: 'instance-1',
      requestId: 'advance-ui-final',
      expectedTurn: 6,
    });
    expect(useSessionStore.getState().session).toMatchObject({
      phase: 'debrief',
      currentTurn: 6,
    });
    expect(useSessionStore.getState().session?.turnPhase).toBeUndefined();
    expect(useSessionStore.getState().session?.turnState).toBeUndefined();
    expect(useSessionStore.getState().session?.turnStartAnnouncement).toBeUndefined();
  });

  it('reconciles an authoritative pursuit failure and clears the active cycle projection', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setSession({
      ...session,
      phase: 'active',
      currentTurn: 2,
      turnStartAnnouncement: { turn: 2, survivorPopulation: 242_500 },
      turnPhase: {
        turn: 2,
        teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
        openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
      },
    });
    const gameOutcome = {
      type: 'game-outcome' as const,
      result: 'failure' as const,
      cause: 'pursuit-limit' as const,
      cycle: 3,
      navigationRevision: 9,
      occurredAt: '2026-09-06T12:20:07.000Z',
    };
    const callable = callableReturning({
      data: { currentTurn: 3, phase: 'failure', gameOutcome },
    });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await advanceTurn({ requestId: 'advance-ui-pursuit-failure' });

    expect(useSessionStore.getState().session).toMatchObject({
      phase: 'failure', currentTurn: 3, gameOutcome,
    });
    expect(useSessionStore.getState().session?.turnPhase).toBeUndefined();
    expect(useSessionStore.getState().session?.turnState).toBeUndefined();
    expect(useSessionStore.getState().session?.turnStartAnnouncement).toBeUndefined();
  });

  it('leaves a slight server-clock lag retryable while the same team phase remains live', async () => {
    useSessionStore.getState().setSession({
      ...session,
      currentTurn: 2,
      turnPhase: {
        turn: 2,
        teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
        openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      },
      turnState: {
        currentTurn: 2,
        maxTurn: 7,
        phase: 'team',
        phaseRevision: 3,
        startedAt: '2026-01-01T00:00:00.000Z',
        endsAt: '2026-01-01T00:05:00.000Z',
      },
    });
    useSessionStore.getState().setConnection('live');
    vi.mocked(httpsCallable).mockReturnValue(callableRejecting({
      code: 'functions/failed-precondition',
      message: 'The airspace-closed timer is still active.',
    }));

    await expect(beginOpenAirspacePhase(2)).rejects.toMatchObject({
      code: 'functions/failed-precondition',
    });
    expect(useSessionStore.getState().communicationError).toBeNull();
  });

  it('extends the server-owned airspace phase and reconciles the returned clock', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSession({
      ...session,
      currentTurn: 2,
      turnLimit: 7,
      turnPhase: {
        turn: 2,
        teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
        openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      },
      turnState: {
        currentTurn: 2,
        maxTurn: 7,
        phase: 'team',
        phaseRevision: 3,
        startedAt: '2026-01-01T00:00:00.000Z',
        endsAt: '2026-01-01T00:05:00.000Z',
      },
    });
    const callable = callableReturning({
      data: {
        turnPhase: {
          turn: 2,
          teamPhaseEndsAt: '2026-01-01T00:10:00.000Z',
          openAirspaceEndsAt: '2026-01-01T00:25:00.000Z',
          airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
        },
        turnState: {
          currentTurn: 2,
          maxTurn: 7,
          phase: 'team',
          phaseRevision: 3,
          startedAt: '2026-01-01T00:00:00.000Z',
          endsAt: '2026-01-01T00:10:00.000Z',
        },
      },
    });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await extendAirspaceWindow('restricted');

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'extendAirspaceWindow');
    expect(callable).toHaveBeenCalledWith({
      sessionId: 's1', instanceId: 'instance-1', expectedTurn: 2, window: 'restricted',
    });
    expect(useSessionStore.getState().session?.turnPhase).toEqual({
      turn: 2,
      teamPhaseEndsAt: '2026-01-01T00:10:00.000Z',
      openAirspaceEndsAt: '2026-01-01T00:25:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    });
    expect(useSessionStore.getState().session?.turnState).toEqual({
      currentTurn: 2,
      maxTurn: 7,
      phase: 'team',
      phaseRevision: 3,
      startedAt: '2026-01-01T00:00:00.000Z',
      endsAt: '2026-01-01T00:10:00.000Z',
    });
  });

  it('changes the emergency timer only through the live GM callable and reconciles the pause', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSession({
      ...session,
      currentTurn: 2,
      turnPhase: {
        turn: 2,
        teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
        openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      },
    });
    const callable = callableReturning({
      data: {
        turnPhase: {
          turn: 2,
          teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
          openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
          airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
          timerPause: {
            window: 'restricted', remainingMs: 180_000,
            pausedAt: '2026-01-01T00:02:00.000Z',
          },
        },
      },
    });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await setEmergencyTimerPaused(true);

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'setEmergencyTimerPaused');
    expect(callable).toHaveBeenCalledWith({
      sessionId: 's1', instanceId: 'instance-1', expectedTurn: 2, paused: true,
    });
    expect(useSessionStore.getState().session?.turnPhase).toEqual(expect.objectContaining({
      timerPause: {
        window: 'restricted', remainingMs: 180_000,
        pausedAt: '2026-01-01T00:02:00.000Z',
      },
    }));
  });

  it('marks the private Wolf timing window through the live GM callable', async () => {
    useSessionStore.getState().setIdentity({ ...session, phase: 'active', currentTurn: 1 }, { ...player, role: 'gm' });
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    const callable = callableReturning({ data: { status: 'due', turn: 1, revision: 1 } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await expect(setWolfAttackWindow('due', 0)).resolves.toEqual({
      status: 'due', turn: 1, revision: 1,
    });

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'setWolfAttackWindow');
    expect(callable).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', instanceId: 'instance-1', expectedRevision: 0,
      requestId: expect.any(String), status: 'due',
    }));
    expect(useSessionStore.getState().session).not.toHaveProperty('wolfAttackWindow');
  });

  it('advances only the revision-bound private Wolf stage through the current GM instance', async () => {
    useSessionStore.getState().setIdentity(
      { ...session, phase: 'active', currentTurn: 1 }, { ...player, role: 'gm' },
    );
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    const callable = Object.assign(vi.fn(async (payload: Record<string, unknown>) => ({ data: {
      status: 'committed', type: 'wolf-attack-stage-advance',
      sessionId: payload.sessionId, requestId: payload.requestId,
      turn: 1, revision: 6, previousStep: 'targeting', currentStep: 'long-range',
      deadlineAt: '2026-09-24T20:00:00.000Z',
      reason: payload.reason, dangerConfirmed: payload.dangerConfirmed,
      delta: {
        from: { revision: 5, currentStep: 'targeting', deadlineAt: '2026-09-24T20:00:00.000Z' },
        to: { revision: 6, currentStep: 'long-range', deadlineAt: '2026-09-24T20:00:00.000Z' },
      },
      rollback: { allowed: false },
    } })), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(callable as never);

    await expect(advanceWolfAttackToLongRange(
      1, 5, 'Recover the already-completed targeting step.', true,
    )).resolves.toMatchObject({
      status: 'committed', previousStep: 'targeting', currentStep: 'long-range', revision: 6,
      reason: 'Recover the already-completed targeting step.', dangerConfirmed: true,
      delta: { from: { revision: 5, currentStep: 'targeting' }, to: { revision: 6, currentStep: 'long-range' } },
      rollback: { allowed: false },
    });

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'advanceWolfAttackToLongRange');
    expect(callable).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', instanceId: 'instance-1', expectedTurn: 1, expectedRevision: 5,
      reason: 'Recover the already-completed targeting step.', dangerConfirmed: true,
      requestId: expect.stringMatching(/^[A-Za-z0-9-]+$/),
    }));
  });

  it('reads and commits the Dione Engineer Maliades launch against the displayed attack revision', async () => {
    useSessionStore.getState().setIdentity(
      { ...session, phase: 'active', currentTurn: 2 },
      {
        ...player, assignedRoleId: 'dione-engineer', seatId: 'dione-engineer',
        activeConsoleRoleId: 'dione-engineer',
      },
    );
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    const view = {
      type: 'dione-maliades-launch-view', sessionId: 's1', turn: 2, revision: 5,
      launched: false, eligible: true,
    } as const;
    const committed = {
      ...view, status: 'committed', requestId: 'launch-1', revision: 6,
      launched: true, eligible: false, reason: 'already-launched',
    } as const;
    const read = callableReturning({ data: view });
    const launch = callableReturning({ data: committed });
    vi.mocked(httpsCallable).mockImplementation((_functions, name) =>
      name === 'getDioneMaliadesLaunch' ? read : launch);

    await expect(getDioneMaliadesLaunch()).resolves.toEqual(view);
    await expect(launchDioneMaliades(2, 5)).resolves.toEqual(committed);
    expect(read).toHaveBeenCalledWith({ sessionId: 's1' });
    expect(launch).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', expectedTurn: 2, expectedRevision: 5,
      requestId: expect.any(String),
    }));

    const destroyedView = {
      type: 'dione-maliades-launch-view', sessionId: 's1', turn: 2, revision: 6,
      launched: false, eligible: false, reason: 'destroyed',
    } as const;
    const destroyedRead = callableReturning({ data: destroyedView });
    vi.mocked(httpsCallable).mockImplementation((_functions, name) =>
      name === 'getDioneMaliadesLaunch' ? destroyedRead : launch);
    await expect(getDioneMaliadesLaunch()).resolves.toEqual(destroyedView);
  });

  it('reads and commits the P.D.F. Colonel launch against attack and wing revisions', async () => {
    useSessionStore.getState().setIdentity(
      { ...session, phase: 'active', currentTurn: 2 },
      {
        ...player, assignedRoleId: 'refinery-124-pdf-colonel',
        seatId: 'refinery-124-pdf-colonel', activeConsoleRoleId: 'refinery-124-pdf-colonel',
      },
    );
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    const view = {
      type: 'pdf-escort-wing-launch-view', sessionId: 's1', turn: 2,
      revision: 5, wingRevision: 3, launched: false, eligible: true,
    } as const;
    const committed = {
      ...view, status: 'committed', requestId: 'launch-pdf-1', revision: 6,
      wingRevision: 4, launched: true, eligible: false, reason: 'already-launched',
    } as const;
    const read = callableReturning({ data: view });
    let sentRequestId: unknown;
    const launch = Object.assign(vi.fn(async (payload: unknown) => ({
      data: { ...committed, requestId: sentRequestId = (payload as Record<string, unknown>).requestId },
    })), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockImplementation((_functions, name) =>
      name === 'getPdfEscortWingLaunch' ? read : launch);

    await expect(getPdfEscortWingLaunch()).resolves.toEqual(view);
    const result = await launchPdfEscortWing(2, 5, 3);
    expect(result).toMatchObject({ ...committed, requestId: expect.any(String) });
    expect(read).toHaveBeenCalledWith({ sessionId: 's1' });
    expect(launch).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', expectedTurn: 2, expectedRevision: 5, expectedWingRevision: 3,
      requestId: expect.any(String),
    }));
    expect(result.requestId).toBe(sentRequestId);
  });

  it('passes only the current fighter source with its fresh attack and wing revisions', async () => {
    useSessionStore.getState().setIdentity(
      { ...session, phase: 'active', currentTurn: 2 },
      {
        ...player, assignedRoleId: 'refinery-124-pdf-colonel',
        seatId: 'refinery-124-pdf-colonel', activeConsoleRoleId: 'refinery-124-pdf-colonel',
      },
    );
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    let sent: Record<string, unknown> | undefined;
    const pass = Object.assign(vi.fn(async (payload: unknown) => {
      sent = payload as Record<string, unknown>;
      return { data: {
        status: 'committed', type: 'wolf-fighter-launch-choice', sessionId: 's1',
        requestId: sent.requestId, attackId: 'wolf-attack-2', sourceId: 'pdf-escort-fighter-wing',
        turn: 2, revision: 7, choiceStatus: 'passed',
      } };
    }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(pass as never);

    await expect(passWolfFighterLaunchChoice('pdf-escort-fighter-wing', 2, 6, 3)).resolves.toMatchObject({
      status: 'committed', sourceId: 'pdf-escort-fighter-wing', turn: 2, revision: 7,
      choiceStatus: 'passed',
    });
    expect(pass).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', sourceId: 'pdf-escort-fighter-wing', expectedTurn: 2,
      expectedRevision: 6, expectedWingRevision: 3, requestId: expect.any(String),
    }));
  });

  it('reads a committed Bravo launch after targeting as launched while the attack advances', async () => {
    useSessionStore.getState().setIdentity(
      { ...session, phase: 'active', currentTurn: 2 },
      {
        ...player, assignedRoleId: 'wing-commander', seatId: 'wing-commander',
        activeConsoleRoleId: 'wing-commander',
      },
    );
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    // The server projection for a launched wing once the attack has left targeting.
    const launchedDuringRanges = {
      type: 'aegis-fighter-wing-launch-view', sessionId: 's1', wingId: 'fighter-wing-bravo',
      turn: 2, attackId: 'wolf-attack-2', revision: 8, wingRevision: 4, fighters: 3,
      launched: true, eligible: false, choiceStatus: 'launched', reason: 'waiting',
    } as const;
    const read = callableReturning({ data: launchedDuringRanges });
    vi.mocked(httpsCallable).mockImplementation((_functions, name) => {
      expect(name).toBe('getAegisFighterWingLaunch');
      return read;
    });

    await expect(getAegisFighterWingLaunch('fighter-wing-bravo')).resolves.toEqual(launchedDuringRanges);
    expect(read).toHaveBeenCalledWith({ sessionId: 's1', wingId: 'fighter-wing-bravo' });
  });

  it.each([
    ['without a launched choice', { choiceStatus: undefined }],
    ['with a passed choice', { choiceStatus: 'passed' }],
    ['while still eligible', { eligible: true }],
  ])('rejects a launched waiting AEGIS wing view %s', async (_label, overrides) => {
    useSessionStore.getState().setIdentity(
      { ...session, phase: 'active', currentTurn: 2 },
      {
        ...player, assignedRoleId: 'wing-commander', seatId: 'wing-commander',
        activeConsoleRoleId: 'wing-commander',
      },
    );
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    const view: Record<string, unknown> = {
      type: 'aegis-fighter-wing-launch-view', sessionId: 's1', wingId: 'fighter-wing-bravo',
      turn: 2, attackId: 'wolf-attack-2', revision: 8, wingRevision: 4, fighters: 3,
      launched: true, eligible: false, choiceStatus: 'launched', reason: 'waiting', ...overrides,
    };
    if (view.choiceStatus === undefined) delete view.choiceStatus;
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({ data: view }) as never);

    await expect(getAegisFighterWingLaunch('fighter-wing-bravo'))
      .rejects.toThrow(/invalid AEGIS Fighter Wing launch view/i);
  });

  it('accepts a Bravo launch receipt only when it commits the already-launched wing', async () => {
    useSessionStore.getState().setIdentity(
      { ...session, phase: 'active', currentTurn: 2 },
      {
        ...player, assignedRoleId: 'wing-commander', seatId: 'wing-commander',
        activeConsoleRoleId: 'wing-commander',
      },
    );
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    const receipt = (requestId: unknown, reason: string) => ({ data: {
      type: 'aegis-fighter-wing-launch-view', sessionId: 's1', wingId: 'fighter-wing-bravo',
      turn: 2, attackId: 'wolf-attack-2', revision: 7, wingRevision: 4, fighters: 3,
      launched: true, eligible: false, choiceStatus: 'launched', reason,
      status: 'committed', requestId,
    } });
    let reason = 'already-launched';
    const launch = Object.assign(vi.fn(async (payload: unknown) =>
      receipt((payload as Record<string, unknown>).requestId, reason)), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(launch as never);

    await expect(launchAegisFighterWing('fighter-wing-bravo', 2, 6, 3)).resolves.toMatchObject({
      status: 'committed', wingId: 'fighter-wing-bravo', launched: true, fighters: 3,
      reason: 'already-launched', revision: 7, wingRevision: 4,
    });
    expect(launch).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', wingId: 'fighter-wing-bravo', expectedTurn: 2,
      expectedRevision: 6, expectedWingRevision: 3, requestId: expect.any(String),
    }));

    reason = 'waiting';
    await expect(launchAegisFighterWing('fighter-wing-bravo', 2, 6, 3))
      .rejects.toThrow(/invalid AEGIS Fighter Wing launch receipt/i);
  });

  it('discards a deferred PDF launch view after active-console authority changes', async () => {
    useSessionStore.getState().setIdentity(
      { ...session, phase: 'active', currentTurn: 2 },
      {
        ...player, assignedRoleId: 'refinery-124-pdf-colonel',
        seatId: 'refinery-124-pdf-colonel', activeConsoleRoleId: 'refinery-124-pdf-colonel',
      },
    );
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    let resolveRead!: (value: { data: unknown }) => void;
    const read = Object.assign(
      vi.fn(() => new Promise<{ data: unknown }>((resolve) => { resolveRead = resolve; })),
      { stream: vi.fn() },
    );
    vi.mocked(httpsCallable).mockReturnValue(read as never);
    const request = getPdfEscortWingLaunch();
    await vi.waitFor(() => expect(read).toHaveBeenCalled());

    useSessionStore.getState().setIdentity(
      { ...session, phase: 'active', currentTurn: 2 },
      {
        ...player, assignedRoleId: 'refinery-124-pdf-colonel',
        seatId: 'refinery-124-pdf-colonel', activeConsoleRoleId: null,
      },
    );
    resolveRead({ data: {
      type: 'pdf-escort-wing-launch-view', sessionId: 's1', turn: 2,
      revision: 5, wingRevision: 3, launched: false, eligible: true,
    } });

    await expect(request).resolves.toBeNull();
  });

  it('does not queue an emergency timer command while offline', async () => {
    useSessionStore.getState().setConnection('offline');
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });

    await expect(setEmergencyTimerPaused(true)).rejects.toThrow(/reconnect and claim gm/i);
    expect(httpsCallable).not.toHaveBeenCalled();
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
  });

  it('triggers a fleetwide DRADIS contact through the active GM instance', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    const triggeredAt = '2026-01-01T00:05:00.000Z';
    const callable = callableReturning({ data: { triggeredAt } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await triggerDradisContact();

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'triggerDradisContact');
    expect(callable).toHaveBeenCalledWith({ sessionId: 's1', instanceId: 'instance-1' });
    expect(useSessionStore.getState().session?.dradisContactTriggeredAt).toBe(triggeredAt);
  });

  it('sends one confirmed role configuration through the active GM', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    const callable = callableReturning({ data: { activeRoleIds: ['admiral'] } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await setActiveRoleConfiguration(['admiral']);
    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'setActiveRoleConfiguration');
    expect(callable).toHaveBeenCalledWith({
      sessionId: 's1', instanceId: 'instance-1', activeRoleIds: ['admiral'],
    });
    expect(useSessionStore.getState().session?.activeRoleIds).toEqual(['admiral']);

    await setActiveRoleEnabled('press-officer', false);
    await applyRolePreset(8);
  });

  it('activates a ship confetti dispenser and records its spent state', async () => {
    const callable = callableReturning({ data: { shipId: 'aegis', status: 'fired' } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await popShipConfetti('aegis', 'admiral');

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'popShipConfetti');
    expect(callable).toHaveBeenCalledWith({ sessionId: 's1', shipId: 'aegis', roleId: 'admiral', requestId: expect.any(String) });
    expect(useSessionStore.getState().session?.confettiUsedShipIds).toEqual(['aegis']);
  });

  it('does not spend the dispenser when one officer is waiting for a second', async () => {
    const callable = callableReturning({ data: { shipId: 'dione', status: 'awaiting-officer' } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await expect(popShipConfetti('dione', 'dione-engineer')).resolves.toBe('awaiting-officer');

    expect(useSessionStore.getState().session?.confettiUsedShipIds ?? []).toEqual([]);
  });

  it('does not mark the reusable SNN evidence shredder spent', async () => {
    const callable = callableReturning({ data: { shipId: 'snn-press-shuttle' } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await popShipConfetti('snn-press-shuttle', 'press-officer');

    expect(useSessionStore.getState().session?.confettiUsedShipIds ?? []).toEqual([]);
  });

});

describe('GM access login', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(session, player);
  });

  afterEach(() => vi.restoreAllMocks());

  it('logs in through the callable and stores only a local timestamp', async () => {
    const callable = callableReturning({ data: { authenticated: true } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await loginGmAccess('bananasplit');

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'loginGmAccess');
    expect(callable).toHaveBeenCalledWith({ password: 'bananasplit' });
    expect(useSessionStore.getState().gmAccessAuthenticatedAt).toEqual(expect.any(Number));
    expect(localStorage.getItem('gmAccessPassword')).toBeNull();
  });

  // #666 n9 and N9: the callable refuses a wrong password with permission-denied. The hold and
  // Settings both say plainly that the password was not accepted, not the station guidance.
  it('says plainly that a refused GM access password was not accepted', async () => {
    vi.mocked(httpsCallable).mockReturnValue(callableRejecting({
      code: 'functions/permission-denied', message: 'GM access credentials rejected.',
    }));

    const refusal = await loginGmAccess('not-the-password').catch((cause: unknown) => cause);

    const plain = 'GM access password not accepted. Check the password and try again.';
    expect(normalizeCommandError(refusal).message).toBe(plain);
    expect(useSessionStore.getState().communicationError?.message).toBe(plain);
    expect(useSessionStore.getState().gmAccessAuthenticatedAt).toBeNull();
  });

  it('keeps other GM access sign-in failures on their usual guidance', async () => {
    vi.mocked(httpsCallable).mockReturnValue(callableRejecting({ code: 'functions/invalid-argument' }));

    const refusal = await loginGmAccess('x'.repeat(10)).catch((cause: unknown) => cause);

    expect(normalizeCommandError(refusal).message).toBe(commandErrorGuidance('malformed-input'));
  });

  it('revokes an authorized lease before a named GM instance is claimed', async () => {
    const callable = callableReturning({ data: { authenticated: false } });
    vi.mocked(httpsCallable).mockReturnValue(callable);
    useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());
    expect(useSessionStore.getState().gmInstance).toBeNull();

    await logoutGmAccess();

    // The production request guard requires an instance to come with its session; with no instance the sign-out
    // names the shown session and a null instance, so the server releases what this member holds there (#672 F4).
    expect(callable).toHaveBeenCalledWith({ sessionId: 's1', instanceId: null });
    expect(useSessionStore.getState().gmAccessAuthenticatedAt).toBeNull();
  });

  it('logs out through the callable and clears the local GM session', async () => {
    const callable = callableReturning({ data: { authenticated: false } });
    vi.mocked(httpsCallable).mockReturnValue(callable);
    useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });

    await logoutGmAccess();

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'logoutGmAccess');
    expect(callable).toHaveBeenCalledWith({ sessionId: 's1', instanceId: 'instance-1' });
    expect(useSessionStore.getState().gmAccessAuthenticatedAt).toBeNull();
    expect(useSessionStore.getState().gmInstance).toBeNull();
  });
});

describe('command role presence', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({ data: { sessionId: 's1' } }));
  });

  afterEach(() => vi.restoreAllMocks());

  it('selects and explicitly releases the authoritative command role', async () => {
    await selectConsoleRole('admiral');
    expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe('admiral');

    await releaseConsoleRole();

    expect(httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'refreshPresence');
    expect(useSessionStore.getState().me?.activeConsoleRoleId).toBeNull();
    expect(useSessionStore.getState().mode).toBe('console');
    expect(useSessionStore.getState().lastRoute).toBe('/console');
  });

  it('claims an open core seat before granting console presence', async () => {
    useSessionStore.getState().setSession({ ...session, setupRevision: 0 });
    useSessionStore.getState().setSeats([{
      id: 'admiral', sessionId: 's1', roleId: 'admiral', label: 'AEGIS // Admiral',
      status: 'open', holderUid: null, factionId: 'aegis', claimedAt: null,
    }]);
    const seatCall = callableReturning({
      data: { status: 'committed', requestId: 'seat-request', setupRevision: 1, seatId: 'admiral', holderUid: 'u1' },
    });
    const presenceCall = callableReturning({ data: { sessionId: 's1' } });
    vi.mocked(httpsCallable).mockImplementation((_functions, name) =>
      name === 'claimSeat' ? seatCall : presenceCall,
    );

    await selectConsoleRole('admiral');

    expect(seatCall).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', seatId: 'admiral', expectedSetupRevision: 0,
    }));
    expect(presenceCall).toHaveBeenCalledWith({ sessionId: 's1', activeConsoleRoleId: 'admiral' });
    expect(vi.mocked(httpsCallable).mock.calls.map(([, name]) => name)).toEqual([
      'claimSeat', 'refreshPresence',
    ]);
    expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe('admiral');
    expect(useSessionStore.getState().me?.seatId).toBe('admiral');
  });

  it('keeps GM role selection on the live-instance presence path without claiming a seat', async () => {
    useSessionStore.getState().setIdentity(session, { ...player, role: 'gm' });
    useSessionStore.getState().setGmInstance({
      id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setSession({ ...session, setupRevision: 0 });
    useSessionStore.getState().setSeats([{
      id: 'admiral', sessionId: 's1', roleId: 'admiral', label: 'AEGIS // Admiral',
      status: 'open', holderUid: null, factionId: 'aegis', claimedAt: null,
    }]);
    const presenceCall = callableReturning({ data: { sessionId: 's1' } });
    vi.mocked(httpsCallable).mockReturnValue(presenceCall);

    await selectConsoleRole('admiral');

    expect(vi.mocked(httpsCallable).mock.calls.map(([, name]) => name)).toEqual(['refreshPresence']);
    expect(presenceCall).toHaveBeenCalledWith({
      sessionId: 's1', instanceId: 'bridge', activeConsoleRoleId: 'admiral',
    });
    expect(useSessionStore.getState().me?.activeConsoleRoleId).toBe('admiral');
    expect(useSessionStore.getState().me?.seatId).toBeNull();
  });

  it('does not promote a claimed seat through presence when the seat owner is another player', async () => {
    useSessionStore.getState().setSeats([{
      id: 'admiral', sessionId: 's1', roleId: 'admiral', label: 'AEGIS // Admiral',
      status: 'claimed', holderUid: 'other', factionId: 'aegis', claimedAt: '2026-01-01T00:00:00.000Z',
    }]);

    await selectConsoleRole('admiral');

    expect(httpsCallable).not.toHaveBeenCalled();
    expect(useSessionStore.getState().me?.activeConsoleRoleId).toBeNull();
    expect(useSessionStore.getState().communicationError).toMatchObject({
      kind: 'station-selection-required',
    });
  });

  it('renews the exact GM browser lease with a presence heartbeat', async () => {
    useSessionStore.getState().setGmInstance({
      id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });

    await refreshPresence();

    expect(httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'refreshPresence');
    expect(vi.mocked(httpsCallable).mock.results.at(-1)?.value)
      .toHaveBeenCalledWith({ sessionId: 's1', instanceId: 'bridge' });
  });

  it('reports when another player already holds the selected role', async () => {
    vi.mocked(httpsCallable).mockReturnValue(callableRejecting({
      code: 'functions/already-exists',
      message: 'That console role is already taken.',
    }));

    await expect(selectConsoleRole('admiral')).rejects.toMatchObject({
      code: 'functions/already-exists',
    });

    expect(useSessionStore.getState().me?.activeConsoleRoleId).toBeUndefined();
    expect(useSessionStore.getState().communicationError).toEqual({
      kind: 'conflict',
      code: 'already-exists',
      message: 'Another command won this update. Refresh the live state and retry.',
    });
  });
});

describe('session lifecycle commands', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
  });

  afterEach(() => vi.restoreAllMocks());

  it('disconnects only this GM browser instance when leaving online', async () => {
    useSessionStore.getState().setIdentity(session, { ...player, role: 'gm' });
    useSessionStore.getState().setGmInstance({
      id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    const callable = callableReturning({ data: { sessionId: 's1' } });
    vi.mocked(httpsCallable).mockReturnValue(callable);

    await disconnectFromSession();

    expect(callable).toHaveBeenCalledWith({
      sessionId: 's1', instanceId: 'bridge', connectionGeneration: 1,
    });
  });

  it('does not create an overlapping session while one is loaded', async () => {
    useSessionStore.getState().setIdentity(session, player);

    await expect(createSession()).rejects.toThrow('Disconnect from the current session first.');
    expect(httpsCallable).not.toHaveBeenCalled();
  });

  it('clears the local session immediately while an online disconnect is pending', async () => {
    useSessionStore.getState().setIdentity(session, player);
    let finishDisconnect: ((value: { data: { sessionId: string } }) => void) | undefined;
    const pendingReply = new Promise<{ data: { sessionId: string } }>((resolve) => {
      finishDisconnect = resolve;
    });
    vi.mocked(httpsCallable).mockReturnValue(
      Object.assign(vi.fn(() => pendingReply), { stream: vi.fn() }),
    );

    const disconnecting = disconnectFromSession();

    expect(useSessionStore.getState().session).toBeNull();
    await vi.waitFor(() => expect(finishDisconnect).toBeTypeOf('function'));
    const sessionB = { ...session, id: 's2', joinCode: '918204' };
    const playerB = { ...player, sessionId: sessionB.id, activeConsoleRoleId: 'b-console-role' };
    const gmB = {
      id: 'gm-b', sessionId: sessionB.id, uid: 'u1', name: 'Bridge B',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    };
    const seatsB = [{
      id: 'seat-b', sessionId: sessionB.id, label: 'Seat B', status: 'claimed' as const,
      holderUid: 'u1', factionId: null, claimedAt: '2026-01-01T00:00:00.000Z',
    }];
    const store = useSessionStore.getState();
    store.setIdentity(sessionB, playerB);
    store.setGmInstance(gmB);
    store.setSeats(seatsB);
    store.setPrivateLoyalty({ kind: 'B loyalty', suspicion: 2 });
    store.setMode('gm');
    store.setLastRoute('/gm/session-b');
    store.setConnection('live');
    finishDisconnect?.({ data: { sessionId: 's1' } });
    await expect(disconnecting).resolves.toBe('applied');

    expect(useSessionStore.getState()).toMatchObject({
      session: sessionB,
      me: playerB,
      gmInstance: gmB,
      seats: seatsB,
      privateLoyalty: { kind: 'B loyalty', suspicion: 2 },
      connection: 'live',
      mode: 'gm',
      lastRoute: '/gm/session-b',
    });
  });

  it('queues an offline disconnect and immediately clears the local session', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    useSessionStore.getState().setIdentity(session, player);

    await disconnectFromSession();

    expect(useSessionStore.getState().session).toBeNull();
    expect(useSessionStore.getState().pendingCommands).toEqual([
      expect.objectContaining({
        kind: 'disconnectFromSession',
        payload: { sessionId: 's1', connectionGeneration: 1 },
      }),
    ]);
  });

  it('keeps an unavailable disconnect queued until a later server acknowledgement', async () => {
    const online = vi.spyOn(window.navigator, 'onLine', 'get');
    online.mockReturnValue(false);
    useSessionStore.getState().setIdentity(session, player);
    await disconnectFromSession();
    online.mockReturnValue(true);
    vi.mocked(httpsCallable).mockReturnValue(
      callableRejecting({ code: 'functions/unavailable' }),
    );

    await connect();

    expect(useSessionStore.getState().connection).toBe('offline');
    expect(useSessionStore.getState().pendingCommands).toEqual([
      expect.objectContaining({ kind: 'disconnectFromSession' }),
    ]);
  });

  it('removes a queued disconnect only after the server acknowledges it', async () => {
    const online = vi.spyOn(window.navigator, 'onLine', 'get');
    online.mockReturnValue(false);
    useSessionStore.getState().setIdentity(session, player);
    await disconnectFromSession();
    const sessionB = { ...session, id: 's2', joinCode: '918204' };
    const playerB = { ...player, sessionId: sessionB.id, activeConsoleRoleId: 'b-console-role' };
    const gmB = {
      id: 'gm-b', sessionId: sessionB.id, uid: 'u1', name: 'Bridge B',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    };
    const seatsB = [{
      id: 'seat-b', sessionId: sessionB.id, label: 'Seat B', status: 'claimed' as const,
      holderUid: 'u1', factionId: null, claimedAt: '2026-01-01T00:00:00.000Z',
    }];
    const store = useSessionStore.getState();
    store.setIdentity(sessionB, playerB);
    store.setGmInstance(gmB);
    store.setSeats(seatsB);
    store.setPrivateLoyalty({ kind: 'B loyalty', suspicion: 2 });
    store.setMode('gm');
    store.setLastRoute('/gm/session-b');
    store.setSessionSnapshotFreshness('server');
    online.mockReturnValue(true);
    vi.mocked(httpsCallable).mockImplementation((_functions, name) => {
      if (name === 'resumeSession') {
        return callableReturning({ data: { session: sessionB, player: playerB } });
      }
      if (name === 'disconnectFromSession') {
        return callableReturning({ data: { sessionId: 's1' } });
      }
      if (name === 'listGmInstances') return callableReturning({ data: { instances: [gmB] } });
      return callableRejecting(new Error('Unexpected callable ' + name));
    });

    await connect();

    expect(useSessionStore.getState().pendingCommands).toEqual([]);
    expect(useSessionStore.getState()).toMatchObject({
      session: sessionB,
      me: playerB,
      gmInstance: gmB,
      seats: seatsB,
      privateLoyalty: { kind: 'B loyalty', suspicion: 2 },
      connection: 'live',
      mode: 'gm',
      lastRoute: '/gm/session-b',
    });
  });

  it('drops unrelated queued actions when disconnecting locally', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().enqueueCommand({
      id: 'old-command', kind: 'claimGmInstance',
      payload: {
        sessionId: 's1', instanceId: 'instance-1', name: 'Bridge', deviceLabel: 'Browser',
      },
      createdAt: new Date().toISOString(),
    });

    await disconnectFromSession();

    expect(useSessionStore.getState().pendingCommands).toEqual([
      expect.objectContaining({ kind: 'disconnectFromSession' }),
    ]);
  });

  it('clears local session state even when the server says it was already gone', async () => {
    useSessionStore.getState().setIdentity(session, player);
    vi.mocked(httpsCallable).mockReturnValue(callableRejecting({
      code: 'functions/permission-denied',
      message: 'You are no longer in that session.',
    }));

    await expect(disconnectFromSession()).rejects.toMatchObject({
      code: 'functions/permission-denied',
    });

    expect(useSessionStore.getState().session).toBeNull();
    expect(useSessionStore.getState().communicationError).toEqual({
      kind: 'unauthorized',
      code: 'permission-denied',
      message: 'This command is not available to the current station.',
    });
  });
});

describe('client authority boundaries', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity({
      ...session,
      capybaraEnabled: true,
      dioneEnabled: true,
      gmControlsLocked: false,
    }, player);
    useSessionStore.getState().setGmInstance({
      id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });

  afterEach(() => vi.restoreAllMocks());

  it('does not invent settings from a malformed server result', async () => {
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({ data: {} }));

    await setCapybaraEnabled(false);
    await setDioneEnabled(false);
    await setGmControlsLocked(true);

    expect(useSessionStore.getState().session).toMatchObject({
      capybaraEnabled: true,
      dioneEnabled: true,
      gmControlsLocked: false,
    });
  });

  it('does not send a presence mutation when this browser is offline or has no session', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

    await refreshPresence();
    useSessionStore.getState().disconnect();
    await refreshPresence();

    expect(httpsCallable).not.toHaveBeenCalled();
  });

  it('surfaces a structured stale station denial without dropping session membership', async () => {
    const activeSession = { ...session, phase: 'active' as const, activeRoleIds: ['admiral'] };
    const assignedPlayer = { ...player, assignedRoleId: 'admiral', seatId: 'admiral' };
    useSessionStore.getState().setIdentity(activeSession, assignedPlayer);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setPrivateLoyalty({ kind: 'wolf-agent', suspicion: 0 });
    useSessionStore.getState().setRoleBrief({
      assignmentUid: player.uid, roleId: 'admiral', roleName: 'Admiral',
      vesselName: 'AEGIS', text: 'Private brief', commonRules: '', setupRevision: 1,
    });
    vi.mocked(httpsCallable).mockReturnValue(callableRejecting({
      code: 'functions/permission-denied',
      details: { commandError: 'station-selection-required' },
      message: 'private station detail',
    }));

    await expect(selectConsoleRole('admiral')).rejects.toMatchObject({
      code: 'functions/permission-denied',
    });

    expect(useSessionStore.getState()).toMatchObject({
      session: { id: 's1' }, me: assignedPlayer,
      communicationError: {
        kind: 'station-selection-required',
        message: 'Your previous station is no longer available. Return to station select and reselect your role.',
      },
      privateLoyalty: null,
      roleBrief: null,
    });
  });

  it('keeps station reselection guidance until the player dismisses it before choosing a new console', async () => {
    const activeSession = { ...session, phase: 'active' as const, activeRoleIds: ['admiral'] };
    const assignedPlayer = {
      ...player, assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: null,
    };
    useSessionStore.getState().setIdentity(activeSession, assignedPlayer);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setCommunicationError({
      kind: 'station-selection-required',
      code: 'permission-denied',
      message: 'Your previous station is no longer available. Return to station select and reselect your role.',
    });

    await selectConsoleRole('admiral');

    expect(httpsCallable).not.toHaveBeenCalled();
    expect(useSessionStore.getState()).toMatchObject({
      session: { id: 's1' },
      me: { uid: 'u1', activeConsoleRoleId: null },
      communicationError: {
        kind: 'station-selection-required',
        message: 'Your previous station is no longer available. Return to station select and reselect your role.',
      },
    });
  });

  it('applies an immediate station release only with live server session authority', () => {
    const activeSession = { ...session, phase: 'active' as const, activeRoleIds: ['admiral'] };
    const assignedPlayer = {
      ...player, role: 'player' as const, assignedRoleId: 'admiral',
      seatId: 'admiral', activeConsoleRoleId: 'admiral',
    };
    useSessionStore.getState().setIdentity(activeSession, assignedPlayer);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('cache');

    expect(requireStationReselectionForCurrentSession()).toBe(false);
    expect(useSessionStore.getState()).toMatchObject({
      me: { activeConsoleRoleId: 'admiral' }, communicationError: null,
    });

    useSessionStore.getState().setSessionSnapshotFreshness('server');
    expect(requireStationReselectionForCurrentSession()).toBe(true);
    expect(useSessionStore.getState()).toMatchObject({
      session: { id: 's1' },
      me: { uid: 'u1', activeConsoleRoleId: null },
      communicationError: { kind: 'station-selection-required' },
    });
  });

  it('applies a server presence invalidation without dropping session membership', async () => {
    const activeSession = { ...session, phase: 'active' as const, activeRoleIds: ['admiral'] };
    const assignedPlayer = {
      ...player, assignedRoleId: 'admiral', seatId: 'admiral', activeConsoleRoleId: 'admiral',
    };
    useSessionStore.getState().setIdentity(activeSession, assignedPlayer);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setPrivateLoyalty({ kind: 'wolf-agent', suspicion: 0 });
    useSessionStore.getState().setRoleBrief({
      assignmentUid: player.uid, roleId: 'admiral', roleName: 'Admiral',
      vesselName: 'AEGIS', text: 'Private brief', commonRules: '', setupRevision: 1,
    });
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({
      data: { sessionId: 's1', stationSelectionRequired: true },
    }));

    await refreshPresence();

    expect(useSessionStore.getState()).toMatchObject({
      session: { id: 's1' },
      me: { uid: 'u1', sessionId: 's1', activeConsoleRoleId: null },
      communicationError: { kind: 'station-selection-required' },
      privateLoyalty: null,
      roleBrief: null,
    });
  });

  it('ignores a station denial that arrives after the requesting session changed', async () => {
    const activeSession = { ...session, phase: 'active' as const, activeRoleIds: ['admiral'] };
    const assignedPlayer = { ...player, assignedRoleId: 'admiral', seatId: 'admiral' };
    useSessionStore.getState().setIdentity(activeSession, assignedPlayer);
    useSessionStore.getState().setConnection('live');
    let rejectPresence!: (cause: unknown) => void;
    const pendingPromise = new Promise((_, reject) => { rejectPresence = reject; });
    const pendingPresence = Object.assign(vi.fn(() => pendingPromise), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(pendingPresence as never);

    const selection = selectConsoleRole('admiral');
    await vi.waitFor(() => expect(pendingPresence).toHaveBeenCalled());
    const otherSession = { ...session, id: 's2', updatedAt: '2026-01-02T00:00:00.000Z' };
    useSessionStore.getState().setIdentity(otherSession, { ...player, uid: 'u2', sessionId: 's2' });
    rejectPresence({
      code: 'functions/permission-denied',
      details: { commandError: 'station-selection-required' },
    });
    await expect(selection).rejects.toMatchObject({ code: 'functions/permission-denied' });

    expect(useSessionStore.getState()).toMatchObject({ session: { id: 's2' }, communicationError: null });
  });
});

describe('immediate mutations require fresh server authority', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity({
      ...session,
      phase: 'casting',
      currentTurn: 1,
      turnStartAnnouncement: { turn: 1, survivorPopulation: 240_000 },
    }, { ...player, role: 'gm' });
    useSessionStore.getState().setGmInstance({
      id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
    vi.mocked(httpsCallable).mockReset();
  });

  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['resource counter', () => adjustShipResource('aegis', 'ore', 1), true],
    ['unrest counter', () => adjustShipUnrest('aegis', 1), true],
    ['unrest acknowledgement', () => dismissUnrestAlert('aegis'), true],
    ['population counter', () => adjustShipPopulation('aegis', 1), true],
    ['population acknowledgement', () => dismissPopulationAlert('aegis'), true],
    ['counter batch', () => applyShipCounterSteps('aegis', { counter: 'unrest' }, []), true],
    ['ship movement', () => moveShipToLocation('aegis', 'A-1'), true],
    ['console lock', () => setShipConsoleLock('aegis', true), true],
    ['ship jump', () => jumpShip({
      sessionId: 's1', shipId: 'aegis', destination: 'A-1',
      requestId: 'cache-denied-jump', expectedRevision: 0, instanceId: 'bridge',
    }), true],
    ['game start', () => startGame(), true],
    ['turn advance', () => advanceTurn(), true],
    ['single-player demo', () => {
      const state = useSessionStore.getState();
      state.setSession({ ...state.session!, currentTurn: 0 });
      return startSinglePlayerDemo();
    }, true],
    ['fleetwide replay', () => replayTurnStartAnnouncement('everyone'), true],
    ['automatic airspace handoff', () => beginOpenAirspacePhase(1), false],
    ['airspace extension', () => extendAirspaceWindow('restricted'), true],
    ['emergency timer interlock', () => setEmergencyTimerPaused(true), true],
    ['DRADIS contact', () => triggerDradisContact(), true],
    ['console-role release', () => releaseConsoleRole(), true],
    ['presence heartbeat', () => refreshPresence(), false],
  ] as const)('does not call %s from a cache-backed session', async (_name, invoke, rejects) => {
    const pending = invoke();
    if (rejects) {
      await expect(pending).rejects.toThrow(/reconnect/i);
    } else {
      await expect(pending).resolves.toBeUndefined();
    }
    expect(httpsCallable).not.toHaveBeenCalled();
  });

  // #461: a console-role claim from a cache-backed session used to be refused
  // at once, and the console route dropped the refusal silently. It now waits
  // for live state within a finite budget; it still sends nothing from cache.
  it('does not call a console-role claim from a cache-backed session, and tells the player when live state does not return', async () => {
    vi.useFakeTimers();
    try {
      const pending = selectConsoleRole('admiral');
      await vi.advanceTimersByTimeAsync(60_000);
      await expect(pending).resolves.toBeUndefined();
      expect(httpsCallable).not.toHaveBeenCalled();
      expect(useSessionStore.getState().communicationError).toMatchObject({ code: 'station-entry-incomplete' });
    } finally {
      vi.useRealTimers();
    }
  });
});

it('does not let a delayed direct callable patch overwrite newer session authority', async () => {
  const sessionId = 'direct-patch-race';
  const playerForRace = { ...player, sessionId };
  const initialSession = {
    ...session,
    id: sessionId,
    phase: 'active' as const,
    currentTurn: 1,
    updatedAt: '2026-09-11T12:00:00.000Z',
  };
  const newerSession = {
    ...initialSession,
    currentTurn: 2,
    updatedAt: '2026-09-11T12:01:00.000Z',
  };
  useSessionStore.getState().setIdentity(initialSession, playerForRace);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  expect(acceptCallableSessionAuthority(initialSession, playerForRace.uid)).toBe(true);

  let finishMove!: (value: { data: { shipId: string; destination: string } }) => void;
  const move = Object.assign(vi.fn(() => new Promise<{ data: { shipId: string; destination: string } }>((resolve) => {
    finishMove = resolve;
  })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(move as never);
  const moving = moveShipToLocation('aegis', 'A-1');
  await vi.waitFor(() => expect(move).toHaveBeenCalled());

  expect(acceptCallableSessionAuthority(newerSession, playerForRace.uid)).toBe(true);
  useSessionStore.getState().setSession(newerSession);
  finishMove({ data: { shipId: 'aegis', destination: 'A-1' } });
  await moving;

  expect(useSessionStore.getState().session).toEqual(newerSession);
  expect(useSessionStore.getState().session?.shipGalacticCoordinates?.aegis).not.toBe('A-1');
});

it('does not let stale vessel replies clobber an interleaved authoritative snapshot', async () => {
  const sessionId = 'stale-vessel-reply';
  const playerForRace = { ...player, sessionId, role: 'gm' as const };
  const initialSession = {
    ...session,
    id: sessionId,
    phase: 'active' as const,
    currentTurn: 1,
    updatedAt: '2026-09-11T12:00:00.000Z',
    shipGalacticCoordinates: { aegis: '0000' },
    shipConsoleLocks: { aegis: false },
    vesselActionRevisions: { aegis: 0 },
  };
  const newerSession = {
    ...initialSession,
    updatedAt: '2026-09-11T12:01:00.000Z',
    shipGalacticCoordinates: { aegis: '5143' },
    shipConsoleLocks: { aegis: true },
    vesselActionRevisions: { aegis: 2 },
  };
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(initialSession, playerForRace);
  useSessionStore.getState().setGmInstance({
    id: 'bridge', sessionId, uid: 'u1', name: 'Bridge',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');

  let finishMove!: (value: { data: { status: 'stale'; shipId: string; currentRevision: number } }) => void;
  const move = Object.assign(vi.fn(() => new Promise<{ data: { status: 'stale'; shipId: string; currentRevision: number } }>((resolve) => {
    finishMove = resolve;
  })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(move as never);
  const moving = moveShipToLocation('aegis', 'A-1');
  await vi.waitFor(() => expect(move).toHaveBeenCalled());
  useSessionStore.getState().setSession(newerSession);
  finishMove({ data: { status: 'stale', shipId: 'aegis', currentRevision: 1 } });
  await expect(moving).resolves.toMatchObject({ status: 'stale' });
  expect(useSessionStore.getState().session).toEqual(newerSession);

  let finishLock!: (value: { data: { status: 'stale'; shipId: string; currentRevision: number } }) => void;
  const lock = Object.assign(vi.fn(() => new Promise<{ data: { status: 'stale'; shipId: string; currentRevision: number } }>((resolve) => {
    finishLock = resolve;
  })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(lock as never);
  const locking = setShipConsoleLock('aegis', false);
  await vi.waitFor(() => expect(lock).toHaveBeenCalled());
  const lockNewerSession = {
    ...newerSession,
    updatedAt: '2026-09-11T12:02:00.000Z',
    shipConsoleLocks: { aegis: false },
    vesselActionRevisions: { aegis: 3 },
  };
  useSessionStore.getState().setSession(lockNewerSession);
  finishLock({ data: { status: 'stale', shipId: 'aegis', currentRevision: 2 } });
  await expect(locking).resolves.toBe('stale');
  expect(useSessionStore.getState().session).toEqual(lockNewerSession);
});

it('drops a reply when the shown session changed while the request was in flight, even without a newer authority version (#461)', async () => {
  // The reply was built against the session shown when the request left. A
  // newer session that landed meanwhile without advancing the authority
  // version (here written straight to the store) must not be patched over.
  const sessionId = 'reply-basis';
  const sent = {
    ...session, id: sessionId, phase: 'active' as const, currentTurn: 1,
    updatedAt: '2026-09-11T12:00:00.000Z',
    shipConsoleLocks: { aegis: true }, vesselActionRevisions: { aegis: 1 },
  };
  const newer = { ...sent, updatedAt: '2026-09-11T12:01:00.000Z', shipConsoleLocks: { aegis: true }, vesselActionRevisions: { aegis: 4 } };
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(sent, { ...player, sessionId, role: 'gm' as const });
  useSessionStore.getState().setGmInstance({
    id: 'bridge', sessionId, uid: 'u1', name: 'Bridge',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');

  let finish!: (value: { data: { shipId: string; locked: boolean; revision: number } }) => void;
  const lock = Object.assign(vi.fn(() => new Promise<{ data: { shipId: string; locked: boolean; revision: number } }>((resolve) => {
    finish = resolve;
  })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(lock as never);
  const locking = setShipConsoleLock('aegis', false);
  await vi.waitFor(() => expect(lock).toHaveBeenCalled());
  useSessionStore.getState().setSession(newer);
  finish({ data: { shipId: 'aegis', locked: false, revision: 2 } });
  await locking;

  expect(useSessionStore.getState().session).toEqual(newer);
});

it('discards stale vessel notices after switching to another session', async () => {
  const sessionA = {
    ...session,
    id: 'stale-vessel-a',
    phase: 'active' as const,
    currentTurn: 1,
    updatedAt: '2026-09-11T12:00:00.000Z',
    vesselActionRevisions: { aegis: 0 },
  };
  const sessionB = {
    ...session,
    id: 'stale-vessel-b',
    phase: 'active' as const,
    currentTurn: 1,
    updatedAt: '2026-09-11T12:01:00.000Z',
    vesselActionRevisions: { aegis: 4 },
  };
  const playerA = { ...player, sessionId: sessionA.id, role: 'gm' as const };
  const playerB = { ...player, sessionId: sessionB.id, role: 'gm' as const };
  const gmA = {
    id: 'bridge-a', sessionId: sessionA.id, uid: 'u1', name: 'Bridge A',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  };
  const gmB = { ...gmA, id: 'bridge-b', sessionId: sessionB.id, name: 'Bridge B' };

  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(sessionA, playerA);
  useSessionStore.getState().setGmInstance(gmA);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');

  let finishMove!: (value: { data: { status: 'stale'; shipId: string; currentRevision: number } }) => void;
  const move = Object.assign(vi.fn(() => new Promise<{ data: { status: 'stale'; shipId: string; currentRevision: number } }>((resolve) => {
    finishMove = resolve;
  })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(move as never);
  const moving = moveShipToLocation('aegis', 'A-1');
  await vi.waitFor(() => expect(move).toHaveBeenCalled());
  useSessionStore.getState().setIdentity(sessionB, playerB);
  useSessionStore.getState().setGmInstance(gmB);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  finishMove({ data: { status: 'stale', shipId: 'aegis', currentRevision: 1 } });
  await expect(moving).resolves.toMatchObject({ status: 'stale' });
  expect(useSessionStore.getState().session).toEqual(sessionB);
  expect(useSessionStore.getState().communicationError).toBeNull();

  useSessionStore.getState().setIdentity(sessionA, playerA);
  useSessionStore.getState().setGmInstance(gmA);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  let finishLock!: (value: { data: { status: 'stale'; shipId: string; currentRevision: number } }) => void;
  const lock = Object.assign(vi.fn(() => new Promise<{ data: { status: 'stale'; shipId: string; currentRevision: number } }>((resolve) => {
    finishLock = resolve;
  })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(lock as never);
  const locking = setShipConsoleLock('aegis', true);
  await vi.waitFor(() => expect(lock).toHaveBeenCalled());
  useSessionStore.getState().setIdentity(sessionB, playerB);
  useSessionStore.getState().setGmInstance(gmB);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  finishLock({ data: { status: 'stale', shipId: 'aegis', currentRevision: 1 } });
  await expect(locking).resolves.toBe('stale');
  expect(useSessionStore.getState().session).toEqual(sessionB);
  expect(useSessionStore.getState().communicationError).toBeNull();
});

describe('same-uid cross-session delayed callable matrix', () => {
  function sessionFor(sessionId: string) {
    return {
      ...session,
      id: sessionId,
      phase: 'casting' as const,
      currentTurn: 0,
      setupRevision: 4,
      updatedAt: `2026-09-11T12:00:${sessionId === 'session-a' ? '00' : '01'}.000Z`,
    };
  }

  function playerFor(sessionId: string, activeConsoleRoleId?: string) {
    return {
      ...player,
      sessionId,
      role: 'gm' as const,
      ...(activeConsoleRoleId === undefined ? {} : { activeConsoleRoleId }),
    };
  }

  function gmFor(sessionId: string, id = `gm-${sessionId}`) {
    return {
      id,
      sessionId,
      uid: 'u1',
      name: `Bridge ${sessionId}`,
      deviceLabel: 'Test browser',
      claimedAt: '2026-09-11T12:00:00.000Z',
    };
  }

  function setupReceiptFor(source: string): SetupReceipt {
    return {
      source,
      playerCount: 8,
      mode: 'base',
      rosterIds: ['admiral'],
      pressEligibility: {},
      excludedGmCount: 1,
      wolfCount: 1,
      wolfRule: 'one-wolf-at-8-13',
      selectedWolfRoleIds: ['admiral'],
      eligibleRoleIds: ['admiral'],
      orderedModifiers: [],
      resultCount: 8,
      loyaltySource: 'automatic-default',
      request: {},
      expectedSetupRevision: 4,
      committedSetupRevision: 5,
      actorUid: 'u1',
      serverTime: '2026-09-11T12:00:00.000Z',
      event: 'game-started',
    };
  }

  function enterSessionA() {
    const sessionA = sessionFor('session-a');
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(sessionA, playerFor(sessionA.id));
    useSessionStore.getState().setGmInstance(gmFor(sessionA.id));
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    return sessionA;
  }

  function replaceDisplayedIdentityWithSessionB() {
    const sessionB = {
      ...sessionFor('session-b'),
      currentTurn: 7,
      dradisContactTriggeredAt: 'B-contact',
    };
    const playerB = playerFor(sessionB.id, 'b-console-role');
    const gmB = gmFor(sessionB.id);
    const receiptB = setupReceiptFor('session-b-receipt');
    const store = useSessionStore.getState();
    store.setIdentity(sessionB, playerB);
    store.setGmInstance(gmB);
    store.setGmSetupReceipt(receiptB);
    store.setMode('gm');
    store.setLastRoute('/gm/session-b');
    return { sessionB, playerB, gmB, receiptB };
  }

  function pendingCallable() {
    let resolve!: (value: { data: unknown }) => void;
    const callable = Object.assign(
      vi.fn(() => new Promise<{ data: unknown }>((next) => { resolve = next; })),
      { stream: vi.fn() },
    );
    return {
      callable,
      resolve: (data: unknown) => resolve({ data }),
    };
  }

  beforeEach(() => {
    vi.mocked(httpsCallable).mockReset();
  });

  afterEach(() => vi.restoreAllMocks());

  it('does not let a late GM-claim result replace Session B GM identity', async () => {
    enterSessionA();
    const pending = pendingCallable();
    vi.mocked(httpsCallable).mockReturnValue(pending.callable as never);

    const claiming = claimGmInstance('Session A bridge');
    await vi.waitFor(() => expect(pending.callable).toHaveBeenCalled());
    const { gmB, playerB } = replaceDisplayedIdentityWithSessionB();
    pending.resolve({ instance: gmFor('session-a', 'gm-a-late') });
    await claiming;

    expect(useSessionStore.getState().gmInstance).toEqual(gmB);
    expect(useSessionStore.getState().me).toEqual(playerB);
  });

  it('does not let a late console-role claim replace Session B identity', async () => {
    enterSessionA();
    const pending = pendingCallable();
    vi.mocked(httpsCallable).mockReturnValue(pending.callable as never);

    const selecting = selectConsoleRole('admiral');
    await vi.waitFor(() => expect(pending.callable).toHaveBeenCalled());
    const { playerB } = replaceDisplayedIdentityWithSessionB();
    pending.resolve({ sessionId: 'session-a' });
    await selecting;

    expect(useSessionStore.getState().me).toEqual(playerB);
  });

  it('does not let a late console-role release replace Session B mode or route', async () => {
    enterSessionA();
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/console/session-a');
    const pending = pendingCallable();
    vi.mocked(httpsCallable).mockReturnValue(pending.callable as never);

    const releasing = releaseConsoleRole();
    await vi.waitFor(() => expect(pending.callable).toHaveBeenCalled());
    const { playerB } = replaceDisplayedIdentityWithSessionB();
    pending.resolve({ sessionId: 'session-a' });
    await releasing;

    expect(useSessionStore.getState().me).toEqual(playerB);
    expect(useSessionStore.getState().mode).toBe('gm');
    expect(useSessionStore.getState().lastRoute).toBe('/gm/session-b');
  });

  it('does not let a late GM reconciliation clear Session B GM identity or route', async () => {
    enterSessionA();
    const pending = pendingCallable();
    vi.mocked(httpsCallable).mockReturnValue(pending.callable as never);

    const reconciling = reconcileGmAuthority();
    await vi.waitFor(() => expect(pending.callable).toHaveBeenCalled());
    const { gmB } = replaceDisplayedIdentityWithSessionB();
    pending.resolve({ instances: [] });
    await reconciling;

    expect(useSessionStore.getState().gmInstance).toEqual(gmB);
    expect(useSessionStore.getState().mode).toBe('gm');
    expect(useSessionStore.getState().lastRoute).toBe('/gm/session-b');
  });

  it('does not let a late start receipt overwrite Session B setup projection', async () => {
    enterSessionA();
    const pending = pendingCallable();
    vi.mocked(httpsCallable).mockReturnValue(pending.callable as never);

    const starting = startGame({ requestId: 'session-a-start' });
    await vi.waitFor(() => expect(pending.callable).toHaveBeenCalled());
    const { sessionB, receiptB } = replaceDisplayedIdentityWithSessionB();
    pending.resolve({
      status: 'committed',
      sessionId: 'session-a',
      requestId: 'session-a-start',
      currentTurn: 1,
      setupRevision: 5,
      setupReceipt: setupReceiptFor('session-a-receipt'),
    });
    await starting;

    expect(useSessionStore.getState().session).toEqual(sessionB);
    expect(useSessionStore.getState().gmSetupReceipt).toEqual(receiptB);
  });

  it('does not let a late DRADIS result overwrite Session B event projection', async () => {
    enterSessionA();
    const pending = pendingCallable();
    vi.mocked(httpsCallable).mockReturnValue(pending.callable as never);

    const triggering = triggerDradisContact();
    await vi.waitFor(() => expect(pending.callable).toHaveBeenCalled());
    const { sessionB } = replaceDisplayedIdentityWithSessionB();
    pending.resolve({ triggeredAt: 'A-contact' });
    await triggering;

    expect(useSessionStore.getState().session).toEqual(sessionB);
  });

  it('hydrates a facilitator rule call only while the original GM instance remains current', async () => {
    const sessionA = enterSessionA();
    const pending = pendingCallable();
    vi.mocked(httpsCallable).mockReturnValue(pending.callable as never);
    const authoring = authorFacilitatorRuleCall({
      ambiguity: 'Question', source: 'Reference', decision: 'Decision', audience: 'gm-only',
    });
    await vi.waitFor(() => expect(pending.callable).toHaveBeenCalled());
    const payload = (pending.callable.mock.calls[0] as unknown[] | undefined)?.[0] as { requestId: string };
    pending.resolve({
      status: 'committed', sessionId: sessionA.id, callId: payload.requestId, revision: 1,
      ambiguity: 'Question', source: 'Reference', decision: 'Decision', audience: 'gm-only',
      actorUid: 'u1', createdAt: '2026-09-11T12:00:00.000Z', label: 'FACILITATOR RULE CALL',
    });
    await expect(authoring).resolves.toBe('applied');
    expect(useSessionStore.getState().gmFacilitatorRuleCall?.callId).toBe(payload.requestId);
  });

  it('sends quarantine authority with crisis and policy revisions', async () => {
    const sessionA = enterSessionA();
    useSessionStore.getState().setGmCrisisState({
      sessionId: sessionA.id, crisisId: 'outbreak-1', crisisKind: 'disease-outbreak',
      state: 'delivered', revision: 4, title: 'Outbreak', details: '',
      diseaseOutbreak: {
        affectedShipIds: ['aegis'], workRestrictions: 'Limited work.', escalationRisk: 'Further spread.',
      },
    });
    useSessionStore.getState().setSession({
      ...sessionA,
      quarantineDocking: {
        type: 'quarantine-docking', status: 'released', crisisId: 'outbreak-1',
        crisisRevision: 3, revision: 7, affectedShipIds: ['aegis'],
        acceptedByShip: {}, communications: 'allowed',
      },
    });
    const callable = callableReturning({ status: 'committed' });
    vi.mocked(httpsCallable).mockReturnValue(callable as never);

    await expect(setDiseaseQuarantine('activate')).resolves.toBe('applied');
    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'setDiseaseQuarantine');
    expect(callable).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: sessionA.id, instanceId: `gm-${sessionA.id}`, action: 'activate',
      expectedCrisisRevision: 4, expectedQuarantineRevision: 7,
      requestId: expect.any(String),
    }));
  });

  it.each(['demotion', 'instance swap'] as const)(
    'discards a deferred facilitator rule-call response after GM %s', async (change) => {
      const sessionA = enterSessionA();
      const pending = pendingCallable();
      vi.mocked(httpsCallable).mockReturnValue(pending.callable as never);
      const authoring = authorFacilitatorRuleCall({
        ambiguity: 'Question', source: 'Reference', decision: 'Decision', audience: 'gm-only',
      });
      await vi.waitFor(() => expect(pending.callable).toHaveBeenCalled());
      const payload = (pending.callable.mock.calls[0] as unknown[] | undefined)?.[0] as { requestId: string };
      if (change === 'demotion') {
        useSessionStore.getState().setIdentity(sessionA, { ...playerFor(sessionA.id), role: 'player' });
      } else {
        useSessionStore.getState().setGmInstance(gmFor(sessionA.id, 'gm-swapped'));
      }
      pending.resolve({
        status: 'committed', sessionId: sessionA.id, callId: payload.requestId, revision: 1,
        ambiguity: 'Question', source: 'Reference', decision: 'Decision', audience: 'gm-only',
        actorUid: 'u1', createdAt: '2026-09-11T12:00:00.000Z', label: 'FACILITATOR RULE CALL',
      });
      await expect(authoring).resolves.toBe('applied');
      expect(useSessionStore.getState().gmFacilitatorRuleCall).toBeNull();
    },
  );
});

it('sends population changes and acknowledgement with the GM instance', async () => {
  useSessionStore.getState().setIdentity(session, player);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance({ id: 'gm1', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: 'Test', claimedAt: 'now' });
  const call = callableReturning({ data: {} });
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  const { adjustShipPopulation, dismissPopulationAlert } = await import('./sessionService');
  await adjustShipPopulation('capybara', -1);
  expect(httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'adjustShipPopulation');
  expect(call).toHaveBeenLastCalledWith(expect.objectContaining({
    sessionId: 's1', shipId: 'capybara', delta: -1, instanceId: 'gm1',
    requestId: expect.any(String), expectedRevision: 0,
  }));
  await dismissPopulationAlert('capybara');
  expect(httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'dismissPopulationAlert');
  expect(call).toHaveBeenLastCalledWith(expect.objectContaining({
    sessionId: 's1', shipId: 'capybara', instanceId: 'gm1',
    requestId: expect.any(String), expectedRevision: 0,
  }));
});

it('reads the current boarding choice and commits the exact entitled zero-team decision', async () => {
  useSessionStore.getState().reset();
  const liveSession = { ...session, phase: 'active' as const };
  const activePlayer = { ...player, role: 'player' as const, activeConsoleRoleId: 'aegis-command' };
  useSessionStore.getState().setIdentity(liveSession as never, activePlayer as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');

  const view = {
    type: 'wolf-boarding-defence-choice-view', sessionId: 's1', turn: 1, revision: 12,
    targetShipId: 'aegis', boardingParties: 3, availableSecurityTeams: 2,
    choiceStatus: 'pending', deadlineAt: '2026-10-03T12:10:00.000Z',
  };
  const read = callableReturning({ data: view });
  vi.mocked(httpsCallable).mockReturnValue(read as never);
  await expect(getWolfBoardingDefenceChoice()).resolves.toEqual(view);
  expect(httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'getWolfBoardingDefenceChoice');
  expect(read).toHaveBeenCalledWith({ sessionId: 's1' });

  const commit = vi.fn(async (payload: Record<string, unknown>) => ({ data: {
    status: 'committed', type: 'wolf-boarding-defence-choice', sessionId: 's1',
    requestId: payload.requestId, attackId: 'wolf-1', turn: 1, revision: 13, targetShipId: 'aegis',
    securityTeams: 0, currentStep: 'boarding',
  } }));
  Object.assign(commit, { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(commit as never);
  await expect(commitWolfBoardingDefenceChoice(1, 12, 'aegis', 0)).resolves.toMatchObject({
    status: 'committed', revision: 13, targetShipId: 'aegis', securityTeams: 0,
  });
  expect(commit).toHaveBeenCalledWith(expect.objectContaining({
    sessionId: 's1', requestId: expect.any(String), expectedTurn: 1, expectedRevision: 12,
    targetShipId: 'aegis', securityTeams: 0,
  }));
});

// #596: the crew reads the Security Teams of craft docked at their ship and commits teams from each holder.
it('#596 reads docked craft teams in the boarding choice and commits teams from the ship and a docked craft', async () => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ ...session, phase: 'active' as const } as never,
    { ...player, role: 'player' as const, activeConsoleRoleId: 'aegis-command' } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const view = {
    type: 'wolf-boarding-defence-choice-view', sessionId: 's1', turn: 1, revision: 12,
    targetShipId: 'aegis', boardingParties: 3, availableSecurityTeams: 4,
    dockedCraftSecurityTeams: [{ shuttleId: 'philia', securityTeams: 3 }],
    choiceStatus: 'pending', deadlineAt: '2026-10-03T12:10:00.000Z',
  };
  vi.mocked(httpsCallable).mockReturnValue(callableReturning({ data: view }) as never);
  await expect(getWolfBoardingDefenceChoice()).resolves.toEqual(view);

  const commit = vi.fn(async (payload: Record<string, unknown>) => ({ data: {
    status: 'committed', type: 'wolf-boarding-defence-choice', sessionId: 's1',
    requestId: payload.requestId, attackId: 'wolf-1', turn: 1, revision: 13, targetShipId: 'aegis',
    securityTeams: 2, craftSecurityTeams: { philia: 1 }, currentStep: 'boarding',
  } }));
  Object.assign(commit, { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(commit as never);
  await expect(commitWolfBoardingDefenceChoice(1, 12, 'aegis', 2, { philia: 1 })).resolves.toMatchObject({
    securityTeams: 2, craftSecurityTeams: { philia: 1 } });
  expect(commit).toHaveBeenCalledWith(expect.objectContaining({ securityTeams: 2, craftSecurityTeams: { philia: 1 } }));
});

// #596 round 2 (review N1): the crew is told when the craft records cannot be read.
it('#596 reads the notice that the craft records cannot be read, and refuses any other value for it', async () => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ ...session, phase: 'active' as const } as never,
    { ...player, role: 'player' as const, activeConsoleRoleId: 'aegis-command' } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const view = {
    type: 'wolf-boarding-defence-choice-view', sessionId: 's1', turn: 1, revision: 12,
    targetShipId: 'aegis', boardingParties: 3, availableSecurityTeams: 4, craftSecurityTeamsUnavailable: true,
    choiceStatus: 'pending', deadlineAt: '2026-10-03T12:10:00.000Z',
  };
  vi.mocked(httpsCallable).mockReturnValue(callableReturning({ data: view }) as never);
  await expect(getWolfBoardingDefenceChoice()).resolves.toEqual(view);

  vi.mocked(httpsCallable).mockReturnValue(callableReturning({ data: { ...view, craftSecurityTeamsUnavailable: false } }) as never);
  await expect(getWolfBoardingDefenceChoice()).rejects.toThrow();
});

it('#596 refuses a boarding defence receipt whose craft teams differ from the ones sent', async () => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ ...session, phase: 'active' as const } as never,
    { ...player, role: 'player' as const, activeConsoleRoleId: 'aegis-command' } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const commit = vi.fn(async (payload: Record<string, unknown>) => ({ data: {
    status: 'committed', type: 'wolf-boarding-defence-choice', sessionId: 's1',
    requestId: payload.requestId, attackId: 'wolf-1', turn: 1, revision: 13, targetShipId: 'aegis',
    securityTeams: 2, craftSecurityTeams: { philia: 2 }, currentStep: 'boarding',
  } }));
  Object.assign(commit, { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(commit as never);

  await expect(commitWolfBoardingDefenceChoice(1, 12, 'aegis', 2, { philia: 1 }))
    .rejects.toThrow(/invalid boarding defence receipt/i);
});

describe('Colonel Chepu boarding relocation delivery', () => {
  const chepuMove = { kind: 'relocation', craftId: 'chepu', targetShipId: 'dione', expectedControlRevision: 0 } as const;
  const receipt = (payload: Record<string, unknown>) => ({ data: {
    status: 'committed', type: 'wolf-boarding-special-choice', sessionId: 's1', requestId: payload.requestId,
    turn: 1, revision: 13, currentStep: 'boarding', choiceKind: 'relocation',
  } });
  beforeEach(() => {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity({ ...session, phase: 'active' as const } as never,
      { ...player, role: 'player' as const, assignedRoleId: 'refinery-124-pdf-colonel',
        activeConsoleRoleId: 'refinery-124-pdf-colonel' } as never);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });

  it('retries the exact relocation request after a lost reply so the server can replay its receipt', async () => {
    const commit = Object.assign(vi.fn()
      .mockRejectedValueOnce({ code: 'functions/deadline-exceeded', message: 'deadline-exceeded' })
      .mockImplementationOnce(async (payload: Record<string, unknown>) => receipt(payload)), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(commit as never);

    await expect(commitWolfBoardingSpecialChoice(1, 12, chepuMove))
      .rejects.toThrow(/connection was lost before the server confirmed this boarding choice/i);
    await expect(commitWolfBoardingSpecialChoice(1, 12, chepuMove)).resolves.toMatchObject({ status: 'committed', revision: 13 });
    const [first, second] = commit.mock.calls.map(([payload]) => payload as Record<string, unknown>);
    expect(first).toMatchObject({ sessionId: 's1', expectedTurn: 1, expectedRevision: 12, choice: chepuMove });
    expect(second?.requestId).toBe(first?.requestId);
  });

  it('shows the lost-reply boarding copy, not generic outage copy, wherever a panel renders the failure (C4)', async () => {
    const commit = Object.assign(vi.fn()
      .mockRejectedValueOnce({ code: 'functions/deadline-exceeded', message: 'deadline-exceeded' }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(commit as never);

    const failure = await commitWolfBoardingSpecialChoice(1, 12, chepuMove).catch((cause: unknown) => cause);

    expect(caughtErrorMessage(failure, 'Fallback.'))
      .toMatch(/^The connection was lost before the server confirmed this boarding choice\./);
  });

  it('uses a fresh request for a different choice or after the earlier request was confirmed', async () => {
    const commit = Object.assign(vi.fn()
      .mockRejectedValueOnce({ code: 'functions/unavailable', message: 'unavailable' })
      .mockImplementation(async (payload: Record<string, unknown>) => receipt(payload)), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(commit as never);

    await expect(commitWolfBoardingSpecialChoice(1, 12, chepuMove)).rejects.toThrow();
    await commitWolfBoardingSpecialChoice(1, 12, { ...chepuMove, targetShipId: null });
    await commitWolfBoardingSpecialChoice(1, 12, { ...chepuMove, targetShipId: null });
    const ids = commit.mock.calls.map(([payload]) => (payload as Record<string, unknown>).requestId);
    expect(new Set(ids).size).toBe(3);
  });

  it('accepts only a well-formed committed relocation of the reader on an unavailable boarding read', async () => {
    const unavailable = { type: 'wolf-boarding-special-choice-unavailable', sessionId: 's1', reason: 'not-your-choice' };
    const committedRelocation = { turn: 1, craftId: 'chepu', selectedHostId: 'dione', hostShipId: 'dione' };
    const read = Object.assign(vi.fn()
      .mockResolvedValueOnce({ data: { ...unavailable, committedRelocation } })
      .mockResolvedValueOnce({ data: { ...unavailable, committedRelocation: { ...committedRelocation, selectedHostId: null,
        hostShipId: 'refinery-124' } } })
      .mockResolvedValueOnce({ data: { ...unavailable, committedRelocation: { ...committedRelocation, craftId: 'macaw' } } })
      .mockResolvedValueOnce({ data: { ...unavailable, committedRelocation: { ...committedRelocation, actorUid: 'u2' } } }),
    { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(read as never);

    await expect(getWolfBoardingSpecialChoice()).resolves.toEqual({ ...unavailable, committedRelocation });
    await expect(getWolfBoardingSpecialChoice()).resolves.toMatchObject({
      committedRelocation: { selectedHostId: null, hostShipId: 'refinery-124' } });
    await expect(getWolfBoardingSpecialChoice()).rejects.toThrow(/invalid boarding choice view/i);
    await expect(getWolfBoardingSpecialChoice()).rejects.toThrow(/invalid boarding choice view/i);
  });

  it('does not reuse a lost relocation request after the boarding authority changes', async () => {
    const commit = Object.assign(vi.fn()
      .mockRejectedValueOnce({ code: 'functions/unavailable', message: 'unavailable' })
      .mockImplementation(async (payload: Record<string, unknown>) => receipt(payload)), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(commit as never);

    await expect(commitWolfBoardingSpecialChoice(1, 12, chepuMove)).rejects.toThrow();
    const me = useSessionStore.getState().me!;
    useSessionStore.getState().setMe({ ...me, assignedRoleId: 'refinery-124-engineer',
      activeConsoleRoleId: 'refinery-124-engineer' });
    await commitWolfBoardingSpecialChoice(1, 12, chepuMove);
    const [first, second] = commit.mock.calls.map(([payload]) => (payload as Record<string, unknown>).requestId);
    expect(second).not.toBe(first);
  });
});

it('reads and commits the current Wing Commander fighter range choice, including a zero-fighter pass', async () => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(
    { ...session, phase: 'active' as const },
    { ...player, role: 'player' as const, assignedRoleId: 'wing-commander',
      activeConsoleRoleId: 'wing-commander' },
  );
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const view = {
    type: 'wolf-fighter-range-action-view', sessionId: 's1', attackId: 'wolf-1', turn: 1, revision: 12,
    wingId: 'fighter-wing-alpha', wingLabel: 'Fighter Wing Alpha', range: 'short-range',
    choiceStatus: 'pending', launched: true,
    fighters: [{ fighterIndex: 0 }, { fighterIndex: 1 }, { fighterIndex: 2 }],
    targets: [{ instanceId: 'contact-1', label: 'Wolf contact 1', targetNumber: 3 }],
  };
  const read = callableReturning({ data: view });
  vi.mocked(httpsCallable).mockReturnValue(read as never);
  await expect(getWolfFighterRangeActionChoice('short-range', 'fighter-wing-alpha')).resolves.toEqual(view);
  expect(httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'getWolfFighterRangeActionChoice');
  expect(read).toHaveBeenCalledWith({ sessionId: 's1', range: 'short-range', sourceId: 'fighter-wing-alpha' });

  const commit = vi.fn(async (payload: Record<string, unknown>) => ({ data: {
    status: 'committed', type: 'wolf-fighter-range-action-choice', sessionId: 's1',
    requestId: payload.requestId, turn: 1, revision: 13, range: 'short-range',
    wingId: 'fighter-wing-alpha', choiceStatus: 'pending-resolution', selectedFighterIndexes: [], actionCount: 0,
  } }));
  Object.assign(commit, { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(commit as never);
  await expect(commitWolfFighterRangeActionChoice(1, 12, 'short-range', 'fighter-wing-alpha', []))
    .resolves.toMatchObject({ status: 'committed', revision: 13, selectedFighterIndexes: [], actionCount: 0 });
  expect(commit).toHaveBeenCalledWith(expect.objectContaining({
    sessionId: 's1', requestId: expect.any(String), expectedTurn: 1, expectedRevision: 12,
    range: 'short-range', sourceId: 'fighter-wing-alpha', fighterIndexes: [],
  }));
});

it('accepts locked synthetic fighter hits when the Executive Officer passes AEGIS weapons', async () => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(
    { ...session, phase: 'active' as const },
    { ...player, role: 'player' as const, assignedRoleId: 'executive-officer',
      activeConsoleRoleId: 'executive-officer' },
  );
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const commit = vi.fn(async (payload: Record<string, unknown>) => ({ data: {
    status: 'committed', type: 'wolf-range-action-choice', sessionId: 's1', requestId: payload.requestId,
    attackId: 'wolf-1', turn: 1, revision: 13, range: 'short-range', currentStep: 'short-range', choiceStatus: 'targets-required',
    hitSlots: [{ actionId: 'aegis-alpha-wing-short-0', count: 1, damagePerHit: 1 }],
  } }));
  Object.assign(commit, { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(commit as never);

  await expect(commitWolfRangeActionChoice(1, 12, 'short-range', [])).resolves.toMatchObject({
    status: 'committed', choiceStatus: 'targets-required',
    hitSlots: [{ actionId: 'aegis-alpha-wing-short-0', count: 1, damagePerHit: 1 }],
  });
  expect(commit).toHaveBeenCalledWith(expect.objectContaining({
    sessionId: 's1', expectedTurn: 1, expectedRevision: 12, range: 'short-range', actionIds: [],
  }));
});

it('accepts the server pass status when committed sources still have locked hits', async () => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(session, {
    ...player, role: 'player', assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const commit = vi.fn(async (payload: Record<string, unknown>) => ({ data: {
    status: 'committed', type: 'wolf-range-action-choice', sessionId: 's1', requestId: payload.requestId,
    attackId: 'wolf-1', turn: 1, revision: 13, range: 'short-range', currentStep: 'boarding', choiceStatus: 'passed',
    hitSlots: [{ actionId: 'aegis-alpha-wing-short-0', count: 1, damagePerHit: 1 }],
  } }));
  Object.assign(commit, { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(commit as never);

  await expect(commitWolfRangeActionChoice(1, 12, 'short-range', [])).resolves.toMatchObject({
    status: 'committed', choiceStatus: 'passed',
    hitSlots: [{ actionId: 'aegis-alpha-wing-short-0', count: 1, damagePerHit: 1 }],
  });
});

it('accepts server committed-contact totals that include fixed source assignments', async () => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(session, {
    ...player, role: 'player', assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const assignments = [{ actionId: 'aegis-short', contactIds: [
    'contact-1', 'contact-2', 'contact-3', 'contact-4', 'contact-5',
  ] }];
  const assign = vi.fn(async (payload: Record<string, unknown>) => ({ data: {
    status: 'committed', type: 'wolf-range-target-assignment', sessionId: 's1', requestId: payload.requestId,
    attackId: 'wolf-1', turn: 1, revision: 13, fromStep: 'short-range', currentStep: 'boarding', committedContacts: 6,
  } }));
  Object.assign(assign, { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(assign as never);

  await expect(assignWolfRangeTargets(1, 12, 'short-range', assignments)).resolves.toMatchObject({
    status: 'committed', committedContacts: 6, currentStep: 'boarding',
  });
});

it('sends one ordered counter batch and applies only the server-confirmed amount', async () => {
  useSessionStore.getState().setIdentity({
    ...session,
    shipResources: { dione: { ore: 0, fuel: 6, food: 0, water: 0, materials: 0, securityTeams: 0 } },
  }, { ...player, role: 'gm' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance({
    id: 'gm1', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: 'Test', claimedAt: 'now',
  });
  const call = Object.assign(vi.fn(async (payload: Record<string, unknown>) =>
    counterBatchResponse(payload, { amount: 8, appliedSteps: [1, 1] })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(call as never);

  const result = await applyShipCounterSteps(
    'dione', { counter: 'resource', resourceId: 'fuel' }, [1, 1],
  );

  expect(httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'applyShipCounterSteps');
  expect(call).toHaveBeenLastCalledWith(expect.objectContaining({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: 'resource',
    resourceId: 'fuel', steps: [1, 1], requestId: expect.any(String), expectedRevision: 0,
  }));
  expect(useSessionStore.getState().session?.shipResources?.dione?.fuel).toBe(8);
  expect(result).toMatchObject({ amount: 8, alertRaised: false, revision: 1, idempotencyKey: expect.any(String) });
});

// #620: the facilitator's public note travels with the ruling only when one was written.
it('sends the facilitator\'s public note with a counter batch only when one is written', async () => {
  useSessionStore.getState().setIdentity({
    ...session,
    shipResources: { dione: { ore: 0, fuel: 6, food: 0, water: 0, materials: 0, securityTeams: 0 } },
  }, { ...player, role: 'gm' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance({
    id: 'gm1', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: 'Test', claimedAt: 'now',
  });
  const call = Object.assign(vi.fn(async (payload: Record<string, unknown>) =>
    counterBatchResponse(payload, { amount: 5, appliedSteps: [-1] })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(call as never);

  await applyShipCounterSteps('dione', { counter: 'resource', resourceId: 'fuel' }, [-1], 'A coolant leak.');
  expect(call).toHaveBeenLastCalledWith(expect.objectContaining({ publicNote: 'A coolant leak.' }));

  await applyShipCounterSteps('dione', { counter: 'resource', resourceId: 'fuel' }, [-1]);
  expect(call.mock.lastCall?.[0]).not.toHaveProperty('publicNote');
});

it.each([
  ['resource', { counter: 'resource', resourceId: 'fuel' } as const, 7],
  ['unrest', { counter: 'unrest' } as const, 8],
  ['population', { counter: 'population' } as const, 15_000],
] as const)('refreshes only the GM-authorized current %s value for explicit retry', async (_counter, target, currentAmount) => {
  useSessionStore.getState().setIdentity({
    ...session,
    phase: 'active',
    shipResources: { dione: { ore: 0, fuel: 6, food: 0, water: 0, materials: 0, securityTeams: 0 } },
    shipUnrest: { dione: 7 },
    shipSurvivors: { dione: 16_000 },
    vesselActionRevisions: { dione: 0 },
  }, { ...player, role: 'gm' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance({
    id: 'gm1', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: 'Test', claimedAt: 'now',
  });
  const call = Object.assign(vi.fn(async (payload: Record<string, unknown>) => counterBatchResponse(payload, {
    status: 'stale', amount: currentAmount, alertRaised: false,
    expectedRevision: 0, revision: 2, currentRevision: 2,
    privatePlayerDetails: { uid: 'u2', loyalty: 'hidden' },
  })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(call as never);

  const result = await applyShipCounterSteps('dione', target, [1]);

  expect(result).toMatchObject({ status: 'stale', amount: currentAmount, currentRevision: 2, revision: 2 });
  expect(result).not.toHaveProperty('privatePlayerDetails');
  const current = useSessionStore.getState().session;
  if (target.counter === 'resource') {
    expect(current?.shipResources?.dione?.fuel).toBe(currentAmount);
    expect(current?.shipUnrest?.dione).toBe(7);
    expect(current?.shipSurvivors?.dione).toBe(16_000);
  } else if (target.counter === 'unrest') {
    expect(current?.shipResources?.dione?.fuel).toBe(6);
    expect(current?.shipUnrest?.dione).toBe(currentAmount);
    expect(current?.shipSurvivors?.dione).toBe(16_000);
  } else {
    expect(current?.shipResources?.dione?.fuel).toBe(6);
    expect(current?.shipUnrest?.dione).toBe(7);
    expect(current?.shipSurvivors?.dione).toBe(currentAmount);
  }
  expect(useSessionStore.getState().session?.vesselActionRevisions?.dione).toBe(2);
  expect(call).toHaveBeenCalledWith(expect.objectContaining({
    sessionId: 's1', instanceId: 'gm1', shipId: 'dione', counter: target.counter,
    ...(target.counter === 'resource' ? { resourceId: target.resourceId } : {}),
    expectedRevision: 0,
  }));
});

it.each([
  ['session', { sessionId: 's2' }],
  ['instance', { instanceId: 'gm2' }],
  ['ship', { shipId: 'aegis', vesselId: 'aegis' }],
  ['counter', { counter: 'unrest' }],
  ['resource', { resourceId: 'ore' }],
  ['request', { requestId: 'different', idempotencyKey: 'different' }],
  ['actor', { actorUid: 'u2' }],
  ['expected revision', { expectedRevision: 1 }],
  ['current revision', { currentRevision: 1 }],
  ['alert disposition', { retryBlockedByAlert: 'yes' }],
] as const)('rejects a stale reply with a mismatched %s binding without patching local state', async (_field, mismatch) => {
  useSessionStore.getState().setIdentity({
    ...session,
    phase: 'active',
    shipResources: { dione: { ore: 0, fuel: 6, food: 0, water: 0, materials: 0, securityTeams: 0 } },
    vesselActionRevisions: { dione: 0 },
  }, { ...player, role: 'gm' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance({
    id: 'gm1', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: 'Test', claimedAt: 'now',
  });
  const call = Object.assign(vi.fn(async (payload: Record<string, unknown>) => counterBatchResponse(payload, {
    status: 'stale', amount: 7,
    expectedRevision: 0, revision: 2, currentRevision: 2,
    ...mismatch,
  })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(call as never);

  await expect(applyShipCounterSteps('dione', { counter: 'resource', resourceId: 'fuel' }, [1]))
    .resolves.toBeNull();

  expect(useSessionStore.getState().session?.shipResources?.dione?.fuel).toBe(6);
  expect(useSessionStore.getState().session?.vesselActionRevisions?.dione).toBe(0);
});

it('withholds a stale GM counter reply when the local GM instance is revoked mid-request', async () => {
  useSessionStore.getState().setIdentity({
    ...session,
    phase: 'active',
    shipResources: { dione: { ore: 0, fuel: 6, food: 0, water: 0, materials: 0, securityTeams: 0 } },
  }, { ...player, role: 'gm' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance({
    id: 'gm1', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: 'Test', claimedAt: 'now',
  });
  const call = Object.assign(vi.fn(async (payload: Record<string, unknown>) => {
    useSessionStore.getState().setGmInstance(null);
    return counterBatchResponse(payload, {
      status: 'stale', amount: 7, expectedRevision: 0, revision: 2, currentRevision: 2,
    });
  }), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(call as never);

  await expect(applyShipCounterSteps('dione', { counter: 'resource', resourceId: 'fuel' }, [1]))
    .resolves.toBeNull();

  expect(useSessionStore.getState().session?.shipResources?.dione?.fuel).toBe(6);
});

it.each([
  ['stale', 'stale' as const],
  ['committed', undefined],
] as const)('does not let a delayed %s counter response roll back a newer local revision', async (_name, status) => {
  useSessionStore.getState().setIdentity({
    ...session,
    phase: 'active',
    shipResources: { dione: { ore: 0, fuel: 6, food: 0, water: 0, materials: 0, securityTeams: 0 } },
    vesselActionRevisions: { dione: 0 },
  }, { ...player, role: 'gm' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance({
    id: 'gm1', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: 'Test', claimedAt: 'now',
  });
  const call = Object.assign(vi.fn(async (payload: Record<string, unknown>) => {
    const current = useSessionStore.getState().session!;
    useSessionStore.getState().setSession({
      ...current,
      shipResources: { ...current.shipResources, dione: { ...INITIAL_SHIP_RESOURCES.dione!, fuel: 14 } },
      vesselActionRevisions: { dione: 4 },
    });
    return counterBatchResponse(payload, {
      ...(status === undefined ? {} : { status }),
      amount: 7, ...(status === undefined ? { appliedSteps: [1] } : {}),
      expectedRevision: 0, revision: status === undefined ? 1 : 2,
      ...(status === undefined ? {} : { currentRevision: 2 }),
    });
  }), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(call as never);

  await applyShipCounterSteps('dione', { counter: 'resource', resourceId: 'fuel' }, [1]);

  expect(useSessionStore.getState().session?.shipResources?.dione?.fuel).toBe(14);
  expect(useSessionStore.getState().session?.vesselActionRevisions?.dione).toBe(4);
});

it.each([
  ['stale', 'stale' as const, 2],
  ['committed', undefined, 1],
] as const)('preserves a newer Firestore snapshot over a delayed %s counter response', async (_name, status, responseRevision) => {
  const sessionId = `counter-batch-snapshot-${_name}`;
  const playerForRequest = { ...player, sessionId, role: 'gm' as const };
  const initialSession = {
    ...session,
    id: sessionId,
    phase: 'active' as const,
    currentTurn: 1,
    updatedAt: '2026-09-23T10:00:00.000Z',
    shipResources: { dione: { ore: 0, fuel: 6, food: 0, water: 0, materials: 0, securityTeams: 0 } },
    vesselActionRevisions: { dione: 0 },
  };
  useSessionStore.getState().setIdentity(initialSession, playerForRequest);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance({
    id: 'gm1', sessionId, uid: 'u1', name: 'GM', deviceLabel: 'Test', claimedAt: 'now',
  });
  expect(acceptCallableSessionAuthority(initialSession, 'u1')).toBe(true);
  let finish!: (value: { data: Record<string, unknown> }) => void;
  const call = Object.assign(vi.fn((payload: Record<string, unknown>) => {
    void payload;
    return new Promise<{ data: Record<string, unknown> }>((resolve) => {
    finish = (value) => resolve(value);
    });
  }), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  const pending = applyShipCounterSteps('dione', { counter: 'resource', resourceId: 'fuel' }, [1]);
  await vi.waitFor(() => expect(call).toHaveBeenCalled());
  const payload = call.mock.calls[0]?.[0] as Record<string, unknown>;
  const newerSession = {
    ...initialSession,
    updatedAt: '2026-09-23T10:01:00.000Z',
    shipResources: { dione: { ...INITIAL_SHIP_RESOURCES.dione!, fuel: 14 } },
    vesselActionRevisions: { dione: 4 },
  };
  expect(acceptCallableSessionAuthority(newerSession, 'u1')).toBe(true);
  useSessionStore.getState().setSession(newerSession);
  finish(counterBatchResponse(payload, {
    ...(status === undefined ? {} : { status }),
    amount: 7,
    ...(status === undefined ? { appliedSteps: [1] } : { currentRevision: responseRevision }),
    revision: responseRevision,
  }));

  if (status === 'stale') {
    await expect(pending).resolves.toMatchObject({ status: 'stale', amount: 7, revision: responseRevision });
  } else {
    await expect(pending).resolves.toBeNull();
  }
  expect(useSessionStore.getState().session?.shipResources?.dione?.fuel).toBe(14);
  expect(useSessionStore.getState().session?.vesselActionRevisions?.dione).toBe(4);
});

it('sends destroyed-ship stores through the GM callable and applies confirmed ledgers', async () => {
  useSessionStore.getState().setIdentity({
    ...session,
    phase: 'active',
    vesselActionRevisions: { aegis: 4, dione: 7 },
    shipResources: {
      aegis: { ore: 2, fuel: 3, food: 0, water: 1, materials: 2, securityTeams: 1 },
      dione: { ore: 0, fuel: 1, food: 2, water: 3, materials: 0, securityTeams: 2 },
    },
  }, player);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance({
    id: 'gm1', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: 'Test', claimedAt: 'now',
  });
  const inventories = {
    aegis: { ore: 0, fuel: 0, food: 0, water: 0, materials: 0, securityTeams: 0 },
    dione: { ore: 2, fuel: 4, food: 2, water: 4, materials: 2, securityTeams: 3 },
  };
  const call = vi.fn(async (payload: { requestId: string }) => ({ data: {
    status: 'committed', sourceShipId: 'aegis',
    transfers: [{
      recipientShipId: 'dione',
      resources: { ore: 2, fuel: 3, water: 1, materials: 2, securityTeams: 1 },
    }],
    inventories, revisions: { aegis: 5, dione: 8 },
    actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 0, phase: 'active',
    revision: 5, idempotencyKey: payload.requestId,
    auditId: `scavenge-destroyed-ship-stores-${payload.requestId}`,
  } }));
  vi.mocked(httpsCallable).mockReturnValue(call as never);

  await scavengeDestroyedShipStores('aegis', {
    dione: { ore: 2, fuel: 3, water: 1, materials: 2, securityTeams: 1 },
  });

  expect(httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'scavengeDestroyedShipStores');
  expect(call).toHaveBeenLastCalledWith(expect.objectContaining({
    sessionId: 's1', instanceId: 'gm1', sourceShipId: 'aegis', expectedRevision: 4,
    requestId: expect.any(String),
  }));
  expect(useSessionStore.getState().session?.shipResources).toMatchObject(inventories);
  expect(useSessionStore.getState().session?.vesselActionRevisions).toEqual({ aegis: 5, dione: 8 });
});

it('rejects malformed destroyed-ship replies without changing local ledgers', async () => {
  const originalResources = {
    aegis: { ore: 2, fuel: 3, food: 0, water: 1, materials: 2, securityTeams: 1 },
    dione: { ore: 0, fuel: 1, food: 2, water: 3, materials: 0, securityTeams: 2 },
  };
  useSessionStore.getState().setIdentity({
    ...session, phase: 'active', vesselActionRevisions: { aegis: 4, dione: 7 },
    shipResources: originalResources,
  }, player);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setGmInstance({
    id: 'gm1', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: 'Test', claimedAt: 'now',
  });
  vi.mocked(httpsCallable).mockReturnValue(vi.fn(async (payload: { requestId: string }) => ({ data: {
    status: 'committed', sourceShipId: 'aegis', transfers: [],
    inventories: { aegis: { ...originalResources.aegis, ore: -1 } },
    revisions: { aegis: 5 },
    actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 0, phase: 'active',
    revision: 5, idempotencyKey: payload.requestId, auditId: `bad-${payload.requestId}`,
  } })) as never);

  await expect(scavengeDestroyedShipStores('aegis', {
    dione: { ore: 2, fuel: 3, water: 1, materials: 2, securityTeams: 1 },
  })).rejects.toThrow(/invalid destroyed-ship store result/i);
  expect(useSessionStore.getState().session?.shipResources).toEqual(originalResources);
  expect(useSessionStore.getState().session?.vesselActionRevisions).toEqual({ aegis: 4, dione: 7 });
});

describe('authoritative setup and seating wrappers', () => {
  const setup = {
    playerCount: 8,
    chartId: 'A' as const,
    expansion: 'base' as const,
    turnLimit: 6 as const,
    dioneEnabled: true,
    capybaraEnabled: false,
    universalArbourEnabled: false,
    wolfCultEnabled: false,
    activeRoleIds: [
      'admiral', 'wing-commander', 'icebreaker-miner', 'shepherd-scientist',
      'quellon-explorer', 'refinery-124-pdf-colonel',
      'joint-engineering-quellon-refinery', 'joint-engineering-shepherd-icebreaker',
    ],
  };

  beforeEach(() => {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity({
      ...session,
      setupRevision: 4,
      playerCount: setup.playerCount,
      chartId: setup.chartId,
      expansion: setup.expansion,
      turnLimit: setup.turnLimit,
      dioneEnabled: setup.dioneEnabled,
      capybaraEnabled: setup.capybaraEnabled,
      activeRoleIds: setup.activeRoleIds,
    }, player);
    useSessionStore.getState().setGmInstance({
      id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    vi.mocked(httpsCallable).mockReset();
  });

  it('confirms the complete tuple with a request id and setup-revision CAS', async () => {
    const call = callableReturning({
      data: { status: 'committed', requestId: 'setup-1', setupRevision: 5 },
    });
    vi.mocked(httpsCallable).mockReturnValue(call);

    await authorityService.confirmSetup(setup);

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'confirmSetup');
    expect(call).toHaveBeenCalledWith({
      sessionId: 's1',
      instanceId: 'bridge',
      requestId: expect.any(String),
      expectedSetupRevision: 4,
      setup,
    });
  });

  it('projects the complete canonical setup tuple from the committed server receipt', async () => {
    const activeRoleIds = ['admiral', 'wing-commander'];
    const activeVesselIds = ['aegis', 'icebreaker'];
    const canonicalSetup = {
      playerCount: 19,
      chartId: 'B' as const,
      expansion: 'capybara' as const,
      turnLimit: 7 as const,
      dioneEnabled: true,
      capybaraEnabled: true,
      universalArbourEnabled: false,
      wolfCultEnabled: false,
      activeRoleIds,
      activeVesselIds,
    };
    vi.mocked(httpsCallable).mockReturnValue(callableReturning({
      data: {
        status: 'committed', requestId: 'setup-projection', setupRevision: 5, chartSelectionLocked: true, setupConfirmed: true,
        setup: canonicalSetup, activeRoleIds, activeVesselIds,
      },
    }));

    await expect(authorityService.confirmSetup({
      playerCount: 19, chartId: 'B', lockChart: true, expansion: 'capybara', turnLimit: 7,
      dioneEnabled: true, capybaraEnabled: true, activeRoleIds,
      universalArbourEnabled: false, wolfCultEnabled: false,
    })).resolves.toBe('applied');

    expect(useSessionStore.getState().session).toMatchObject({
      setupRevision: 5,
      setupConfirmed: true,
      chartSelectionLocked: true,
      playerCount: 19,
      chartId: 'B',
      expansion: 'capybara',
      turnLimit: 7,
      dioneEnabled: true,
      capybaraEnabled: true,
      activeRoleIds,
      activeVesselIds,
      setup: canonicalSetup,
    });
  });

  it('claims a stable seat with a revision-bound idempotency request', async () => {
    const call = callableReturning({
      data: { status: 'replayed', requestId: 'claim-1', setupRevision: 5, seatId: 'admiral', holderUid: 'u1' },
    });
    vi.mocked(httpsCallable).mockReturnValue(call);

    await expect(authorityService.claimSeat('admiral')).resolves.toBe('applied');

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'claimSeat');
    expect(call).toHaveBeenCalledWith({
      sessionId: 's1',
      seatId: 'admiral',
      requestId: expect.any(String),
      expectedSetupRevision: 4,
    });
  });

  it('releases a seat through the active GM instance and preserves replay-safe acknowledgement', async () => {
    const call = callableReturning({
      data: { status: 'replayed', requestId: 'release-1', setupRevision: 5, seatId: 'admiral' },
    });
    vi.mocked(httpsCallable).mockReturnValue(call);

    await expect(authorityService.releaseSeat('admiral', 'Roster correction')).resolves.toBe('applied');

    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'releaseSeat');
    expect(call).toHaveBeenCalledWith({
      sessionId: 's1',
      seatId: 'admiral',
      requestId: expect.any(String),
      expectedSetupRevision: 4,
      instanceId: 'bridge',
      reason: 'Roster correction',
    });
  });

  it('routes facilitator role release and reassignment through the named casting callables', async () => {
    const releaseCall = callableReturning({
      data: { sessionId: 's1', setupRevision: 5 },
    });
    vi.mocked(httpsCallable).mockReturnValue(releaseCall);

    await expect(authorityService.releaseRole('u2')).resolves.toBe('applied');
    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'releaseRole');
    expect(releaseCall).toHaveBeenCalledWith({
      sessionId: 's1', instanceId: 'bridge', requestId: expect.any(String), targetUid: 'u2',
    });

    const assignCall = callableReturning({
      data: { sessionId: 's1', setupRevision: 6 },
    });
    vi.mocked(httpsCallable).mockReturnValue(assignCall);

    await expect(authorityService.assignRole('u2', 'admiral')).resolves.toBe('applied');
    expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'assignRole');
    expect(assignCall).toHaveBeenCalledWith({
      sessionId: 's1', instanceId: 'bridge', requestId: expect.any(String),
      targetUid: 'u2', roleId: 'admiral',
    });
    expect(useSessionStore.getState().session?.setupRevision).toBe(6);
  });

  it('maps stale authority CAS failures to a safe stale disposition for every guarded command', async () => {
    const stale = {
      status: 'stale', requestId: 'authority-stale', entity: 'setup',
      expectedRevision: 4, currentRevision: 5,
    };

    vi.mocked(httpsCallable).mockReturnValue(callableReturning({ data: stale }));
    await expect(authorityService.confirmSetup(setup)).resolves.toBe('stale');
    expect(useSessionStore.getState().communicationError).toEqual({
      kind: 'stale-revision',
      code: 'stale',
      message: 'The live session changed before this command committed. Refresh the live state and retry.',
    });

    vi.mocked(httpsCallable).mockReturnValue(callableReturning({ data: { ...stale, entity: 'facilitator' } }));
    await expect(authorityService.setFacilitatorResponsibility({
      responsibility: 'main', mode: 'share', targetInstanceId: 'other',
    })).resolves.toBe('stale');

    vi.mocked(httpsCallable).mockReturnValue(callableReturning({
      data: { ...stale, entity: 'seat', seatId: 'admiral' },
    }));
    await expect(authorityService.claimSeat('admiral')).resolves.toBe('stale');

    vi.mocked(httpsCallable).mockReturnValue(callableReturning({
      data: { ...stale, entity: 'seat', seatId: 'admiral' },
    }));
    await expect(authorityService.releaseSeat('admiral', 'Retry after live refresh')).resolves.toBe('stale');
  });

  it.each([
    { change: 'another session', sessionId: 's2', uid: 'u1' },
    { change: 'another uid', sessionId: 's1', uid: 'u2' },
  ])('records no stale notice when a stale seat reply arrives after $change is shown (#502)', async ({ sessionId, uid }) => {
    const stale = {
      status: 'stale', requestId: 'claim-stale', entity: 'seat', seatId: 'admiral',
      expectedRevision: 4, currentRevision: 5,
    };
    vi.mocked(httpsCallable).mockReturnValue(Object.assign(vi.fn(async () => {
      // While the claim is in flight the player leaves and the browser shows another session or identity.
      useSessionStore.getState().setIdentity(
        { ...session, id: sessionId, setupRevision: 9 },
        { ...player, sessionId, uid },
      );
      return { data: stale };
    }), { stream: vi.fn() }));

    await expect(authorityService.claimSeat('admiral')).resolves.toBe('stale');

    expect(useSessionStore.getState().communicationError).toBeNull();
  });
});


it('retries a transport-uncertain Jump Drive request with the same receipt identity', async () => {
  const requestId = '30400000-0000-4000-8000-000000000001';
  vi.spyOn(window.crypto, 'randomUUID').mockReturnValue(requestId);
  useSessionStore.getState().setIdentity(
    { ...session, phase: 'active', currentTurn: 1, vesselActionRevisions: { aegis: 7 } },
    { ...player, role: 'gm' },
  );
  useSessionStore.getState().setGmInstance({
    id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const callable = Object.assign(
    vi.fn()
      .mockRejectedValueOnce({ code: 'functions/unavailable', message: 'Transport interrupted.' })
      .mockResolvedValueOnce({ data: {
        status: 'jumped', shipId: 'aegis', origin: '0000', destination: '5143',
        length: 'short', fuelCost: 2, remainingFuel: 2, state: { lastJumpTurn: 1 },
        revision: 8, idempotencyKey: requestId, auditId: `jump-ship-${requestId}`,
        actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1, phase: 'active',
      } }),
    { stream: vi.fn() },
  );
  vi.mocked(httpsCallable).mockReturnValue(callable as never);

  const attempt = createJumpShipAttempt('aegis', '5143');
  await expect(jumpShip(attempt)).rejects.toMatchObject({ code: 'functions/unavailable' });

  // A newer snapshot must not change the revision bound to an uncertain request.
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    vesselActionRevisions: { aegis: 8 },
  });
  await expect(jumpShip(attempt)).resolves.toMatchObject({ status: 'jumped', destination: '5143' });

  expect(callable).toHaveBeenCalledTimes(2);
  expect(callable.mock.calls[0]?.[0]).toEqual({
    sessionId: 's1', shipId: 'aegis', destination: '5143', requestId,
    expectedRevision: 7, instanceId: 'bridge',
  });
  expect(callable.mock.calls[1]?.[0]).toEqual(callable.mock.calls[0]?.[0]);
});

it('sends blind jumps without a client destination and applies the authoritative Ram Scoop award', async () => {
  const requestId = '30400000-0000-4000-8000-000000000004';
  vi.spyOn(window.crypto, 'randomUUID').mockReturnValue(requestId);
  useSessionStore.getState().setIdentity({
    ...session, phase: 'active', currentTurn: 1,
    shipGalacticCoordinates: { icebreaker: '0000' },
    shipResources: { icebreaker: { ...INITIAL_SHIP_RESOURCES.icebreaker!, fuel: 20, ore: 4 } },
    vesselActionRevisions: { icebreaker: 1 },
  }, { ...player, role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const callable = Object.assign(vi.fn().mockResolvedValue({ data: {
    status: 'jumped', shipId: 'icebreaker', origin: '0000', destination: '5143',
    length: 'short', fuelCost: 3, remainingFuel: 17, ramScoopOreGain: 10, remainingOre: 14,
    state: { lastJumpTurn: 1 }, revision: 2,
    idempotencyKey: requestId, auditId: `jump-ship-${requestId}`,
    actorUid: 'u1', actorRoleId: null, vesselId: 'icebreaker', turn: 1, phase: 'active',
  } }), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(callable as never);

  const attempt = createJumpShipAttempt('icebreaker', undefined, { blind: true });
  expect(attempt).not.toHaveProperty('destination');
  expect(attempt).toHaveProperty('blind', true);
  await expect(jumpShip(attempt)).resolves.toMatchObject({ status: 'jumped', destination: '5143' });

  expect(callable.mock.calls[0]?.[0]).toMatchObject({
    sessionId: 's1', shipId: 'icebreaker', blind: true, requestId, expectedRevision: 1,
  });
  expect(callable.mock.calls[0]?.[0]).not.toHaveProperty('destination');
  expect(useSessionStore.getState().session?.shipGalacticCoordinates?.icebreaker).toBe('5143');
  expect(useSessionStore.getState().session?.shipResources?.icebreaker).toMatchObject({
    fuel: 17, ore: 14,
  });
});

it('applies the same Ram Scoop receipt twice without duplicating its ore award locally', async () => {
  const requestId = '30400000-0000-4000-8000-000000000014';
  vi.spyOn(window.crypto, 'randomUUID').mockReturnValue(requestId);
  useSessionStore.getState().setIdentity({
    ...session, phase: 'active', currentTurn: 1,
    shipGalacticCoordinates: { icebreaker: '0000' },
    shipResources: { icebreaker: { ...INITIAL_SHIP_RESOURCES.icebreaker!, fuel: 20, ore: 4 } },
    vesselActionRevisions: { icebreaker: 1 },
  }, { ...player, role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const callable = Object.assign(vi.fn().mockResolvedValue({ data: {
    status: 'jumped', shipId: 'icebreaker', origin: '0000', destination: '5143',
    length: 'short', fuelCost: 3, remainingFuel: 17, ramScoopOreGain: 10, remainingOre: 14,
    state: { lastJumpTurn: 1 }, revision: 2,
    idempotencyKey: requestId, auditId: `jump-ship-${requestId}`,
    actorUid: 'u1', actorRoleId: null, vesselId: 'icebreaker', turn: 1, phase: 'active',
  } }), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(callable as never);

  const attempt = createJumpShipAttempt('icebreaker', undefined, { blind: true });
  await jumpShip(attempt);
  await jumpShip(attempt);

  expect(callable).toHaveBeenCalledTimes(2);
  expect(callable.mock.calls[0]?.[0]).toEqual(callable.mock.calls[1]?.[0]);
  expect(useSessionStore.getState().session?.shipResources?.icebreaker?.ore).toBe(14);
});

it('does not apply a delayed jump success over a newer ship projection', async () => {
  const initialSession = {
    ...session, phase: 'active' as const, currentTurn: 1,
    shipGalacticCoordinates: { aegis: '0000' },
    shipResources: { aegis: { ...INITIAL_SHIP_RESOURCES.aegis!, fuel: 4 } },
    vesselActionRevisions: { aegis: 7 },
  };
  useSessionStore.getState().setIdentity(initialSession, { ...player, role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  let finish!: (value: { data: Record<string, unknown> }) => void;
  const callable = Object.assign(vi.fn(() => new Promise<{ data: Record<string, unknown> }>((resolve) => {
    finish = resolve;
  })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(callable as never);

  const pending = jumpShip(createJumpShipAttempt('aegis', '5143'));
  await vi.waitFor(() => expect(callable).toHaveBeenCalled());
  const newerSession = {
    ...initialSession,
    shipGalacticCoordinates: { aegis: '1096' },
    shipResources: { aegis: { ...INITIAL_SHIP_RESOURCES.aegis!, fuel: 1 } },
    shipDamage: { aegis: { damagedSystemIds: ['reactor'], destroyed: false } },
    shipJumpStates: { aegis: { lastJumpTurn: 2, emergencyJumpUsed: true } },
    vesselActionRevisions: { aegis: 9 },
  };
  useSessionStore.getState().setSession(newerSession);
  finish({ data: {
    status: 'jumped', shipId: 'aegis', origin: '0000', destination: '5143',
    remainingFuel: 2, damage: { damagedSystemIds: ['storage'], destroyed: false },
    state: { lastJumpTurn: 1 },
    transition: { id: 'older-jump', shipId: 'aegis', origin: '0000', destination: '5143', occurredAt: 'now' },
    revision: 8,
  } });

  await expect(pending).resolves.toMatchObject({ status: 'jumped' });
  expect(useSessionStore.getState().session).toMatchObject({
    shipGalacticCoordinates: { aegis: '1096' },
    shipResources: { aegis: { fuel: 1 } },
    shipDamage: { aegis: { damagedSystemIds: ['reactor'] } },
    shipJumpStates: { aegis: { lastJumpTurn: 2, emergencyJumpUsed: true } },
    vesselActionRevisions: { aegis: 9 },
  });
});

it.each([
  ['cancelled callable responses', { code: 'functions/cancelled', message: 'Request cancelled.' }],
  ['errors without a callable code', new Error('Connection closed before acknowledgement.')],
  ['unclassified callable errors', { code: 'functions/aborted', message: 'Unclassified failure.' }],
])('treats %s as an uncertain Jump Drive outcome', (_label, cause) => {
  expect(isJumpShipOutcomeUncertain(cause)).toBe(true);
});

it.each([
  ['unauthenticated', { code: 'functions/unauthenticated', message: 'Sign in again.' }],
  ['permission denied', { code: 'functions/permission-denied', message: 'The station is not authorized.' }],
  ['invalid input', { code: 'functions/invalid-argument', message: 'The destination is invalid.' }],
  ['failed precondition', { code: 'functions/failed-precondition', message: 'The drive is not charged.' }],
  ['missing session', { code: 'functions/not-found', message: 'No such session.' }],
])('treats a structured %s reply as a confirmed Jump Drive denial', (_label, cause) => {
  expect(isJumpShipOutcomeUncertain(cause)).toBe(false);
});

it('reads private failed jumps only through the current facilitator instance', async () => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ ...session, phase: 'active' }, { ...player, role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const failure = {
    requestId: 'failure-1', shipId: 'aegis', origin: '0000', destination: '5143',
    failureStatus: 'drive-failure', failureRevision: 7, currentTurn: 2, fuelAtFailure: 3,
    failureRoll: 2, failureThreshold: 3,
  };
  const callable = callableReturning({ data: { failures: [failure] } });
  vi.mocked(httpsCallable).mockReturnValue(callable as never);

  await expect(listUnresolvedJumpFailures()).resolves.toEqual({ failures: [failure] });
  expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'listUnresolvedJumpFailures');
  expect(callable).toHaveBeenCalledWith({ sessionId: 's1', instanceId: 'bridge' });
});

it('drops a private failed-jump response if facilitator authority changes during the read', async () => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ ...session, phase: 'active' }, { ...player, role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  let finishRead!: (reply: { data: unknown }) => void;
  const callable = Object.assign(
    vi.fn(() => new Promise<{ data: unknown }>((resolve) => { finishRead = resolve; })),
    { stream: vi.fn() },
  );
  vi.mocked(httpsCallable).mockReturnValue(callable as never);

  const reading = listUnresolvedJumpFailures();
  await vi.waitFor(() => expect(callable).toHaveBeenCalled());
  useSessionStore.getState().reset();
  finishRead({ data: { failures: [{
    requestId: 'private-failure', shipId: 'aegis', origin: '0000', destination: '5143',
    failureStatus: 'drive-failure', failureRevision: 0, currentTurn: 1, fuelAtFailure: 0,
  }] } });

  await expect(reading).resolves.toEqual({ failures: [], stale: true });
});

it('captures and exactly retries one GM adjudication while applying its authoritative projection', async () => {
  const requestId = '30400000-0000-4000-8000-000000000099';
  vi.spyOn(window.crypto, 'randomUUID').mockReturnValue(requestId);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    ...session, phase: 'active', vesselActionRevisions: { aegis: 7 },
  }, { ...player, role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const failure = {
    requestId: 'failure-1', shipId: 'aegis', origin: '0000', destination: '5143',
    failureStatus: 'drive-failure' as const, failureRevision: 7, currentTurn: 2, fuelAtFailure: 3,
  };
  const attempt = createFailedJumpAdjudicationAttempt(failure, '5143', 'full-d6-damage');
  const callable = Object.assign(
    vi.fn()
      .mockRejectedValueOnce({ code: 'functions/unavailable', message: 'Transport interrupted.' })
      .mockResolvedValueOnce({ data: {
        status: 'jumped', shipId: 'aegis', consequence: 'full-d6-damage', origin: '0000', destination: '5143',
        remainingFuel: 1, fuelSpent: 2, damage: { damagedSystemIds: ['reactor'], destroyed: false },
        state: { lastJumpTurn: 2 }, transition: { id: 'jump-1', shipId: 'aegis', origin: '0000', destination: '5143' },
        revision: 8,
      } }),
    { stream: vi.fn() },
  );
  vi.mocked(httpsCallable).mockReturnValue(callable as never);

  expect(attempt).toEqual({
    sessionId: 's1', instanceId: 'bridge', requestId, expectedRevision: 7,
    failureRequestId: 'failure-1', shipId: 'aegis', destination: '5143', consequence: 'full-d6-damage',
  });
  await expect(adjudicateFailedJump(attempt)).rejects.toMatchObject({ code: 'functions/unavailable' });
  await expect(adjudicateFailedJump(attempt)).resolves.toMatchObject({ status: 'jumped', destination: '5143' });
  expect(isFailedJumpOutcomeUncertain({ code: 'functions/unavailable' })).toBe(true);
  expect(callable).toHaveBeenCalledTimes(2);
  expect(callable.mock.calls[0]?.[0]).toEqual({
    sessionId: 's1', instanceId: 'bridge', requestId,
    expectedRevision: 7, failureRequestId: 'failure-1', destination: '5143', consequence: 'full-d6-damage',
  });
  expect(callable.mock.calls[1]?.[0]).toEqual(callable.mock.calls[0]?.[0]);
  expect(useSessionStore.getState().session).toMatchObject({
    shipGalacticCoordinates: { aegis: '5143' },
    shipDamage: { aegis: { damagedSystemIds: ['reactor'], destroyed: false } },
    vesselActionRevisions: { aegis: 8 },
  });
});

it('does not apply a delayed adjudication over a newer ship projection', async () => {
  const initialSession = {
    ...session, phase: 'active' as const, currentTurn: 1,
    shipGalacticCoordinates: { aegis: '0000' },
    shipResources: { aegis: { ...INITIAL_SHIP_RESOURCES.aegis!, fuel: 4 } },
    vesselActionRevisions: { aegis: 7 },
  };
  useSessionStore.getState().setIdentity(initialSession, { ...player, role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
    deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const failure = {
    requestId: 'delayed-failure', shipId: 'aegis', origin: '0000', destination: '5143',
    failureStatus: 'drive-failure' as const, failureRevision: 7, currentTurn: 1, fuelAtFailure: 4,
  };
  const attempt = createFailedJumpAdjudicationAttempt(failure, '5143', 'full-d6-damage');
  let finish!: (value: { data: Record<string, unknown> }) => void;
  const callable = Object.assign(vi.fn(() => new Promise<{ data: Record<string, unknown> }>((resolve) => {
    finish = resolve;
  })), { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(callable as never);

  const pending = adjudicateFailedJump(attempt);
  await vi.waitFor(() => expect(callable).toHaveBeenCalled());
  const newerSession = {
    ...initialSession,
    shipGalacticCoordinates: { aegis: '1096' },
    shipResources: { aegis: { ...INITIAL_SHIP_RESOURCES.aegis!, fuel: 1 } },
    shipDamage: { aegis: { damagedSystemIds: ['reactor'], destroyed: false } },
    shipJumpStates: { aegis: { lastJumpTurn: 2, emergencyJumpUsed: true } },
    vesselActionRevisions: { aegis: 9 },
  };
  useSessionStore.getState().setSession(newerSession);
  finish({ data: {
    status: 'jumped', shipId: 'aegis', consequence: 'full-d6-damage', origin: '0000', destination: '5143',
    remainingFuel: 2, fuelSpent: 2,
    damage: { damagedSystemIds: ['storage'], destroyed: false },
    state: { lastJumpTurn: 1 },
    transition: { id: 'older-adjudication', shipId: 'aegis', origin: '0000', destination: '5143', occurredAt: 'now' },
    revision: 8,
  } });

  await expect(pending).resolves.toMatchObject({ status: 'jumped' });
  expect(useSessionStore.getState().session).toMatchObject({
    shipGalacticCoordinates: { aegis: '1096' },
    shipResources: { aegis: { fuel: 1 } },
    shipDamage: { aegis: { damagedSystemIds: ['reactor'] } },
    shipJumpStates: { aegis: { lastJumpTurn: 2, emergencyJumpUsed: true } },
    vesselActionRevisions: { aegis: 9 },
  });
});

describe('Commissar authority refresh ownership', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    useSessionStore.getState().setIdentity({ ...session, activeVesselIds: ['aegis'] }, {
      ...player, replacementRoleId: 'commissar', activeConsoleRoleId: null,
    });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });

  afterEach(() => vi.restoreAllMocks());

  it.each(['unchanged', 'demoted', 'replacement', 'console'] as const)(
    'only hydrates a delayed reply while still entitled: %s', async (transition) => {
      const projection = {
        type: 'commissar-purge-authority', sessionId: 's1', role: 'commissar',
        revision: 1, consents: {}, ledger: {},
      };
      let resolveReply!: (value: { data: typeof projection }) => void;
      const callable = Object.assign(vi.fn(() => new Promise<{ data: typeof projection }>((resolve) => {
        resolveReply = resolve;
      })), { stream: vi.fn() });
      vi.mocked(httpsCallable).mockReturnValue(callable);
      const pending = refreshCommissarPurgeAuthority();
      await vi.waitFor(() => expect(callable).toHaveBeenCalled());
      const current = useSessionStore.getState().me!;
      if (transition === 'demoted') useSessionStore.getState().setMe({ ...current, role: 'gm' });
      if (transition === 'replacement') useSessionStore.getState().setMe({ ...current, replacementRoleId: 'wolf-commander' });
      if (transition === 'console') useSessionStore.getState().setMe({ ...current, activeConsoleRoleId: 'admiral' });
      resolveReply({ data: projection });
      const result = await pending;
      if (transition === 'unchanged') {
        expect(result).toMatchObject({ role: 'commissar', revision: 1 });
        expect(useSessionStore.getState().commissarPurgeAuthority).toEqual(result);
      } else {
        expect(result).toBeNull();
        expect(useSessionStore.getState().commissarPurgeAuthority).toBeNull();
      }
    },
  );

  it('keeps the unrest and survivors the refreshed captain view was consented at (#623 R-N4)', async () => {
    useSessionStore.getState().setMe({
      ...useSessionStore.getState().me!, replacementRoleId: null, activeConsoleRoleId: 'admiral',
    });
    const projection = {
      type: 'commissar-purge-authority', sessionId: 's1', role: 'captain', revision: 4,
      captainRoleId: 'admiral', shipId: 'aegis', consented: true, consentTurn: 1,
      consentVesselRevision: 0, consentUnrest: 2, consentSurvivors: 3000, usedThisTurn: false,
    };
    vi.mocked(httpsCallable).mockReturnValue(Object.assign(vi.fn(async () => ({ data: projection })), { stream: vi.fn() }));
    await expect(refreshCommissarPurgeAuthority()).resolves.toMatchObject({
      role: 'captain', consentVesselRevision: 0, consentUnrest: 2, consentSurvivors: 3000,
    });
  });

  it('keeps the unrest and survivors the refreshed Commissar view was consented at (#623)', async () => {
    const projection = {
      type: 'commissar-purge-authority', sessionId: 's1', role: 'commissar', revision: 4, ledger: {},
      consents: { aegis: { turn: 1, captainRoleId: 'admiral', vesselRevision: 0, unrest: 2, survivors: 3000 } },
    };
    vi.mocked(httpsCallable).mockReturnValue(Object.assign(vi.fn(async () => ({ data: projection })), { stream: vi.fn() }));
    await expect(refreshCommissarPurgeAuthority()).resolves.toMatchObject({
      consents: { aegis: { turn: 1, captainRoleId: 'admiral', vesselRevision: 0, unrest: 2, survivors: 3000 } },
    });
  });
});


describe('GM fighter-wing stale recovery', () => {
  const initialWingCounts = {
    'fighter-wing-alpha': { count: 4, revision: 0 },
    'fighter-wing-bravo': { count: 3, revision: 2 },
  };

  function readyGmSession(): void {
    useSessionStore.getState().setIdentity(
      {
        ...session,
        phase: 'active',
        currentTurn: 1,
        fighterWingCounts: initialWingCounts,
        shipUpgrades: { aegis: ['targeting-computer'] },
      },
      { ...player, role: 'gm' },
    );
    useSessionStore.getState().setGmInstance({
      id: 'bridge', sessionId: 's1', uid: 'u1', name: 'Bridge',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  }

  function staleCountCallable(overrides: Readonly<Record<string, unknown>> = {}) {
    return Object.assign(vi.fn(({ requestId }: { requestId: string }) => Promise.resolve({
      data: {
        status: 'stale', sessionId: 's1', requestId, wingId: 'fighter-wing-alpha',
        count: 5, currentRevision: 1, revision: 1, capacity: 6,
        actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1, phase: 'active',
        idempotencyKey: requestId, auditId: `fighter-count-${requestId}`,
        ...overrides,
      },
    })), { stream: vi.fn() });
  }

  beforeEach(() => {
    useSessionStore.getState().reset();
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    readyGmSession();
  });

  afterEach(() => vi.restoreAllMocks());

  it('uses a complete stale reply to refresh the count, revision, and capacity for a safe retry', async () => {
    const callable = staleCountCallable();
    vi.mocked(httpsCallable).mockReturnValue(callable as never);

    await expect(setFighterWingCount('fighter-wing-alpha', 3)).resolves.toMatchObject({
      status: 'stale', count: 5, currentRevision: 1, capacity: 6,
    });

    expect(callable).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', wingId: 'fighter-wing-alpha', count: 3, expectedRevision: 0,
    }));
    expect(useSessionStore.getState().session).toMatchObject({
      fighterWingCounts: {
        'fighter-wing-alpha': { count: 5, revision: 1 },
        'fighter-wing-bravo': { count: 3, revision: 2 },
      },
      shipUpgrades: { aegis: ['targeting-computer', 'construction-bay'] },
    });
    expect(useSessionStore.getState().communicationError).toBeNull();

    const retry = Object.assign(vi.fn(({ requestId }: { requestId: string }) => Promise.resolve({
      data: {
        status: 'committed', sessionId: 's1', requestId, wingId: 'fighter-wing-alpha',
        count: 3, revision: 2, capacity: 6,
        actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1, phase: 'active',
        idempotencyKey: requestId, auditId: `fighter-count-${requestId}`,
      },
    })), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(retry as never);
    await expect(setFighterWingCount('fighter-wing-alpha', 3)).resolves.toMatchObject({
      status: 'committed', count: 3, revision: 2,
    });
    expect(retry).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', wingId: 'fighter-wing-alpha', count: 3, expectedRevision: 1,
    }));
    expect(useSessionStore.getState().session?.fighterWingCounts?.['fighter-wing-alpha'])
      .toEqual({ count: 3, revision: 2 });
  });

  it.each([
    ['missing fresh count', { count: undefined }],
    ['wrong session', { sessionId: 'other-session' }],
    ['wrong wing', { wingId: 'fighter-wing-bravo' }],
    ['inconsistent revisions', { revision: 2 }],
    ['invalid capacity', { capacity: 5 }],
    ['count above capacity', { count: 7 }],
  ])('fails closed for a malformed stale reply: %s', async (_label, overrides) => {
    const callable = staleCountCallable(overrides);
    vi.mocked(httpsCallable).mockReturnValue(callable as never);

    await expect(setFighterWingCount('fighter-wing-alpha', 3)).resolves.toBeNull();
    expect(useSessionStore.getState().session?.fighterWingCounts).toEqual(initialWingCounts);
    expect(useSessionStore.getState().session?.shipUpgrades).toEqual({ aegis: ['targeting-computer'] });
  });

  it('does not apply stale state after GM authority changes while the callable is pending', async () => {
    let finish!: (value: { data: unknown }) => void;
    let requestId = '';
    const callable = Object.assign(vi.fn((request: { requestId: string }) => {
      requestId = request.requestId;
      return new Promise<{ data: unknown }>((resolve) => { finish = resolve; });
    }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(callable as never);
    const pending = setFighterWingCount('fighter-wing-alpha', 3);
    await vi.waitFor(() => expect(callable).toHaveBeenCalled());

    const currentPlayer = useSessionStore.getState().me;
    if (!currentPlayer) throw new Error('Expected the GM identity.');
    useSessionStore.getState().setMe({ ...currentPlayer, role: 'player' });
    finish({
      data: {
        status: 'stale', sessionId: 's1',
        requestId,
        wingId: 'fighter-wing-alpha', count: 5, currentRevision: 1, revision: 1, capacity: 6,
        actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1, phase: 'active',
        idempotencyKey: requestId, auditId: `fighter-count-${requestId}`,
      },
    });

    await expect(pending).resolves.toMatchObject({ status: 'stale' });
    expect(useSessionStore.getState().session?.fighterWingCounts).toEqual(initialWingCounts);
    expect(useSessionStore.getState().session?.shipUpgrades).toEqual({ aegis: ['targeting-computer'] });
  });

  it.each(['stale', 'committed'] as const)(
    'does not let an older %s reply roll back a newer local wing revision',
    async (olderStatus) => {
      const requests: Array<{ requestId: string; expectedRevision: number; count: number }> = [];
      const finishes: Array<(value: { data: unknown }) => void> = [];
      const callable = Object.assign(vi.fn((request: typeof requests[number]) => {
        requests.push(request);
        return new Promise<{ data: unknown }>((resolve) => { finishes.push(resolve); });
      }), { stream: vi.fn() });
      vi.mocked(httpsCallable).mockReturnValue(callable as never);

      const older = setFighterWingCount('fighter-wing-alpha', 3);
      await vi.waitFor(() => expect(callable).toHaveBeenCalledTimes(1));

      const current = useSessionStore.getState().session;
      if (!current) throw new Error('Expected the GM session.');
      useSessionStore.getState().setSession({
        ...current,
        fighterWingCounts: {
          ...current.fighterWingCounts,
          'fighter-wing-alpha': { count: 3, revision: 1 },
        },
      });

      const newer = setFighterWingCount('fighter-wing-alpha', 2);
      await vi.waitFor(() => expect(callable).toHaveBeenCalledTimes(2));
      expect(requests.map(({ expectedRevision }) => expectedRevision)).toEqual([0, 1]);
      const olderRequest = requests[0];
      const newerRequest = requests[1];
      const finishOlder = finishes[0];
      const finishNewer = finishes[1];
      if (!olderRequest || !newerRequest || !finishOlder || !finishNewer) {
        throw new Error('Expected both fighter-wing requests to be pending.');
      }

      finishNewer({
        data: {
          status: 'committed', sessionId: 's1', requestId: newerRequest.requestId,
          wingId: 'fighter-wing-alpha', count: 2, revision: 2, capacity: 4,
          actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1, phase: 'active',
          idempotencyKey: newerRequest.requestId, auditId: `fighter-count-${newerRequest.requestId}`,
        },
      });
      await expect(newer).resolves.toMatchObject({ status: 'committed', count: 2, revision: 2 });

      finishOlder({
        data: {
          status: olderStatus, sessionId: 's1', requestId: olderRequest.requestId,
          wingId: 'fighter-wing-alpha', count: 3, revision: 1, capacity: 4,
          ...(olderStatus === 'stale' ? { currentRevision: 1 } : {}),
          actorUid: 'u1', actorRoleId: null, vesselId: 'aegis', turn: 1, phase: 'active',
          idempotencyKey: olderRequest.requestId, auditId: `fighter-count-${olderRequest.requestId}`,
        },
      });
      await expect(older).resolves.toMatchObject({ status: olderStatus, count: 3, revision: 1 });
      expect(useSessionStore.getState().session?.fighterWingCounts?.['fighter-wing-alpha'])
        .toEqual({ count: 2, revision: 2 });
    },
  );
});


describe('GM recovery reconciliation', () => {
  const remembered = { id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge',
    deviceLabel: 'Browser', claimedAt: '2026-01-01T00:00:00.000Z',
    shipConsoleWriteGrant: { shipId: 'aegis', grantedAt: '2026-01-01T00:00:00.000Z' } };
  beforeEach(() => {
    useSessionStore.getState().reset(); useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setGmInstance(remembered);
    useSessionStore.getState().setMode('gm'); useSessionStore.getState().setLastRoute('/gm');
    useSessionStore.getState().setConnection('live'); useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());
  });
  afterEach(() => vi.restoreAllMocks());

  it('uses the existing server claim for the exact original actor and lease after natural suspension', async () => {
    const recovered = { ...remembered, claimedAt: '2026-02-01T00:00:00.000Z', shipConsoleWriteGrant: undefined };
    const claim = callableReturning({ data: { instance: recovered } });
    const manifest = Object.assign(vi.fn().mockResolvedValueOnce({ data: { instances: [] } })
      .mockResolvedValue({ data: { instances: [recovered] } }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'listGmInstances' ? manifest as never : claim);
    await reconcileGmAuthority();
    expect(claim).toHaveBeenCalledWith({ sessionId: 's1', instanceId: remembered.id,
      name: remembered.name, deviceLabel: remembered.deviceLabel,
      resume: true, expectedClaimedAt: remembered.claimedAt });
    expect(useSessionStore.getState().gmInstance).toEqual(recovered);
    expect(useSessionStore.getState().me?.role).toBe('gm');
    expect(useSessionStore.getState().mode).toBe('gm');
    expect(useSessionStore.getState().pendingCommands).toEqual([]);
  });

  it('honors explicit removal without manufacturing a replacement claim', async () => {
    const denied = callableRejecting(Object.assign(new Error('Original claim no longer exists'), { code: 'functions/permission-denied' }));
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'listGmInstances'
      ? callableReturning({ data: { instances: [] } }) : denied);
    await reconcileGmAuthority();
    expect(useSessionStore.getState().gmInstance).toBeNull();
    expect(useSessionStore.getState().lastRoute).toBe('/roles');
    expect(denied).toHaveBeenCalledTimes(1);
  });

  it('does not apply a delayed recovery to a different displayed session or changed claim', async () => {
    let finish!: (value: unknown) => void;
    const claim = Object.assign(vi.fn(() => new Promise((resolve) => { finish = resolve; })), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'listGmInstances'
      ? callableReturning({ data: { instances: [] } }) : claim as never);
    const pending = reconcileGmAuthority(); await vi.waitFor(() => expect(claim).toHaveBeenCalled());
    const next = { ...remembered, id: 'new-claim', claimedAt: '2026-02-01T00:00:00.000Z' };
    useSessionStore.getState().setGmInstance(next);
    finish({ data: { instance: { ...remembered, claimedAt: '2026-03-01T00:00:00.000Z' } } });
    await pending;
    expect(useSessionStore.getState().gmInstance).toEqual(next);
  });

  it.each(['fresh-demotion', 'removed-member', 'same-identity-hydration', 'mode-change'])(
    'does not expose recovered authority after a newer %s while its committed reply is delayed', async (kind) => {
      let finish!: (value: unknown) => void;
      const recovered = { ...remembered, claimedAt: '2026-02-01T00:00:00.000Z', shipConsoleWriteGrant: undefined };
      const claim = Object.assign(vi.fn(() => new Promise((resolve) => { finish = resolve; })), { stream: vi.fn() });
      const manifest = Object.assign(vi.fn().mockResolvedValueOnce({ data: { instances: [] } })
        .mockResolvedValue({ data: { instances: [recovered] } }), { stream: vi.fn() });
      vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'listGmInstances' ? manifest as never : claim as never);
      const pending = reconcileGmAuthority(); await vi.waitFor(() => expect(claim).toHaveBeenCalled());
      const current = useSessionStore.getState();
      // Fresh SDK callbacks call setMe even when provisional role=player already matches.
      if (kind === 'fresh-demotion') current.setMe({ ...current.me!, role: 'player' });
      if (kind === 'removed-member') current.setMe({ ...current.me!, connected: false, role: 'player' });
      if (kind === 'same-identity-hydration') current.setIdentity(session, { ...current.me!, role: 'player' });
      if (kind === 'mode-change') { current.setMode('console'); current.setLastRoute('/console'); }
      finish({ data: { instance: recovered } }); await pending;
      expect(useSessionStore.getState().me?.role).toBe('player');
      expect(useSessionStore.getState().gmInstance?.claimedAt).toBe(remembered.claimedAt);
      if (kind === 'mode-change') expect(useSessionStore.getState().mode).toBe('console');
      else expect(useSessionStore.getState().gmRecoveryPending).toBe(true);
    },
  );

  it('keeps controls held when a successful reply is no longer confirmed by the live member/claim manifest', async () => {
    const recovered = { ...remembered, claimedAt: '2026-02-01T00:00:00.000Z', shipConsoleWriteGrant: undefined };
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'listGmInstances'
      ? callableReturning({ data: { instances: [] } }) : callableReturning({ data: { instance: recovered } }));
    await reconcileGmAuthority();
    expect(useSessionStore.getState().me?.role).toBe('player');
    expect(useSessionStore.getState().gmInstance).toBeNull();
  });

  it('rejects malformed or foreign recovery replies', async () => {
    const claim = callableReturning({ data: { instance: { ...remembered, uid: 'foreign' } } });
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'listGmInstances'
      ? callableReturning({ data: { instances: [] } }) : claim);
    await expect(reconcileGmAuthority()).rejects.toThrow(/recovery.*response/i);
    expect(useSessionStore.getState().gmInstance).toBeNull();
  });
});

describe('Fighter Wing exchange', () => {
  const wingSession = {
    ...session, phase: 'active' as const, currentTurn: 2,
    fighterWingCounts: {
      'fighter-wing-alpha': { count: 4, revision: 2 },
      'fighter-wing-bravo': { count: 1, revision: 5 },
    },
  };
  const committedCounts = {
    'fighter-wing-alpha': { count: 2, revision: 3 },
    'fighter-wing-bravo': { count: 3, revision: 6 },
  };

  function reply(payload: unknown, status: 'committed' | 'stale' = 'committed') {
    const sent = payload as Record<string, unknown>;
    return { data: {
      status, sessionId: 's1', requestId: sent.requestId, sourceWingId: sent.sourceWingId,
      targetWingId: 'fighter-wing-bravo', amount: sent.amount, capacity: 4, turn: 2,
      counts: status === 'committed' ? committedCounts : wingSession.fighterWingCounts,
    } };
  }

  beforeEach(() => {
    authMockState.uid = 'u1';
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(wingSession, {
      ...player, assignedRoleId: 'wing-commander', seatId: 'wing-commander', activeConsoleRoleId: 'wing-commander',
    });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends the wing revisions the Wing Commander saw and applies the committed counts', async () => {
    const exchange = Object.assign(vi.fn(async (payload: unknown) => reply(payload)), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(exchange as never);

    await expect(exchangeFighterWings('fighter-wing-alpha', 2)).resolves.toMatchObject({
      status: 'committed', amount: 2, counts: committedCounts,
    });
    expect(vi.mocked(httpsCallable).mock.calls.at(-1)?.[1]).toBe('exchangeAegisFighterWings');
    expect(exchange).toHaveBeenCalledWith({
      sessionId: 's1', requestId: expect.any(String), sourceWingId: 'fighter-wing-alpha', amount: 2,
      expectedAlphaRevision: 2, expectedBravoRevision: 5,
    });
    expect(useSessionStore.getState().session?.fighterWingCounts).toEqual(committedCounts);
  });

  it('retries an unconfirmed exchange with the same request so the server replays it instead of moving fighters twice', async () => {
    const payloads: Array<Record<string, unknown>> = [];
    const exchange = Object.assign(vi.fn(async (payload: unknown) => {
      payloads.push(payload as Record<string, unknown>);
      if (payloads.length === 1) throw Object.assign(new Error('network'), { code: 'functions/unavailable' });
      return reply(payload);
    }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(exchange as never);

    await expect(exchangeFighterWings('fighter-wing-alpha', 2)).resolves.toBeNull();
    expect(useSessionStore.getState().session?.fighterWingCounts).toEqual(wingSession.fighterWingCounts);
    await expect(exchangeFighterWings('fighter-wing-alpha', 2)).resolves.toMatchObject({ status: 'replayed' });
    expect(payloads[1]).toEqual(payloads[0]);

    await exchangeFighterWings('fighter-wing-alpha', 1);
    expect(payloads[2]?.requestId).not.toBe(payloads[0]?.requestId);
  });

  it('reports a resent lost exchange as replayed, and treats a repeat after live revisions passed as a new request', async () => {
    const payloads: Array<Record<string, unknown>> = [];
    const exchange = Object.assign(vi.fn(async (payload: unknown) => {
      payloads.push(payload as Record<string, unknown>);
      if (payloads.length === 1 || payloads.length === 3) {
        throw Object.assign(new Error('network'), { code: 'functions/unavailable' });
      }
      return reply(payload);
    }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(exchange as never);

    await expect(exchangeFighterWings('fighter-wing-alpha', 1)).resolves.toBeNull();
    // The server receipt for the lost request comes back on the identical retry.
    await expect(exchangeFighterWings('fighter-wing-alpha', 1)).resolves.toMatchObject({ status: 'replayed' });
    expect(payloads[1]).toEqual(payloads[0]);

    // A new lost attempt, then the live snapshot shows the wings moved past its revisions.
    useSessionStore.getState().setSession({ ...useSessionStore.getState().session!, fighterWingCounts: {
      'fighter-wing-alpha': { count: 2, revision: 3 }, 'fighter-wing-bravo': { count: 3, revision: 6 },
    } });
    await expect(exchangeFighterWings('fighter-wing-alpha', 1)).resolves.toBeNull();
    useSessionStore.getState().setSession({ ...useSessionStore.getState().session!, fighterWingCounts: {
      'fighter-wing-alpha': { count: 1, revision: 4 }, 'fighter-wing-bravo': { count: 4, revision: 7 },
    } });
    // The Wing Commander deliberately repeats the same choice: it is a new exchange.
    await expect(exchangeFighterWings('fighter-wing-alpha', 1)).resolves.toMatchObject({ status: 'committed' });
    expect(payloads[3]?.requestId).not.toBe(payloads[2]?.requestId);
    expect(payloads[3]).toMatchObject({ expectedAlphaRevision: 4, expectedBravoRevision: 7 });
  });

  it('starts a new request after a definite rejection and leaves counts untouched on a stale result', async () => {
    const payloads: Array<Record<string, unknown>> = [];
    const exchange = Object.assign(vi.fn(async (payload: unknown) => {
      payloads.push(payload as Record<string, unknown>);
      if (payloads.length === 1) throw Object.assign(new Error('denied'), { code: 'functions/permission-denied' });
      return reply(payload, 'stale');
    }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(exchange as never);

    await expect(exchangeFighterWings('fighter-wing-alpha', 2)).resolves.toBeNull();
    expect(useSessionStore.getState().communicationError).not.toBeNull();
    await expect(exchangeFighterWings('fighter-wing-alpha', 2)).resolves.toMatchObject({ status: 'stale' });
    expect(payloads[1]?.requestId).not.toBe(payloads[0]?.requestId);
    expect(useSessionStore.getState().session?.fighterWingCounts).toEqual(wingSession.fighterWingCounts);
  });
});

describe('Fighter rebuild after combat losses', () => {
  // Alpha lost two fighters in combat; AEGIS has materials for replacements.
  const rebuildSession = {
    ...session, phase: 'active' as const, currentTurn: 2,
    fighterWingCounts: {
      'fighter-wing-alpha': { count: 2, revision: 4 },
      'fighter-wing-bravo': { count: 4, revision: 1 },
    },
    shipResources: { aegis: { fuel: 3, food: 5, water: 5, materials: 20 } },
    vesselActionRevisions: { aegis: 7 },
  };

  function committed(payload: unknown, overrides: Record<string, unknown> = {}) {
    const sent = payload as Record<string, unknown>;
    return { data: {
      status: 'committed', sessionId: 's1', requestId: sent.requestId, wingId: sent.wingId,
      count: 3, fighterWingRevision: 5, materials: 19, capacity: 4,
      actorUid: 'u1', actorRoleId: 'wing-commander', vesselId: 'aegis', turn: 2, phase: 'maintenance',
      revision: 8, idempotencyKey: sent.requestId, auditId: `fighter-build-${String(sent.requestId)}`,
      ...overrides,
    } };
  }

  beforeEach(() => {
    authMockState.uid = 'u1';
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(rebuildSession as never, {
      ...player, assignedRoleId: 'wing-commander', seatId: 'wing-commander', activeConsoleRoleId: 'wing-commander',
    });
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('pays one material for one replacement fighter and applies the committed wing state and AEGIS revision', async () => {
    const build = Object.assign(vi.fn(async (payload: unknown) => committed(payload)), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(build as never);

    await expect(buildFighter('fighter-wing-alpha')).resolves.toMatchObject({
      status: 'committed', wingId: 'fighter-wing-alpha', count: 3, materials: 19, revision: 8,
    });
    expect(vi.mocked(httpsCallable).mock.calls.at(-1)?.[1]).toBe('buildFighter');
    expect(build).toHaveBeenCalledWith({
      sessionId: 's1', requestId: expect.any(String), wingId: 'fighter-wing-alpha', expectedRevision: 7,
    });
    const current = useSessionStore.getState().session;
    expect(current?.fighterWingCounts?.['fighter-wing-alpha']).toEqual({ count: 3, revision: 5 });
    expect(current?.shipResources?.aegis?.materials).toBe(19);
    // The next rebuild is checked against the AEGIS revision this build produced.
    expect(current?.vesselActionRevisions?.aegis).toBe(8);
  });

  it('retries an unconfirmed rebuild with the same request so the server replays it instead of charging twice', async () => {
    const payloads: Array<Record<string, unknown>> = [];
    const build = Object.assign(vi.fn(async (payload: unknown) => {
      payloads.push(payload as Record<string, unknown>);
      if (payloads.length === 1) throw Object.assign(new Error('network'), { code: 'functions/unavailable' });
      return committed(payload);
    }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(build as never);

    await expect(buildFighter('fighter-wing-alpha')).resolves.toBeNull();
    expect(useSessionStore.getState().session?.fighterWingCounts?.['fighter-wing-alpha']).toEqual({ count: 2, revision: 4 });
    await expect(buildFighter('fighter-wing-alpha')).resolves.toMatchObject({ status: 'replayed', count: 3 });
    expect(payloads[1]).toEqual(payloads[0]);

    // A confirmed result ends the recovery: the next replacement is a new request.
    await buildFighter('fighter-wing-alpha');
    expect(payloads[2]?.requestId).not.toBe(payloads[0]?.requestId);
  });

  it('starts a new request after a definite rejection or for another wing', async () => {
    const payloads: Array<Record<string, unknown>> = [];
    const build = Object.assign(vi.fn(async (payload: unknown) => {
      payloads.push(payload as Record<string, unknown>);
      if (payloads.length === 1) throw Object.assign(new Error('network'), { code: 'functions/unavailable' });
      if (payloads.length === 2) throw Object.assign(new Error('no materials'), { code: 'functions/failed-precondition' });
      return committed(payload);
    }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(build as never);

    await expect(buildFighter('fighter-wing-alpha')).resolves.toBeNull();
    await expect(buildFighter('fighter-wing-bravo')).resolves.toBeNull();
    expect(payloads[1]?.requestId).not.toBe(payloads[0]?.requestId);
    expect(useSessionStore.getState().communicationError).not.toBeNull();
    await buildFighter('fighter-wing-bravo');
    expect(payloads[2]?.requestId).not.toBe(payloads[1]?.requestId);
  });

  it('keeps one unconfirmed rebuild per wing so a lost Bravo build does not replace the lost Alpha build', async () => {
    const payloads: Array<Record<string, unknown>> = [];
    const build = Object.assign(vi.fn(async (payload: unknown) => {
      payloads.push(payload as Record<string, unknown>);
      if (payloads.length <= 2) throw Object.assign(new Error('network'), { code: 'functions/unavailable' });
      // Bravo's lost request won revision 7, so Alpha's identical retry is stale.
      if ((payload as Record<string, unknown>).wingId === 'fighter-wing-alpha') {
        return committed(payload, { status: 'stale', currentRevision: 8, count: undefined,
          fighterWingRevision: undefined, materials: undefined, revision: undefined });
      }
      return committed(payload, { wingId: 'fighter-wing-bravo' });
    }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(build as never);

    await expect(buildFighter('fighter-wing-alpha')).resolves.toBeNull();
    await expect(buildFighter('fighter-wing-bravo')).resolves.toBeNull();
    await expect(buildFighter('fighter-wing-alpha')).resolves.toMatchObject({ status: 'stale' });
    expect(payloads[2]).toEqual(payloads[0]);
    // Settling Alpha leaves Bravo's unconfirmed request intact for its own replay.
    await expect(buildFighter('fighter-wing-bravo')).resolves.toMatchObject({ status: 'replayed' });
    expect(payloads[3]).toEqual(payloads[1]);
  });

  it('starts a new rebuild once the live AEGIS revision passes the lost request', async () => {
    const payloads: Array<Record<string, unknown>> = [];
    const build = Object.assign(vi.fn(async (payload: unknown) => {
      payloads.push(payload as Record<string, unknown>);
      if (payloads.length === 1) throw Object.assign(new Error('network'), { code: 'functions/unavailable' });
      return committed(payload, { revision: 9 });
    }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(build as never);

    await expect(buildFighter('fighter-wing-alpha')).resolves.toBeNull();
    const live = useSessionStore.getState().session!;
    useSessionStore.getState().setSession({ ...live, vesselActionRevisions: { aegis: 8 } });
    await expect(buildFighter('fighter-wing-alpha')).resolves.toMatchObject({ status: 'committed' });
    expect(payloads[1]?.requestId).not.toBe(payloads[0]?.requestId);
    expect(payloads[1]).toMatchObject({ expectedRevision: 8 });
  });

  it('does not regress a newer live snapshot when a replayed rebuild result arrives late', async () => {
    let calls = 0;
    const build = Object.assign(vi.fn(async (payload: unknown) => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('network'), { code: 'functions/deadline-exceeded' });
      // While the identical retry is in flight, the live snapshot carries this build and a later one.
      const live = useSessionStore.getState().session!;
      useSessionStore.getState().setSession({
        ...live,
        fighterWingCounts: { ...live.fighterWingCounts, 'fighter-wing-alpha': { count: 4, revision: 6 } },
        shipResources: { ...live.shipResources, aegis: { ...live.shipResources!.aegis!, materials: 18 } },
        vesselActionRevisions: { aegis: 9 },
      });
      return committed(payload);
    }), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockReturnValue(build as never);

    await expect(buildFighter('fighter-wing-alpha')).resolves.toBeNull();
    await expect(buildFighter('fighter-wing-alpha')).resolves.toMatchObject({ status: 'replayed', count: 3 });
    const current = useSessionStore.getState().session;
    expect(current?.fighterWingCounts?.['fighter-wing-alpha']).toEqual({ count: 4, revision: 6 });
    expect(current?.shipResources?.aegis?.materials).toBe(18);
    expect(current?.vesselActionRevisions?.aegis).toBe(9);
  });

});

// #648: while the fleet is split, a DRADIS contact reaches only the part that
// holds the facilitator's DRADIS perspective ship.
it('sends the facilitator\'s DRADIS perspective ship with an unknown contact (#648)', async () => {
  prepareHackingAckGm();
  const callable = Object.assign(vi.fn(async () => ({ data: { triggeredAt: '2026-10-03T12:00:00.000Z' } })),
    { stream: vi.fn() });
  vi.mocked(httpsCallable).mockReturnValue(callable as never);

  await triggerDradisContact('icebreaker');
  expect(httpsCallable).toHaveBeenCalledWith(expect.anything(), 'triggerDradisContact');
  expect(callable.mock.calls[0]).toEqual([{ sessionId: 's1', instanceId: 'instance-1', viewerShipId: 'icebreaker' }]);
});

// #672 (from the #596 range-wait re-check): this browser makes up the id of its own GM claim. If the page is
// reloaded after the server committed the claim but before its reply was applied (WebKit reloaded on an
// in-app route change), that id was lost: claims are not replayed after a reload, so the server held a GM
// instance this device never heard of and the device lost its GM link. The reconnect after the reload must
// find the claim the server committed under that id and restore it, without sending the claim again.
describe('GM claim interrupted by a reload', () => {
  beforeEach(() => {
    authMockState.uid = 'u1';
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());
  });
  afterEach(() => vi.restoreAllMocks());

  it('restores the GM claim the server committed when the page reloads before its reply is applied', async () => {
    const claim = Object.assign(vi.fn<(payload: { instanceId: string }) => Promise<never>>(
      () => new Promise<never>(() => undefined)), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'claimGmInstance'
      ? claim as never : callableRejecting(new Error(`Unexpected callable ${name}`)));
    void claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(claim).toHaveBeenCalled());
    const instanceId = claim.mock.calls[0]![0].instanceId;
    // The server committed the claim; the member snapshot names this player GM before the reply lands.
    useSessionStore.getState().setMe({ ...player, role: 'gm' });

    // Reload: the next page starts from what this one left in storage.
    const stored = localStorage.getItem(SESSION_STORAGE_KEY);
    useSessionStore.getState().reset();
    localStorage.setItem(SESSION_STORAGE_KEY, stored!);
    await useSessionStore.persist.rehydrate();
    expect(useSessionStore.getState().gmInstance).toBeNull();

    const committed = { id: instanceId, sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:05.000Z' };
    vi.mocked(httpsCallable).mockClear();
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') return callableReturning({ data: { session, player: { ...player, role: 'gm' } } });
      if (name === 'listGmInstances') return callableReturning({ data: { instances: [committed] } });
      return callableRejecting(new Error(`Unexpected callable ${name}`));
    });
    await connect();

    expect(useSessionStore.getState().gmInstance).toEqual(committed);
    expect(httpsCallable).not.toHaveBeenCalledWith(expect.anything(), 'claimGmInstance');
  });

  // Guard, not red: the reconnect adopts only the instance under this browser's own id. Another device's
  // claim for the same member is never taken over, and an id the server does not list is forgotten.
  it('adopts no other GM instance and forgets the id when the server lists none under it', async () => {
    const claim = Object.assign(vi.fn<(payload: { instanceId: string }) => Promise<never>>(
      () => new Promise<never>(() => undefined)), { stream: vi.fn() });
    vi.mocked(httpsCallable).mockImplementation((_, name) => name === 'claimGmInstance'
      ? claim as never : callableRejecting(new Error(`Unexpected callable ${name}`)));
    void claimGmInstance('Bridge laptop');
    await vi.waitFor(() => expect(claim).toHaveBeenCalled());
    useSessionStore.getState().setMe({ ...player, role: 'gm' });
    const stored = localStorage.getItem(SESSION_STORAGE_KEY);
    useSessionStore.getState().reset();
    localStorage.setItem(SESSION_STORAGE_KEY, stored!);
    await useSessionStore.persist.rehydrate();

    const otherDevice = { id: 'other-device', sessionId: 's1', uid: 'u1', name: 'Tablet',
      deviceLabel: 'Other browser', claimedAt: '2026-01-01T00:00:05.000Z' };
    vi.mocked(httpsCallable).mockImplementation((_, name) => {
      if (name === 'resumeSession') return callableReturning({ data: { session, player: { ...player, role: 'gm' } } });
      if (name === 'listGmInstances') return callableReturning({ data: { instances: [otherDevice] } });
      return callableRejecting(new Error(`Unexpected callable ${name}`));
    });
    await connect();

    expect(useSessionStore.getState().gmInstance).toBeNull();
    expect(useSessionStore.getState().gmClaimInFlight).toBeNull();
  });
});
