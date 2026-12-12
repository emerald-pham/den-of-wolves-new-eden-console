import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import GmWolfDecisionSummary from './GmWolfDecisionSummary';
import type { Player, WolfAttackDecisionSummary } from '@/types/game';

const players = [
  { uid: 'private-commander-uid', displayName: 'Rowan' },
  { uid: 'private-eo-uid', displayName: 'Mira' },
  { uid: 'private-captain-uid', displayName: 'Ari' },
].map(player => ({ ...player, sessionId: 's1', role: 'player', seatId: null,
  joinedAt: '2026-10-03T08:00:00.000Z' })) as readonly Player[];
const pending: WolfAttackDecisionSummary = {
  commander: { status: 'pending', actors: [{ uid: 'private-commander-uid', connected: false }] },
  commandAndControl: { status: 'waiting-for-commander', actors: [] },
  forceField: { status: 'not-needed' },
};

it('shows a genuine disconnected choice as pending with server-reconciled presence', () => {
  render(<GmWolfDecisionSummary summary={pending} currentStep="targeting" players={players} available />);
  const region = screen.getByRole('region', { name: 'Current attack choices' });
  expect(region).toHaveTextContent('Wolf Commander');
  expect(region).toHaveTextContent('Choice pending');
  expect(region).toHaveTextContent('Rowan // Reconnect pending');
  expect(region).toHaveTextContent('Presence reflects the last server update.');
  expect(region).toHaveTextContent('Waiting for the Wolf Commander');
  expect(region).not.toHaveTextContent('Unavailable');
  expect(region).not.toHaveTextContent('private-commander-uid');
  expect(within(region).queryByRole('button')).toBeNull();
  expect(within(region).queryByRole('checkbox')).toBeNull();
});

it('explains source-unavailable choices without inventing a disconnected actor', () => {
  render(<GmWolfDecisionSummary summary={{
    commander: { status: 'no-commander', actors: [], reason: 'no-configured-commander' },
    commandAndControl: { status: 'unavailable', actors: [], reason: 'uncharged' },
    forceField: { status: 'unavailable', reason: 'projector-not-ready' },
  }} currentStep="targeting" players={players} available />);
  expect(screen.getByRole('region')).toHaveTextContent('No Wolf Commander configured');
  expect(screen.getByRole('region')).toHaveTextContent('Command and Control is uncharged');
  expect(screen.getByRole('region')).toHaveTextContent('The force-field projector is not ready');
  expect(screen.getByRole('region')).not.toHaveTextContent('Reconnect pending');
});

it('renders the actual Captain target with a printed vessel name', () => {
  render(<GmWolfDecisionSummary summary={{ ...pending,
    forceField: { status: 'selected', actor: { uid: 'private-captain-uid', connected: true }, targetShipId: 'refinery-124' },
  }} currentStep="targeting" players={players} available />);
  expect(screen.getByRole('region')).toHaveTextContent('Gorgoneion Captain');
  expect(screen.getByRole('region')).toHaveTextContent('Protecting Refinery 124');
  expect(screen.getByRole('region')).toHaveTextContent('Ari // Connected at last server update');
});

it('shows current range choices and hit assignment without exposing dice or private composition', () => {
  render(<GmWolfDecisionSummary summary={{ ...pending,
    range: { range: 'medium-range', status: 'targets-required', actors: [{ uid: 'private-eo-uid', connected: true }],
      actionCount: 3, selectedActionCount: 2 },
  }} currentStep="medium-range" players={players} available />);
  const row = screen.getByRole('group', { name: 'Medium Range decisions' });
  expect(row).toHaveTextContent('Hit targets required');
  expect(row).toHaveTextContent('2 selected actions // 3 available');
  expect(row).toHaveTextContent('Mira');
  expect(row).not.toHaveTextContent(/die|rosterIndex|modifier|private-eo-uid/);
});

it('withdraws a range summary that belongs to another stage', () => {
  render(<GmWolfDecisionSummary summary={{ ...pending,
    range: { range: 'long-range', status: 'pending', actors: [{ uid: 'private-eo-uid', connected: false }] },
  }} currentStep="short-range" players={players} available />);
  expect(screen.queryByRole('group', { name: 'Long Range decisions' })).toBeNull();
});

it('shows every current target crew boarding choice and committed security count', () => {
  render(<GmWolfDecisionSummary summary={{ ...pending,
    boarding: { status: 'pending', targets: [
      { targetShipId: 'dione', status: 'pending', actors: [{ uid: 'private-captain-uid', connected: false }], boardingParties: 2 },
      { targetShipId: 'shepherd', status: 'committed', actors: [], boardingParties: 1, securityTeams: 3 },
      { targetShipId: 'quellon', status: 'unavailable', actors: [], boardingParties: 1, reason: 'no-current-crew-actor' },
    ] },
  }} currentStep="boarding" players={players} available />);
  const row = screen.getByRole('group', { name: 'Boarding decisions' });
  expect(row).toHaveTextContent('Dione // Crew choice pending // 2 boarding parties');
  expect(row).toHaveTextContent('Ari // Reconnect pending');
  expect(row).toHaveTextContent('Shepherd // Choice committed // 1 boarding party // 3 security teams');
  expect(row).toHaveTextContent('Quellon // Unavailable // 1 boarding party');
  expect(row).toHaveTextContent('No current entitled crew member');
});

it('withdraws all private choices when the current GM snapshot is unavailable and restores only new data', () => {
  const result = render(<GmWolfDecisionSummary summary={pending} currentStep="targeting" players={players} available />);
  result.rerender(<GmWolfDecisionSummary summary={pending} currentStep="targeting" players={players} available={false} />);
  expect(screen.getByRole('region')).toHaveTextContent('Reconnect for current attack choices.');
  expect(screen.getByRole('region')).not.toHaveTextContent('Rowan');
  result.rerender(<GmWolfDecisionSummary summary={{ ...pending, commander: { status: 'committed', actors: [] } }}
    currentStep="targeting" players={players} available />);
  expect(screen.getByRole('region')).toHaveTextContent('Choice committed');
  expect(screen.getByRole('region')).not.toHaveTextContent('Reconnect pending');
});

it('labels a missing current summary as awaiting refresh and never substitutes an unavailable decision', () => {
  render(<GmWolfDecisionSummary currentStep="targeting" players={players} available />);
  expect(screen.getByRole('region')).toHaveTextContent('Current decision details are waiting for a server refresh.');
  expect(screen.getByRole('region')).not.toHaveTextContent('Unavailable');
});


it('shows the offline EO start-of-attack warhead decision without a facilitator spend control', () => {
  render(<GmWolfDecisionSummary summary={{ ...pending,
    enrichedWarheads: { status: 'pending', actors: [{ uid: 'private-eo-uid', connected: false }] },
  }} currentStep="targeting" players={players} available />);
  const row = screen.getByRole('group', { name: 'Enriched warhead decisions' });
  expect(row).toHaveTextContent('Choice pending');
  expect(row).toHaveTextContent('Mira // Reconnect pending');
  expect(within(row).queryByRole('button')).toBeNull();
});

it('says when the boarding roster is malformed instead of listing an undamaged one (server review 15)', () => {
  render(<GmWolfDecisionSummary summary={{ ...pending,
    boarding: { status: 'pending', reason: 'malformed-combat-roster', targets: [] },
  }} currentStep="boarding" players={players} available />);
  expect(screen.getByRole('group', { name: 'Boarding decisions' }))
    .toHaveTextContent('The Wolf combat roster is malformed // review the attack record');
});

it('#628 names the Admiral as the Battle Sheet operator when no Executive Officer is seated', () => {
  render(<GmWolfDecisionSummary summary={{ ...pending, battleSheetOperator: 'admiral',
    commandAndControl: { status: 'unavailable', actors: [], reason: 'no-current-admiral' },
    range: { range: 'long-range', status: 'pending', actors: [{ uid: 'private-eo-uid', connected: true }] },
  }} currentStep="long-range" players={players} available />);
  const region = screen.getByRole('region', { name: 'Current attack choices' });
  expect(within(region).getByRole('group', { name: 'AEGIS Battle Sheet operator' }))
    .toHaveTextContent('Admiral // no Executive Officer is seated');
  expect(within(region).getByRole('group', { name: 'Command and Control decisions' }))
    .toHaveTextContent('AEGIS Admiral // Command and Control');
  expect(region).toHaveTextContent('No Admiral at the current AEGIS command post');
  expect(region).not.toHaveTextContent('AEGIS Executive Officer //');
});

it('#628 names the seated Executive Officer as the Battle Sheet operator', () => {
  render(<GmWolfDecisionSummary summary={{ ...pending, battleSheetOperator: 'executive-officer' }}
    currentStep="targeting" players={players} available />);
  expect(screen.getByRole('group', { name: 'AEGIS Battle Sheet operator' })).toHaveTextContent('Executive Officer');
  expect(screen.getByRole('group', { name: 'Command and Control decisions' }))
    .toHaveTextContent('AEGIS Executive Officer // Command and Control');
});

it('says AEGIS is in the other part of a split fleet rather than that no operator is at its post (#655)', () => {
  render(<GmWolfDecisionSummary summary={{ ...pending,
    commandAndControl: { status: 'unavailable', actors: [], reason: 'aegis-in-other-part' },
  }} currentStep="targeting" players={players} available />);
  const region = screen.getByRole('region', { name: 'Current attack choices' });
  expect(within(region).getByRole('group', { name: 'Command and Control decisions' }))
    .toHaveTextContent('AEGIS is in the other part of the fleet');
  expect(region).not.toHaveTextContent('No Executive Officer at the current AEGIS command post');
});

// #635: nobody holds the Battle Sheet to assign dice locked earlier; the summary names the hold and its remedy.
it('names a range held for a former Battle Sheet operator and the facilitator release that clears it', () => {
  render(<GmWolfDecisionSummary summary={{ ...pending,
    range: { range: 'long-range', status: 'targets-required', actors: [{ uid: 'private-eo-uid', connected: true }],
      actionCount: 1, selectedActionCount: 1, reason: 'lock-holder-not-operator' },
  }} currentStep="long-range" players={players} available />);
  const row = screen.getByRole('group', { name: 'Long Range decisions' });
  expect(row).toHaveTextContent('Nobody holds the Battle Sheet to assign these locked dice');
  expect(row).toHaveTextContent('Release range resolves the locked dice with no targets');
});

// #635 (batch C risk review 3, R3-S1): a seated operator who is offline or away
// still holds the locked dice; the summary names them and why Release range waits.
it('names the absent seated operator who still holds a range\'s locked dice', () => {
  render(<GmWolfDecisionSummary summary={{ ...pending,
    range: { range: 'long-range', status: 'targets-required', actors: [{ uid: 'private-eo-uid', connected: false }],
      actionCount: 1, selectedActionCount: 1, reason: 'lock-holder-away' },
  }} currentStep="long-range" players={players} available />);
  const row = screen.getByRole('group', { name: 'Long Range decisions' });
  expect(row).toHaveTextContent('The seated operator holding these locked dice is away or offline');
  expect(row).toHaveTextContent('A replacement role frees their seat for Release range');
  expect(row).toHaveTextContent('Mira // Reconnect pending');
});

// #596: a range with no AEGIS dice waits only for the operator to aim the support weapons;
// the GM reads that wait as its own reason rather than as automatic progress.
// #596 (0.6.1): a support-only range waiting on support holders names them and their craft, and a range held
// on a support record it cannot read says so, instead of reading as automatic progress.
it('names the support holders a support-only range waits for, and a range held on a support record', () => {
  const { rerender } = render(<GmWolfDecisionSummary summary={{ ...pending,
    range: { range: 'short-range', status: 'pending', actors: [{ uid: 'private-eo-uid', connected: true }],
      actionCount: 0, reason: 'support-choices-pending', supportHolders: [
        { uid: 'private-eo-uid', connected: false, sourceId: 'boa' },
        { uid: 'unknown-uid', connected: true, sourceId: 'pdf-escort-fighter-wing' }] },
  }} currentStep="short-range" players={players} available />);
  const row = screen.getByRole('group', { name: 'Short Range decisions' });
  expect(row).toHaveTextContent('Waiting for support choices from their holders');
  expect(row).toHaveTextContent('Mira // Boa // Reconnect pending');
  expect(row).toHaveTextContent('Assigned player // P.D.F. Escort Fighter Wing // Connected at last server update');
  expect(row).not.toHaveTextContent('The server is committing legal progress');

  rerender(<GmWolfDecisionSummary summary={{ ...pending,
    range: { range: 'short-range', status: 'pending', actors: [{ uid: 'private-eo-uid', connected: true }],
      actionCount: 0, reason: 'support-record-unreadable' },
  }} currentStep="short-range" players={players} available />);
  expect(screen.getByRole('group', { name: 'Short Range decisions' }))
    .toHaveTextContent('A support choice record for this range cannot be read // the range is held');
});

it('names a support-only range that waits for the operator to aim the support weapons', () => {
  render(<GmWolfDecisionSummary summary={{ ...pending,
    range: { range: 'short-range', status: 'pending', actors: [{ uid: 'private-eo-uid', connected: true }],
      actionCount: 0, reason: 'support-targets-pending' },
  }} currentStep="short-range" players={players} available />);
  const row = screen.getByRole('group', { name: 'Short Range decisions' });
  expect(row).toHaveTextContent('Support weapons need targets from the Battle Sheet operator');
  expect(row).not.toHaveTextContent('The server is committing legal progress');
});

// #596 (0.6.2, N3 and B4): the decision row names each cause that holds the range, not automatic progress.
it.each([
  ['aegis-maintenance-unreadable', 'The AEGIS maintenance record cannot be read // the range is held'],
  ['support-state-unreadable', 'A support state for this attack cannot be read // the range is held'],
  ['support-holder-ambiguous', 'Two players hold one support role // the range is held'],
  // 0.6.3 (release security review N1; #596 item 4): each newly named cause.
  ['escape-record-unreadable', 'A player escape record cannot be read // the range is held'],
  ['support-launch-unrecorded', 'A launched craft has no matching launch choice // the range is held'],
  ['support-custody-missing', 'A launched craft has no custody record // the range is held'],
  ['support-choice-mismatch', 'A support choice no longer matches its craft // the range is held'],
  ['aegis-damage-unreadable', 'The AEGIS damage record cannot be read // the range is held'],
  ['aegis-upgrades-unreadable', 'The AEGIS upgrade record cannot be read // the range is held'],
] as const)('names the range hold %s in the decision row', (reason, text) => {
  render(<GmWolfDecisionSummary summary={{ ...pending,
    range: { range: 'short-range', status: 'pending', actors: [{ uid: 'private-eo-uid', connected: true }], reason },
  }} currentStep="short-range" players={players} available />);
  const row = screen.getByRole('group', { name: 'Short Range decisions' });
  expect(row).toHaveTextContent(text);
  expect(row).not.toHaveTextContent('The server is committing legal progress');
});
