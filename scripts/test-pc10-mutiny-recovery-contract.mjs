// #651: the Base full-game runner's mutiny recovery. The server swaps a seated
// printed captain with the replacement officer, and refuses the printed captain
// as its own replacement ("The replacement captain has no swappable core role").
import assert from 'node:assert/strict';
import test from 'node:test';
import * as recovery from './pc10-mutiny-recovery.mjs';

// The 13-player Base roster, in the order the session fixture seats it.
const ROSTER = ['admiral', 'executive-officer', 'wing-commander', 'dione-engineer', 'dione-president',
  'icebreaker-engineer', 'icebreaker-miner', 'shepherd-engineer', 'shepherd-scientist', 'quellon-engineer',
  'quellon-explorer', 'refinery-124-engineer', 'refinery-124-pdf-colonel'];
const SHIP_OF = { admiral: 'aegis', 'executive-officer': 'aegis', 'wing-commander': 'aegis' };
const shipForRole = (roleId) => SHIP_OF[roleId] ?? roleId.replace(/-(engineer|president|miner|scientist|explorer|pdf-colonel)$/, '');
const CAPTAIN = { aegis: 'admiral', dione: 'dione-captain', shepherd: 'shepherd-captain' };
const uidOf = (roleId) => `uid-${roleId}`;

test('the AEGIS replacement captain is an officer other than its printed captain, the seated Admiral', () => {
  const officer = recovery.chooseReplacementCaptain({ shipId: 'aegis', roles: ROSTER, shipForRole,
    captainRoleId: CAPTAIN.aegis, uidOf, escapedUids: new Set(), priorCaptainUid: undefined });
  assert.equal(shipForRole(officer), 'aegis');
  assert.notEqual(officer, 'admiral', 'The server refuses the printed captain as its own replacement.');
  assert.equal(officer, 'executive-officer');
});

test('an escaped officer or the currently appointed captain is never chosen', () => {
  const officer = recovery.chooseReplacementCaptain({ shipId: 'aegis', roles: ROSTER, shipForRole,
    captainRoleId: CAPTAIN.aegis, uidOf, escapedUids: new Set([uidOf('executive-officer')]), priorCaptainUid: undefined });
  assert.equal(officer, 'wing-commander');
  const acting = recovery.chooseReplacementCaptain({ shipId: 'shepherd', roles: ROSTER, shipForRole,
    captainRoleId: CAPTAIN.shepherd, uidOf, escapedUids: new Set(), priorCaptainUid: uidOf('shepherd-engineer') });
  assert.equal(acting, 'shepherd-scientist', 'A sparse ship appoints a different acting captain.');
  const none = recovery.chooseReplacementCaptain({ shipId: 'aegis', roles: ROSTER, shipForRole, captainRoleId: CAPTAIN.aegis,
    uidOf, escapedUids: new Set([uidOf('executive-officer'), uidOf('wing-commander')]), priorCaptainUid: undefined });
  assert.equal(none, undefined, 'With only the captain left there is no replacement.');
});

test('after a role swap each role label names its new holder, browser members included', () => {
  const roles = [...ROSTER];
  const players = ROSTER.map(uidOf);
  const browserRoles = ['admiral', 'shepherd-scientist'];
  const admiralPage = { page: 'admiral-browser' };
  const members = { admiral: admiralPage, 'shepherd-scientist': { page: 'scientist-browser' } };
  recovery.applyCaptainRoleSwap({ roles, browserRoles, members, captainRoleId: 'admiral', officerRoleId: 'executive-officer' });
  const byRole = (roleId) => players[roles.indexOf(roleId)];
  assert.equal(byRole('admiral'), uidOf('executive-officer'), 'The former Executive Officer now holds the Admiral.');
  assert.equal(byRole('executive-officer'), uidOf('admiral'), 'The former Admiral now holds the Executive Officer.');
  assert.equal(members['executive-officer'], admiralPage, 'The former Admiral\'s browser acts as the Executive Officer.');
  assert.equal(Object.hasOwn(members, 'admiral'), false, 'The new Admiral acts over HTTP.');
  assert.deepEqual(browserRoles, ['executive-officer', 'shepherd-scientist']);
  assert.deepEqual([...roles].sort(), [...ROSTER].sort(), 'No role is lost or duplicated.');
});
