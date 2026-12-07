import { describe, expect, it } from 'vitest';
import { memberSessionProjection, memberSessionScope, parsedMemberSessionDetails } from './memberSession';
import { emptySmallShipState } from './smallShip';
import { emptyVoyage33MaintenanceState } from './voyage33Maintenance';
import { VOYAGE_33_COMMITMENTS } from './voyageAdmission';

const player = { uid: 'crew', connected: true, role: 'player', fleetGroupId: 'fleet-2', connectionGeneration: 3 };
const groups = [
  { id: 'fleet-1', vesselIds: ['aegis'], memberUids: ['foreign'] },
  { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['crew'] },
];
const root = {
  id: 'session', name: 'Table', phase: 'active', currentTurn: 2,
  turnPhase: { turn: 2, phase: 'team', deadlineAt: '2026-10-02T12:00:00.000Z' },
  activeVesselIds: ['aegis', 'shepherd'], activeRoleIds: ['executive-officer', 'shepherd-captain'], fleetPartitionRevision: 2,
  shipResources: { aegis: { fuel: 91 }, shepherd: { fuel: 4 } },
  maintenanceCycles: { aegis: { revision: 2 }, shepherd: { revision: 3 } },
  shuttleDockings: [{ shuttleId: 'starlight', shipId: 'aegis' }, { shuttleId: 'endeavour', shipId: 'shepherd' }],
  shuttleControl: { starlight: { holderUid: 'foreign' }, endeavour: { holderUid: 'crew' } },
  shuttleCargo: { starlight: { fuel: 9 }, endeavour: { fuel: 1 } },
  shuttleVisitLog: [
    { shuttleId: 'endeavour', shipId: 'aegis', id: 'private-history' },
    { shuttleId: 'endeavour', shipId: 'shepherd', id: 'current-local' },
  ],
  missionCraftCommitments: { starlight: { missionId: 'hidden-card' } },
  shipGalacticCoordinates: { aegis: '9876', shepherd: '3145' },
  voyage33Movement: { coordinate: 'private' }, facilitatorNotes: 'hidden',
  fleetTicker: { revision: 2 }, pressHolderUid: 'press', createdAt: '2026-10-02T11:00:00.000Z',
};

describe('current member session privacy', () => {
  it('uses the live group tuple and rejects disconnected or stale membership', () => {
    expect(memberSessionScope(player, groups)).toEqual({ groupId: 'fleet-2', vesselIds: ['shepherd'] });
    expect(() => memberSessionScope({ ...player, connected: false }, groups)).toThrow();
    expect(() => memberSessionScope({ ...player, fleetGroupId: 'fleet-1' }, groups)).toThrow();
    expect(() => memberSessionScope(player, [...groups, { ...groups[1]!, id: 'fleet-3' }])).toThrow();
  });

  it('retains the one shared clock and only current group vessel and craft state', () => {
    const value = memberSessionProjection(root, memberSessionScope(player, groups));
    expect(value.turnPhase).toEqual(root.turnPhase);
    expect(value.currentTurn).toBe(2);
    expect(value.fleetPartitionRevision).toBe(2);
    expect(value.shipResources).toEqual({ shepherd: { fuel: 4 } });
    expect(value.maintenanceCycles).toEqual({ shepherd: { revision: 3 } });
    expect(value.shuttleDockings).toEqual([{ shuttleId: 'endeavour', shipId: 'shepherd' }]);
    expect(value.shuttleControl).toEqual({ endeavour: { holderUid: 'crew' } });
    expect(value.shuttleCargo).toEqual({ endeavour: { fuel: 1 } });
    expect(value.shuttleVisitLog).toEqual([{ shuttleId: 'endeavour', shipId: 'shepherd', id: 'current-local' }]);
    for (const key of ['missionCraftCommitments', 'shipGalacticCoordinates', 'voyage33Movement', 'facilitatorNotes', 'pressHolderUid']) {
      expect(value).not.toHaveProperty(key);
    }
    expect(value.pressClaimed).toBe(true);
  });

  // #596 (risk review S4b): a craft's boarding defence notice reaches whoever reads the craft, as its cargo does.
  it('shows a craft\'s boarding defence notice only for craft in the current group', () => {
    const notice = { attackId: 'wolf-attack-7', turn: 2, shipId: 'shepherd', committed: 1, status: 'committed',
      updatedAt: '2026-10-02T11:30:00.000Z' };
    const value = memberSessionProjection({ ...root, shuttleBoardingDefence: {
      endeavour: notice, starlight: { ...notice, shipId: 'aegis' },
    } }, memberSessionScope(player, groups));
    expect(value.shuttleBoardingDefence).toEqual({ endeavour: notice });
  });

  it('shows pending attack Scrap pickups only for the current group ships', () => {
    const value = memberSessionProjection({ ...root, attackScrapPickups: {
      aegis: [{ attackId: 'wolf-attack-7', turn: 1, destroyed: false }],
      shepherd: [{ attackId: 'wolf-attack-7', turn: 1, destroyed: true }],
    } }, memberSessionScope(player, groups));
    expect(value.attackScrapPickups).toEqual({ shepherd: [{ attackId: 'wolf-attack-7', turn: 1, destroyed: true }] });
  });

  it('removes craft immediately when its authoritative host moves to another group', () => {
    const value = memberSessionProjection({ ...root, shuttleDockings: [{ shuttleId: 'endeavour', shipId: 'aegis' }] }, memberSessionScope(player, groups));
    expect(value.shuttleDockings).toEqual([]);
    expect(value.shuttleControl).toEqual({});
    expect(value.shuttleCargo).toEqual({});
    expect(value.shuttleVisitLog).toEqual([]);
  });

  it('provides Press only the shared public header, without operational maps', () => {
    const scope = memberSessionScope({ ...player, activeConsoleRoleId: 'press-officer' }, groups);
    const value = memberSessionProjection(root, scope);
    expect(value.turnPhase).toEqual(root.turnPhase);
    expect(value.fleetTicker).toEqual(root.fleetTicker);
    expect(value.shipResources).toEqual({});
    expect(value.shuttleDockings).toEqual([]);
  });

  it('does not spread newly introduced private fields into the public DTO', () => {
    const value = memberSessionProjection({ ...root, futureSecret: { entire: 'private' } }, memberSessionScope(player, groups));
    expect(value).not.toHaveProperty('futureSecret');
  });

  it('shows the elected President the resolved-crisis award status without exposing office-owner UIDs', () => {
    const value = memberSessionProjection({ ...root,
      currentMemberIsPresident: true,
      presidentialOffices: { electionId: 'current', revision: 1,
        presidentCandidateId: 'candidate-amber', presidentDisplayName: 'Candidate A', decidedCycle: 2 },
      resolvedCrisisOutcome: { crisisId: 'crisis-1', revision: 4, title: 'Approaching Vessel',
        capitalApplied: false, capitalDelta: 0 },
      politicalCapital: { revision: 8, balance: 8, entries: [] },
    }, memberSessionScope(player, groups));
    expect(value).toMatchObject({ currentMemberIsPresident: true,
      resolvedCrisisOutcome: { crisisId: 'crisis-1', capitalApplied: false, capitalDelta: 0 } });
    expect(value.presidentialOffices).not.toHaveProperty('presidentUid');
    expect(value.presidentialOffices).not.toHaveProperty('vicePresidentUid');
  });

  it('projects the VP-ballot runner-up outcome and an explicitly recorded vacant office without ballot identities', () => {
    const value = memberSessionProjection({ ...root,
      presidentialElection: {
        type: 'presidential-election', revision: 3, state: 'resolved',
        policy: { votingSystem: 'plurality', populationWeighting: 'equal', openCycle: 2, closeCycle: 2,
          vicePresidentEnabled: true, campaigning: 'prohibited', supplyUse: 'prohibited',
          campaignInstructions: 'No supplies.', tieRule: 'facilitator-choice' },
        candidates: [{ id: 'candidate-amber', displayName: 'Candidate A' },
          { id: 'candidate-cyan', displayName: 'Candidate B' }],
        presidentCandidateId: 'candidate-amber', vicePresidentCandidateId: 'candidate-cyan',
        tally: { president: { totalVotes: 3, totalWeight: 3, scores: { 'candidate-amber': 2, 'candidate-cyan': 1 },
          tiedCandidateIds: [], winnerId: 'candidate-amber' },
        vicePresident: { totalVotes: 3, totalWeight: 3, scores: { 'candidate-amber': 2, 'candidate-cyan': 1 },
          tiedCandidateIds: [], winnerId: 'candidate-amber' } },
        vicePresidentOutcome: 'runner-up', decidedCycle: 2,
      },
      presidentialOffices: { electionId: 'current', revision: 3, presidentCandidateId: 'candidate-amber',
        presidentDisplayName: 'Candidate A', vicePresidentCandidateId: 'candidate-cyan',
        vicePresidentDisplayName: 'Candidate B', decidedCycle: 2 },
    }, memberSessionScope(player, groups));
    expect(value.presidentialElection).toMatchObject({ vicePresidentOutcome: 'runner-up',
      presidentCandidateId: 'candidate-amber', vicePresidentCandidateId: 'candidate-cyan' });

    const vacant = memberSessionProjection({ ...root,
      presidentialOffices: { electionId: 'current', revision: 4, presidentCandidateId: 'candidate-amber',
        presidentUid: 'crew', presidentDisplayName: 'Candidate A', vicePresidentVacant: true, decidedCycle: 3 },
    }, memberSessionScope(player, groups));
    expect(vacant.presidentialOffices).toMatchObject({ presidentCandidateId: 'candidate-amber', vicePresidentVacant: true });
    expect(JSON.stringify(vacant)).not.toMatch(/ballots|voterUids|voterShipIds|presidentUid|vicePresidentUid/);
  });

  it('keeps validated hosted small vessels with their current group and withdraws foreign hosts', () => {
    const local = { ...emptySmallShipState('gorgoneion', 'shepherd'), dockingRevision: 1 };
    const foreign = { ...emptySmallShipState('warrior', 'aegis'), dockingRevision: 1 };
    const value = memberSessionProjection({ ...root, smallShipStates: { gorgoneion: local, warrior: foreign },
      shipDamage: { gorgoneion: { destroyed: false }, warrior: { destroyed: false } },
      gorgoneionRepairDrones: { cycle: 2, revision: 1, hostShipId: 'shepherd', systemId: 'reactor' },
      warriorRepairDrones: { cycle: 2, revision: 2, hostShipId: 'aegis', systemIds: ['reactor'] },
    }, memberSessionScope(player, groups));
    expect(value.smallShipStates).toEqual({ gorgoneion: local });
    expect(value.shipDamage).toEqual({ gorgoneion: { destroyed: false } });
    expect(value.gorgoneionRepairDrones).toEqual({ cycle: 2, revision: 1, hostShipId: 'shepherd', systemId: 'reactor' });
    expect(value).not.toHaveProperty('warriorRepairDrones');
    expect(recordScope(value).vesselIds).toEqual(['shepherd', 'gorgoneion']);
    const malformed = memberSessionProjection({ ...root, smallShipStates: { gorgoneion: { ...local, dockingRevision: 0 } } }, memberSessionScope(player, groups));
    expect(malformed.smallShipStates).toEqual({});
  });

  it('keeps Voyage admission and maintenance at its validated current host without coordinates', () => {
    const maintenance = { ...emptyVoyage33MaintenanceState('shepherd'), dockingRevision: 1 };
    const admission = { type: 'voyage-admission', sessionId: 'session', id: 'voyage-33-0', status: 'admitted',
      crisisId: 'crisis-1', crisisRevision: 1, population: 40000, unrest: 0, hostShipId: null, commitments: VOYAGE_33_COMMITMENTS };
    const source = { ...root, voyage33Admission: admission, voyage33Maintenance: maintenance, admittedVesselIds: ['voyage-33-0'] };
    const value = memberSessionProjection(source, memberSessionScope(player, groups));
    expect(value.voyage33Admission).toEqual(admission);
    expect(value.voyage33Maintenance).toEqual(maintenance);
    expect(value.admittedVesselIds).toEqual(['voyage-33-0']);
    expect(value).not.toHaveProperty('voyage33Movement');
    const moved = memberSessionProjection({ ...source, voyage33Maintenance: { ...maintenance, hostShipId: 'aegis' } }, memberSessionScope(player, groups));
    expect(moved).not.toHaveProperty('voyage33Admission');
    expect(moved).not.toHaveProperty('voyage33Maintenance');
  });

  it('preserves repair usage without disclosing other-group host details or GM alert recipients', () => {
    const value = memberSessionProjection({ ...root,
      shuttleDockings: [{ shuttleId: 'philia', shipId: 'shepherd' }],
      philiaRepairs: { cycle: 2, revision: 2, hosts: [{ shipId: 'aegis', systemIds: ['reactor'] }, { shipId: 'dione', systemIds: ['storage'] }] },
      populationAlerts: { shepherd: { targetGmInstanceIds: ['hidden-gm'] } },
      unrestAlerts: { shepherd: { targetGmInstanceIds: ['hidden-gm'] } },
    }, memberSessionScope(player, groups));
    expect(value.philiaRepairs).toEqual({ cycle: 2, revision: 2, totalHostsUsed: 2, hosts: [] });
    expect(value.populationAlerts).toEqual({});
    expect(value.unrestAlerts).toEqual({});
  });

  it.each([['blacksmithRepairs','blacksmith'],['macawRepairs','macaw'],['chacauRepairs','chacau'],['allyRepairs','ally']])(
    'redacts previous foreign hosts in %s while retaining its printed usage count', (field, shuttleId) => {
      const value = memberSessionProjection({ ...root,
        shuttleDockings: [{ shuttleId, shipId: 'shepherd' }],
        [field!]: { cycle: 2, revision: 2, hosts: [{ shipId: field === 'allyRepairs' ? 'shepherd' : 'aegis', systemIds: ['reactor'] }, { shipId: 'icebreaker', systemIds: ['storage'] }] },
      }, memberSessionScope(player, groups));
      expect(value[field!]).toEqual({ cycle: 2, revision: 2, totalHostsUsed: 2,
        hosts: field === 'allyRepairs' ? [{ shipId: 'shepherd', systemIds: ['reactor'] }] : [] });
    });

  it('keeps prior drone/recharge usage without foreign host or system details', () => {
    const value = memberSessionProjection({ ...root,
      shuttleDockings: [...root.shuttleDockings, { shuttleId: 'wobbly', shipId: 'shepherd' }],
      smallShipStates: { gorgoneion: { ...emptySmallShipState('gorgoneion', 'shepherd'), dockingRevision: 1 },
        warrior: { ...emptySmallShipState('warrior', 'shepherd'), dockingRevision: 1 } },
      gorgoneionRepairDrones: { cycle: 2, revision: 1, hostShipId: 'aegis', systemId: 'reactor' },
      warriorRepairDrones: { cycle: 2, revision: 1, hostShipId: 'icebreaker', systemIds: ['storage'] },
      serviceShuttleRecharges: { wobbly: { cycle: 2, revision: 1, hostShipId: 'aegis', consoleId: 'jump-drive' } },
    }, memberSessionScope(player, groups));
    expect(value.gorgoneionRepairDrones).toEqual({ cycle: 2, revision: 1, redacted: true });
    expect(value.warriorRepairDrones).toEqual({ cycle: 2, revision: 1, redacted: true });
    expect(value.serviceShuttleRecharges).toEqual({ wobbly: { cycle: 2, revision: 1, redacted: true } });
  });
});

function recordScope(value: Record<string, unknown>) { return value.memberSessionScope as { vesselIds: string[] }; }

describe('E1.1 entitled candidate debrief projection', () => {
  const debriefSnapshot = {
    type: 'session-debrief', version: 1, source: 'candidate', result: 'success', cause: 'candidate-complete',
    cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z', committedAt: '2026-10-05T12:01:00.000Z',
    outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'N',
      cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z' },
    candidate: { code: 'N', groups: [
      { groupId: 'fleet-1', requirements: [{ id: 'foreign-route', status: 'met' }], rolls: [], losses: [], humanCalls: [] },
      { groupId: 'fleet-2', requirements: [{ id: 'paid-crossing', status: 'met' }],
        rolls: [{ id: 'passage', face: 5, result: 'success', audience: 'members' },
          { id: 'hidden-roll', face: 1, result: 'failure', audience: 'gm' }],
        losses: [{ shipId: 'shepherd', reason: 'candidate-loss', audience: 'members' }],
        humanCalls: [{ id: 'ring-ruling', cycle: 4, audience: 'members' }] },
    ] },
  };

  it('never carries a stored debrief through the shared projection the client also runs', () => {
    // The server reader attaches the audience-filtered debrief itself
    // (memberSessionCallable); this client-reachable projection must not pass
    // a raw stored snapshot with other groups or GM-only entries.
    const value = memberSessionProjection({ ...root, phase: 'debrief', debriefSnapshot }, memberSessionScope(player, groups));
    expect(value).not.toHaveProperty('debriefSnapshot');
  });

  it('withholds a malformed or tampered snapshot entirely', () => {
    const value = memberSessionProjection({ ...root, phase: 'debrief',
      debriefSnapshot: { ...debriefSnapshot, gmNotes: 'loyalty chart' } }, memberSessionScope(player, groups));
    expect(value).not.toHaveProperty('debriefSnapshot');
  });
});

describe('the member reader\'s committed Station ending', () => {
  const stationEnding = {
    type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'P',
    cycle: 2, occurredAt: '2026-12-01T12:00:00.000Z',
  };

  it('carries the committed candidate success to an entitled member without facilitator detail', () => {
    const value = parsedMemberSessionDetails({ ...root, phase: 'success', gameOutcome: {
      ...stationEnding, groupId: 'fleet-1', requestId: 'station-reactor-original', actorUid: 'crew',
    } }, root.activeVesselIds);

    expect(value.gameOutcome).toEqual(stationEnding);
  });

  it('withholds a malformed candidate success rather than inferring an ending', () => {
    for (const malformed of [
      { ...stationEnding, candidateCode: 'Q' },
      { ...stationEnding, cycle: 0 },
      { ...stationEnding, result: 'failure' },
      { ...stationEnding, occurredAt: undefined },
    ]) {
      expect(parsedMemberSessionDetails({ ...root, phase: 'success', gameOutcome: malformed },
        root.activeVesselIds)).not.toHaveProperty('gameOutcome');
    }
  });
});

describe('ship action closures in the member session (#580)', () => {
  it('carries a well-formed closure only for the reader\'s current group ships', () => {
    const parsed = parsedMemberSessionDetails({ ...root, shipActionClosures: {
      aegis: { reason: 'reached-new-eden', cycle: 4 },
      shepherd: { reason: 'reached-new-eden', cycle: 4 },
    } }, root.activeVesselIds);
    const value = memberSessionProjection({ ...root, ...parsed }, memberSessionScope(player, groups));

    expect(value.shipActionClosures).toEqual({ shepherd: { reason: 'reached-new-eden', cycle: 4 } });
  });

  it('withholds a malformed closure rather than inventing a reason', () => {
    const parsed = parsedMemberSessionDetails({ ...root, shipActionClosures: {
      shepherd: { reason: 'went-home', cycle: 4 },
    } }, root.activeVesselIds);

    expect(parsed.shipActionClosures ?? {}).toEqual({});
  });
});

describe('how a ship reached New Eden in the member session (#587)', () => {
  it('carries the Ring or Nebula route on the reader\'s own group closure', () => {
    const parsed = parsedMemberSessionDetails({ ...root, shipActionClosures: {
      shepherd: { reason: 'reached-new-eden', via: 'ring', cycle: 4 },
    } }, root.activeVesselIds);
    const value = memberSessionProjection({ ...root, ...parsed }, memberSessionScope(player, groups));

    expect(value.shipActionClosures).toEqual({ shepherd: { reason: 'reached-new-eden', via: 'ring', cycle: 4 } });
  });
});

// #648: while the fleet is split, the DRADIS contact alarm and the pursuit
// emergency marker reach only the parts they concern. With no part recorded
// (an unsplit fleet) every member sees them, as before.
describe('split fleet alarms', () => {
  const marker = { type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 2,
    openedAt: '2026-10-02T12:00:00.000Z' };
  const scope = (groupId: string) => ({ groupId, vesselIds: groupId === 'fleet-1' ? ['aegis'] : ['shepherd'] });

  it('shows a DRADIS contact only to the part it was triggered for', () => {
    const contact = { ...root, dradisContactTriggeredAt: '2026-10-02T12:00:00.000Z' };
    const split = { ...contact, dradisContactGroupId: 'fleet-1' };
    expect(memberSessionProjection(split, scope('fleet-1'))).toHaveProperty('dradisContactTriggeredAt');
    expect(memberSessionProjection(split, scope('fleet-2'))).not.toHaveProperty('dradisContactTriggeredAt');
    expect(memberSessionProjection(split, { groupId: 'gm', vesselIds: ['aegis', 'shepherd'] }))
      .toHaveProperty('dradisContactTriggeredAt');
    expect(memberSessionProjection(contact, scope('fleet-2'))).toHaveProperty('dradisContactTriggeredAt');
    expect(memberSessionProjection(split, scope('fleet-1'))).not.toHaveProperty('dradisContactGroupId');
  });

  it('shows the pursuit emergency marker only to the parts at risk', () => {
    const paused = { ...root, pursuitEmergencyWindow: marker };
    const split = { ...paused, pursuitEmergencyGroupIds: ['fleet-1'] };
    expect(memberSessionProjection(split, scope('fleet-1'))).toHaveProperty('pursuitEmergencyWindow');
    expect(memberSessionProjection(split, scope('fleet-2'))).not.toHaveProperty('pursuitEmergencyWindow');
    expect(memberSessionProjection({ ...paused, pursuitEmergencyGroupIds: [] }, scope('fleet-1')))
      .not.toHaveProperty('pursuitEmergencyWindow');
    expect(memberSessionProjection(paused, scope('fleet-2'))).toHaveProperty('pursuitEmergencyWindow');
    expect(memberSessionProjection(split, scope('fleet-1'))).not.toHaveProperty('pursuitEmergencyGroupIds');
  });

  // 655-A-parity: the whole fleet is paused, so the other part is told play is
  // held for a ruling elsewhere, as a boolean only. Communication between parts
  // is restricted (Facilitator's Guide, "Other adjudications"), so it never
  // learns which ships are paused, their part or their score.
  it('tells the other part only that play is paused for a ruling elsewhere', () => {
    const split = { ...root, pursuitEmergencyWindow: marker, pursuitEmergencyGroupIds: ['fleet-1'],
      pursuitEmergencyPausedShipIds: ['aegis'] };
    const other = memberSessionProjection(split, scope('fleet-2'));
    expect(other.fleetPausedForRulingElsewhere).toBe(true);
    expect(other).not.toHaveProperty('pursuitEmergencyWindow');
    expect(other).not.toHaveProperty('pursuitEmergencyPausedShipIds');
    expect(other).not.toHaveProperty('pursuitEmergencyGroupIds');

    const paused = memberSessionProjection(split, scope('fleet-1'));
    expect(paused).toHaveProperty('pursuitEmergencyWindow');
    expect(paused).not.toHaveProperty('fleetPausedForRulingElsewhere');
    expect(paused).not.toHaveProperty('pursuitEmergencyPausedShipIds');

    expect(memberSessionProjection(root, scope('fleet-2'))).not.toHaveProperty('fleetPausedForRulingElsewhere');
    expect(memberSessionProjection(split, { groupId: 'gm', vesselIds: ['aegis', 'shepherd'] }))
      .not.toHaveProperty('fleetPausedForRulingElsewhere');
  });

  it('tells a member held for placement that play is paused, without the paused part', () => {
    const split = { ...root, pursuitEmergencyWindow: marker, pursuitEmergencyGroupIds: ['fleet-1'] };
    const held = memberSessionProjection(split, { groupId: 'fleet-1', vesselIds: [], awaitingPlacement: true });
    expect(held.fleetPausedForRulingElsewhere).toBe(true);
    expect(held).not.toHaveProperty('pursuitEmergencyWindow');
    expect(memberSessionProjection(root, { groupId: 'fleet-1', vesselIds: [], awaitingPlacement: true }))
      .not.toHaveProperty('fleetPausedForRulingElsewhere');
  });
});

// #645 R2-S2: an ended role (dead and awaiting a re-role, or the Wolf Commander) no longer serves a
// part. Their header carries no ship's last jump, whose origin and destination place the part's ships.
describe('an ended role\'s member session header (#645)', () => {
  const transitions = {
    shepherd: { id: 'j1', shipId: 'shepherd', origin: '0000', destination: '5143', occurredAt: '2026-10-02T11:30:00.000Z' },
    aegis: { id: 'j2', shipId: 'aegis', origin: '0000', destination: '1413', occurredAt: '2026-10-02T11:30:00.000Z' },
  };
  const header = (fields: Record<string, unknown>) => memberSessionProjection({ ...root, shipJumpTransitions: transitions },
    memberSessionScope({ ...player, ...fields }, groups));

  it.each([
    ['the Wolf Commander', { assignedRoleId: 'shepherd-captain', replacementRoleId: 'wolf-commander', replacementStatus: null }],
    ['awaiting a re-role', { assignedRoleId: 'shepherd-captain', replacementRoleId: null, replacementStatus: 'awaiting-re-role' }],
  ])('carries no part ship\'s jump transition to a member who is %s', (_state, fields) => {
    expect(header(fields).shipJumpTransitions).toEqual({});
  });

  it('keeps the part ship\'s jump transition for its crew', () => {
    expect(header({ assignedRoleId: 'shepherd-captain' }).shipJumpTransitions).toEqual({ shepherd: transitions.shepherd });
  });

  // #645 S2: the plot withholds the part's shuttle dockings from an ended role, so the header does too.
  it.each([
    ['the Wolf Commander', { assignedRoleId: 'shepherd-captain', replacementRoleId: 'wolf-commander', replacementStatus: null }],
    ['awaiting a re-role', { assignedRoleId: 'shepherd-captain', replacementRoleId: null, replacementStatus: 'awaiting-re-role' }],
  ])('carries no part ship\'s shuttle docking or visit to a member who is %s', (_state, fields) => {
    const value = header(fields);
    expect(value.shuttleDockings).toEqual([]);
    expect(value.shuttleVisitLog).toEqual([]);
  });

  it('keeps the part ship\'s shuttle docking and visit for its crew', () => {
    const value = header({ assignedRoleId: 'shepherd-captain' });
    expect(value.shuttleDockings).toEqual([{ shuttleId: 'endeavour', shipId: 'shepherd' }]);
    expect(value.shuttleVisitLog).toEqual([{ shuttleId: 'endeavour', shipId: 'shepherd', id: 'current-local' }]);
  });
});
