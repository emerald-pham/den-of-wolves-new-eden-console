import { describe, expect, it } from 'vitest';
import {
  CAPYBARA_SHARED_OBJECTIVE,
  COMMON_ROLE_RULES,
  roleBriefFor,
  serializedRoleBrief,
} from './roleBriefs';
import { VOYAGE_33_MOTIVATION } from './voyageArrival';

describe('role brief projection', () => {
  it('provides a private brief for every configured role', () => {
    const roleIds = [
      'admiral', 'executive-officer', 'wing-commander',
      'dione-captain', 'dione-engineer', 'dione-president',
      'icebreaker-captain', 'icebreaker-engineer', 'icebreaker-miner',
      'shepherd-captain', 'shepherd-engineer', 'shepherd-scientist',
      'quellon-captain', 'quellon-engineer', 'quellon-explorer',
      'refinery-124-captain', 'refinery-124-engineer', 'refinery-124-pdf-colonel',
      'joint-engineering-quellon-refinery', 'joint-engineering-shepherd-icebreaker',
      'capybara-captain', 'capybara-recycler', 'press-officer',
      'wolf-commander', 'comms-officer', 'vip-host', 'commissar',
      'rosal-militia-leader', 'doctor', 'pdf-fighter-ace',
      'gorgoneion-captain', 'capybara-small-captain', 'warrior-captain', 'vulcan-captain',
    ];

    for (const roleId of roleIds) {
      expect(roleBriefFor(roleId), roleId).toMatchObject({ roleId });
    }
  });

  it('serializes an allowlist record for the assigned UID only', () => {
    const record = serializedRoleBrief('s1', 'alice', 'admiral', 4);
    expect(record).toEqual(expect.objectContaining({
      type: 'role-brief',
      sessionId: 's1',
      assignmentUid: 'alice',
      visibleToUids: ['alice'],
      roleId: 'admiral',
      setupRevision: 4,
      commonRules: COMMON_ROLE_RULES,
      ownedCraftIds: [],
    }));
    expect(JSON.stringify(record)).not.toContain('wolf-agent');
    expect(serializedRoleBrief('s1', 'alice', 'unknown-role', 4)).toBeUndefined();
  });

  it('keeps replacement briefs private and free of loyalty data', () => {
    const record = serializedRoleBrief('s1', 'alice', 'wolf-commander', 5);
    expect(record).toMatchObject({
      roleId: 'wolf-commander',
      assignmentUid: 'alice',
      visibleToUids: ['alice'],
    });
    expect(JSON.stringify(record)).not.toContain('loyalty');
    expect(JSON.stringify(record)).not.toContain('wolf-agent');
  });

  it('projects only the assigned role’s active craft', () => {
    const record = serializedRoleBrief('s1', 'alice', 'wing-commander', 4, {
      activeRoleIds: ['admiral', 'wing-commander'],
    });
    expect(record?.ownedCraftIds).toEqual([
      'starlight', 'fighter-wing-alpha', 'fighter-wing-bravo',
    ]);
    expect(record?.ownedCraftIds).not.toContain('pallas');
  });

  it('uses the authoritative Capybara common-rules variant when requested by setup', () => {
    const base = serializedRoleBrief('s1', 'alice', 'capybara-captain', 1);
    const expansion = serializedRoleBrief('s1', 'alice', 'capybara-captain', 1, {
      capybaraExpansion: true,
    });
    expect(base?.commonRules).not.toContain('d8');
    expect(expansion?.commonRules).toContain('d8');
    expect(expansion?.commonRules).toContain('Scrap');
  });

  it('keeps distinct Capybara duties and one shared S.A.N. objective in recipient-only briefs', () => {
    const captain = serializedRoleBrief('s1', 'captain', 'capybara-captain', 1, {
      capybaraExpansion: true,
    });
    const recycler = serializedRoleBrief('s1', 'recycler', 'capybara-recycler', 1, {
      capybaraExpansion: true,
    });

    expect(captain).toMatchObject({ assignmentUid: 'captain', visibleToUids: ['captain'] });
    expect(captain?.text).toContain('Macaw');
    expect(captain?.text).not.toContain('Boa');
    expect(captain?.text).toContain(CAPYBARA_SHARED_OBJECTIVE);

    expect(recycler).toMatchObject({ assignmentUid: 'recycler', visibleToUids: ['recycler'] });
    expect(recycler?.text).toContain('Boa');
    expect(recycler?.text).not.toContain('Macaw');
    expect(recycler?.text).toContain(CAPYBARA_SHARED_OBJECTIVE);
  });

  it('adds Voyage 33-0 motivation only to entitled private role briefs', () => {
    expect(serializedRoleBrief('s1', 'alice', 'refinery-124-captain', 1)?.voyage33Motivation).toBeUndefined();
    expect(serializedRoleBrief('s1', 'alice', 'refinery-124-captain', 1, { voyage33Admitted: true }))
      .toMatchObject({ voyage33Motivation: VOYAGE_33_MOTIVATION });
    expect(serializedRoleBrief('s1', 'alice', 'doctor', 1, { voyage33Admitted: true }))
      .toMatchObject({ voyage33Motivation: VOYAGE_33_MOTIVATION });
    expect(serializedRoleBrief('s1', 'alice', 'admiral', 1, { voyage33Admitted: true }))
      .not.toHaveProperty('voyage33Motivation');
  });
});

// #681 round 3: the Warrior brief names what away-mission salvage can add and the repair drones' cost and limit.
it('tells the Warrior Captain about food or water from away-mission salvage and the drones\' six-material, two-console limits', () => {
  const text = roleBriefFor('warrior-captain')!.text;
  expect(text).toMatch(/away missions[^.]*food or water/);
  expect(text).toMatch(/repair drones spend six materials to mend up to two consoles/);
  expect(text).not.toMatch(/\bturns?\b/i);
});

// #681 round 4: the Comms Officer brief states its reach in the catalog's "no more than" form, like its server refusal.
it('tells the Comms Officer to scout no more than one jump from AEGIS each cycle', () => {
  const text = roleBriefFor('comms-officer')!.text;
  expect(text).toMatch(/^Scout one system no more than one jump from AEGIS each cycle\./);
  expect(text).not.toMatch(/within one jump/);
});
