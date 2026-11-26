import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACTION_ADMISSION } from './actionAdmission';

/**
 * #480: the fleet politics actions write their receipts only through the
 * command-receipt module, under their declared admission rows. The shared
 * adoption test then holds each of them to having no inline actor, hold or
 * revision check.
 */
const POLITICS_FAMILIES: Readonly<Record<string, readonly string[]>> = {
  amnesty: ['createWolfAmnestyOffer', 'respondToWolfAmnesty', 'recordWolfAmnestyConsequence'],
  arrest: ['calculateArrestPosse', 'resolveArrestPosse', 'resolveArrestCaseDisposition'],
  press: [
    'publishPressDispatch', 'dismissPressDispatch', 'setPressEnabled', 'relayPdfColonelNews',
    'publishAdmiralDirectiveCommand',
  ],
  election: ['configurePresidentialElection', 'castPresidentialBallot', 'resolvePresidentialElection'],
  'VIP Host visit': ['attestVipHostVisit'],
  'Wolf Commander address': ['publishWolfCommanderAddress'],
  'facilitator politics records': [
    'recordCivilUnrestResolution', 'acknowledgeWolfHackingAlert', 'deliverWolfCultIntelligence', 'startWolfConsoleVisit',
  ],
  'Wolf agent actions': [
    'investigateAsIntelligenceAgent', 'resolveWolfConsoleSabotage', 'submitWolfHomingBeacon', 'submitWolfIntelligence',
    'submitWolfSupplySabotage',
  ],
  'President office': ['recordPresidentActionCommand', 'recordPresidentialVisit', 'updatePoliticalCapital'],
  'Civil Unrest grievance and Android proof': ['submitCivilUnrestGrievance', 'revealAndroidProof'],
  'Wolf attack facilitator timing': [
    'setWolfAttackWindow', 'stageWolfAttackPreparation', 'advanceWolfAttackToLongRange',
  ],
  'Wolf Commander combat': [
    'commitWolfCommanderAttackDial', 'applyWolfCommanderTargetRerolls', 'finishWolfCommanderTargetingRerolls',
    'applyWolfCommanderRangeTargetAdjustment',
  ],
  'Wolf boarding defence': ['commitWolfBoardingDefenceChoice'],
  'AEGIS Wolf range choices': [
    'commitWolfRangeActionChoice', 'assignWolfRangeTargets', 'commitWolfFighterRangeActionChoice',
  ],
  'Wolf escort range choice': ['commitWolfEscortRangeActionChoice'],
  'Wolf support and Force Field choices': ['commitWolfRangeSupportActionChoice', 'commitWolfForceFieldChoice'],
  'Wolf fighter launch pass': ['passWolfFighterLaunchChoice'],
  'unrest alert and mutiny recovery': ['dismissUnrestAlert', 'resolveShipMutiny'],
  'Commissar purge': ['consentCommissarPurge', 'applyCommissarPurge'],
  'VIP card transfer': ['transferVipCard'],
  'Wolf boarding special choice': ['commitWolfBoardingSpecialChoice'],
  'Wolf attack aftermath': ['resolveWolfAttackAftermath'],
  'VIP Lounge draw and unrest reroll': ['drawVipCard', 'rerollVipUnrest'],
  'Wolf attack declaration': ['declareWolfAttack'],
};

/** Split-out politics action modules, read beside the main callables file. */
const SPLIT_MODULE_FILES: readonly string[] = ['wolfAttackAftermathCallable.ts'];

/**
 * Each exported callable in the main callables file or a split-out politics
 * module, with its source block. A block ends at the callable's closing line,
 * so helpers declared after it are not read as part of it.
 */
function callableBlocks(): ReadonlyMap<string, string> {
  return new Map(['index.ts', ...SPLIT_MODULE_FILES].flatMap((file) => readFileSync(join(__dirname, file), 'utf8')
    .split(/\n(?=export const )/)
    .map((block) => [/^export const (\w+)/.exec(block)?.[1] ?? '?', block.split(/\n\}\);\n/)[0]!] as const)));
}

describe('fleet politics actions on the command-receipt module', () => {
  const blocks = callableBlocks();

  it.each(Object.entries(POLITICS_FAMILIES))('the %s family is declared and runs through the module', (_family, names) => {
    const off = names.filter((name) => !(name in ACTION_ADMISSION) ||
      !/\brunCommandReceipt\(/.test(blocks.get(name) ?? '') ||
      /\bcommandReceiptRef\(|\breplayBoundCommand\(/.test(blocks.get(name) ?? ''));
    expect(off).toEqual([]);
  });

  it('records in its row any authorization a politics action runs beyond its actor paths', () => {
    // The module then refuses to run such an action without its authorize.
    const unrecorded = Object.values(POLITICS_FAMILIES).flat().filter((name) =>
      /\bauthorize:/.test(blocks.get(name) ?? '') &&
      !('handlerAuthorization' in (ACTION_ADMISSION[name as keyof typeof ACTION_ADMISSION] ?? {})));
    expect(unrecorded).toEqual([]);
  });
});
