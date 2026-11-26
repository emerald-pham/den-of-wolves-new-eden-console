import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SESSION_CONFIGURATION,
  canonicalSessionSetup,
  defaultSuspicionForLoyalty,
  loyaltyAssignmentDecision,
  normalizeSessionConfiguration,
  readinessForSetup,
  activeVesselIdsForRoles,
  roleAssignmentDecision,
  projectPrivateSetup,
  wolfCountForPlayerCount,
  normalizePersistedSessionConfiguration,
  printedRosterForPlayerCount,
  stableSeatsForRoles,
  ROLE_SEAT_METADATA,
  composeDefaultLoyaltyAssignments,
  optionalLoyaltyAssignmentDecision,
  validateExplicitLoyaltySetup,
  validateVesselModeRoster,
  vesselModeForConfiguration,
} from './gameSetup';
import { recommendedRoleIds, ROLE_IDS } from './roleConfiguration';
import { recommendedRoleIds as clientRecommendedRoleIds } from '../../src/data/rolePresets';

describe('authoritative setup configuration', () => {
  it('normalizes the legacy session shape to a printed base-game configuration', () => {
    expect(normalizeSessionConfiguration({})).toEqual(DEFAULT_SESSION_CONFIGURATION);
    expect(normalizeSessionConfiguration({
      playerCount: 19,
      chartId: 'B',
      expansion: 'capybara',
      turnLimit: 7,
    })).toEqual({
      playerCount: 19,
      chartId: 'B',
      expansion: 'capybara',
      turnLimit: 7,
      dioneEnabled: true,
      capybaraEnabled: true,
      universalArbourEnabled: false,
      wolfCultEnabled: false,
    });
  });

  it.each([
    ['playerCount', { playerCount: 7 }],
    ['playerCount', { playerCount: 21 }],
    ['playerCount', { playerCount: 19.5 }],
    ['playerCount', { playerCount: '19' }],
    ['chartId', { chartId: 'D' }],
    ['expansion', { expansion: 'mixed' }],
    ['turnLimit', { turnLimit: 9 }],
    ['dione', { playerCount: 8, dioneEnabled: true }],
  ])('rejects an unsupported %s option before writes', (_name, input) => {
    expect(() => normalizeSessionConfiguration(input)).toThrow();
  });

  it('rejects a base 19/20 request and lower-count Capybara substitution before any write', () => {
    expect(() => normalizeSessionConfiguration({
      playerCount: 19,
      expansion: 'base',
      capybaraEnabled: false,
    })).toThrow(/Capybara expansion/i);
    expect(() => normalizeSessionConfiguration({
      playerCount: 20,
      expansion: 'base',
      capybaraEnabled: false,
    })).toThrow(/Capybara expansion/i);
    expect(() => normalizeSessionConfiguration({
      playerCount: 18,
      expansion: 'capybara',
    })).toThrow(/19 or 20/i);
  });

  it.each([
    [{ expansion: 'base' as const, capybaraEnabled: true }, 'base-capybara'],
    [{ expansion: 'capybara' as const, capybaraEnabled: true }, 'expansion-capybara'],
    [{ expansion: 'none' as const, capybaraEnabled: false }, 'none'],
    [{ expansion: 'base' as const, capybaraEnabled: false }, 'none'],
  ] as const)('resolves the %s tuple to one effective vessel mode', (configuration, mode) => {
    expect(vesselModeForConfiguration(configuration)).toBe(mode);
  });

  it('rejects expansion roles in a base or neither roster and requires the complete expansion pair', () => {
    expect(() => validateVesselModeRoster({ expansion: 'base' }, ['admiral', 'capybara-captain']))
      .toThrow(/outside expansion/i);
    expect(() => validateVesselModeRoster({ expansion: 'none' }, ['admiral', 'capybara-recycler']))
      .toThrow(/outside expansion/i);
    expect(() => validateVesselModeRoster({ expansion: 'capybara' }, ['admiral', 'capybara-captain']))
      .toThrow(/complete Capybara role pair/i);
    expect(() => validateVesselModeRoster({ expansion: 'capybara' }, [
      'admiral', 'capybara-captain', 'capybara-recycler', 'capybara-captain',
    ])).toThrow(/complete Capybara role pair/i);
  });

  it('hydrates a legacy lower-count Capybara marker as a valid base tuple', () => {
    expect(normalizePersistedSessionConfiguration({
      playerCount: 14,
      chartId: 'A',
      expansion: 'capybara',
      turnLimit: 8,
      capybaraEnabled: true,
    })).toEqual({
      playerCount: 14,
      chartId: 'A',
      expansion: 'base',
      turnLimit: 8,
      dioneEnabled: true,
      capybaraEnabled: true,
      universalArbourEnabled: false,
      wolfCultEnabled: false,
    });
  });

  it('uses the canonical CIC role and vessel labels for stable seats', () => {
    expect(stableSeatsForRoles([
      'admiral', 'refinery-124-pdf-colonel',
      'joint-engineering-quellon-refinery', 'capybara-recycler',
    ])).toEqual([
      expect.objectContaining({
        id: 'admiral', label: 'AEGIS // Admiral', factionId: 'aegis',
      }),
      expect.objectContaining({
        id: 'refinery-124-pdf-colonel', label: 'Refinery 124 // P.D.F. Colonel', factionId: 'refinery-124',
      }),
      expect.objectContaining({
        id: 'joint-engineering-quellon-refinery',
        label: 'Joint Engineering Union // Quellon / Refinery Engineer',
        factionId: 'joint-engineering-union',
      }),
      expect.objectContaining({
        id: 'capybara-recycler', label: 'Capybara // Capybara Recycler', factionId: 'capybara',
      }),
    ]);
  });

  it('has canonical metadata for every counted role, including long and joint labels', () => {
    const countedRoleIds = ROLE_IDS.filter((roleId) => roleId !== 'press-officer');
    expect(Object.keys(ROLE_SEAT_METADATA).sort()).toEqual([...countedRoleIds].sort());
    for (const roleId of countedRoleIds) {
      const [seat] = stableSeatsForRoles([roleId]);
      expect(seat).toMatchObject({ roleId, factionId: expect.any(String), label: expect.stringContaining(' // ') });
      expect(seat?.factionId).not.toBeNull();
    }
  });

  it('maps the printed player-count range to one or two hidden wolves', () => {
    expect(wolfCountForPlayerCount(8)).toBe(1);
    expect(wolfCountForPlayerCount(13)).toBe(1);
    expect(wolfCountForPlayerCount(14)).toBe(2);
    expect(wolfCountForPlayerCount(18)).toBe(2);
    expect(wolfCountForPlayerCount(19)).toBe(2);
    expect(wolfCountForPlayerCount(20)).toBe(2);
  });

  it('keeps the client catalog and normalized server setup on one ordered roster matrix', () => {
    for (const playerCount of [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]) {
      const clientRoster = [...clientRecommendedRoleIds(playerCount)];
      const serverRoster = [...canonicalSessionSetup(
        normalizeSessionConfiguration({ playerCount }),
      ).activeRoleIds];

      expect(serverRoster, `player count ${playerCount}`).toEqual(clientRoster);
      expect(serverRoster).toEqual([...printedRosterForPlayerCount(playerCount)]);
      expect(serverRoster).toHaveLength(playerCount);
      expect(serverRoster).not.toEqual(expect.arrayContaining(['press-officer', 'gm']));
      expect(serverRoster.filter((roleId) => roleId.startsWith('capybara-'))).toEqual(
        playerCount >= 19 ? ['capybara-captain', 'capybara-recycler'] : [],
      );
    }
  });
});

describe('casting and private setup policy', () => {
  it('keeps role assignment exclusive while allowing only configured Union pairings', () => {
    const assignments = [{ uid: 'u1', roleId: 'admiral' }];
    expect(roleAssignmentDecision(assignments, 'u1', 'scientist', ['admiral', 'scientist']))
      .toMatchObject({ allowed: false, reason: 'player-already-assigned' });
    expect(roleAssignmentDecision(assignments, 'u2', 'admiral', ['admiral', 'scientist']))
      .toMatchObject({ allowed: false, reason: 'role-already-assigned' });
    expect(roleAssignmentDecision([], 'u1', 'joint-engineering-quellon-refinery', [
      'admiral', 'joint-engineering-quellon-refinery', 'icebreaker-miner',
    ])).toMatchObject({ allowed: false, reason: 'incomplete-union-roster' });
  });

  it('uses the printed starting suspicion values', () => {
    expect(defaultSuspicionForLoyalty('fleet-loyalist')).toEqual([0, 5, 10]);
    expect(defaultSuspicionForLoyalty('wolf-agent')).toEqual([0]);
    expect(defaultSuspicionForLoyalty('intelligence-agent')).toEqual([6]);
    expect(defaultSuspicionForLoyalty('universal-arbour')).toEqual([10]);
    expect(defaultSuspicionForLoyalty('wolf-cult')).toEqual([15]);
    expect(defaultSuspicionForLoyalty('android')).toEqual([]);
  });

  it('keeps optional Arbour configurations explicit and mutually exclusive', () => {
    expect(normalizeSessionConfiguration({ playerCount: 14 })).toMatchObject({
      universalArbourEnabled: false,
      wolfCultEnabled: false,
    });
    expect(normalizeSessionConfiguration({ playerCount: 14, universalArbourEnabled: true }))
      .toMatchObject({ universalArbourEnabled: true, wolfCultEnabled: false });
    expect(() => normalizeSessionConfiguration({ playerCount: 14, universalArbourEnabled: true, wolfCultEnabled: true }))
      .toThrow(/alternative/i);
    expect(() => normalizeSessionConfiguration({ playerCount: 13, wolfCultEnabled: true }))
      .toThrow(/two-Wolf/i);
  });

  it('gates optional cards to the locked configuration', () => {
    expect(optionalLoyaltyAssignmentDecision('universal-arbour', {
      playerCount: 14, universalArbourEnabled: false, wolfCultEnabled: false,
    })).toEqual({ allowed: false, reason: 'optional-disabled' });
    expect(optionalLoyaltyAssignmentDecision('universal-arbour', {
      playerCount: 14, universalArbourEnabled: true, wolfCultEnabled: false,
    })).toEqual({ allowed: true });
    expect(optionalLoyaltyAssignmentDecision('wolf-cult', {
      playerCount: 13, universalArbourEnabled: false, wolfCultEnabled: true,
    })).toEqual({ allowed: false, reason: 'wolf-cult-requires-two-wolves' });
  });

  it('accepts only the printed suspicion value for each private loyalty kind', () => {
    expect(loyaltyAssignmentDecision('wolf-agent', 0)).toEqual({ allowed: true, suspicion: 0 });
    expect(loyaltyAssignmentDecision('intelligence-agent', 6)).toEqual({ allowed: true, suspicion: 6 });
    expect(loyaltyAssignmentDecision('android', null)).toEqual({ allowed: true, suspicion: null });
    expect(loyaltyAssignmentDecision('fleet-loyalist', 4)).toMatchObject({
      allowed: false, reason: 'invalid-suspicion',
    });
  });

  it('derives automatic Wolves and Fleet Loyalist suspicion cards without optional policies', () => {
    const holders = [
      { uid: 'u1', roleId: 'admiral' },
      { uid: 'u2', roleId: 'wing-commander' },
      { uid: 'u3', roleId: 'icebreaker-miner' },
      { uid: 'press', roleId: 'press-officer' },
    ];
    const assignments = composeDefaultLoyaltyAssignments(holders, ['wing-commander'], () => 0);
    expect(assignments).toMatchObject({
      u1: { kind: 'fleet-loyalist' },
      u2: { kind: 'wolf-agent', suspicion: 0 },
      u3: { kind: 'fleet-loyalist' },
      press: { kind: 'fleet-loyalist' },
    });
    expect(Object.values(assignments).filter((entry) => entry.suspicion === 5)).toHaveLength(2);
    expect(Object.values(assignments).filter((entry) => entry.suspicion === 10)).toHaveLength(1);
  });

  it('preserves only a complete explicit loyalty setup and rejects partial or stale records', () => {
    const holders = [
      { uid: 'u1', roleId: 'admiral' },
      { uid: 'u2', roleId: 'wing-commander' },
    ];
    const complete = validateExplicitLoyaltySetup(holders, [
      { ...holders[0]!, kind: 'wolf-agent', suspicion: 0 },
      { ...holders[1]!, kind: 'fleet-loyalist', suspicion: 5 },
    ]);
    expect(complete).toMatchObject({ valid: true });
    expect(validateExplicitLoyaltySetup(holders, [
      { ...holders[0]!, kind: 'wolf-agent', suspicion: 0 },
    ])).toEqual({ valid: false, reason: 'partial' });
    expect(validateExplicitLoyaltySetup(holders, [
      { ...holders[0]!, kind: 'wolf-agent', suspicion: 0 },
      { uid: 'stale', roleId: 'wing-commander', kind: 'fleet-loyalist', suspicion: 5 },
    ])).toEqual({ valid: false, reason: 'stale' });
  });

  it('rejects optional Intelligence Agent setups without exactly one card and a Wolf', () => {
    const holders = [
      { uid: 'u1', roleId: 'admiral' },
      { uid: 'u2', roleId: 'wing-commander' },
      { uid: 'u3', roleId: 'icebreaker-miner' },
    ];
    expect(validateExplicitLoyaltySetup(holders, [
      { ...holders[0]!, kind: 'intelligence-agent', suspicion: 6 },
      { ...holders[1]!, kind: 'fleet-loyalist', suspicion: 0 },
      { ...holders[2]!, kind: 'fleet-loyalist', suspicion: 5 },
    ])).toEqual({ valid: false, reason: 'conflicting' });
    expect(validateExplicitLoyaltySetup(holders, [
      { ...holders[0]!, kind: 'wolf-agent', suspicion: 0 },
      { ...holders[1]!, kind: 'intelligence-agent', suspicion: 6 },
      { ...holders[2]!, kind: 'intelligence-agent', suspicion: 6 },
    ])).toEqual({ valid: false, reason: 'conflicting' });
  });

  it('requires Universal Arbour or Wolf Cult assignments to match the enabled mode', () => {
    const holders = [
      { uid: 'u1', roleId: 'admiral' },
      { uid: 'u2', roleId: 'wing-commander' },
      { uid: 'u3', roleId: 'icebreaker-miner' },
    ];
    const universal = validateExplicitLoyaltySetup(holders, [
      { ...holders[0]!, kind: 'wolf-agent', suspicion: 0 },
      { ...holders[1]!, kind: 'universal-arbour', suspicion: 10 },
      { ...holders[2]!, kind: 'fleet-loyalist', suspicion: 0 },
    ], { playerCount: 13, universalArbourEnabled: true, wolfCultEnabled: false });
    expect(universal).toMatchObject({ valid: true });
    expect(validateExplicitLoyaltySetup(holders, [
      { ...holders[0]!, kind: 'wolf-agent', suspicion: 0 },
      { ...holders[1]!, kind: 'universal-arbour', suspicion: 10 },
      { ...holders[2]!, kind: 'fleet-loyalist', suspicion: 0 },
    ], { playerCount: 13, universalArbourEnabled: false, wolfCultEnabled: false }))
      .toEqual({ valid: false, reason: 'optional-disabled' });
  });

  it('requires Wolf Cult to replace exactly the second Wolf Agent', () => {
    const holders = [
      { uid: 'u1', roleId: 'admiral' },
      { uid: 'u2', roleId: 'wing-commander' },
      { uid: 'u3', roleId: 'icebreaker-miner' },
    ];
    const configuration = { playerCount: 14, universalArbourEnabled: false, wolfCultEnabled: true } as const;
    expect(validateExplicitLoyaltySetup(holders, [
      { ...holders[0]!, kind: 'wolf-agent', suspicion: 0 },
      { ...holders[1]!, kind: 'wolf-cult', suspicion: 15 },
      { ...holders[2]!, kind: 'fleet-loyalist', suspicion: 0 },
    ], configuration)).toMatchObject({ valid: true });
    expect(validateExplicitLoyaltySetup(holders, [
      { ...holders[0]!, kind: 'wolf-agent', suspicion: 0 },
      { ...holders[1]!, kind: 'wolf-agent', suspicion: 0 },
      { ...holders[2]!, kind: 'wolf-cult', suspicion: 15 },
    ], configuration)).toEqual({ valid: false, reason: 'optional-conflicting' });
  });

  it('projects only a player\'s own brief and loyalty while facilitators receive the census', () => {
    const setup = {
      briefs: { u1: { roleId: 'admiral', text: 'private brief' }, u2: { roleId: 'miner', text: 'other brief' } },
      loyalties: {
        u1: { kind: 'android', suspicion: null },
        u2: { kind: 'wolf-agent', suspicion: 0 },
      },
      friendPairs: { u1: 'u2' },
      censusNotes: { u2: 'facilitator note' },
    } as const;

    expect(projectPrivateSetup(setup, 'u1', false)).toEqual({
      brief: { roleId: 'admiral', text: 'private brief' },
      loyalty: { kind: 'android', suspicion: null },
      friend: undefined,
    });
    expect(projectPrivateSetup(setup, 'u1', true)).toMatchObject({
      census: {
        u2: { kind: 'wolf-agent', suspicion: 0, note: 'facilitator note' },
      },
    });
    expect(JSON.stringify(projectPrivateSetup(setup, 'u1', false))).not.toContain('wolf-agent');
    expect(JSON.stringify(projectPrivateSetup(setup, 'u1', false))).not.toContain('facilitator note');
  });
});

describe('start readiness', () => {
  it.each([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20])(
    'accepts one unique legal assignment for every printed %s-player roster',
    (playerCount) => {
      const activeRoleIds = [...recommendedRoleIds(playerCount)];
      const connectedPlayers = activeRoleIds.map((_roleId, index) => `u${index + 1}`);
      const assignments = activeRoleIds.map((roleId, index) => ({
        uid: connectedPlayers[index]!,
        roleId,
      }));
      const expectedVessels = playerCount < 12
        ? ['aegis', 'icebreaker', 'shepherd', 'quellon', 'refinery-124']
        : [
          'aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124',
          ...(playerCount >= 19 ? ['capybara'] : []),
        ];

      expect(activeRoleIds).toHaveLength(playerCount);
      expect(new Set(activeRoleIds).size).toBe(playerCount);
      expect(activeRoleIds).not.toContain('press-officer');
      if (playerCount < 19) {
        expect(activeRoleIds).not.toContain('capybara-captain');
        expect(activeRoleIds).not.toContain('capybara-recycler');
      } else {
        expect(activeRoleIds.slice(-2)).toEqual(['capybara-captain', 'capybara-recycler']);
      }
      expect(activeRoleIds.some((roleId) => roleId.startsWith('dione-'))).toBe(playerCount >= 12);
      expect(activeRoleIds.includes('joint-engineering-quellon-refinery'))
        .toBe([8, 9, 14, 15].includes(playerCount));
      expect(activeRoleIds.includes('joint-engineering-shepherd-icebreaker'))
        .toBe([8, 14, 15].includes(playerCount));
      expect(activeVesselIdsForRoles(activeRoleIds)).toEqual(expectedVessels);
      expect(wolfCountForPlayerCount(playerCount)).toBe(playerCount <= 13 ? 1 : 2);
      expect(readinessForSetup({
        phase: 'casting',
        playerCount,
        connectedPlayers,
        assignments,
        loyaltyUids: connectedPlayers,
        facilitatorResponsibilities: { main: true, assistant: true },
        activeRoleIds,
        activeVesselIds: expectedVessels,
      })).toEqual({ ready: true, reasons: [] });
    },
  );

  it('derives active vessels without treating a Union role as a new vessel', () => {
    expect(activeVesselIdsForRoles([
      'admiral', 'joint-engineering-quellon-refinery', 'press-officer',
    ])).toEqual(['aegis', 'quellon', 'refinery-124']);
  });
  it('names every missing setup responsibility without leaking private reasons', () => {
    expect(readinessForSetup({
      phase: 'lobby',
      playerCount: 8,
      connectedPlayers: ['u1'],
      assignments: [],
      loyaltyUids: [],
      facilitatorResponsibilities: { main: false, assistant: false },
      activeRoleIds: ['admiral'],
      activeVesselIds: ['aegis'],
    })).toEqual({
      ready: false,
      reasons: [
        'wrong-phase', 'players', 'roles', 'loyalties',
        'main-facilitator', 'assistant-facilitator', 'vessels',
      ],
    });
  });

  it('accepts a complete public readiness shape without returning hidden assignments', () => {
    const connectedPlayers = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8'];
    const assignments = [
      { uid: 'u1', roleId: 'admiral' },
      { uid: 'u2', roleId: 'wing-commander' },
      { uid: 'u3', roleId: 'icebreaker-miner' },
      { uid: 'u4', roleId: 'shepherd-scientist' },
      { uid: 'u5', roleId: 'quellon-explorer' },
      { uid: 'u6', roleId: 'refinery-124-pdf-colonel' },
      { uid: 'u7', roleId: 'joint-engineering-quellon-refinery' },
      { uid: 'u8', roleId: 'joint-engineering-shepherd-icebreaker' },
    ];
    expect(readinessForSetup({
      phase: 'casting',
      playerCount: 8,
      connectedPlayers,
      assignments,
      loyaltyUids: connectedPlayers,
      facilitatorResponsibilities: { main: true, assistant: true },
      activeRoleIds: assignments.map(({ roleId }) => roleId),
      activeVesselIds: ['aegis', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
    })).toEqual({ ready: true, reasons: [] });
  });

  it('rejects a convenience role that is not part of the configured printed roster', () => {
    const activeRoleIds = [...recommendedRoleIds(8).slice(0, -1), 'press-officer'];
    const connectedPlayers = activeRoleIds.map((_roleId, index) => `u${index + 1}`);
    const assignments = activeRoleIds.map((roleId, index) => ({
      uid: connectedPlayers[index]!,
      roleId,
    }));

    expect(readinessForSetup({
      phase: 'casting',
      playerCount: 8,
      connectedPlayers,
      assignments,
      loyaltyUids: connectedPlayers,
      facilitatorResponsibilities: { main: true, assistant: true },
      activeRoleIds,
      activeVesselIds: activeVesselIdsForRoles(activeRoleIds),
    })).toEqual({ ready: false, reasons: ['roles'] });
  });

  it('keeps an enabled Press holder and multiple GM instances outside core readiness and vessel math', () => {
    const coreRoleIds = [...recommendedRoleIds(20)];
    const corePlayers = coreRoleIds.map((_roleId, index) => `u${index + 1}`);
    const pressUid = 'press-21';
    const assignments = coreRoleIds.map((roleId, index) => ({
      uid: corePlayers[index]!,
      roleId,
    }));
    const readinessInput = {
      phase: 'casting',
      playerCount: 20,
      connectedPlayers: [...corePlayers, pressUid],
      assignments,
      loyaltyUids: [...corePlayers, pressUid],
      facilitatorResponsibilities: { main: true, assistant: true },
      gmInstances: [
        { id: 'gm-main', uid: 'gm-main', connected: true, responsibilities: ['main'] },
        { id: 'gm-assistant', uid: 'gm-assistant', connected: true, responsibilities: ['assistant'] },
      ],
      activeRoleIds: coreRoleIds,
      activeVesselIds: activeVesselIdsForRoles(coreRoleIds),
      pressPlayerUids: [pressUid],
    } as Parameters<typeof readinessForSetup>[0];

    expect(readinessForSetup(readinessInput)).toEqual({ ready: true, reasons: [] });
    expect(activeVesselIdsForRoles(coreRoleIds)).not.toContain('snn-press-shuttle');
  });

  it('excludes connected GM-only observers from core and Press readiness counts', () => {
    const coreRoleIds = [...recommendedRoleIds(20)];
    const corePlayers = coreRoleIds.map((_roleId, index) => `u${index + 1}`);
    const pressUid = 'press-21';
    const gmOnlyUids = ['gm-observer-1', 'gm-observer-2'];
    const input = {
      phase: 'casting',
      playerCount: 20,
      connectedPlayers: [...corePlayers, pressUid, ...gmOnlyUids],
      assignments: coreRoleIds.map((roleId, index) => ({ uid: corePlayers[index]!, roleId })),
      loyaltyUids: [...corePlayers, pressUid],
      facilitatorResponsibilities: { main: true, assistant: true },
      activeRoleIds: coreRoleIds,
      activeVesselIds: activeVesselIdsForRoles(coreRoleIds),
      pressPlayerUids: [pressUid],
      facilitatorPlayerUids: gmOnlyUids,
    } as Parameters<typeof readinessForSetup>[0] & { facilitatorPlayerUids: string[] };

    expect(readinessForSetup(input)).toEqual({ ready: true, reasons: [] });
  });

  it('ignores orphaned Press loyalty after the station is unclaimed', () => {
    const coreRoleIds = [...recommendedRoleIds(8)];
    const corePlayers = coreRoleIds.map((_roleId, index) => `u${index + 1}`);

    expect(readinessForSetup({
      phase: 'casting',
      playerCount: 8,
      connectedPlayers: corePlayers,
      assignments: coreRoleIds.map((roleId, index) => ({ uid: corePlayers[index]!, roleId })),
      loyaltyUids: [...corePlayers, 'former-press'],
      facilitatorResponsibilities: { main: true, assistant: true },
      activeRoleIds: coreRoleIds,
      activeVesselIds: activeVesselIdsForRoles(coreRoleIds),
      pressPlayerUids: [],
    })).toEqual({ ready: true, reasons: [] });
  });

  it('requires a claimed Press holder to carry private loyalty without changing core readiness', () => {
    const coreRoleIds = [...recommendedRoleIds(20)];
    const corePlayers = coreRoleIds.map((_roleId, index) => `u${index + 1}`);
    const pressUid = 'press-21';
    const assignments = coreRoleIds.map((_roleId, index) => ({
      uid: corePlayers[index]!,
      roleId: coreRoleIds[index]!,
    }));
    const input = {
      phase: 'casting',
      playerCount: 20,
      connectedPlayers: [...corePlayers, pressUid],
      assignments,
      loyaltyUids: corePlayers,
      facilitatorResponsibilities: { main: true, assistant: true },
      activeRoleIds: coreRoleIds,
      activeVesselIds: activeVesselIdsForRoles(coreRoleIds),
      pressPlayerUids: [pressUid],
    };

    expect(readinessForSetup(input)).toEqual({ ready: false, reasons: ['loyalties'] });
    expect(readinessForSetup({
      ...input,
      loyaltyUids: [...corePlayers, pressUid],
    })).toEqual({ ready: true, reasons: [] });
  });

  it.each([
    ['missing core assignment', (assignments: Array<{ uid: string; roleId: string }>) => assignments.slice(0, -1)],
    ['duplicate core role', (assignments: Array<{ uid: string; roleId: string }>) => assignments.map((assignment, index) =>
      index === assignments.length - 1 ? { ...assignment, roleId: assignments[0]!.roleId } : assignment)],
    ['extra core assignment attached to the Press holder', (assignments: Array<{ uid: string; roleId: string }>) => [
      ...assignments,
      { uid: 'press-21', roleId: assignments[0]!.roleId },
    ]],
  ])('keeps %s core-roster errors visible beside an optional Press claim', (_label, mutate) => {
    const coreRoleIds = [...recommendedRoleIds(20)];
    const corePlayers = coreRoleIds.map((_roleId, index) => `u${index + 1}`);
    const baseAssignments = coreRoleIds.map((_roleId, index) => ({
      uid: corePlayers[index]!,
      roleId: coreRoleIds[index]!,
    }));
    const result = readinessForSetup({
      phase: 'casting',
      playerCount: 20,
      connectedPlayers: [...corePlayers, 'press-21'],
      assignments: mutate(baseAssignments),
      loyaltyUids: [...corePlayers, 'press-21'],
      facilitatorResponsibilities: { main: true, assistant: true },
      activeRoleIds: coreRoleIds,
      activeVesselIds: activeVesselIdsForRoles(coreRoleIds),
      pressPlayerUids: ['press-21'],
    });

    expect(result).toEqual({ ready: false, reasons: ['roles'] });
  });

  it('requires provisioned claimed seats, reciprocal player pointers, and one live dual-lane GM', () => {
    const activeRoleIds = [...recommendedRoleIds(8)];
    const corePlayers = activeRoleIds.map((_roleId, index) => `u${index + 1}`);
    const assignments = activeRoleIds.map((roleId, index) => ({
      uid: corePlayers[index]!,
      roleId,
    }));
    const seatDocuments = stableSeatsForRoles(activeRoleIds).map((seat, index) => ({
      ...seat,
      status: 'claimed' as const,
      holderUid: corePlayers[index]!,
      claimedAt: '2026-09-08T01:00:00.000Z',
    }));
    const result = readinessForSetup({
      phase: 'casting',
      playerCount: 8,
      connectedPlayers: corePlayers,
      assignments,
      loyaltyUids: [],
      facilitatorResponsibilities: { main: false, assistant: false },
      activeRoleIds,
      activeVesselIds: activeVesselIdsForRoles(activeRoleIds),
      seatDocuments,
      playerSeatPointers: corePlayers.map((uid, index) => ({ uid, seatId: activeRoleIds[index]! })),
      gmInstances: [{ id: 'bridge', uid: 'gm-1', connected: true, responsibilities: [] }],
      facilitatorPlayerUids: ['gm-1'],
    } as Parameters<typeof readinessForSetup>[0]);

    expect(result).toEqual({ ready: true, reasons: [] });
  });

  it('accepts a reduced roster while previously configured seats remain safely locked', () => {
    const activeRoleIds = [...recommendedRoleIds(8)];
    const activeRoleSet = new Set(activeRoleIds);
    const seatDocuments = [
      ...stableSeatsForRoles(activeRoleIds),
      ...stableSeatsForRoles(recommendedRoleIds(18))
        .filter((seat) => !activeRoleSet.has(seat.roleId))
        .map((seat) => ({ ...seat, status: 'locked' as const, holderUid: null, claimedAt: null })),
    ];

    expect(readinessForSetup({
      phase: 'casting',
      playerCount: 8,
      connectedPlayers: ['player-without-seat'],
      assignments: [],
      loyaltyUids: [],
      facilitatorResponsibilities: { main: false, assistant: false },
      activeRoleIds,
      activeVesselIds: activeVesselIdsForRoles(activeRoleIds),
      seatDocuments,
      playerSeatPointers: [{ uid: 'player-without-seat', seatId: null }],
      gmInstances: [{ id: 'bridge', uid: 'gm-1', connected: true }],
      facilitatorPlayerUids: ['gm-1'],
    })).toEqual({ ready: true, reasons: [] });
  });

  it('rejects a previously configured seat that remains claimed outside the reduced roster', () => {
    const activeRoleIds = [...recommendedRoleIds(8)];
    const activeRoleSet = new Set(activeRoleIds);
    let preservedClaimAdded = false;
    const seatDocuments = [
      ...stableSeatsForRoles(activeRoleIds),
      ...stableSeatsForRoles(recommendedRoleIds(18)).filter((seat) => !activeRoleSet.has(seat.roleId)).map((seat) => {
      if (!preservedClaimAdded) {
        preservedClaimAdded = true;
        return { ...seat, status: 'claimed' as const, holderUid: 'stale-holder' };
      }
      return { ...seat, status: 'locked' as const, holderUid: null, claimedAt: null };
      }),
    ];

    const result = readinessForSetup({
      phase: 'casting',
      playerCount: 8,
      connectedPlayers: ['player-without-seat'],
      assignments: [],
      loyaltyUids: [],
      facilitatorResponsibilities: { main: false, assistant: false },
      activeRoleIds,
      activeVesselIds: activeVesselIdsForRoles(activeRoleIds),
      seatDocuments,
      playerSeatPointers: [{ uid: 'player-without-seat', seatId: null }],
      gmInstances: [{ id: 'bridge', uid: 'gm-1', connected: true }],
      facilitatorPlayerUids: ['gm-1'],
    });

    expect(result.ready).toBe(false);
    expect(result.reasons).toContain('seat-documents');
  });

  it('rejects a locked preserved seat that retains a claim timestamp', () => {
    const activeRoleIds = [...recommendedRoleIds(8)];
    const activeRoleSet = new Set(activeRoleIds);
    const preservedSeats = stableSeatsForRoles(recommendedRoleIds(18))
      .filter((seat) => !activeRoleSet.has(seat.roleId))
      .map((seat, index) => ({
        ...seat,
        status: 'locked' as const,
        holderUid: null,
        claimedAt: index === 0 ? 'stale-claim' : null,
      }));

    const result = readinessForSetup({
      phase: 'casting',
      playerCount: 8,
      connectedPlayers: [],
      assignments: [],
      loyaltyUids: [],
      facilitatorResponsibilities: { main: false, assistant: false },
      activeRoleIds,
      activeVesselIds: activeVesselIdsForRoles(activeRoleIds),
      seatDocuments: [...stableSeatsForRoles(activeRoleIds), ...preservedSeats],
      playerSeatPointers: [],
      gmInstances: [{ id: 'bridge', uid: 'gm-1', connected: true }],
      facilitatorPlayerUids: ['gm-1'],
    });

    expect(result.ready).toBe(false);
    expect(result.reasons).toContain('seat-documents');
  });

  it('rejects a seat with corrupt canonical label or faction metadata', () => {
    const activeRoleIds = [...recommendedRoleIds(8)];
    const corePlayers = activeRoleIds.map((_roleId, index) => `u${index + 1}`);
    const assignments = activeRoleIds.map((roleId, index) => ({
      uid: corePlayers[index]!, roleId,
    }));
    const seatDocuments = stableSeatsForRoles(activeRoleIds).map((seat, index) => ({
      ...seat,
      ...(index === 0 ? { label: 'Tampered CIC label', factionId: 'foreign-faction' } : {}),
      status: 'claimed' as const,
      holderUid: corePlayers[index]!,
    }));
    const result = readinessForSetup({
      phase: 'casting', playerCount: 8, connectedPlayers: corePlayers, assignments,
      loyaltyUids: [], facilitatorResponsibilities: { main: true, assistant: true },
      activeRoleIds, activeVesselIds: activeVesselIdsForRoles(activeRoleIds), seatDocuments,
      playerSeatPointers: corePlayers.map((uid, index) => ({ uid, seatId: activeRoleIds[index]! })),
      gmInstances: [{ id: 'bridge', uid: 'gm-1', connected: true }],
      facilitatorPlayerUids: ['gm-1'],
    });
    expect(result.ready).toBe(false);
    expect(result.reasons).toContain('seat-documents');
  });

  it('keeps a disabled Press claim outside the core seat and loyalty contract', () => {
    const activeRoleIds = [...recommendedRoleIds(8)];
    const corePlayers = activeRoleIds.map((_roleId, index) => `u${index + 1}`);
    const pressUid = 'press-21';
    const assignments = [
      ...activeRoleIds.map((roleId, index) => ({ uid: corePlayers[index]!, roleId })),
      { uid: pressUid, roleId: 'press-officer' },
    ];
    const seatDocuments = stableSeatsForRoles(activeRoleIds).map((seat, index) => ({
      ...seat,
      status: 'claimed' as const,
      holderUid: corePlayers[index]!,
      claimedAt: '2026-09-08T01:00:00.000Z',
    }));
    expect(readinessForSetup({
      phase: 'casting',
      playerCount: 8,
      connectedPlayers: [...corePlayers, pressUid],
      assignments,
      loyaltyUids: [],
      facilitatorResponsibilities: { main: false, assistant: false },
      activeRoleIds,
      activeVesselIds: activeVesselIdsForRoles(activeRoleIds),
      pressEnabled: false,
      pressPlayerUids: [pressUid],
      seatDocuments,
      playerSeatPointers: corePlayers.map((uid, index) => ({ uid, seatId: activeRoleIds[index]! })),
      gmInstances: [{ id: 'bridge', uid: 'gm-1', connected: true }],
      facilitatorPlayerUids: ['gm-1'],
    })).toEqual({ ready: true, reasons: [] });
  });

  it('blocks a foreign or stale reciprocal seat pointer with a precise nonsecret reason', () => {
    const activeRoleIds = [...recommendedRoleIds(8)];
    const corePlayers = activeRoleIds.map((_roleId, index) => `u${index + 1}`);
    const assignments = activeRoleIds.map((roleId, index) => ({ uid: corePlayers[index]!, roleId }));
    const seatDocuments = stableSeatsForRoles(activeRoleIds).map((seat, index) => ({
      ...seat,
      status: 'claimed' as const,
      holderUid: corePlayers[index]!,
      claimedAt: '2026-09-08T01:00:00.000Z',
    }));
    const result = readinessForSetup({
      phase: 'casting',
      playerCount: 8,
      connectedPlayers: corePlayers,
      assignments,
      loyaltyUids: [],
      facilitatorResponsibilities: { main: false, assistant: false },
      activeRoleIds,
      activeVesselIds: activeVesselIdsForRoles(activeRoleIds),
      seatDocuments,
      playerSeatPointers: corePlayers.map((uid, index) => ({
        uid,
        seatId: index === 0 ? 'foreign-seat' : activeRoleIds[index]!,
      })),
      gmInstances: [{ id: 'bridge', uid: 'gm-1', connected: true, responsibilities: [] }],
      facilitatorPlayerUids: ['gm-1'],
    } as Parameters<typeof readinessForSetup>[0]);

    expect(result.ready).toBe(false);
    expect(result.reasons).toContain('seat-pointers');
  });

  it('normalizes Firestore-like GM lease timestamps and ignores stale instances', () => {
    const activeRoleIds = [...recommendedRoleIds(8)];
    const corePlayers = activeRoleIds.map((_roleId, index) => `u${index + 1}`);
    const assignments = activeRoleIds.map((roleId, index) => ({ uid: corePlayers[index]!, roleId }));
    const seatDocuments = stableSeatsForRoles(activeRoleIds).map((seat, index) => ({
      ...seat,
      status: 'claimed' as const,
      holderUid: corePlayers[index]!,
      claimedAt: '2026-09-08T01:00:00.000Z',
    }));
    const base = {
      phase: 'casting',
      playerCount: 8,
      connectedPlayers: corePlayers,
      assignments,
      loyaltyUids: [],
      facilitatorResponsibilities: { main: false, assistant: false },
      activeRoleIds,
      activeVesselIds: activeVesselIdsForRoles(activeRoleIds),
      seatDocuments,
      playerSeatPointers: corePlayers.map((uid, index) => ({ uid, seatId: activeRoleIds[index]! })),
      facilitatorPlayerUids: ['gm-1'],
      nowMs: 1_000_000,
    } as const;
    expect(readinessForSetup({
      ...base,
      gmInstances: [{
        id: 'bridge', uid: 'gm-1', connected: true,
        lastSeenAt: { toMillis: () => 980_000 },
      }],
    })).toEqual({ ready: true, reasons: [] });
    expect(readinessForSetup({
      ...base,
      gmInstances: [{
        id: 'bridge', uid: 'gm-1', connected: true,
        lastSeenAt: { toMillis: () => 900_000 },
      }],
    })).toEqual({ ready: false, reasons: ['gm-staffing'] });
  });

  it('lets one live GM cover both lanes while stale extras neither gate nor satisfy readiness', () => {
    const activeRoleIds = [...recommendedRoleIds(8)];
    const corePlayers = activeRoleIds.map((_roleId, index) => `u${index + 1}`);
    const assignments = activeRoleIds.map((roleId, index) => ({ uid: corePlayers[index]!, roleId }));
    const seatDocuments = stableSeatsForRoles(activeRoleIds).map((seat, index) => ({
      ...seat,
      status: 'claimed' as const,
      holderUid: corePlayers[index]!,
      claimedAt: '2026-09-08T01:00:00.000Z',
    }));
    const base = {
      phase: 'casting',
      playerCount: 8,
      connectedPlayers: corePlayers,
      assignments,
      loyaltyUids: [],
      facilitatorResponsibilities: { main: false, assistant: false },
      activeRoleIds,
      activeVesselIds: activeVesselIdsForRoles(activeRoleIds),
      seatDocuments,
      playerSeatPointers: corePlayers.map((uid, index) => ({ uid, seatId: activeRoleIds[index]! })),
      facilitatorPlayerUids: ['gm-main', 'gm-stale'],
      nowMs: 1_000_000,
    } as const;
    const liveMain = {
      id: 'bridge', uid: 'gm-main', connected: true,
      lastSeenAt: { toMillis: () => 980_000 },
      responsibilities: ['main', 'assistant'] as const,
    };
    const staleExtra = {
      id: 'tablet', uid: 'gm-stale', connected: true,
      lastSeenAt: { toMillis: () => 900_000 },
      responsibilities: ['assistant'] as const,
    };

    expect(readinessForSetup({ ...base, gmInstances: [liveMain, staleExtra] }))
      .toEqual({ ready: true, reasons: [] });
    expect(readinessForSetup({ ...base, gmInstances: [staleExtra] }))
      .toEqual({ ready: false, reasons: ['gm-staffing'] });
  });

  it('rejects duplicate or foreign configured vessels before start', () => {
    const activeRoleIds = [...recommendedRoleIds(8)];
    const corePlayers = activeRoleIds.map((_roleId, index) => `u${index + 1}`);
    const assignments = activeRoleIds.map((roleId, index) => ({ uid: corePlayers[index]!, roleId }));
    const base = {
      phase: 'casting',
      playerCount: 8,
      connectedPlayers: corePlayers,
      assignments,
      loyaltyUids: corePlayers,
      facilitatorResponsibilities: { main: true, assistant: true },
      activeRoleIds,
    } as const;
    expect(readinessForSetup({
      ...base,
      activeVesselIds: [...activeVesselIdsForRoles(activeRoleIds), 'aegis'],
    })).toEqual({ ready: false, reasons: ['vessels'] });
    expect(readinessForSetup({
      ...base,
      activeVesselIds: [...activeVesselIdsForRoles(activeRoleIds), 'rogue-vessel'],
    })).toEqual({ ready: false, reasons: ['vessels'] });
  });
});
