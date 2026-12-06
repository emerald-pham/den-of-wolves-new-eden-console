import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPc07ExplicitLoyaltyAssignments, buildPc07PinnedLoyaltyAssignments } from './pc07-explicit-loyalty-setup.mjs';

const roles = Array.from({ length: 20 }, (_, index) => `role-${index + 1}`);
const choice = {
  wolfAgentRoleId: 'role-6',
  wolfCultRoleId: 'role-2',
  intelligenceAgentRoleId: 'role-5',
};

test('builds a complete 20-player authored optional loyalty roster by occupied core role', () => {
  const assignments = buildPc07ExplicitLoyaltyAssignments(roles, choice);
  assert.equal(assignments.length, 20);
  assert.deepEqual(assignments.find((entry) => entry.roleId === 'role-6'), {
    roleId: 'role-6', kind: 'wolf-agent', suspicion: 0,
  });
  assert.deepEqual(assignments.find((entry) => entry.roleId === 'role-2'), {
    roleId: 'role-2', kind: 'wolf-cult', suspicion: 15,
  });
  assert.deepEqual(assignments.find((entry) => entry.roleId === 'role-5'), {
    roleId: 'role-5', kind: 'intelligence-agent', suspicion: 6,
  });
  assert.ok(assignments.filter((entry) => entry.kind === 'fleet-loyalist').every((entry) => entry.suspicion === 0));
});

test('rejects a partial, duplicated, or Wolf Cult-ineligible setup', () => {
  assert.throws(() => buildPc07ExplicitLoyaltyAssignments(roles.slice(0, 13), choice), /two-Wolf setup/i);
  assert.throws(() => buildPc07ExplicitLoyaltyAssignments(roles, {
    ...choice, intelligenceAgentRoleId: 'role-6',
  }), /three distinct occupied roles/i);
  assert.throws(() => buildPc07ExplicitLoyaltyAssignments(roles, {
    ...choice, wolfCultRoleId: 'missing-role',
  }), /occupied core role/i);
});

// #617 (0.5.99): a live proof pins the cards its browser members hold instead of taking the random
// deal, so its verdict does not depend on which card the server dealt.
test('pins a Wolf agent and an Intelligence Agent on a one-Wolf roster, every other role a Fleet loyalist', () => {
  const nine = roles.slice(0, 9);
  const assignments = buildPc07PinnedLoyaltyAssignments(nine, { 'role-3': 'wolf-agent', 'role-7': 'intelligence-agent' });
  assert.deepEqual(assignments, nine.map((roleId) => ({ roleId,
    kind: roleId === 'role-3' ? 'wolf-agent' : roleId === 'role-7' ? 'intelligence-agent' : 'fleet-loyalist',
    suspicion: roleId === 'role-7' ? 6 : 0 })));
});

test('refuses a pinned card for an unoccupied role, a card it cannot set, or no Wolf beside an Intelligence Agent', () => {
  const nine = roles.slice(0, 9);
  assert.throws(() => buildPc07PinnedLoyaltyAssignments(nine, { 'role-12': 'wolf-agent' }), /occupied core role/i);
  assert.throws(() => buildPc07PinnedLoyaltyAssignments(nine, { 'role-3': 'wolf-cult' }), /cannot pin/i);
  assert.throws(() => buildPc07PinnedLoyaltyAssignments(nine, { 'role-7': 'intelligence-agent' }), /needs a Wolf agent/i);
});
