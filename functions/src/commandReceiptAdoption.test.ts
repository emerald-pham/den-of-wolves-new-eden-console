import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACTION_ADMISSION } from './actionAdmission';

/**
 * #479: an action that runs through the command-receipt module has its declared
 * actor, Wolf-attack hold and revision rule enforced there, so its handler
 * carries no copy of those checks.
 */
const INLINE_ADMISSION_CHECK: ReadonlyArray<readonly [string, RegExp]> = [
  ['active-player check', /\bisActivePlayer\(/],
  ['connection check', /\.get\('connected'\)/],
  ['Wolf-attack hold', /\bwolfAttackBlocksNormalMovement\(/],
  ['Wolf-attack hold', /\brequireWolfAttackMovementReleased\(/],
  ['revision comparison', /expectedRevision\s*[!=]==|[!=]==\s*[\w.]*expectedRevision\b/],
  // #483: every revision field an action compares with another value, not only
  // expectedRevision, is declared to the module (`revision.fields`), which
  // compares it. Checking that an optional request field was sent is parsing.
  ['further revision comparison', /expected(?!Revision\b)\w*Revision\s*[!=]==(?!\s*undefined\b)|(?<!undefined\s*)[!=]==\s*[\w.]*expected(?!Revision\b)\w*Revision\b/],
  // requireConsoleAuthority repeats the escape and live GM-instance checks a
  // declared actor path makes; these actions keep only the console checks.
  ['escape or GM-instance check inside console authority', /\brequireConsoleAuthority\(/],
  ['escape check', /\brequirePlayerShipActionAuthority\(|\bplayerEscapeState\(/],
  ['GM-instance check', /\bisLiveGmInstance\(/],
];

/**
 * An action whose own subject is what a check pattern reads. fleeDestroyedShip
 * resolves the caller's destroyed-ship escape, so reading that escape state is
 * its domain step; its declared row, not the handler, admits the caller.
 * resolveShipMutiny checks that the outgoing and incoming captains, not the
 * facilitator calling it, are active and not escaping.
 */
const DOMAIN_READS: Readonly<Record<string, readonly string[]>> = {
  fleeDestroyedShip: ['escape check'],
  resolveShipMutiny: ['active-player check', 'escape check'],
  // #483: these compare a stored reply or saved visit with the request when a
  // retry replays, which is the receipt's own binding, not a revision rule.
  sendScoutTaxiCourier: ['further revision comparison'],
  setEmergencyTimerPaused: ['further revision comparison'],
  // Escape applies to the Highwall and Boa shuttle sources but never to the
  // Gorgoneion Missile Array, which shares the row, so the row cannot declare
  // it; `authorize` refuses it for a shuttle source only (#480, risk review 2 S1).
  commitWolfRangeSupportActionChoice: ['escape check'],
};

/**
 * #483 (spec review 2, a1): module actions whose declared row admits the caller
 * without the holder or actor check the action needs, which instead runs by
 * hand in `preconditions` or the domain step. #469: none is left; each such
 * rule is declared in its row (`actorAfterReceipt`) and run by the module after
 * the receipt (the admission's `authorizeAfterReceipt`), so the list is empty
 * and may not grow.
 */
const ACTOR_CHECKED_AFTER_RECEIPT: Readonly<Record<string, string>> = {};

/**
 * #469: the actions whose actor rule runs after the receipt: an exact retry
 * replays before it, so a former holder still reads back a command they
 * committed, while a new command is refused by it with its original code and
 * wording. Each declares the rule in its row and hands it to the module.
 */
const ACTOR_RULE_AFTER_RECEIPT: readonly string[] = [
  'requestShuttleDeparture',
  'beginShuttleTransit',
  'evacuateShuttleSurvivorsCommand',
  'retargetShuttleTransit',
  'completeShuttleArrival',
  'transferShuttleCargoCommand',
  'rechargeHostConsoleFromShuttle',
  'repairConsolesFromBlacksmith',
  'repairConsolesFromChacau',
  'recycleWithBoa',
  'upgradeEndeavourFieldTargets',
  'sendScoutTaxiTransfer',
  'sendScoutTaxiCourier',
  'chooseBoaMissionReclamationOpportunity',
  'submitWolfHomingBeacon',
  'submitWolfIntelligence',
  'submitWolfSupplySabotage',
  'commitPdfFighterAceCombat',
  'discardPrivateMissionCard',
];

/** Split-out action modules that import the command-receipt module directly (#467). */
const SPLIT_MODULE_FILES: readonly string[] = [
  'allyRepairCallable.ts', 'warriorRepairDronesCallable.ts', 'gorgoneionRepairDronesCallable.ts',
  'maliadesCallable.ts', 'baseCapybaraCargoTransferCallable.ts', 'shuttleArrivalCallable.ts',
  'wolfAttackAftermathCallable.ts', 'boaMissionReclamationCallable.ts', 'gorgoneionMissionSupportCallable.ts',
  'endeavourResearchWriter.ts', 'endeavourScienceDeviceWriter.ts', 'endeavourEcmDeviceWriter.ts',
  'wolfAgentDetectorWriter.ts',
  'smallShipJump.ts',
];

/**
 * Each exported callable in the main callables file, or in a split-out action
 * module, that runs the command-receipt module, with a receipt or, for an
 * action that keeps none, through its receipt-less entry.
 */
function moduleCallables(): ReadonlyArray<readonly [string, string]> {
  return ['index.ts', ...SPLIT_MODULE_FILES].flatMap((file) => topLevelBlocks(readFileSync(join(__dirname, file), 'utf8'))
    // A call may name its reply type: runCommandReceipt<Reply | StaleReply>(...).
    // A split-out module may export a factory, createXCallable, for callable x.
    .filter((block) => /^export (?:const |function create\w+Callable\()/.test(block) &&
      RUNS_MODULE.test(block))
    .map((block) => [callableName(block), block] as const));
}

/** A call into the command-receipt module's envelope, with or without a receipt. */
const RUNS_MODULE = /\brunCommand(?:Receipt|WithoutReceipt)\s*[<(]/;

/**
 * A source file's top-level declarations. Each block ends at the next one, so
 * a helper declared after a callable is not read as part of it.
 */
function topLevelBlocks(source: string): readonly string[] {
  return source.split(/\n(?=(?:export )?(?:const|let|function|async function|type|interface|class) )/);
}

/** The attack predicate a Wolf-attack hold refuses on. */
const ATTACK_PREDICATE = /\bwolfAttackBlocksNormalMovement\(|\brequireWolfAttackMovementReleased\(/;

/** A source file's top-level functions that refuse while an attack blocks movement: its hold helpers. */
function holdHelpers(source: string): readonly string[] {
  return topLevelBlocks(source)
    .filter((block) => /^(?:async )?function \w+/.test(block) && ATTACK_PREDICATE.test(block) &&
      /\bthrow\b|\bprecondition\(/.test(block))
    .map((block) => /^(?:async )?function (\w+)/.exec(block)![1]!);
}

/**
 * The hold helpers a callable calls itself, outside the Wolf-attack exception
 * predicate it declares to the module (`wolfAttackException:`), which the
 * module runs as the row's hold.
 */
function inlineHoldHelpers(block: string, helpers: readonly string[]): readonly string[] {
  const own = block.replace(/^\s*wolfAttackException:.*$/gm, '');
  return helpers.filter((helper) => new RegExp(`\\b${helper}\\(`).test(own));
}

/** The hold helpers of the files the module-callable scan reads. */
function moduleHoldHelpers(): readonly string[] {
  return ['index.ts', ...SPLIT_MODULE_FILES].flatMap((file) => holdHelpers(readFileSync(join(__dirname, file), 'utf8')));
}

/**
 * #470: module actions that call a hold helper themselves, beside the exception
 * predicate the module runs, each with why. Neither refuses anything the
 * declared predicate admits on a new command.
 */
const HOLD_HELPER_CALLED_BY_DESIGN: Readonly<Record<string, string>> = {
  sendScoutTaxiCourier: 'a replay re-checks the hold before re-running its saved plan, as its receipt binding ' +
    'always did; a new command meets it as the declared exception',
  resolveWolfAttackAftermath: 'carried Scrap from a replaced attack checks the hold after its custody, as before; ' +
    'its row is a named exception whose predicate admits it',
};

/** The callable an exported block declares: its constant, or the callable its factory makes. */
function callableName(block: string): string {
  const constant = /^export const (\w+)/.exec(block)?.[1];
  if (constant) return constant;
  const factory = /^export function create(\w)(\w*)Callable\(/.exec(block);
  return factory ? `${factory[1]!.toLowerCase()}${factory[2]}` : '?';
}

/**
 * #482: session, seat, setup and facilitator actions moved onto the module, one
 * family at a time. Each must be declared, run the module, and keep none of the
 * hand-written receipt, replay, legacy request-id or facilitator checks.
 */
const MOVED_TO_MODULE: Readonly<Record<string, readonly string[]>> = {
  casting: ['setShipPreference', 'assignRole', 'releaseRole'],
  'facilitator records': [
    'setFacilitatorCensusNote', 'recordApproachingVesselResponse', 'recordZealotryResponse', 'setDiseaseQuarantine',
  ],
  'facilitator authoring': ['authorArbourVision', 'transitionCrisis', 'setCandidatePlanCheckpoint'],
  replacement: ['setReplacementEligibility', 'assignReplacementRole'],
  'away-mission discards': ['openPrivateMissionDiscards', 'discardPrivateMissionCard'],
  'facilitator rule calls': ['authorFacilitatorRuleCall'],
  'Voyage 33-0 admission': ['admitVoyage33'],
  'fleet partition': ['confirmFleetPartition'],
  'emergency timer': ['setEmergencyTimerPaused'],
  'dice rolls': ['rollDice'],
  'setup and start': ['confirmSetup', 'startGame'],
  'away-mission card deal': ['dealPrivateInitialCards'],
  'cycle advance': ['advanceTurn'],
  seats: ['claimSeat', 'releaseSeat'],
  'facilitator responsibility': ['setFacilitatorResponsibility'],
  // #480's loyalty assignment, moved with the other older-receipt actions.
  'loyalty assignment': ['assignLoyalty'],
  'GM kicks': ['kickPlayer', 'kickGmInstance'],
  'cycle briefing clear': ['clearTurnAdvanceInterstitial'],
  'Union craft starting host': ['setUnionCraftStartingHost'],
  // #480's population alert dismissal and fleet group notes.
  'population alert dismissal': ['dismissPopulationAlert'],
  'fleet group notes': ['sendFleetGroupMessage'],
};

/**
 * #470 (risk review 3, S2): actions that keep no command receipt and run on the
 * module's receipt-less entry, so their declared actor, Wolf-attack hold and
 * revision rule are enforced there rather than inline.
 */
const RECEIPTLESS_ON_MODULE: Readonly<Record<string, readonly string[]>> = {
  'airspace phase and window': ['beginOpenAirspacePhase', 'extendAirspaceWindow'],
};

/**
 * Callables whose export hands the request to a handler factory in a split-out
 * module; the factory is read as part of the callable.
 */
const SPLIT_HANDLERS: Readonly<Record<string, readonly [file: string, factory: string]>> = {
  clearTurnAdvanceInterstitial: ['turnInterstitialCallable.ts', 'createTurnInterstitialHandler'],
  setUnionCraftStartingHost: ['unionCraftSetupCallable.ts', 'createUnionCraftStartingHostHandler'],
};

/**
 * #482: the actions that keep their own receipt path instead of the module.
 * Each is a declared exception, with its reason, in its admission row. #481:
 * Voyage 33-0 movement and the away-mission lifecycle keep their domain
 * receipts too; each is read with its split-out module.
 */
const OWN_RECEIPT_EXCEPTIONS: Readonly<Record<string, string | undefined>> = {
  // #481 part 6: permissioned dismantling and same-table trades key their
  // retries on a domain record, not a command receipt; see each row's reason.
  acceptSameTableTradeOffer: 'sameTableTradeCallable.ts',
  applyPermissionedDismantling: 'permissionedDismantlingCallable.ts',
  attestPlayerHeldTokenBaseline: 'sameTableTradeCallable.ts',
  // #483: the casting companion keeps its receipts inside its casting workspace.
  castingCompanionCommand: 'castingCompanionCallable.ts',
  commitAwayMissionLifecycleCommand: 'awayMissionLifecycleCallable.ts',
  consentToPermissionedDismantling: 'permissionedDismantlingCallable.ts',
  createSameTableTradeOffer: 'sameTableTradeCallable.ts',
  createSession: undefined,
  declinePermissionedDismantling: 'permissionedDismantlingCallable.ts',
  dockVoyage33: 'voyage33MovementCallable.ts',
  // Ring/Nebula/Station candidate paths (PC10.6 R1/R2): ported with the
  // preserved candidate's own request-bound receipt collection.
  executeCandidateAction: 'candidatePathsCallable.ts',
  jumpVoyage33: 'voyage33MovementCallable.ts',
  proposePermissionedDismantling: 'permissionedDismantlingCallable.ts',
  releaseGmInstance: undefined,
  revokePermissionedDismantlingConsent: 'permissionedDismantlingCallable.ts',
  selectCandidateEdition: 'candidatePathsCallable.ts',
};

/**
 * #483: a command receipt read, replayed or written by hand, outside the
 * module. Only the module, its fingerprint comparator, the declared
 * own-receipt exceptions and the named readers below may do it.
 */
const HAND_WRITTEN_RECEIPT = /\/commandReceipts\/|\bcommandReceiptRef\(|\breplayBoundCommand\(|\bcommandReceiptDisposition\(/;

/** Source files that may touch a command receipt by hand, each with why. */
const RECEIPT_FILES: Readonly<Record<string, string>> = {
  'commandReceipt.ts': 'the command-receipt module itself',
  'commandIdempotency.ts': 'the fingerprint comparator the module uses',
  'scoutResultCallable.ts': 'the automatic scout resolver only reads the receipt requestScout committed, to ' +
    'confirm the request it resolves; it writes no receipt',
};

/** Main-file declarations that build a declared exception's receipt path for it. */
const EXCEPTION_SUPPORT: Readonly<Record<string, string>> = {
  awayMissionLifecycleCallables: 'commitAwayMissionLifecycleCommand',
};

/** Each top-level declaration of a source file, by the name it declares. */
function namedBlocks(file: string): ReadonlyArray<readonly [string, string]> {
  return topLevelBlocks(readFileSync(join(__dirname, file), 'utf8'))
    .map((block) => [
      /^(?:export )?(?:const|let|function|async function|type|interface|class) (\w+)/.exec(block)?.[1] ?? '?', block,
    ] as const);
}

const HAND_WRITTEN_ENVELOPE: ReadonlyArray<readonly [string, RegExp]> = [
  ['receipt reference', /\bcommandReceiptRef\(/],
  ['receipt replay', /\breplayBoundCommand\(|\bvesselActionReceiptReply\(|\bcommandReceiptDisposition\(/],
  ['legacy request-id check', /\brejectForeignLegacyM1Command(BeforeReplay)?\(|\brejectLegacyEventReplay\(/],
  ['facilitator instance check', /\brequireFacilitatorInstance\(/],
];

/** One top-level declaration of a file, up to the next one. */
function declarationBlock(file: string, start: string): string | undefined {
  return topLevelBlocks(readFileSync(join(__dirname, file), 'utf8')).find((block) => block.startsWith(start));
}

/**
 * One callable's own source, up to the next top-level declaration, followed by
 * its split-out handler factory when its export only hands the request over.
 */
function callableBlock(name: string): string | undefined {
  const block = declarationBlock('index.ts', `export const ${name} `);
  const split = SPLIT_HANDLERS[name];
  if (!block || !split) return block;
  const [file, factory] = split;
  if (!block.includes(`${factory}(`)) return undefined;
  const handler = declarationBlock(file, `export function ${factory}(`);
  return handler === undefined ? undefined : `${block}\n${handler}`;
}

/**
 * #481: the ship, combat, shuttle and mission actions move onto the
 * command-receipt module one family at a time.
 */
const SHIP_FAMILIES: Readonly<Record<string, readonly string[]>> = {
  'facilitator ship counters': [
    'adjustShipResource', 'adjustShipUnrest', 'adjustShipPopulation', 'applyShipCounterSteps',
  ],
  'ship damage and stores': ['addShipDamage', 'repairAllShipDamage', 'scavengeDestroyedShipStores'],
  'attack-bound combat': [
    'launchAegisFighterWing', 'commitAegisEnrichedWarheadChoice', 'applyAegisCommandAndControl',
    'passAegisCommandAndControl', 'launchPdfEscortWing', 'grantPdfFighterAcePermission',
    'commitPdfFighterAceCombat', 'launchDioneMaliades',
  ],
  'audited repairs and shuttle service': [
    'repairConsolesFromBlacksmith', 'repairConsolesFromPhilia', 'repairConsolesFromMacaw',
    'repairConsolesFromChacau', 'repairConsolesFromAlly', 'transferShuttleCargoCommand',
    'rechargeHostConsoleFromShuttle',
  ],
  'ship console lock and facilitator movement': [
    'setShipConsoleLock', 'moveShipToLocation', 'adjudicateFailedJump',
  ],
  'crew ship jumps': ['jumpShip'],
  'shuttle departure, transit and evacuation': [
    'requestShuttleDeparture', 'beginShuttleTransit', 'evacuateShuttleSurvivorsCommand',
  ],
  'known-system sharing': ['shareKnownSystemDetails'],
  'scout requests': ['requestScout'],
  'Highwall mining': ['runHighwallMining'],
  'destroyed-ship escape and fleet red alert': ['fleeDestroyedShip', 'setFleetRedAlert'],
  'shuttle retarget': ['retargetShuttleTransit'],
  'small-ship repair drones': ['repairWarriorWithDrones', 'repairGorgoneionWithDrones'],
  'Maliades repair and base Capybara cargo': ['repairMaliades', 'transferBaseCapybaraCargo'],
  'shuttle arrival': ['completeShuttleArrival'],
  'Fighter Wing exchange': ['exchangeAegisFighterWings'],
  'Boa recycling': ['recycleWithBoa'],
  'Endeavour field upgrades': ['upgradeEndeavourFieldTargets'],
  'scout taxi transfer': ['sendScoutTaxiTransfer'],
  'hosted maintenance reroll': ['rerollHostedShipMaintenance'],
  'Boa mission reclamation choice': ['chooseBoaMissionReclamationOpportunity'],
  'ship confetti': ['popShipConfetti'],
  'scout taxi courier': ['sendScoutTaxiCourier'],
  'Gorgoneion mission support': ['applyGorgoneionMissionSupport'],
  'Endeavour research and science devices': [
    'advanceEndeavourResearchTrack', 'buildEndeavourScienceDevice', 'activateEndeavourEcmDevice',
  ],
  'Wolf Agent Detector test': ['runWolfAgentDetectorTest'],
  'fighter-wing correction': ['setFighterWingCount'],
  'Hummingbird harvest': ['rollHummingbirdHarvest', 'allocateHummingbirdHarvest'],
  'small-craft docking and maintenance': ['setSmallShipDocking', 'runSmallShipMaintenance'],
  'small-craft jump': ['jumpSmallShip'],
  'ship maintenance and rollback': ['runMaintenance', 'rollbackMaintenance'],
  'Voyage 33-0 maintenance and Vulcan labour': ['runVoyage33Maintenance', 'runVulcanAdditionalLabour'],
  'shuttle control transfer': ['transferShuttleControlCommand'],
};

/**
 * #481: actions that answer an exact retry before they draw entropy or spend a
 * rate limit do it through the module's read-only preflight
 * (`replayCommandReceipt`), not a hand-written receipt read and replay.
 */
const PREFLIGHT_THROUGH_MODULE: readonly string[] = [
  'runMaintenance', 'rerollHostedShipMaintenance', 'runVoyage33Maintenance',
  'rollHummingbirdHarvest', 'runSmallShipMaintenance',
];

const HAND_WRITTEN_REPLAY = HAND_WRITTEN_ENVELOPE
  .filter(([check]) => check === 'receipt reference' || check === 'receipt replay');

/**
 * A step that writes the transaction itself (a split-out module may name it
 * `transaction`), or commits `writes: []` while a helper writes for it. A
 * commit that genuinely changes nothing returns `NO_DOMAIN_WRITES`.
 */
const DIRECT_TRANSACTION_WRITE = /\b(?:tx|transaction)\.(?:set|update|delete|create)\(|\bwrites: \[\]/;

/** The text between a call or declaration's opening parenthesis at `open` and its matching close. */
function parenthesized(source: string, open: number): string | undefined {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (char === '(' || char === '{' || char === '[') depth += 1;
    else if (char === ')' || char === '}' || char === ']') {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, index);
    }
  }
  return undefined;
}

/** A parameter or argument list split at its top-level commas. */
function topLevelItems(list: string): readonly string[] {
  const items: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < list.length; index += 1) {
    const char = list[index];
    if (char === '(' || char === '{' || char === '[' || char === '<') depth += 1;
    else if (char === ')' || char === '}' || char === ']' || (char === '>' && list[index - 1] !== '=')) depth -= 1;
    else if (char === ',' && depth === 0) {
      items.push(list.slice(start, index));
      start = index + 1;
    }
  }
  if (list.slice(start).trim()) items.push(list.slice(start));
  return items.map((item) => item.trim());
}

/** A domain-writer parameter's position, and how a call hands it a writer. */
type WriterParameter = readonly [index: number, kind: 'writer' | 'defaults-to-tx' | 'object'];

/**
 * The domain-writer helpers of a source: each top-level function that takes a
 * `DomainWriter`, with the positions of those parameters and whether the
 * writer defaults to the transaction.
 */
function domainWriterHelpers(source: string): ReadonlyMap<string, readonly WriterParameter[]> {
  const helpers = new Map<string, readonly WriterParameter[]>();
  for (const block of topLevelBlocks(source)) {
    const name = /^(?:async )?function (\w+)/.exec(block)?.[1];
    if (!name) continue;
    const params = parenthesized(block, block.indexOf('('));
    if (params === undefined || !/\bDomainWriter\b/.test(params)) continue;
    helpers.set(name, topLevelItems(params).flatMap((param, index): WriterParameter[] => {
      if (/^\w+\??:\s*DomainWriter\s*=\s*(?:tx|transaction)$/.test(param)) return [[index, 'defaults-to-tx']];
      if (/^\w+\??:\s*DomainWriter$/.test(param)) return [[index, 'writer']];
      return /\bDomainWriter\b/.test(param) ? [[index, 'object']] : [];
    }));
  }
  return helpers;
}

const TRANSACTION = /^(?:tx|transaction)$/;

/**
 * The domain-writer helpers a callable hands its transaction as the writer,
 * so the helper writes the transaction for it instead of returning its writes.
 */
function helperTransactionWrites(
  block: string,
  helpers: ReadonlyMap<string, readonly WriterParameter[]>,
): readonly string[] {
  const found = new Set<string>();
  for (const [helper, writers] of helpers) {
    const call = new RegExp(`\\b${helper}\\(`, 'g');
    for (let match = call.exec(block); match; match = call.exec(block)) {
      const args = parenthesized(block, match.index + helper.length);
      if (args === undefined) continue;
      const items = topLevelItems(args);
      if (writers.some(([index, kind]) => kind === 'object'
        ? /\b\w+:\s*(?:tx|transaction)\b/.test(items[index] ?? '')
        : items[index] === undefined ? kind === 'defaults-to-tx' : TRANSACTION.test(items[index]!))) {
        found.add(helper);
      }
    }
  }
  return [...found];
}

/** Every action on the module: the main file, its split-out modules and its split-out handlers. */
function allModuleCallables(): ReadonlyArray<readonly [string, string]> {
  const split = Object.keys(SPLIT_HANDLERS).map((name) => [name, callableBlock(name) ?? ''] as const);
  return [...moduleCallables(), ...split];
}

/**
 * #483: a legacy unbound record is declared to the module (`unboundRecords`,
 * or `revisionKeyedUnboundRecords` for a record keyed by the revision it
 * commits) or its legacy request-id handling, never refused by hand.
 */
const HAND_LEGACY_REFUSAL = /\brejectLegacyEventReplay\(/;

/** The top-level declarations of a source that refuse a legacy record by hand. */
function handLegacyRefusals(source: string): readonly string[] {
  return topLevelBlocks(source)
    .filter((block) => HAND_LEGACY_REFUSAL.test(block))
    .map((block) => /^(?:export )?(?:const|let|function|async function|type|interface|class) (\w+)/.exec(block)?.[1] ?? '?');
}

/**
 * #469: a callable on the module takes its caller's uid from the module
 * (`commandCallerUid`) and is admitted by its declared actor paths, so it calls
 * no hand uid or active-player predicate. A check of another player's record
 * uses the actor module's domain predicates (`isActiveSessionMember`,
 * `playerRecordMeets`) instead.
 */
const HAND_ACTOR_PREDICATE = /\b(?:requireUid|requireSignedInUid|isActivePlayer)\s*\(|\bdeps\.requireUid\b|\bdependencies\.(?:requireUid|isActivePlayer)\b/;

describe('command-receipt module adoption', () => {
  it('finds the actions that run through the command-receipt module', () => {
    // Guards the scan itself: an empty list would make the next test vacuous.
    expect(moduleCallables().map(([name]) => name)).toContain('buildFighter');
  });

  it('leaves no inline actor, hold or revision check in those actions', () => {
    const offenders = moduleCallables().flatMap(([name, block]) => INLINE_ADMISSION_CHECK
      .filter(([check, pattern]) => pattern.test(block) && !DOMAIN_READS[name]?.includes(check))
      .map(([check]) => `${name}: ${check}`));
    expect(offenders).toEqual([]);
  });

  it('leaves no Wolf-attack hold helper called inline in those actions, except the reasoned ones', () => {
    const helpers = moduleHoldHelpers();
    // Guards the scan: the courier's hold helper must be found.
    expect(helpers).toContain('requireScoutTaxiCourierAttackReleased');
    const offenders = moduleCallables()
      .filter(([name, block]) => !(name in HOLD_HELPER_CALLED_BY_DESIGN) && inlineHoldHelpers(block, helpers).length > 0)
      .map(([name, block]) => `${name}: ${inlineHoldHelpers(block, helpers).join(', ')}`);
    expect(offenders).toEqual([]);
    const blocks = new Map(moduleCallables());
    expect(Object.keys(HOLD_HELPER_CALLED_BY_DESIGN)
      .filter((name) => inlineHoldHelpers(blocks.get(name) ?? '', helpers).length === 0)).toEqual([]);
  });

  it('finds a hold helper a callable calls itself, but not one it declares as its exception', () => {
    const source = [
      'function requireCalmSkies(attack: unknown): void {',
      "  if (wolfAttackBlocksNormalMovement(attack)) throw new HttpsError('failed-precondition', 'Wait.');",
      '}',
      'function keepSkiesClosed(phase: Phase, attack: unknown): Phase {',
      '  return wolfAttackBlocksNormalMovement(attack) ? { ...phase, closed: true } : phase;',
      '}',
      'export const fixtureAction = onCall(async () => {',
      '  return runCommandWithoutReceipt(tx, db, {',
      '    admission: {',
      '      wolfAttackException: (state) => requireCalmSkies(state),',
      '    },',
      '  });',
      '});',
    ].join('\n');
    const helpers = holdHelpers(source);
    expect(helpers).toEqual(['requireCalmSkies']);
    const callable = topLevelBlocks(source).find((block) => block.startsWith('export const fixtureAction'))!;
    expect(RUNS_MODULE.test(callable)).toBe(true);
    expect(inlineHoldHelpers(callable, helpers)).toEqual([]);
    const inline = callable.replace('  return runCommandWithoutReceipt', '  requireCalmSkies(attack);\n  return runCommandWithoutReceipt');
    expect(inlineHoldHelpers(inline, helpers)).toEqual(['requireCalmSkies']);
  });

  it.each(Object.entries(RECEIPTLESS_ON_MODULE))('the receipt-less %s family runs on the module', (_family, names) => {
    const onModule = new Set(moduleCallables().map(([name]) => name));
    const offenders = names.flatMap((name) => {
      const block = callableBlock(name);
      if (!block) return [`${name}: not exported`];
      return [
        ...(name in ACTION_ADMISSION ? [] : [`${name}: no admission row`]),
        ...(/\brunCommandWithoutReceipt\(/.test(block) && onModule.has(name) ? [] : [`${name}: does not run the module`]),
        ...[...HAND_WRITTEN_ENVELOPE, ...INLINE_ADMISSION_CHECK]
          .filter(([check, pattern]) => pattern.test(block) && !DOMAIN_READS[name]?.includes(check))
          .map(([check]) => `${name}: ${check}`),
        ...(HAND_ACTOR_PREDICATE.test(block) ? [`${name}: hand uid or active-player predicate`] : []),
      ];
    });
    expect(offenders).toEqual([]);
  });

  it('finds no action on the module comparing a further revision field inline, and would find one', () => {
    // #483: every further revision field is declared to the module, which compares it.
    const revision = INLINE_ADMISSION_CHECK.find(([check]) => check === 'further revision comparison')![1];
    expect(moduleCallables()
      .filter(([name, block]) => revision.test(block) && !DOMAIN_READS[name]?.includes('further revision comparison'))
      .map(([name]) => name)).toEqual([]);
    expect(revision.test('if (data.expectedControlRevision !== control.revision) throw stale();')).toBe(true);
    expect(revision.test('if (control.revision !== data.expectedNavigationRevision) throw stale();')).toBe(true);
    // Parsing whether an optional field was sent is not a comparison.
    expect(revision.test('if (data.expectedControlRevision !== undefined) parse(data);')).toBe(false);
  });

  it('lists, without growing, the declared module actions whose holder or actor check runs after the receipt', () => {
    const blocks = new Map(moduleCallables());
    const listed = Object.keys(ACTOR_CHECKED_AFTER_RECEIPT);
    expect(listed.filter((name) => !(name in ACTION_ADMISSION) || !blocks.has(name) ||
      'ownReceipt' in ACTION_ADMISSION[name as keyof typeof ACTION_ADMISSION])).toEqual([]);
    // Shrink only: a new action admits its caller in its row, `authorize` or a declared after-receipt rule.
    expect(listed.length).toBeLessThanOrEqual(0);
  });

  it('declares in its row, and hands to the module, every actor rule that runs after the receipt', () => {
    const blocks = new Map(allModuleCallables());
    const declares = (name: string) => {
      const row = ACTION_ADMISSION[name as keyof typeof ACTION_ADMISSION] as { actorAfterReceipt?: unknown } | undefined;
      return typeof row?.actorAfterReceipt === 'string' && row.actorAfterReceipt.length > 0;
    };
    const supplies = (name: string) => /\bauthorizeAfterReceipt\s*:/.test(blocks.get(name) ?? '');
    expect(ACTOR_RULE_AFTER_RECEIPT.filter((name) => !blocks.has(name) || !declares(name) || !supplies(name)))
      .toEqual([]);
    // Only a declared row runs a rule after the receipt.
    expect([...blocks.keys()].filter((name) => supplies(name) !== declares(name))).toEqual([]);
  });

  it.each(Object.entries(MOVED_TO_MODULE))('the %s family runs only through the module', (_family, names) => {
    const offenders = names.flatMap((name) => {
      const block = callableBlock(name);
      if (!block) return [`${name}: not exported`];
      return [
        ...(name in ACTION_ADMISSION ? [] : [`${name}: no admission row`]),
        ...(/\brunCommandReceipt\(/.test(block) ? [] : [`${name}: does not run the module`]),
        ...[...HAND_WRITTEN_ENVELOPE, ...INLINE_ADMISSION_CHECK]
          .filter(([check, pattern]) => pattern.test(block) && !DOMAIN_READS[name]?.includes(check))
          .map(([check]) => `${name}: ${check}`),
      ];
    });
    expect(offenders).toEqual([]);
  });

  it('declares, with its reason, each action that keeps its own receipt path', () => {
    const declared = Object.entries(ACTION_ADMISSION)
      .filter(([, row]) => typeof (row as { ownReceipt?: unknown }).ownReceipt === 'string')
      .map(([name]) => name).sort();
    expect(declared).toEqual(Object.keys(OWN_RECEIPT_EXCEPTIONS).sort());
    const runsModule = Object.entries(OWN_RECEIPT_EXCEPTIONS).filter(([name, file]) =>
      /\brunCommandReceipt\(/.test(callableBlock(name) ?? '') ||
      (file !== undefined && /\brunCommandReceipt\(/.test(readFileSync(join(__dirname, file), 'utf8'))));
    expect(runsModule.map(([name]) => name)).toEqual([]);
  });

  it('leaves no hand-written command receipt outside the module and its declared exceptions', () => {
    const exceptionFiles = new Set(Object.values(OWN_RECEIPT_EXCEPTIONS).filter((file) => file !== undefined));
    const sources = readdirSync(__dirname)
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !(file in RECEIPT_FILES) &&
        !exceptionFiles.has(file));
    // Guards the scan: the main callables file must be read.
    expect(sources).toContain('index.ts');
    const offenders = sources.flatMap((file) => namedBlocks(file)
      .filter(([name, block]) => HAND_WRITTEN_RECEIPT.test(block) &&
        !(file === 'index.ts' && (name in OWN_RECEIPT_EXCEPTIONS || name in EXCEPTION_SUPPORT)))
      .map(([name]) => `${file}: ${name}`));
    expect(offenders).toEqual([]);
  });

  it('returns every action\'s step writes to the module, never writing the transaction directly', () => {
    // #483: every action on the module returns its step writes; none is left writing directly.
    const offenders = allModuleCallables()
      .filter(([, block]) => DIRECT_TRANSACTION_WRITE.test(block))
      .map(([name]) => `${name}: writes the transaction directly`);
    expect(offenders).toEqual([]);
  });

  it('hands no domain-writer helper the transaction from any action on the module', () => {
    const helpers = domainWriterHelpers(readFileSync(join(__dirname, 'index.ts'), 'utf8'));
    // Guards the scan: the shared Press log writer must be found.
    expect(helpers.get('writePressLogEvent')).toEqual([[0, 'writer']]);
    const offenders = allModuleCallables().flatMap(([name, block]) =>
      helperTransactionWrites(block, helpers).map((helper) => `${name}: ${helper}`));
    expect(offenders).toEqual([]);
  });

  it('finds a domain-writer helper handed the transaction, but not one handed recorded writes', () => {
    const source = [
      'function writeLog(writer: DomainWriter, sessionId: string): void {',
      "  writer.set(db.doc(`sessions/${sessionId}/events/log`), {});",
      '}',
      'async function reconcileSeats(tx: Transaction, ids: readonly string[], writer: DomainWriter = tx): Promise<void> {',
      '  writer.delete(db.doc(ids[0]!));',
      '}',
      'function moveCraft(input: { readonly writer: DomainWriter; readonly id: string }): void {',
      '  input.writer.delete(db.doc(input.id));',
      '}',
    ].join('\n');
    const helpers = domainWriterHelpers(source);
    expect([...helpers.keys()]).toEqual(['writeLog', 'reconcileSeats', 'moveCraft']);
    const recorded = 'writeLog(writes, id); await reconcileSeats(tx, ids, writes); moveCraft({ writer: writes, id });';
    expect(helperTransactionWrites(recorded, helpers)).toEqual([]);
    const direct = 'writeLog(tx, id); await reconcileSeats(tx, ids); moveCraft({ writer: transaction, id });';
    expect(helperTransactionWrites(direct, helpers)).toEqual(['writeLog', 'reconcileSeats', 'moveCraft']);
  });

  it('finds a step that writes the transaction itself or hides its writes, but not returned writes', () => {
    for (const direct of [
      'tx.update(sessionRef, { turnPhase });',
      'transaction.set(eventRef, event);',
      'tx.create(receiptRef, fields);',
      "return { kind: 'commit', reply, writes: [] };",
    ]) expect(DIRECT_TRANSACTION_WRITE.test(direct)).toBe(true);
    for (const returned of [
      'writes.update(sessionRef, { turnPhase });',
      "return { kind: 'commit', reply, writes: NO_DOMAIN_WRITES };",
      "return { kind: 'commit', reply, writes: [{ kind: 'update', reference: sessionRef, fields }] };",
    ]) expect(DIRECT_TRANSACTION_WRITE.test(returned)).toBe(false);
  });

  it('calls no hand uid or active-player predicate from any callable on the module', () => {
    const offenders = allModuleCallables().filter(([, block]) => HAND_ACTOR_PREDICATE.test(block)).map(([name]) => name);
    expect(offenders).toEqual([]);
  });

  it('refuses no legacy unbound record by hand in the main callables file, and would find one', () => {
    expect(handLegacyRefusals(readFileSync(join(__dirname, 'index.ts'), 'utf8'))).toEqual([]);
    const fixture = [
      'export const fixtureAction = onCall(async () => {',
      "  await rejectLegacyEventReplay(tx, eventRef, 'fixture');",
      '});',
    ].join('\n');
    expect(handLegacyRefusals(fixture)).toEqual(['fixtureAction']);
  });

  it('answers each listed preflight retry through the module, with no hand-written receipt replay', () => {
    const offenders = PREFLIGHT_THROUGH_MODULE.flatMap((name) => {
      const block = callableBlock(name);
      if (!block) return [`${name}: not exported`];
      return [
        ...(/\breplayCommandReceipt\s*[<(]/.test(block) ? [] : [`${name}: no module preflight`]),
        ...HAND_WRITTEN_REPLAY.filter(([, pattern]) => pattern.test(block)).map(([check]) => `${name}: ${check}`),
      ];
    });
    expect(offenders).toEqual([]);
  });

  it.each(Object.entries(SHIP_FAMILIES))('runs every %s action through the command-receipt module', (_family, actions) => {
    const adopted = new Set(moduleCallables().map(([name]) => name));
    expect(actions.filter((action) => !adopted.has(action))).toEqual([]);
  });
});
