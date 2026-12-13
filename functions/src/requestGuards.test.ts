import { describe, expect, it } from 'vitest';
import {
  requireDiceRequest,
  requireElevationRequest,
  requireGmAccessLoginRequest,
  requireGmAccessLogoutRequest,
  requireGmClaimRequest,
  requireGmControlsLockRequest,
  requireGmShipConsoleWriteGrantRequest,
  requireDebriefModeRequest,
  requireGmInstanceActionRequest,
  requireGmInstanceRequest,
  requireAirspaceWindowExtensionRequest,
  requireEmergencyTimerPauseRequest,
  requirePlayerKickRequest,
  requireDioneAvailabilityRequest,
  requirePressAvailabilityRequest,
  requireShipAvailabilityRequest,
  requireShipConfettiRequest,
  requireShipDamageRequest,
  requireShipStoreScavengeRequest,
  requireWolfAssignmentRequest,
  requireStartWolfConsoleVisitRequest,
  requireResolveWolfConsoleSabotageRequest,
  requireAcknowledgeWolfHackingAlertRequest,
  requireArrestPosseCalculationRequest,
  requireWolfSupplySabotageRequest,
  requireManualWolfAssignmentRequest,
  requireActiveRoleSettingRequest,
  requireRoleConfigurationRequest,
  requireRolePresetRequest,
  requirePressDispatchDismissalRequest,
  requirePressDispatchRequest,
  requireShipNavigationMoveRequest,
  requireShipJumpRequest,
  requireSessionRequest,
  requireSessionCreationRequest,
  requirePresenceRequest,
  requireBoundedIdList,
  requireBoundedIdMap,
  requireCastingPreferenceRequest,
  requireCrisisTransitionRequest,
  requireRoleAssignmentRequest,
  requireRoleReleaseRequest,
  requireReplacementEligibilityRequest,
  requireReplacementAssignmentRequest,
  requireLoyaltyAssignmentRequest,
  requireAndroidDisclosureRequest,
  requireFacilitatorResponsibilityRequest,
  requireCandidatePlanCheckpointRequest,
  requireGameStartRequest,
  requireAwayMissionCardDealRequest,
  requireShipCounterBatchRequest,
  requireShipCounterRequest,
  requireFighterWingCountRequest,
  requireUnrestDismissalRequest,
  requireSessionSeatRequest,
  requireVesselActionRequest,
} from './requestGuards';
import { requireSignedInUid as requireUid } from './actor';

function expectHttpsError(action: () => unknown, code: string): void {
  expect(action).toThrow(
    expect.objectContaining({ code }),
  );
}

describe('callable request guards', () => {
  it('uses session terminology in sign-in guidance', () => {
    expect(() => requireUid(undefined)).toThrow('Sign in before joining a session.');
  });

  it('binds an away-mission start to one source opportunity and an in-roster Mission Leader', () => {
    const request = {
      sessionId: 's1', instanceId: 'bridge', requestId: 'mission-start-1',
      expectedSetupRevision: 4, expectedPhaseRevision: 3, expectedCycle: 2,
      opportunityId: 'arrival-fleet-1-A-5143', groupId: 'fleet-1', chart: 'A',
      coordinate: '5143', sourceCycle: 2, participantUids: ['alice', 'bob'],
      missionLeaderUid: 'bob',
    };
    expect(requireAwayMissionCardDealRequest(request)).toMatchObject(request);
    expectHttpsError(() => requireAwayMissionCardDealRequest({
      ...request, participantUids: ['alice'], missionLeaderUid: 'bob',
    }), 'invalid-argument');
    expectHttpsError(() => requireAwayMissionCardDealRequest({
      ...request, participantUids: [],
    }), 'invalid-argument');
    expectHttpsError(() => requireAwayMissionCardDealRequest({
      ...request, opportunityId: undefined,
    }), 'invalid-argument');
  });

  it('accepts only a boolean facilitator Cycle 6 candidate-plan marker', () => {
    expect(requireCandidatePlanCheckpointRequest({
      sessionId: 's1', instanceId: 'bridge', requestId: 'checkpoint-1', planExists: true,
    })).toEqual({
      sessionId: 's1', instanceId: 'bridge', requestId: 'checkpoint-1', planExists: true,
    });
    expect(requireCandidatePlanCheckpointRequest({
      sessionId: 's1', instanceId: 'bridge', requestId: 'checkpoint-2', planExists: false,
    }).planExists).toBe(false);
    expectHttpsError(() => requireCandidatePlanCheckpointRequest({
      sessionId: 's1', instanceId: 'bridge', requestId: 'checkpoint-3', planExists: 'yes',
    }), 'invalid-argument');
    expectHttpsError(() => requireCandidatePlanCheckpointRequest({
      sessionId: 's1', instanceId: 'bridge', requestId: 'checkpoint-4', planExists: true, hiddenGuide: 'secret',
    } as never), 'invalid-argument');
  });

  it('accepts only canonical console-observation and sabotage requests', () => {
    expect(requireStartWolfConsoleVisitRequest({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'visit-1', expectedCycle: 2,
      targetUid: 'wolf-1', targetShipId: 'dione',
    })).toEqual({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'visit-1', expectedCycle: 2,
      targetUid: 'wolf-1', targetShipId: 'dione',
    });
    expect(requireResolveWolfConsoleSabotageRequest({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'resolve-1',
      visitId: 'visit-1', expectedCycle: 2, mode: 'chosen', chosenSystemId: 'reactor',
    })).toEqual({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'resolve-1',
      visitId: 'visit-1', expectedCycle: 2, mode: 'chosen', chosenSystemId: 'reactor',
    });
    // A client may not choose the visit result; the guard rejects the undeclared field.
    const clientSelectedResult = {
      sessionId: 's1', instanceId: 'gm-1', requestId: 'visit-1', expectedCycle: 2,
      targetUid: 'wolf-1', targetShipId: 'dione', result: 'client-selected',
    };
    expectHttpsError(() => requireStartWolfConsoleVisitRequest(clientSelectedResult), 'invalid-argument');
    expectHttpsError(() => requireResolveWolfConsoleSabotageRequest({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'resolve-1',
      visitId: 'visit-1', expectedCycle: 2, mode: 'chosen',
    }), 'invalid-argument');
    expectHttpsError(() => requireResolveWolfConsoleSabotageRequest({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'resolve-1',
      visitId: 'visit-1', expectedCycle: 2, mode: 'random', chosenSystemId: 'reactor',
    }), 'invalid-argument');
  });

  it('accepts only a revision-bound facilitator hacking-alert acknowledgement', () => {
    expect(requireAcknowledgeWolfHackingAlertRequest({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'ack-1', alertId: 'sabotage-1',
      expectedRevision: 1,
    })).toEqual({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'ack-1', alertId: 'sabotage-1',
      expectedRevision: 1,
    });
    expectHttpsError(() => requireAcknowledgeWolfHackingAlertRequest({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'ack-2', alertId: 'sabotage-1',
      expectedRevision: 0,
    }), 'invalid-argument');
    expectHttpsError(() => requireAcknowledgeWolfHackingAlertRequest({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'ack-3', alertId: 'sabotage-1',
      expectedRevision: 1, clueInstruction: 'client supplied',
    } as never), 'invalid-argument');
  });

  it('accepts only a facilitator arrest-posse request without client suspicion', () => {
    expect(requireArrestPosseCalculationRequest({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'arrest-1', expectedRevision: 0,
      targetUid: 'u2', defenders: 2,
    })).toEqual({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'arrest-1', expectedRevision: 0,
      targetUid: 'u2', defenders: 2,
    });
    expect(requireArrestPosseCalculationRequest({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'arrest-2', expectedRevision: 4,
      targetUid: 'u2', defenders: 1, adjustment: -1,
    }).adjustment).toBe(-1);
    expect(requireArrestPosseCalculationRequest({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'arrest-3', expectedRevision: 4,
      targetUid: 'u2', defenders: 1, adjustment: 1,
    }).adjustment).toBe(1);
    expectHttpsError(() => requireArrestPosseCalculationRequest({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'arrest-4', expectedRevision: 0,
      targetUid: 'u2', defenders: 1, adjustment: 0,
    }), 'invalid-argument');
    expectHttpsError(() => requireArrestPosseCalculationRequest({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'arrest-5', expectedRevision: 0,
      targetUid: 'u2', defenders: 1, suspicion: 5,
    } as never), 'invalid-argument');
    for (const defenders of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expectHttpsError(() => requireArrestPosseCalculationRequest({
        sessionId: 's1', instanceId: 'gm-1', requestId: 'arrest-6', expectedRevision: 0,
        targetUid: 'u2', defenders,
      }), 'invalid-argument');
    }
  });

  it('accepts only a canonical Wolf supply-sabotage request for a positive expected cycle', () => {
    expect(requireWolfSupplySabotageRequest({
      sessionId: 's1', requestId: 'wolf-1', expectedCycle: 2,
      shuttleId: 'philia', resourceId: 'food',
    })).toEqual({
      sessionId: 's1', requestId: 'wolf-1', expectedCycle: 2,
      shuttleId: 'philia', resourceId: 'food',
    });
    expectHttpsError(() => requireWolfSupplySabotageRequest({
      sessionId: 's1', requestId: 'wolf-1', expectedCycle: 0,
      shuttleId: 'philia', resourceId: 'food',
    }), 'invalid-argument');
    expectHttpsError(() => requireWolfSupplySabotageRequest({
      sessionId: 's1', requestId: 'wolf-1', expectedCycle: 2,
      shuttleId: 'philia', resourceId: 'medicine',
    }), 'invalid-argument');
  });

  it('bounds canonical maintenance collections while preserving exact optional presence semantics', () => {
    expect(requireBoundedIdList(['a'.repeat(128), 'b'], 'consoles', 2))
      .toEqual(['a'.repeat(128), 'b']);
    expect(requireBoundedIdMap({
      'shuttle-bay-zeta': 'starlight',
      'shuttle-bay-omega': 'pallas',
    }, 'refuels', 2)).toEqual({
      'shuttle-bay-zeta': 'starlight',
      'shuttle-bay-omega': 'pallas',
    });
    expect(requireBoundedIdMap({ 'shuttle-bay-zeta': '' }, 'refuels', 2, true))
      .toEqual({ 'shuttle-bay-zeta': '' });
    expectHttpsError(() => requireBoundedIdList(['a', 'b', 'c'], 'consoles', 2), 'invalid-argument');
    expectHttpsError(() => requireBoundedIdList(['a'.repeat(129)], 'consoles', 2), 'invalid-argument');
    expectHttpsError(() => requireBoundedIdMap({ a: 'b', c: 'd', e: 'f' }, 'refuels', 2), 'invalid-argument');
    expectHttpsError(() => requireBoundedIdMap({ a: 'b'.repeat(129) }, 'refuels', 2), 'invalid-argument');

    expect(requirePresenceRequest({ sessionId: 's1' })).toEqual({ sessionId: 's1' });
    expect(requirePresenceRequest({ sessionId: 's1', activeConsoleRoleId: null }))
      .toEqual({ sessionId: 's1', activeConsoleRoleId: null });
    expect(requirePresenceRequest({ sessionId: 's1', activeConsoleRoleId: 'a'.repeat(128) }))
      .toEqual({ sessionId: 's1', activeConsoleRoleId: 'a'.repeat(128) });
    expectHttpsError(() => requirePresenceRequest({ sessionId: 's1', activeConsoleRoleId: 'a'.repeat(129) }), 'invalid-argument');
    expectHttpsError(() => requirePresenceRequest({ sessionId: 's1', activeConsoleRoleId: { role: 'admiral' } }), 'invalid-argument');
  });

  it('requires an explicit replacement reason and CAS cursor', () => {
    expect(requireReplacementEligibilityRequest({
      sessionId: 's1', instanceId: 'bridge', requestId: 'eligible-1',
      targetUid: 'u2', reason: 'dead', expectedRevision: 2, expectedSetupRevision: 4,
    })).toEqual({
      sessionId: 's1', instanceId: 'bridge', requestId: 'eligible-1',
      targetUid: 'u2', reason: 'dead', expectedRevision: 2, expectedSetupRevision: 4,
    });
    expectHttpsError(() => requireReplacementEligibilityRequest({
      sessionId: 's1', instanceId: 'bridge', requestId: 'eligible-2',
      targetUid: 'u2', reason: 'offline', expectedRevision: 0,
    }), 'invalid-argument');
    expectHttpsError(() => requireReplacementAssignmentRequest({
      sessionId: 's1', instanceId: 'bridge', requestId: 'assign-1',
      targetUid: 'u2', replacementRoleId: 'wolf-commander', expectedRevision: -1, expectedSetupRevision: 4,
    }), 'invalid-argument');
  });
  it('requires an authenticated uid', () => {
    expectHttpsError(() => requireUid(undefined), 'unauthenticated');
    expect(requireUid({ uid: 'u1' })).toBe('u1');
  });

  it('requires a stable vessel request identity and validates its CAS cursor', () => {
    expect(requireVesselActionRequest({ requestId: 'move-1', expectedRevision: 3 }))
      .toEqual({ requestId: 'move-1', expectedRevision: 3 });
    expect(requireVesselActionRequest({ requestId: 'move-1' })).toEqual({ requestId: 'move-1' });
    expectHttpsError(() => requireVesselActionRequest({ expectedRevision: 0 }), 'invalid-argument');
    expectHttpsError(() => requireVesselActionRequest({ requestId: 'move-1', expectedRevision: -1 }), 'invalid-argument');
    expectHttpsError(() => requireVesselActionRequest({ requestId: 'move/1' }), 'invalid-argument');
  });

  it('requires both session and seat ids', () => {
    expectHttpsError(
      () => requireSessionSeatRequest({ sessionId: 's1', seatId: '', requestId: 'seat-1', expectedSetupRevision: 0 }),
      'invalid-argument',
    );
    expect(requireSessionSeatRequest({
      sessionId: 's1', seatId: 'seat1', requestId: 'seat-1', expectedSetupRevision: 0,
    })).toEqual({ sessionId: 's1', seatId: 'seat1', requestId: 'seat-1', expectedSetupRevision: 0 });
  });

  it('requires a session id when resuming', () => {
    expectHttpsError(() => requireSessionRequest({ sessionId: '' }), 'invalid-argument');
    expect(requireSessionRequest({ sessionId: 's1' })).toEqual({ sessionId: 's1' });
  });

  it('validates the immutable session-creation configuration and request id', () => {
    expect(requireSessionCreationRequest({
      requestId: 'create-1',
      playerCount: 19,
      chartId: 'B',
      expansion: 'capybara',
      turnLimit: 7,
    })).toEqual({
      requestId: 'create-1',
      configuration: {
        playerCount: 19,
        chartId: 'B',
        expansion: 'capybara',
        turnLimit: 7,
        dioneEnabled: true,
        capybaraEnabled: true,
        universalArbourEnabled: false,
        wolfCultEnabled: false,
      },
    });
    expectHttpsError(() => requireSessionCreationRequest({
      requestId: 'create-1', playerCount: 8, dioneEnabled: true,
    }), 'invalid-argument');
  });

  it('validates casting preferences and role assignment request identities', () => {
    expect(requireCastingPreferenceRequest({
      sessionId: 's1', requestId: 'preference-1', shipId: 'aegis',
    })).toEqual({ sessionId: 's1', requestId: 'preference-1', shipId: 'aegis' });
    expect(requireRoleAssignmentRequest({
      sessionId: 's1', instanceId: 'bridge', requestId: 'assign-1',
      targetUid: 'u2', roleId: 'admiral',
    })).toEqual({
      sessionId: 's1', instanceId: 'bridge', requestId: 'assign-1',
      targetUid: 'u2', roleId: 'admiral',
    });
    expect(requireRoleReleaseRequest({
      sessionId: 's1', instanceId: 'bridge', requestId: 'release-1', targetUid: 'u2',
    })).toEqual({
      sessionId: 's1', instanceId: 'bridge', requestId: 'release-1', targetUid: 'u2',
    });
    expectHttpsError(() => requireCastingPreferenceRequest({
      sessionId: 's1', requestId: 'preference-1', shipId: '',
    }), 'invalid-argument');
  });

  it('keeps crisis identifiers aligned with the durable projection bound', () => {
    expect(requireCrisisTransitionRequest({
      sessionId: 's1', instanceId: 'bridge', requestId: 'crisis-1', expectedRevision: 0,
      crisisId: 'x'.repeat(80), state: 'draft', title: 'Approaching vessel', details: '',
    }).crisisId).toHaveLength(80);
    expectHttpsError(() => requireCrisisTransitionRequest({
      sessionId: 's1', instanceId: 'bridge', requestId: 'crisis-1', expectedRevision: 0,
      crisisId: 'x'.repeat(81), state: 'draft', title: 'Approaching vessel', details: '',
    }), 'invalid-argument');
  });

  it('validates revisioned fighter-wing count corrections', () => {
    expect(requireFighterWingCountRequest({
      sessionId: 's1', instanceId: 'gm1', requestId: 'wing-1',
      wingId: 'fighter-wing-alpha', count: 4, expectedRevision: 0,
    })).toEqual({
      sessionId: 's1', instanceId: 'gm1', requestId: 'wing-1',
      wingId: 'fighter-wing-alpha', count: 4, expectedRevision: 0,
    });
    expectHttpsError(() => requireFighterWingCountRequest({
      sessionId: 's1', instanceId: 'gm1', requestId: 'wing-1',
      wingId: 'fighter-wing-charlie', count: 4, expectedRevision: 0,
    }), 'invalid-argument');
    expectHttpsError(() => requireFighterWingCountRequest({
      sessionId: 's1', instanceId: 'gm1', requestId: 'wing-1',
      wingId: 'fighter-wing-alpha', count: 7, expectedRevision: 0,
    }), 'invalid-argument');
  });

  it('keeps loyalty assignment and Android disclosure identifiers bounded', () => {
    expect(requireLoyaltyAssignmentRequest({
      sessionId: 's1', instanceId: 'bridge', requestId: 'loyalty-1',
      targetUid: 'u2', kind: 'friend', suspicion: 0, partnerUid: 'u3',
    })).toEqual({
      sessionId: 's1', instanceId: 'bridge', requestId: 'loyalty-1',
      targetUid: 'u2', kind: 'friend', suspicion: 0, partnerUid: 'u3',
    });
    expect(requireAndroidDisclosureRequest({
      sessionId: 's1', requestId: 'android-1',
    })).toEqual({ sessionId: 's1', requestId: 'android-1' });
    expectHttpsError(() => requireLoyaltyAssignmentRequest({
      sessionId: 's1', instanceId: 'bridge', requestId: 'loyalty-1', targetUid: 'u2', kind: 'friend', suspicion: 'zero',
    }), 'invalid-argument');
  });

  it('validates facilitator responsibility and retry-safe start commands', () => {
    expect(requireFacilitatorResponsibilityRequest({
      sessionId: 's1', instanceId: 'bridge', requestId: 'responsibility-1',
      expectedSetupRevision: 3, responsibility: 'assistant', mode: 'handoff',
      targetInstanceId: 'tablet',
    })).toEqual({
      sessionId: 's1', instanceId: 'bridge', requestId: 'responsibility-1',
      expectedSetupRevision: 3, responsibility: 'assistant', mode: 'handoff',
      targetInstanceId: 'tablet',
    });
    expect(requireGameStartRequest({
      sessionId: 's1', instanceId: 'bridge', requestId: 'start-1', expectedSetupRevision: 3,
    })).toEqual({
      sessionId: 's1', instanceId: 'bridge', requestId: 'start-1', expectedSetupRevision: 3,
    });
    expectHttpsError(() => requireFacilitatorResponsibilityRequest({
      sessionId: 's1', instanceId: 'bridge', responsibility: 'observer',
    }), 'invalid-argument');
  });

  it('accepts four-digit jump input, including a coordinate that the server must reject as unprinted', () => {
    expect(requireShipJumpRequest({ sessionId: 's1', shipId: 'aegis', destination: '0101' }))
      .toEqual({ sessionId: 's1', shipId: 'aegis', destination: '0101', emergency: false });
    expect(requireShipJumpRequest({
      sessionId: 's1', shipId: 'aegis', instanceId: 'bridge', destination: '5143',
    })).toEqual({ sessionId: 's1', shipId: 'aegis', instanceId: 'bridge', destination: '5143', emergency: false });
    expectHttpsError(
      () => requireShipJumpRequest({ sessionId: 's1', shipId: 'aegis', destination: '513' }),
      'invalid-argument',
    );
  });

  it('accepts destination-free blind jumps but rejects client-selected blind destinations', () => {
    expect(requireShipJumpRequest({ sessionId: 's1', shipId: 'aegis', blind: true }))
      .toEqual({ sessionId: 's1', shipId: 'aegis', blind: true, emergency: false });
    expectHttpsError(() => requireShipJumpRequest({
      sessionId: 's1', shipId: 'aegis', blind: true, destination: '5143',
    }), 'invalid-argument');
    expectHttpsError(() => requireShipJumpRequest({
      sessionId: 's1', shipId: 'aegis', blind: true, emergency: true,
    }), 'invalid-argument');
  });

  it('requires a current airspace window and positive turn for time extension', () => {
    expectHttpsError(() => requireAirspaceWindowExtensionRequest({
      sessionId: 's1', instanceId: 'i1', expectedTurn: 0, window: 'restricted',
    }), 'invalid-argument');
    expectHttpsError(() => requireAirspaceWindowExtensionRequest({
      sessionId: 's1', instanceId: 'i1', expectedTurn: 2, window: 'closed',
    }), 'invalid-argument');
    expect(requireAirspaceWindowExtensionRequest({
      sessionId: 's1', instanceId: 'i1', expectedTurn: 2, window: 'open',
    })).toEqual({
      sessionId: 's1', instanceId: 'i1', expectedTurn: 2, window: 'open',
    });
  });

  it('requires a positive current turn and boolean desired emergency pause state', () => {
    expectHttpsError(() => requireEmergencyTimerPauseRequest({
      sessionId: 's1', instanceId: 'i1', expectedTurn: 0, paused: true,
    }), 'invalid-argument');
    expectHttpsError(() => requireEmergencyTimerPauseRequest({
      sessionId: 's1', instanceId: 'i1', expectedTurn: 2, paused: 'yes',
    }), 'invalid-argument');
    expect(requireEmergencyTimerPauseRequest({
      sessionId: 's1', instanceId: 'i1', expectedTurn: 2, paused: false,
    })).toEqual({
      sessionId: 's1', instanceId: 'i1', expectedTurn: 2, paused: false,
    });
  });

  it('rejects path separators in every Firestore document id', () => {
    const malformedRequests = [
      () => requireSessionRequest({ sessionId: 's1/players' }),
      () => requireSessionSeatRequest({ sessionId: 's1', seatId: 'seat/one' }),
      () => requireElevationRequest({ sessionId: 's1', targetUid: '../target' }),
      () => requireDiceRequest({ sessionId: 's1/events', requestId: 'dice-1', sides: 6, count: 1 }),
    ];

    for (const request of malformedRequests) {
      expectHttpsError(request, 'invalid-argument');
    }
  });

  it('requires both session and target ids for elevation', () => {
    expectHttpsError(
      () => requireElevationRequest({ sessionId: 's1', targetUid: '' }),
      'invalid-argument',
    );
  });

  it('bounds dice sides and count', () => {
    expectHttpsError(
      () => requireDiceRequest({ sessionId: 's1', requestId: 'dice-1', sides: 1, count: 1 }),
      'invalid-argument',
    );
    expectHttpsError(
      () => requireDiceRequest({ sessionId: 's1', requestId: 'dice-1', sides: 6, count: 51 }),
      'invalid-argument',
    );
    expect(requireDiceRequest({ sessionId: 's1', requestId: 'dice-1', sides: 6, count: 2 })).toEqual({
      sessionId: 's1',
      requestId: 'dice-1',
      sides: 6,
      count: 2,
    });
  });

  it('requires a named GM instance with bounded device information', () => {
    expectHttpsError(
      () => requireGmClaimRequest({
        sessionId: 's1', instanceId: 'i1', name: '   ', deviceLabel: 'Chrome',
      }),
      'invalid-argument',
    );
    expect(requireGmClaimRequest({
      sessionId: 's1', instanceId: 'i1', name: ' Bridge laptop ',
      deviceLabel: ' macOS / Chrome ',
    })).toEqual({
      sessionId: 's1', instanceId: 'i1', name: 'Bridge laptop',
      deviceLabel: 'macOS / Chrome',
    });
  });

  it('requires the canonical GM instance lease for every ship-console grant mutation', () => {
    expectHttpsError(() => requireGmShipConsoleWriteGrantRequest({
      sessionId: 's1', instanceId: 'bridge', shipId: 'aegis', enabled: false,
    }), 'invalid-argument');
    expect(requireGmShipConsoleWriteGrantRequest({
      sessionId: 's1', instanceId: 'bridge', shipId: 'aegis', enabled: true,
      claimedAt: '2026-01-01T00:00:00.000Z',
    })).toEqual({
      sessionId: 's1', instanceId: 'bridge', shipId: 'aegis', enabled: true,
      claimedAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('keeps GM access credentials on the login boundary', () => {
    expectHttpsError(() => requireGmAccessLoginRequest({}), 'invalid-argument');
    expect(requireGmAccessLoginRequest({ password: ' bananasplit ' })).toEqual({
      password: 'bananasplit',
    });
  });

  it('accepts an optional current GM instance when logging out', () => {
    expect(requireGmAccessLogoutRequest({})).toEqual({
      sessionId: undefined,
      instanceId: undefined,
    });
    expect(requireGmAccessLogoutRequest({ sessionId: 's1', instanceId: 'i1' })).toEqual({
      sessionId: 's1',
      instanceId: 'i1',
    });
    expectHttpsError(
      () => requireGmAccessLogoutRequest({ sessionId: 's1' }),
      'invalid-argument',
    );
  });

  it('requires caller and target instance ids for a kick', () => {
    expectHttpsError(
      () => requireGmInstanceActionRequest({
        sessionId: 's1', instanceId: 'i1', targetInstanceId: '',
      }),
      'invalid-argument',
    );
    expect(requireGmInstanceActionRequest({
      sessionId: 's1', instanceId: 'i1', targetInstanceId: 'i2', requestId: 'kick-1',
    })).toEqual({ sessionId: 's1', instanceId: 'i1', targetInstanceId: 'i2', requestId: 'kick-1' });
  });

  it('requires a target browser uid for a player kick', () => {
    expectHttpsError(
      () => requirePlayerKickRequest({ sessionId: 's1', instanceId: 'i1', targetUid: '' }),
      'invalid-argument',
    );
    expect(requirePlayerKickRequest({
      sessionId: 's1', instanceId: 'i1', targetUid: 'u2',
    })).toEqual({ sessionId: 's1', instanceId: 'i1', targetUid: 'u2' });
  });

  it('requires a session and named GM instance for a DRADIS trigger', () => {
    expectHttpsError(
      () => requireGmInstanceRequest({ sessionId: 's1', instanceId: '' }),
      'invalid-argument',
    );
    expect(requireGmInstanceRequest({ sessionId: 's1', instanceId: 'i1' }))
      .toEqual({ sessionId: 's1', instanceId: 'i1' });
  });

  it('requires a boolean ship availability setting from a named GM instance', () => {
    expectHttpsError(
      () => requireShipAvailabilityRequest({
        sessionId: 's1', instanceId: 'i1', capybaraEnabled: 'yes',
      }),
      'invalid-argument',
    );
    expect(requireShipAvailabilityRequest({
      sessionId: 's1', instanceId: 'i1', capybaraEnabled: false,
    })).toEqual({ sessionId: 's1', instanceId: 'i1', capybaraEnabled: false });
  });

  it('requires a boolean Dione availability setting from a named GM instance', () => {
    expectHttpsError(
      () => requireDioneAvailabilityRequest({
        sessionId: 's1', instanceId: 'i1', dioneEnabled: 'yes',
      }),
      'invalid-argument',
    );
    expect(requireDioneAvailabilityRequest({
      sessionId: 's1', instanceId: 'i1', dioneEnabled: false,
    })).toEqual({ sessionId: 's1', instanceId: 'i1', dioneEnabled: false });
  });

  it('requires a boolean GM and Setup lock setting from a named GM instance', () => {
    expectHttpsError(
      () => requireGmControlsLockRequest({
        sessionId: 's1', instanceId: 'i1', locked: 'yes',
      }),
      'invalid-argument',
    );
    expect(requireGmControlsLockRequest({
      sessionId: 's1', instanceId: 'i1', locked: true,
    })).toEqual({ sessionId: 's1', instanceId: 'i1', locked: true });
  });

  it('requires a boolean finale state from a named GM instance', () => {
    expectHttpsError(
      () => requireDebriefModeRequest({ sessionId: 's1', instanceId: 'i1', active: 'yes' }),
      'invalid-argument',
    );
    expect(requireDebriefModeRequest({ sessionId: 's1', instanceId: 'i1', active: true }))
      .toEqual({ sessionId: 's1', instanceId: 'i1', active: true });
  });

  it('requires session and ship ids for a confetti activation', () => {
    expectHttpsError(
      () => requireShipConfettiRequest({ sessionId: 's1', shipId: '', roleId: 'admiral' }),
      'invalid-argument',
    );
    expect(requireShipConfettiRequest({ sessionId: 's1', shipId: 'aegis', roleId: 'admiral' }))
      .toEqual({ sessionId: 's1', shipId: 'aegis', roleId: 'admiral' });
  });

  it('requires a named GM instance for a damage draw', () => {
    expectHttpsError(
      () => requireShipDamageRequest({ sessionId: 's1', shipId: 'aegis', instanceId: '' }),
      'invalid-argument',
    );
    expect(requireShipDamageRequest({
      sessionId: 's1', shipId: 'aegis', instanceId: 'bridge',
    })).toEqual({ sessionId: 's1', shipId: 'aegis', instanceId: 'bridge' });
  });

  it('requires a named GM instance and a printed destination for ship movement', () => {
    expectHttpsError(() => requireShipNavigationMoveRequest({
      sessionId: 's1', instanceId: 'i1', shipId: 'aegis', destination: '0101',
    }), 'invalid-argument');
    expect(requireShipNavigationMoveRequest({
      sessionId: 's1', instanceId: 'i1', shipId: 'aegis', destination: '5143',
    })).toEqual({ sessionId: 's1', instanceId: 'i1', shipId: 'aegis', destination: '5143' });
  });

  it('requires a known resource and a one-step counter change', () => {
    expectHttpsError(() => requireShipCounterRequest({
      sessionId: 's1', shipId: 'aegis', resourceId: 'morale', delta: 1,
    }), 'invalid-argument');
    expectHttpsError(() => requireShipCounterRequest({
      sessionId: 's1', shipId: 'aegis', resourceId: 'fuel', delta: 2,
    }), 'invalid-argument');
    expect(requireShipCounterRequest({
      sessionId: 's1', shipId: 'aegis', resourceId: 'fuel', delta: -1,
    })).toEqual({ sessionId: 's1', shipId: 'aegis', resourceId: 'fuel', delta: -1 });
  });

  it('requires a bounded, ordered GM counter batch', () => {
    expectHttpsError(() => requireShipCounterBatchRequest({
      sessionId: 's1', instanceId: 'gm1', shipId: 'aegis', counter: 'resource',
      resourceId: 'fuel', steps: [1, 0],
    }), 'invalid-argument');
    expectHttpsError(() => requireShipCounterBatchRequest({
      sessionId: 's1', instanceId: 'gm1', shipId: 'aegis', counter: 'unrest',
      steps: Array.from({ length: 13 }, () => 1),
    }), 'invalid-argument');
    expect(requireShipCounterBatchRequest({
      sessionId: 's1', instanceId: 'gm1', shipId: 'aegis', counter: 'resource',
      resourceId: 'fuel', steps: [1, -1, 1],
    })).toEqual({
      sessionId: 's1', instanceId: 'gm1', shipId: 'aegis', counter: 'resource',
      resourceId: 'fuel', steps: [1, -1, 1],
    });
  });

  it('requires a bounded destroyed-ship allocation with positive known resources', () => {
    const request = {
      sessionId: 's1', instanceId: 'gm1', requestId: 'scavenge-1',
      sourceShipId: 'aegis', expectedRevision: 3,
      allocations: { dione: { ore: 2, fuel: 1 } },
    };
    expect(requireShipStoreScavengeRequest(request)).toEqual(request);
    expectHttpsError(() => requireShipStoreScavengeRequest({
      ...request, allocations: { dione: { ore: 0 } },
    }), 'invalid-argument');
    expectHttpsError(() => requireShipStoreScavengeRequest({
      ...request, allocations: { dione: { antimatter: 1 } },
    }), 'invalid-argument');
    expectHttpsError(() => requireShipStoreScavengeRequest({
      ...request, expectedRevision: -1,
    }), 'invalid-argument');
  });

  it('requires a named GM instance to dismiss a ship unrest alert', () => {
    expect(requireUnrestDismissalRequest({
      sessionId: 's1', shipId: 'aegis', instanceId: 'gm-1',
    })).toEqual({ sessionId: 's1', shipId: 'aegis', instanceId: 'gm-1' });
  });

  it('only permits one or two wolves from a named GM instance', () => {
    expectHttpsError(() => requireWolfAssignmentRequest({
      sessionId: 's1', instanceId: 'i1', count: 3,
    }), 'invalid-argument');
    expect(requireWolfAssignmentRequest({
      sessionId: 's1', instanceId: 'i1', count: 2,
    })).toEqual({ sessionId: 's1', instanceId: 'i1', count: 2 });
  });

  it('requires one or two distinct, known roles for a manual wolf assignment', () => {
    expectHttpsError(() => requireManualWolfAssignmentRequest({
      sessionId: 's1', instanceId: 'i1', roleIds: ['press-officer', 'press-officer'],
    }), 'invalid-argument');
    expect(requireManualWolfAssignmentRequest({
      sessionId: 's1', instanceId: 'i1', roleIds: ['press-officer'],
    })).toEqual({ sessionId: 's1', instanceId: 'i1', roleIds: ['press-officer'] });
  });

  it('validates complete role configurations, individual availability, and player-count presets', () => {
    expectHttpsError(() => requireRoleConfigurationRequest({
      sessionId: 's1', instanceId: 'i1', activeRoleIds: ['admiral', 'admiral'],
    }), 'invalid-argument');
    expectHttpsError(() => requireRoleConfigurationRequest({
      sessionId: 's1', instanceId: 'i1', activeRoleIds: ['unknown-role'],
    }), 'invalid-argument');
    expect(requireRoleConfigurationRequest({
      sessionId: 's1', instanceId: 'i1', activeRoleIds: ['admiral'],
    })).toEqual({ sessionId: 's1', instanceId: 'i1', activeRoleIds: ['admiral'] });
    expectHttpsError(() => requireActiveRoleSettingRequest({
      sessionId: 's1', instanceId: 'i1', roleId: 'unknown', enabled: true,
    }), 'invalid-argument');
    expect(requireActiveRoleSettingRequest({
      sessionId: 's1', instanceId: 'i1', roleId: 'press-officer', enabled: false,
    })).toEqual({ sessionId: 's1', instanceId: 'i1', roleId: 'press-officer', enabled: false });
    expectHttpsError(() => requireRolePresetRequest({
      sessionId: 's1', instanceId: 'i1', playerCount: 22,
    }), 'invalid-argument');
    for (const playerCount of [7, 21, 19.5, '19', null]) {
      expectHttpsError(() => requireRolePresetRequest({
        sessionId: 's1', instanceId: 'i1', playerCount,
      }), 'invalid-argument');
    }
    expect(requireRolePresetRequest({
      sessionId: 's1', instanceId: 'i1', playerCount: 19,
    })).toEqual({ sessionId: 's1', instanceId: 'i1', playerCount: 19 });
    expect(requireRolePresetRequest({
      sessionId: 's1', instanceId: 'i1', playerCount: 14,
    })).toEqual({ sessionId: 's1', instanceId: 'i1', playerCount: 14 });
  });

  it('requires a bounded press dispatch and a non-negative revision', () => {
    expect(requirePressDispatchRequest({
      sessionId: 's1', text: '  Convoy arrival confirmed  ', expectedRevision: 3,
    })).toEqual({ sessionId: 's1', text: 'Convoy arrival confirmed', expectedRevision: 3 });
    expectHttpsError(() => requirePressDispatchRequest({
      sessionId: 's1', text: '', expectedRevision: 0,
    }), 'invalid-argument');
    expectHttpsError(() => requirePressDispatchRequest({
      sessionId: 's1', text: 'x'.repeat(241), expectedRevision: 0,
    }), 'invalid-argument');
    expectHttpsError(() => requirePressDispatchRequest({
      sessionId: 's1', text: 'News', expectedRevision: -1,
    }), 'invalid-argument');
  });

  it('requires dispatch identity and revision for a dismissal', () => {
    expect(requirePressDispatchDismissalRequest({
      sessionId: 's1', dispatchId: 'dispatch-1', expectedRevision: 3,
    })).toEqual({ sessionId: 's1', dispatchId: 'dispatch-1', expectedRevision: 3 });
    expectHttpsError(() => requirePressDispatchDismissalRequest({
      sessionId: 's1', dispatchId: '', expectedRevision: 3,
    }), 'invalid-argument');
    expectHttpsError(() => requirePressDispatchDismissalRequest({
      sessionId: 's1', dispatchId: 'dispatch-1', expectedRevision: -1,
    }), 'invalid-argument');
  });

  it('requires a Press availability request with a non-negative revision', () => {
    expect(requirePressAvailabilityRequest({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'press-1',
      pressEnabled: false, expectedRevision: 4,
    })).toEqual({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'press-1',
      pressEnabled: false, expectedRevision: 4,
    });
    expectHttpsError(() => requirePressAvailabilityRequest({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'press-1',
      pressEnabled: true,
    }), 'invalid-argument');
    expectHttpsError(() => requirePressAvailabilityRequest({
      sessionId: 's1', instanceId: 'gm-1', requestId: 'press-1',
      pressEnabled: true, expectedRevision: -1,
    }), 'invalid-argument');
  });

});


it('binds automatic GM recovery to the original canonical lease', () => {
  const base = { sessionId: 's1', instanceId: 'i1', name: 'Bridge', deviceLabel: 'Browser' };
  const expectedClaimedAt = '2026-01-01T00:00:00.000Z';
  expect(requireGmClaimRequest({ ...base, resume: true, expectedClaimedAt })).toEqual({
    ...base, resume: true, expectedClaimedAt,
  });
  for (const extra of [{ resume: true }, { expectedClaimedAt }, { resume: false, expectedClaimedAt },
    { resume: 'true', expectedClaimedAt }, { resume: true, expectedClaimedAt: 'invalid' }]) {
    expectHttpsError(() => requireGmClaimRequest({ ...base, ...extra }), 'invalid-argument');
  }
});

describe('requireGmAccessLogoutRequest names a session with no instance (#672 F4)', () => {
  it('reads an explicit null instance with a session as a release of every instance the caller holds there', () => {
    expect(requireGmAccessLogoutRequest({ sessionId: 's1', instanceId: null })).toEqual({
      sessionId: 's1',
      instanceId: undefined,
      releaseEveryOwnedInstance: true,
    });
  });

  it('still refuses an instance with no session and a session with the instance left out', () => {
    expectHttpsError(() => requireGmAccessLogoutRequest({ sessionId: null, instanceId: 'i1' }), 'invalid-argument');
    expectHttpsError(() => requireGmAccessLogoutRequest({ sessionId: 's1' }), 'invalid-argument');
    expectHttpsError(() => requireGmAccessLogoutRequest({ sessionId: 'bad id', instanceId: null }), 'invalid-argument');
  });
});
