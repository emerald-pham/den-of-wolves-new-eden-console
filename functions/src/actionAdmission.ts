import type { ActorRequirement } from './actor';

/**
 * One reviewed admission declaration per exported game callable: who may act,
 * whether a Wolf attack holds the action, and whether it must carry the
 * revision of the state it changes. Each row records the action's effective
 * rule today, including extra checks at its call site, so a reviewer can read
 * every action's admission without reading each handler. It covers the actor
 * inventory of #469 and the action policy inventory of #470.
 *
 * - `actor` lists alternative admission paths. A caller is admitted when it
 *   satisfies every requirement on any one path (see `ActorRequirement` in
 *   `actor.ts`). A signed-in uid is implicit; `[]` means nothing more about
 *   the caller is checked.
 * - `wolfAttack`: `holds` refuses while an attack blocks normal movement;
 *   `allowed` reads no attack state (a phase gate may still refuse it while
 *   the attack keeps airspace restricted); an `exception` names the action's
 *   own attack predicate.
 * - `revision`: `required` refuses a missing or mismatched expected revision
 *   (a stored stale reply with no write counts as refused); an exact replay
 *   of a stored receipt is answered before this check, so a receipt stored
 *   without a revision still replays;
 *   `not-applicable` carries none.
 * - `openQuestion` records where this action disagrees with actions of the
 *   same kind. Behaviour is unchanged; see PRODUCT_MILESTONE_ASSUMPTIONS.md
 *   entry ENG-478-A1.
 *
 * - `trigger` marks a server task handler that Firebase runs on a document
 *   write, a task queue or a schedule instead of a client call. It has no
 *   actor path (`[]`): no client may invoke it, so the command-receipt module
 *   admits nobody through its row.
 * - `handlerAuthorization` records authorization the handler applies that no
 *   actor path can express, such as "only the session owner" or "these command
 *   types are facilitator-only". The row's paths are then broader than the
 *   handler, so they are necessary, never sufficient.
 *
 * The command-receipt module enforces a row for each action that runs through
 * it (`runCommandReceipt` in `commandReceipt.ts`, or `runCommandWithoutReceipt`
 * for an action that keeps no receipt). Every other action still
 * applies its own checks until a migration ticket routes it through that
 * module, so for those actions the row is a declaration, not enforcement.
 *
 * Authorization a row cannot express stays before `runCommandReceipt` reads
 * the receipt: in the handler before the call, or as the admission's
 * `authorize`, which the module runs right after the actor paths and requires
 * for a row with `handlerAuthorization`. It never belongs in `preconditions`:
 * a replay skips those, so a caller who fails it could read back a reply.
 *
 * - `actorAfterReceipt` (#469) records an actor rule that has always run after
 *   the receipt, such as a holder check in the domain step: an exact retry
 *   replays before it, so a former holder still reads back their own command,
 *   while a new command is refused by it with the action's own code and
 *   wording. The module runs it, as the admission's `authorizeAfterReceipt`,
 *   after the call-site preconditions and Wolf-attack hold and before the
 *   revision rule, so a caller it refuses never hears a stale reply, and
 *   requires it exactly for such a row.
 */

/*
 * Fleet-part admission (#647). Beyond its row, while the fleet is split every
 * command that names another ship, player or craft, or that runs on a role
 * console's ship, also applies the one shared rule in `fleetPartAdmission.ts`:
 * the target must be in the actor's current part of the fleet (a fleet group).
 * Facilitator direct edits are exempt; a facilitator command that records a
 * player's physical action (a posse, a VIP Host visit, a Wolf console visit, a
 * small craft re-docking) checks the player's or craft's part instead. A fleet
 * that never split reads nothing more and behaves as before. Each row that
 * applies the rule names its anchor and target in a call-site sentence that
 * begins "While the fleet is split (#647)"; a facilitator-only row has none.
 */

export type AdmissionPath = readonly ActorRequirement[];

export type WolfAttackHold = 'holds' | 'allowed' | Readonly<{ exception: string }>;

export type RevisionRule = 'required' | 'not-applicable';

export type ActionAdmissionDeclaration = Readonly<{
  actor: readonly AdmissionPath[];
  wolfAttack: WolfAttackHold;
  revision: RevisionRule;
  /** Request fields compared against current state, empty when none. */
  revisionFields: readonly string[];
  /** Extra admission checks at the call site, in one plain sentence. */
  callSite: string;
  /** Authorization the handler applies that `actor` cannot express; see the header. */
  handlerAuthorization?: string;
  /** An actor rule the module runs after the receipt, in one plain sentence; see the header. */
  actorAfterReceipt?: string;
  /** How Firebase runs a server task handler; absent for a callable. */
  trigger?: 'document-write' | 'task-queue' | 'schedule';
  /** A disagreement with same-kind actions, left for a rules decision. */
  openQuestion?: string;
  /**
   * Why this action keeps its own receipt path instead of the command-receipt
   * module (#482). Only a reviewed exception may; every other receipt-writing
   * action runs through the module.
   */
  ownReceipt?: string;
}>;

/**
 * Handler authorization several rows share, written once so the rows that
 * share a rule visibly name the same one.
 */
const HANDLER_AUTHORIZATION = {
  GM_SHIP_WRITE_GRANT: 'A scoped GM ship write grant for the target ship, held by the calling GM console ' +
    'instance.',
  SETTLED_CONSOLE_CREW: 'After the console check and before the receipt, as before: a pending replacement, then ' +
    'an escaping player (failed-precondition), is refused.',
  WOLF_COMMANDER_ROLE: 'Before the receipt: a pending replacement is refused, and the caller must hold the Wolf ' +
    'Commander replacement role.',
  AEGIS_BERTH: 'After the console check and before the receipt, as before: a pending replacement, then an ' +
    'escaping player (failed-precondition), is refused, and the caller must hold a current berth aboard AEGIS.',
  PRESS_SHUTTLE_WHILE_DISABLED: 'Before the receipt: a pending replacement is refused, and the SNN Press shuttle while ' +
    'Press is disabled.',
  SINGLE_WOLF_COMMANDER: 'Before the receipt: a pending replacement is refused, and the caller must hold the Wolf ' +
    'Commander replacement role as the single assigned Commander.',
  PRESS_ENABLED: 'Before the receipt: a pending replacement is refused, and Press must be enabled in a ' +
    'session that is open and in its gameplay phase.',
  REPLACEMENT_SETTLED: 'Before the receipt: a pending replacement is refused.',
  HUMMINGBIRD_EXPLORER: 'Before the receipt, as before: a pending replacement is refused, Quellon must be ' +
    'active, and Hummingbird must be docked with an active ship in the Explorer\'s fleet group and fuelled, ' +
    'during active gameplay after Cycle 0.',
} as const;

export const ACTION_ADMISSION = {
  acceptSameTableTradeOffer: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Only the intended recipient; sender must still be active at the offer\'s table and ' +
      'fleet group; the offer\'s stored trade-state revision is compared server-side with the ' +
      'current one (not a client field); escape state is not checked. In-play refusal: ' +
      'requireTableOpen refuses an offer whose table ship is out of the fleet\'s play.' +
      ' Refused while a pursuit emergency window is open, after the actor check and the exact replay (#679 round 13).',
    ownReceipt: 'Its retry key is a domain record, not a request id: the offer and its trade receipt at sameTableTradeReceipts/{offerId}, which stores no fingerprint or reply; the trade policy re-derives the reply. No command receipt, stored ' +
      'fingerprint or stored reply exists to replay; the reply is rebuilt from that record, so moving it ' +
      'onto the module would add a commandReceipts document and change stored shapes (#481).',
  },
  acknowledgeWolfHackingAlert: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'The named alert must be pending and match its committed suspicion history.',
  },
  activateEndeavourEcmDevice: {
    // An escaping Scientist is refused with permission-denied in the handler's
    // Scientist check, as before, not by the module's failed-precondition escape rule.
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedControlRevision', 'expectedDeviceRevision', 'expectedCycle'],
    callSite: 'Caller must be the core-seated Shepherd Scientist (no replacementRoleId) holding ' +
      'Endeavour in the Shepherd fleet group, with the role active; refused during a pursuit ' +
      'emergency window; no turn-phase window check; pending replacementStatus and ' +
      'activeConsoleRoleId are not checked; no GM path.',
    openQuestion: 'Unlike buildEndeavourScienceDevice and runWolfAgentDetectorTest, this does not ' +
      'refuse a pending replacementStatus or require activeConsoleRoleId \'shepherd-scientist\'.',
    handlerAuthorization: 'Before the receipt, as before: the core-seated Shepherd Scientist with no replacement role, ' +
      'then an escaping Scientist, the active Scientist role, the Endeavour holder, the Shepherd fleet state ' +
      '(failed-precondition) and fleet group, each refused with permission-denied unless noted.',
  },
  addShipDamage: {
    // An escaping player hears the escape refusal before the facilitator one.
    actor: [['active-player', 'player-not-escaping', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'GM-only via requireShipCounterAuthority gmOnly=true with a scoped GM ship write ' +
      'grant for the target ship; expectedRevision may be omitted only on an exact receipt replay.',

    handlerAuthorization: HANDLER_AUTHORIZATION.GM_SHIP_WRITE_GRANT,
  },
  adjudicateFailedJump: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Facilitator jump action phase; the named failure record must be the ship\'s current ' +
      'unresolved adjudicable failure; mismatch returns a stale envelope without mutating.',
  },
  adjustShipPopulation: {
    // An escaping player hears the escape refusal before the facilitator one.
    actor: [['active-player', 'player-not-escaping', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'GM-only via requireShipCounterAuthority gmOnly=true; no scoped GM ship write ' +
      'grant.',
  },
  adjustShipResource: {
    // An escaping player hears the escape refusal before the facilitator one.
    actor: [['active-player', 'player-not-escaping', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'GM-only via requireShipCounterAuthority gmOnly=true (canAdjustShipCounter requires ' +
      'gm role plus instanceId); no scoped GM ship write grant required; ship must be active in ' +
      'session.',
  },
  adjustShipUnrest: {
    // An escaping player hears the escape refusal before the facilitator one.
    actor: [['active-player', 'player-not-escaping', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'GM-only via requireShipCounterAuthority gmOnly=true; no scoped GM ship write ' +
      'grant; blocked while the GM unrest alert is undismissed.',
  },
  admitVoyage33: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Requires an active Approaching Vessel crisis judged real; expectedRevision is the ' +
      'crisis revision.',
    openQuestion: 'When an admission already exists for the same crisis, the call returns a ' +
      'replayed result (and may finish a missing arrival activation) without comparing ' +
      'expectedRevision.',
  },
  advanceEndeavourResearchTrack: {
    // An escaping Scientist is refused with permission-denied in the handler's
    // Scientist check, as before, not by the module's failed-precondition escape rule.
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedControlRevision', 'expectedResearchRevision', 'expectedCycle'],
    callSite: 'Caller must be the core-seated Shepherd Scientist (no replacementRoleId) holding ' +
      'Endeavour, in the Shepherd fleet group, with the role active; refused during a pursuit ' +
      'emergency window; live unpaused Team Phase only; pending replacementStatus and ' +
      'activeConsoleRoleId are not checked; no GM path.',
    openQuestion: 'Unlike buildEndeavourScienceDevice and runWolfAgentDetectorTest, this does not ' +
      'refuse a pending replacementStatus or require activeConsoleRoleId \'shepherd-scientist\'.',
    handlerAuthorization: 'Before the receipt, as before: the core-seated Shepherd Scientist with no replacement role, ' +
      'then an escaping Scientist, the active Scientist role, the Endeavour holder, the Shepherd fleet state ' +
      '(failed-precondition) and fleet group, each refused with permission-denied unless noted, then the ' +
      'Shepherd ore inventory (failed-precondition).',
  },
  advanceTurn: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedTurn', 'expectedPursuitNavigationRevision'],
    callSite: 'expectedPursuitNavigationRevision is compared only on the pursuit emergency ' +
      'decision path (a missing value fails that comparison); phase timer override must be ' +
      'confirmed.',
  },
  advanceWolfAttackLifecycle: {
    actor: [],
    trigger: 'document-write',
    wolfAttack: { exception: 'It is the attack\'s own continuation: it runs only while an attack is declared ' +
      'with airspace locked, and does nothing otherwise.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Runs on each write of the session\'s Wolf attack state; re-reads the session and attack in its ' +
      'transaction and advances a step only while the attack\'s turn and revision match the live session in its ' +
      'restricted airspace phase with no timer pause, otherwise it changes nothing.',
  },
  releaseWolfRangeLock: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: { exception: 'Requires the declared attack at the requested range step, its dice locked by ' +
      'a former operator while nobody operates the AEGIS Battle Sheet or is entitled to: a seated operator away ' +
      'from the console still blocks it (#635, 635-A2, R2-S1).' },
    revision: 'required',
    revisionFields: ['expectedTurn', 'expectedRevision'],
    callSite: 'Session phase must be active. Resolves the locked dice with no target assignment (635-A2); ' +
      'targets a launched source committed for itself stand.',
  },
  recheckWolfAttackHold: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: { exception: 'Requires a declared attack whose hold stands at its current revision (#624).' },
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Session phase must be active. Writes nothing itself; after its transaction it runs the Wolf ' +
      'attack lifecycle, which advances the attack or leaves the same hold, recorded once (#624).',
  },
  settleWolfBoarding: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: { exception: 'Requires a declared attack held at boarding, at its current revision, on a stored ' +
      'record no facilitator control corrects (#596, 596-A9).' },
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Session phase must be active. Sets each boarded ship\'s and docked craft\'s Security Teams to the ' +
      'table result and stores the settlement in one transaction; after it the Wolf attack lifecycle resolves ' +
      'the attack from that result, drawing no boarding dice (#596, 596-A9).',
  },
  advanceWolfAttackToLongRange: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: { exception: 'Requires a declared attack in its targeting step (reasoned recovery ' +
      'advance to long range).' },
    revision: 'required',
    revisionFields: ['expectedTurn', 'expectedRevision'],
    callSite: 'Reason and danger confirmation required; session phase must be active.',
  },
  allocateHummingbirdHarvest: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Same Quellon Explorer and fleet-group authority as the roll; no candidate ' +
      'disposition; Scouting action phase.' +
      ' While the fleet is split (#647), the Quellon console works only for a player in Quellon\'s current part of the fleet.' +
      ' While a Wolf attack holds another part of a split fleet (#651), the allocation runs where the Hummingbird\'s host is outside that part.',
    handlerAuthorization: HANDLER_AUTHORIZATION.HUMMINGBIRD_EXPLORER,
    openQuestion: 'Unlike rollHummingbirdHarvest, allocation does not call ' +
      'requireUsableShip for Quellon or the host, so a mutinous ship does not block allocation.',
  },
  applyAegisCommandAndControl: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires a declared attack in its targeting step after Commander ' +
      'rerolls are finished or no Commander is assigned.' },
    revision: 'required',
    revisionFields: ['expectedTurn', 'expectedRevision'],
    callSite: 'Console: the active AEGIS Battle Sheet operator console (the Executive Officer while one is seated, ' +
      'otherwise the Admiral; #628) bound to the caller\'s seat, ' +
      'current fleet-group berth aboard aegis; pending replacement refused; aegis usable; Command ' +
      'and Control charged and undamaged; once per attack.',
    handlerAuthorization: HANDLER_AUTHORIZATION.SETTLED_CONSOLE_CREW,
  },
  applyCommissarPurge: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Caller must hold the Commissar replacement role (replacementRoleId commissar, ' +
      'activeConsoleRoleId null, the console holder the row names); also requires a live captain ' +
      'consent for the same turn and vessel revision; once per ship per cycle. In-play refusal: ' +
      'requireShipInPlay refuses a target ship that is out of the fleet\'s play (it reached New Eden), ' +
      'so a consent given before arrival can never be applied (#594).' +
      ' While the fleet is split (#647), the purged ship must be in the Commissar\'s current part of the fleet.',
    handlerAuthorization: 'Before the receipt: a pending replacement (replacementStatus set) is ' +
      'refused with "Join the session first.", as before.',
    openQuestion: 'requireCommissarActor does not check escapeState; other replacement-role ' +
      'actors (runSmallShipMaintenance, runVulcanAdditionalLabour) refuse escaping players via ' +
      'requirePlayerShipActionAuthority.',
  },
  applyGorgoneionMissionSupport: {
    // The sole Captain replacement holder, and an escaping Captain (refused
    // with the Captain wording, permission-denied), are its handler authorization.
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['dockingRevision'],
    callSite: 'Same sole Gorgoneion Captain check; the request actorUid must equal the caller, ' +
      'hostShipId and dealtCount 0 must match, and the inspected five card IDs must equal the ' +
      'current deck top.' +
      ' While the fleet is split (#647), Gorgoneion mission support is refused, because the one mission deck serves every part.' +
      ' Refused while a pursuit emergency window is open, after the actor check and the exact replay (#679 round 13).',
    handlerAuthorization: 'Before the receipt, as before: the caller must be the unique current ' +
      'Gorgoneion Captain replacement (no pending replacement, console, seat or escape).',
  },
  applyPermissionedDismantling: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedTargetRevision'],
    callSite: 'Only the original proposer who still holds the engineering-craft control docked at ' +
      'the target; the consenting player must still be active on the target ship; no pursuit ' +
      'emergency window (every craft, #679); Macaw adds the Capybara Captain console, no pending ' +
      'replacement, fleet-group checks and a live Coordination window (a hold with time left keeps it open, #679).',
    openQuestion: 'Every craft refuses an open pursuit emergency window ' +
      '(requirePursuitEmergencyWindowAbsent; a non-Macaw apply since #679), as repairConsolesFromMacaw ' +
      'does through requireActionPhase. A target-revision mismatch returns a stale reply rather than throwing.',
    ownReceipt: 'Its receipt at permissionedDismantlingReceipts/{requestId} is a typed domain record ' +
      '(type, ids, actorUid and a string requestFingerprint, no fingerprint object) that replays only while the ' +
      'consumed proposal, consent and inbox reward still match it; the module always stores a fingerprint object ' +
      'and checks no consumed domain state, so moving it needs a decision on that shape (#481).',
  },
  applyRolePreset: {
    actor: [[]],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Disabled legacy setup mutation: after the sign-in check it always throws ' +
      'failed-precondition and changes nothing.',
  },
  applyShipCounterSteps: {
    // An escaping player hears the escape refusal before the facilitator one.
    actor: [['active-player', 'player-not-escaping', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'GM-only through the declared facilitator path; instanceId required by the ' +
      'request guard; the ship must be active in the session; no scoped GM ship write grant.',
  },
  applyWolfCommanderRangeTargetAdjustment: {
    actor: [['active-player', 'player-role']],
    wolfAttack: { exception: 'Requires the current attack (matching attackId) to be at the ' +
      'requested long, medium or short range step.' },
    revision: 'required',
    revisionFields: ['expectedTurn', 'expectedRevision'],
    callSite: 'Named role: Wolf Commander (replacementRoleId wolf-commander); pending replacement ' +
      'refused; one adjustment per range.',
    openQuestion: 'Does not check that the caller is the single assigned Commander, unlike ' +
      'commitWolfCommanderAttackDial and publishWolfCommanderAddress.',
    handlerAuthorization: HANDLER_AUTHORIZATION.WOLF_COMMANDER_ROLE,
  },
  applyWolfCommanderTargetRerolls: {
    actor: [['active-player', 'player-role']],
    wolfAttack: { exception: 'Requires a declared attack in its targeting step with the Commander ' +
      'reroll window still open.' },
    revision: 'required',
    revisionFields: ['expectedTurn', 'expectedRevision'],
    callSite: 'Named role: Wolf Commander (replacementRoleId wolf-commander); pending replacement ' +
      'refused.',
    openQuestion: 'Does not check that the caller is the single assigned Commander, unlike ' +
      'commitWolfCommanderAttackDial and publishWolfCommanderAddress.',
    handlerAuthorization: HANDLER_AUTHORIZATION.WOLF_COMMANDER_ROLE,
  },
  assignLoyalty: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Casting window only; loyalty holders must be canonical.',
  },
  assignReplacementRole: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision', 'expectedSetupRevision'],
    callSite: 'Target must be a player-role record with a live eligibility decision; setup ' +
      'mismatch returns "stale", eligibility mismatch throws.' +
      ' While the fleet is split (#647), the role\'s ship (a small craft\'s host) must be in the target player\'s current part of the fleet.',
  },
  assignRole: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Casting window only (lobby/casting, configuration unlocked); target must be an ' +
      'active non-observer without Press state.',
  },
  assignWolfRangeTargets: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires the declared attack at the requested range step with ' +
      'restricted, unpaused airspace.' },
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Active AEGIS Battle Sheet operator console (the Executive Officer while one is seated, otherwise ' +
      'the Admiral; #628) and a current berth aboard AEGIS; pending ' +
      'replacement refused; AEGIS not in mutiny; expectedTurn must also match; no GM path.',
    handlerAuthorization: HANDLER_AUTHORIZATION.AEGIS_BERTH,
  },
  attestPlayerHeldTokenBaseline: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Target must be an active player-role record; session must be nonterminal; one ' +
      'baseline per target, exact replay allowed.',
    ownReceipt: 'Its retry key is a domain record, not a request id: the target\'s inventory baseline, replayed for the same attestation id, facilitator and balances. No command receipt, stored ' +
      'fingerprint or stored reply exists to replay; the reply is rebuilt from that record, so moving it ' +
      'onto the module would add a commandReceipts document and change stored shapes (#481).',
  },
  attestVipHostVisit: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Only expectedCycle (current turn) is bound; requires Team Phase with airspace ' +
      'restricted and no timer pause, and exactly one active VIP Host player who is not the caller.' +
      ' While the fleet is split (#647), the visited ship must be in the VIP Host\'s current part of the fleet.',
  },
  authorArbourVision: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Target must be a non-kicked player-role record without pending replacement.',
  },
  authorFacilitatorRuleCall: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Any named target must be an active player-role record.',
  },
  automaticallyResolveScoutRequest: {
    actor: [],
    trigger: 'document-write',
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Runs once when a scout request is created; resolves it only while the session is active, the ' +
      'request\'s committed player receipt matches it exactly and its resolution plan still matches the current ' +
      'cycle, cadence and fleet groups, otherwise it refuses and retries.',
  },
  beginOpenAirspacePhase: {
    actor: [['active-player']],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedTurn'],
    callSite: 'Any active member of any role (no GM or console check); only after the ' +
      'airspace-closed timer ends and while the timer is not paused; idempotent once lifted.',
  },
  attemptNebulaJump: {
    actor: [['active-player', 'player-role'], ['active-player', 'verified-facilitator']],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Coordination Phase in an active session, the named ship usable (not in mutiny) and in a fleet ' +
      'group that discovered the Deep Nebula; the ship must be at the Nebula, not destroyed, not already ' +
      'jumped this cycle, with a charged undamaged Jump Drive and its printed long-jump fuel.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
    actorAfterReceipt: 'An active configured role aboard the named ship (pending or historical replacement ' +
      'refused), or for a facilitator the scoped GM ship console write grant for that ship, with the ship in the ' +
      'player\'s current part of a split fleet; a crew member who later lost the ship still reads back their own ' +
      'committed attempt. A new command meets this rule first, before its phase, deadline, pause, ship state ' +
      'and Wolf attack hold (#660).',
  },
  beginSessionDebrief: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Requires a live GM instance before any receipt replay; commits only from a committed ' +
      'failure or candidate success; an actor-bound request ID replays its original result, and a ' +
      'competing request after the one commit reports it without writing again.',
  },
  beginShuttleTransit: {
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedControlRevision'],
    callSite: 'Holder of both the shuttle control and the pending departure, in its fleet group; ' +
      'craft not committed to a mission; expectedDepartureRequestId and expectedCycle also ' +
      'compared. In-play refusal: requireShipInPlay refuses a requested destination that left the ' +
      'fleet\'s play after the request (#598).' +
      ' While a Wolf attack holds another part of a split fleet (#651), the hold spares a transit whose requested origin and destination are both outside that part.',
    handlerAuthorization: HANDLER_AUTHORIZATION.PRESS_SHUTTLE_WHILE_DISABLED,
    actorAfterReceipt: 'The holder of both the shuttle control and its pending departure, refused with the ' +
      'failed-precondition conflict its domain step always gave; a former holder still reads back a command ' +
      'they committed.',
  },
  buildEndeavourScienceDevice: {
    // An escaping Scientist is refused with permission-denied in the handler's
    // Scientist check, as before, not by the module's failed-precondition escape rule.
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: [
      'expectedDeviceRevision',
      'expectedResearchRevision',
      'expectedControlRevision',
      'expectedCycle',
    ],
    callSite: 'Caller must be the core-seated Shepherd Scientist with no replacementRoleId or ' +
      'pending replacementStatus, holding Endeavour in the Shepherd fleet group, and (for a new ' +
      'purchase) with activeConsoleRoleId \'shepherd-scientist\'; refused during a pursuit emergency ' +
      'window; live unpaused Team Phase only; no GM path.',
    handlerAuthorization: 'Before the receipt, as before: the core-seated Shepherd Scientist with no replacement role, ' +
      'no pending replacement and no other selected console, then an escaping Scientist, the active Scientist ' +
      'role, the Endeavour holder, the Shepherd fleet state (failed-precondition) and fleet group, each refused ' +
      'with permission-denied unless noted.',
  },
  buildFighter: {
    actor: [
      ['active-player', 'player-role', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Player path needs activeConsoleRoleId wing-commander plus requireConsoleAuthority ' +
      '(pending replacement refused, AEGIS not in mutiny); GM path needs a scoped GM ship write ' +
      'grant for aegis; Maintenance action phase.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
    handlerAuthorization: 'Before the receipt: a pending replacement and a mutinous AEGIS are ' +
      'refused, and a GM needs a scoped GM ship write grant for aegis.',
  },
  calculateArrestPosse: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Target must match the census and the server loyalty secret.',
  },
  castingCompanionCommand: {
    actor: [['active-player', 'verified-facilitator'], []],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'App Check required outside the emulator; GM operations also need a recently ' +
      're-authenticated gmAccess record and a fresh player and instance lease; prerequisite and ' +
      'form submit need only a token-verified uid; publicForm and dossier reads need no sign-in.',
    openQuestion: 'publicForm and dossier accept unauthenticated callers, which the actor ' +
      'vocabulary cannot express; casting-core payload revisions inside the bundled library were ' +
      'not traced.',
    ownReceipt: 'It runs the bundled casting library against its casting workspace, not a game session: the ' +
      'library keeps its own receipts inside the workspace state, and a deactivation keeps its receipt in that ' +
      'workspace\'s deactivationReceipts. No session command receipt exists to move onto the module (#483).',
  },
  castPresidentialBallot: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Pending replacement or escape refused as permission-denied; caller must be in the ' +
      'configured electorate (eligibleVoterUids); Team Phase within the configured open and close ' +
      'cycles; one ballot per voter; no GM path.',
    handlerAuthorization: 'Before the receipt: a pending replacement or escape state is refused as ' +
      'permission-denied, and the caller must be in the configured electorate and, while the fleet is ' +
      'split, the Dione\'s part. The live game, pause and open Team cycles are checked after the exact ' +
      'replay (#660).',
  },
  chooseBoaMissionReclamationOpportunity: {
    actor: [[]],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedControlRevision', 'expectedCycle', 'expectedChoiceRevision'],
    callSite: 'Same Boa Recycler and Boa control holder checks as the workspace read (an active, ' +
      'non-escaping player holding Boa), for a new choice only; expectedCycle must also match and ' +
      'the opportunity must belong to the caller\'s fleet group.' +
      ' While the fleet is split (#647), the Capybara console works only for a player in Capybara\'s current part of the fleet.',
    actorAfterReceipt: 'The current active Boa Recycler holding Boa in their fleet group, refused with the ' +
      'permission-denied (or session, disposition and vessel refusal) its preconditions always gave; an exact ' +
      'retry still replays after the Recycler leaves, disconnects or the session closes.',
  },
  claimGmInstance: {
    actor: [['active-player']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Requires an active gmAccess login and no core seat or assignment; instance id must ' +
      'not belong to another uid; resume path must match expectedClaimedAt and an owned recoverable ' +
      'lease.',
    openQuestion: 'expectedClaimedAt is a lease token required only on resume, not a state ' +
      'revision; recorded as not-applicable.',
  },
  claimSeat: {
    actor: [['active-player', 'not-escaping']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedSetupRevision'],
    callSite: 'GM refused (role player is not otherwise required); casting window only; caller ' +
      'must hold no other seat and an assigned role must match; Press cannot be claimed; a setup ' +
      'revision mismatch records and returns a stale receipt without mutating.',
  },
  clearTurnAdvanceInterstitial: {
    actor: [['active-player']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedCycle', 'expectedPausedAt'],
    callSite: 'Any active session member of any role may clear the held cycle briefing; the ' +
      'current cycle and hold pausedAt must match. The live game and pause are checked after the ' +
      'exact replay (#660).',
  },
  closeSession: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Requires a live GM instance before any receipt replay; closes only a debrief ' +
      'whose frozen snapshot validates; an actor-bound request ID replays its original result, ' +
      'and a competing close after the one commit reports it without writing again.',
  },
  commitAegisEnrichedWarheadChoice: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires a declared current-turn Wolf attack at its targeting step ' +
      'with locked, restricted and unpaused airspace (an attack-start purchase), so it runs only ' +
      'during an attack.' },
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Active AEGIS Battle Sheet operator console (the Executive Officer while one is seated, otherwise ' +
      'the Admiral; #628) bound to the caller\'s assigned role or seat ' +
      'and a current fleet-group berth aboard AEGIS; pending replacement refused; AEGIS must not be ' +
      'in mutiny; expectedTurn must also match; no GM path.',
    handlerAuthorization: HANDLER_AUTHORIZATION.SETTLED_CONSOLE_CREW,
  },
  commitAwayMissionLifecycleCommand: {
    actor: [['active-player'], ['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'openDiscards, addFacilitatorCards, resolve, exploreSystems and facilitatorDropOff are ' +
      'facilitator-only; other commands need a recorded mission participant (Mission Leader for ' +
      'distributeExtraCard and dropOff); the player path checks neither role nor escape state; a ' +
      'mismatch records and returns a stale reply. In-play refusal: a dropOff (prepareRewardDelivery, ' +
      'also the Boa reclamation route) refuses a destination ship out of the fleet\'s play and leaves ' +
      'the mission resolved for another legal ship (#594). facilitatorDropOff delivers to an active ' +
      'ship in play that is not destroyed, only when the leader has no legal drop-off ship left: the ' +
      'mission froze no ship at resolution, or every ship it froze is out of the fleet\'s play or no ' +
      'longer at the mission\'s system (#598, #605); otherwise it is refused and the leader\'s own ' +
      'drop-off stands.',
    handlerAuthorization: 'The player path admits only a recorded mission participant (the Mission ' +
      'Leader for distributeExtraCard and dropOff), and openDiscards, addFacilitatorCards, resolve, ' +
      'exploreSystems and facilitatorDropOff are facilitator-only.',
    openQuestion: 'Disagrees with discardPrivateMissionCard: the legacy discard requires role ' +
      'player, while this command\'s discardCard accepts any active member who is a recorded ' +
      'participant; neither refuses an escaping player.',
    ownReceipt: 'Its domain receipt is an entry in the mission document\'s lifecycle record (plus an ' +
      'event), not a per-request document; its replay loads and validates the whole mission and ' +
      're-applies the command, and a stored stale marker replays only while it still conflicts. The ' +
      'module\'s older-receipt option reads a per-request document and would overwrite the mission.',
  },
  commitPdfFighterAceCombat: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires a declared Wolf attack with airspace locked, the matching ' +
      'attackId, the selected open range not yet locked, and an unused Ace action.' },
    revision: 'required',
    revisionFields: ['expectedRevision', 'permissionRevision'],
    callSite: 'Caller must be the unique current P.D.F. Fighter Ace replacement (no pending ' +
      'replacement, no active console) aboard Refinery 124 with a matching source-officer ' +
      'permission; Refinery 124 must be usable.',
    openQuestion: 'Escape refusal comes only from currentPdfFighterAceOwners, ' +
      'not from requirePlayerShipActionAuthority; ' +
      'getPdfFighterAceCombatView has no such refusal. permissionRevision is bound through ' +
      'requirePdfFighterAcePermission and was not traced further.',
    actorAfterReceipt: 'The unique current P.D.F. Fighter Ace, escape included, refused with the ' +
      'permission-denied its step always gave; an escaping Ace still reads back an earlier action.',
  },
  commitWolfBoardingDefenceChoice: {
    // Escape is refused only through the stage actor set, so the path does not declare it.
    actor: [['active-player', 'player-role']],
    wolfAttack: { exception: 'Requires the declared attack at its boarding step with restricted, ' +
      'unpaused airspace and boarding parties on the caller\'s ship.' },
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Pending replacement refused; targetShipId must be the caller\'s current berth ship ' +
      'and the caller must be in the current defence stage\'s crew actor set (excludes escaping ' +
      'players); expectedTurn must also match; no GM path.',
    openQuestion: 'not-escaping is enforced only indirectly, through the stage actor set.',
    handlerAuthorization: 'Before the receipt: a pending replacement is refused, and the caller ' +
      'must hold a validated current fleet berth aboard the named target ship.',
  },
  commitWolfBoardingSpecialChoice: {
    // An escaping player is refused by each choice kind's own authority, after
    // its role or console check, as before.
    actor: [
      ['active-player', 'player-role', 'console-holder'],
      ['active-player', 'player-role'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: { exception: 'Requires the declared attack at its boarding step with restricted, ' +
      'unpaused airspace.' },
    revision: 'required',
    revisionFields: ['expectedRevision', 'expectedControlRevision'],
    callSite: 'By choice kind: commander needs the Wolf Commander replacement; relocation and ' +
      'Pallas reroll need current Pallas/Chepu custody (holder and control revision); AEGIS reroll ' +
      'needs the AEGIS Battle Sheet operator console (the Executive Officer while one is seated, ' +
      'otherwise the Admiral; #628) aboard AEGIS with no replacement role; militia needs the Rosal Militia ' +
      'Leader replacement berthed at the target; commander-ruling needs a verified facilitator ' +
      'instance; the caller must be the current stage actor; expectedTurn must also match.',
    openQuestion: 'Militia path is listed without console-holder because it is a replacement-role ' +
      'and berth check rather than a console.',
    handlerAuthorization: 'Before the receipt, by choice kind, as before: the Wolf Commander ' +
      'replacement, the AEGIS Battle Sheet operator console (the Executive Officer while one is seated, ' +
      'otherwise the Admiral; #628) with no replacement role and a current AEGIS ' +
      'berth, the Rosal Militia Leader berthed at the target, or a verified facilitator instance for a ' +
      'ruling; each refuses a pending replacement and (for players) an escaping caller in its own order.',
  },
  commitWolfCommanderAttackDial: {
    actor: [['active-player', 'player-role']],
    wolfAttack: { exception: 'Refuses unless any existing attack state is a verifiable attack ' +
      'finalized in an earlier cycle, so it cannot run during an attack.' },
    revision: 'required',
    revisionFields: ['expectedCycle', 'expectedNavigationRevision'],
    callSite: 'Named role: the caller must be the single currently assigned Wolf Commander ' +
      '(replacementRoleId wolf-commander); pending replacement refused; live Team Phase only; once ' +
      'per cycle.',
    openQuestion: 'Escape state is not checked for the Wolf Commander (contrast the AEGIS ' +
      'Executive Officer actions, which call requirePlayerShipActionAuthority).',
    handlerAuthorization: HANDLER_AUTHORIZATION.SINGLE_WOLF_COMMANDER,
  },
  commitWolfEscortRangeActionChoice: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires the declared attack at the requested medium or short range ' +
      'step with restricted, unpaused airspace, and the escort launched for this attack.' },
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Active Dione Engineer or P.D.F. Colonel console, role active, berth aboard the ' +
      'host ship, and for Maliades current shuttle custody; host not in mutiny or out of play, checked ' +
      'after the exact replay (#660); expectedTurn must also match; no GM path.',
    handlerAuthorization: 'After the console check and before the receipt, as before: a pending ' +
      'replacement, then an escaping player (failed-precondition), is refused; the escort role must be ' +
      'active, and the owner must be aboard the host ship, holding Maliades when it is the source.' +
      ' While the fleet is split, the host ship must be in the part the attack targets (#648 audience;' +
      ' #645 risk review S1).',
  },
  commitWolfFighterRangeActionChoice: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires the declared attack at the requested medium or short range ' +
      'step with restricted, unpaused airspace, and the wing launched for this attack.' },
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Active AEGIS Wing Commander console and a current berth aboard AEGIS; pending ' +
      'replacement refused; AEGIS not in mutiny; expectedTurn must also match; no GM path.',
    handlerAuthorization: HANDLER_AUTHORIZATION.AEGIS_BERTH,
  },
  commitWolfForceFieldChoice: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires the declared attack at its targeting step with locked, ' +
      'restricted and unpaused airspace.' },
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Unique current Gorgoneion Captain replacement aboard the configured host; pending ' +
      'replacement refused; expectedTurn must also match; no GM path.',
    openQuestion: 'Escape state is not refused for the Gorgoneion Captain.',
    handlerAuthorization: 'Before the receipt: the caller must be the unique current Gorgoneion ' +
      'Captain with a current fleet group.',
  },
  commitWolfRangeActionChoice: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires the declared attack at the requested range step (long, ' +
      'medium or short) with restricted, unpaused airspace.' },
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Active AEGIS Battle Sheet operator console (the Executive Officer while one is seated, otherwise ' +
      'the Admiral; #628) and a current berth aboard AEGIS; pending ' +
      'replacement refused; AEGIS not in mutiny; expectedTurn must also match; no GM path.',
    handlerAuthorization: HANDLER_AUTHORIZATION.AEGIS_BERTH,
  },
  commitWolfRangeSupportActionChoice: {
    // One path: a shuttle source refuses escape in `authorize`, so the
    // Gorgoneion source keeps its Captain refusal for an escaping caller.
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires the declared attack at the requested range step with ' +
      'restricted, unpaused airspace.' },
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Highwall/Boa: Miner or Recycler console plus current shuttle custody and berth ' +
      'aboard the host; Gorgoneion: unique current Gorgoneion Captain replacement aboard its host; ' +
      'caller must be the server-derived support owner; expectedTurn must also match; no GM path.',
    openQuestion: 'As with the read, the Gorgoneion Missile Array path does not refuse an escape ' +
      'state while the Highwall/Boa shuttle paths do.',
    handlerAuthorization: 'Before the receipt: the Gorgoneion path needs the unique current Captain; ' +
      'a shuttle path refuses a pending replacement, then an escape; every path must be aboard the ' +
      'source host in its current fleet group.',
  },
  contributeAncientStationReactor: {
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'First, the Station must be liberated with the caller and ship in its liberating fleet group, ' +
      'one refusal for both, so no caller learns whether another part liberated it (#660); then active ' +
      'gameplay; refused while a pursuit emergency decision is open; the ship must pass the ' +
      'shared ship guard (not in mutiny, its fleet actions not closed, a ship that already gave its Reactor ' +
      'hears the Station\'s own refusal); the ship at the Station, not destroyed and not already committed; capacity is derived ' +
      'server-side from the printed Reactor, upgrade and damage. A contribution that leaves no ship in play ' +
      'commits the shared settled-fleet ending.',
    handlerAuthorization: 'Before the receipt: a pending replacement is refused, and the caller must hold a ' +
      'core console of the named ship.',
  },
  completeShuttleArrival: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedControlRevision'],
    callSite: 'Module\'s own active check (role player, escape refused, presence fresh) without a ' +
      'pending-replacement refusal; holder of the transit and control in the transit fleet group; ' +
      'refused after the ordinary airspace deadline. In-play refusal: a destination that left the ' +
      'fleet\'s play during the transit takes no docking; the shuttle stays in transit (#598).' +
      ' While a Wolf attack holds another part of a split fleet (#651), the hold spares an arrival whose origin and destination are both outside that part, until the open-airspace window closes.',
    openQuestion: 'completeShuttleArrival does not refuse a pending replacement ' +
      '(replacementStatus), while requestShuttleDeparture, beginShuttleTransit and ' +
      'retargetShuttleTransit do through requirePlayerShipActionAuthority.',
    handlerAuthorization: 'Before the receipt, as before: an escaping player hears the ' +
      'connected-holder refusal (permission-denied).',
    actorAfterReceipt: 'The holder of both the shuttle control and the transit, refused with the ' +
      'failed-precondition conflict its arrival step always gave; a former holder still reads back an arrival ' +
      'they committed.',
  },
  configurePresidentialElection: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Facilitator-only via requireElectionFacilitator; expectedRevision must be 0 and no ' +
      'election may exist yet; active gameplay.',
  },
  confirmFleetPartition: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedNavigationRevision'],
    callSite: 'Jump action phase for the facilitator.',
  },
  confirmSetup: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedSetupRevision'],
    callSite: 'Live GM instance checked in a preflight and again in the transaction; ' +
      'expensive-callable rate limit; a mismatch returns a stale reply.',
  },
  consentCommissarPurge: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Caller must be the current Captain of the named ship (activeConsoleRoleId equals ' +
      'the ship\'s captain role, the console holder the row names); turn one or later. In-play ' +
      'refusal: requireShipInPlay refuses a ship that is out of the fleet\'s play (#594).' +
      ' While the fleet is split (#647), the Captain\'s own ship must be in the Captain\'s current part of the fleet.',
    handlerAuthorization: 'Before the receipt: the ship is active, its captain role is configured, ' +
      'and replacementAuthorityAllowsRole allows the captain role (a pending replacement is refused), ' +
      'all with the captain consent refusal.',
    openQuestion: 'No escape-state (pending/fled) check on this Captain path, unlike Captain ship ' +
      'actions through requireShipCounterAuthority/requireConsoleAuthority which call ' +
      'requirePlayerShipActionAuthority.',
  },
  consentToPermissionedDismantling: {
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedTargetRevision'],
    callSite: 'Caller must be a different player from the proposer and currently assigned (or ' +
      'replacement-assigned) to the target ship with no pending replacement; the proposer\'s craft ' +
      'control, Macaw fleet authority and target fingerprint are rechecked.',
    openQuestion: 'Target-ship crew membership is recorded in callSite, not as console-holder.',
    ownReceipt: 'Its retry key is a domain record, not a request id: the consent document at its consentId, replayed for the same consenting player. No command receipt, stored ' +
      'fingerprint or stored reply exists to replay; the reply is rebuilt from that record, so moving it ' +
      'onto the module would add a commandReceipts document and change stored shapes (#481).',
  },
  createSameTableTradeOffer: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Sender and recipient must both be active players with no pending replacement, a ' +
      'current ship table and fleet group, at the same table and in the same fleet group; ' +
      'nonterminal session; escape state is not checked. In-play refusal: requireTableOpen refuses a ' +
      'table whose ship is out of the fleet\'s play.' +
      ' Refused while a pursuit emergency window is open, after the actor check and the exact replay (#679 round 13).',
    openQuestion: 'Neither trade callable refuses an escaping player.',
    ownReceipt: 'Its retry key is a domain record, not a request id: the offer document at its offerId, replayed for the same sender, recipient and quantities. No command receipt, stored ' +
      'fingerprint or stored reply exists to replay; the reply is rebuilt from that record, so moving it ' +
      'onto the module would add a commandReceipts document and change stored shapes (#481).',
  },
  createSession: {
    actor: [[]],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Refused when the caller already holds an active membership in another session; the ' +
      'caller becomes the new session\'s GM.',
    ownReceipt: 'It has no session until it commits: its only receipt is its own ' +
      'sessionCreationRequests record, and a code collision retries across transactions, so a shared ' +
      'session receipt would add a document older releases never wrote.',
  },
  createWolfAmnestyOffer: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedCycle'],
    callSite: 'Named role: single currently assigned Wolf Commander who already addressed the ' +
      'fleet this cycle; target ship must have exactly one current captain; no unresolved prior ' +
      'offer.',
    handlerAuthorization: HANDLER_AUTHORIZATION.SINGLE_WOLF_COMMANDER,
  },
  dealPrivateInitialCards: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedPhaseRevision', 'expectedSetupRevision', 'expectedCycle'],
    callSite: 'expectedCycle also compared; a mismatch records and returns a stale reply.',
  },
  declareWolfAttack: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: { exception: 'Starts the attack; any existing attack state must be a verifiable ' +
      'finalized, unconsumed prior attack, so it cannot overlap a live attack.' },
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Live instance (the declared facilitator path) checked before the preflight replay, ' +
      'again after the expensive-callable rate limit, and in the transaction; airspace must be ' +
      'lifted, not paused and before its deadline; expectedRevision is the preparation revision, ' +
      'compared by validateWolfAttackDeclaration in its own order (a stale view throws, nothing stored).',
  },
  declinePermissionedDismantling: {
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Caller must be a different player from the proposer and currently assigned (or ' +
      'replacement-assigned) to the target ship with no pending replacement; the proposal must ' +
      'still be pending in the target inbox.',
    ownReceipt: 'Its retry key is a domain record, not a request id: the proposal\'s declined status, replayed for the same decliner. No command receipt, stored ' +
      'fingerprint or stored reply exists to replay; the reply is rebuilt from that record, so moving it ' +
      'onto the module would add a commandReceipts document and change stored shapes (#481).',
  },
  deliverWolfCultIntelligence: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Wolf Cult must be enabled with exactly one current Cult leader and one current ' +
      'Wolf agent matching agentUid.',
  },
  discardPrivateMissionCard: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedSetupRevision'],
    callSite: 'Only a recorded mission participant with a ready private hand in the discarding ' +
      'phase; escape state and pending replacement are not checked; a mismatch records a stale ' +
      'reply.',
    openQuestion: 'Disagrees with commitAwayMissionLifecycleCommand discardCard, which does not ' +
      'require role player.',
    actorAfterReceipt: 'A recorded participant of the mission, refused with the permission-denied its step ' +
      'always gave; an exact retry still replays before it.',
  },
  disconnectFromSession: {
    actor: [[]],
    wolfAttack: { exception: 'Reads attack state only so the empty-session timer pause keeps ' +
      'airspace restricted during an attack; it never refuses.' },
    revision: 'required',
    revisionFields: ['connectionGeneration'],
    callSite: 'Only the caller\'s own player record must exist (no connected, kicked or presence ' +
      'check); a missing or mismatched connectionGeneration is a silent no-op; with a live sibling ' +
      'GM instance only the named instance is retired.',
    openQuestion: 'connectionGeneration is a connection identity generation rather than a state ' +
      'revision, and a mismatch is ignored silently rather than refused; recorded as required ' +
      'because nothing changes without a match.',
  },
  dismissPopulationAlert: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'GM-only via requireShipCounterAuthority gmOnly=true; instanceId required; no ' +
      'scoped GM ship write grant.',
  },
  dismissPressDispatch: {
    actor: [
      ['active-player', 'player-role', 'not-escaping', 'console-holder'],
      ['active-player', 'gm-role', 'console-holder'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Same Press Officer console check as publishPressDispatch; the dispatch must still ' +
      'be active.',
    handlerAuthorization: HANDLER_AUTHORIZATION.PRESS_ENABLED,
    openQuestion: 'A GM holding the press-officer console passes with no live GM instance check.',
  },
  dismissUnrestAlert: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'GM-only through the declared facilitator path; instanceId required by the ' +
      'request guard; the ship must be active in the session; no scoped GM ship write grant.',
  },
  dockVoyage33: {
    actor: [
      ['active-player', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedMovementRevision', 'expectedDockingRevision'],
    callSite: 'Non-GM path does not check role: it needs an active console role aboard the host ' +
      'ship (activeConsoleRoleId) with valid replacement authority and a usable host ship, and ' +
      'refuses pending replacement and escape only when role is player; Team phase only; a mismatch ' +
      'writes a stale receipt.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
    openQuestion: 'Dock has no Wolf attack check while jumpVoyage33 holds; dock runs only in Team ' +
      'phase.',
    ownReceipt: 'Its domain receipt in voyage33MovementRequests answers every retry and must agree with its ' +
      'shared command marker: a domain receipt without its marker is refused, and the marker\'s stored ' +
      'reply must equal the domain reply. A stored stale reply also stages the movement header. The ' +
      'module replays a domain receipt alone, sees only the domain record on replay and writes no ' +
      'domain writes for a stale reply.',
  },
  drawVipCard: {
    actor: [
      ['active-player', 'player-role', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Dione only. The console holder is a role aboard Dione, a Joint Engineering role for ' +
      'it or the Dione VIP Host replacement (maintenanceConsoleHolderUid); VIP Lounge charged at ' +
      'maintenance step 5; Maintenance action phase. A replay is answered before any card is ' +
      'selected; a stale revision selects nothing and the command transaction stores its reply.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
    handlerAuthorization: 'Before the receipt, requireMaintenanceRoleAuthority\'s actor-admitted variant: ' +
      'a pending replacement, the configured role and replacement rules aboard the ship, the console ' +
      'named by consoleRoleId, a usable ship, and a GM\'s scoped Dione write grant.',
  },
  elevateToGm: {
    actor: [['active-player'], ['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'First path: the session owner (ownerUid), with no role or GM instance check; ' +
      'second path: a GM with a live owned instance; the target must be active and hold no core ' +
      'seat, assignment or Press state; no phase gate.',
    handlerAuthorization: 'The first path admits only the session owner (ownerUid).',
  },
  evacuateShuttleSurvivorsCommand: {
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedControlRevision', 'expectedEvacuationRevision'],
    callSite: 'Current shuttle holder in a fleet group containing the docked source; Coordination ' +
      'phase and expectedCycle; refused while a survivor alert is open on the source or destination ' +
      'ship. In-play refusal: requireShipInPlay refuses a docked source or destination ship out of the ' +
      'fleet\'s play (#587).' +
      ' While a Wolf attack holds another part of a split fleet (#651), the evacuation runs where its source dock and destination ship are both outside that part.',
    handlerAuthorization: HANDLER_AUTHORIZATION.REPLACEMENT_SETTLED,
    actorAfterReceipt: 'The current shuttle holder, refused with the failed-precondition conflict its domain step ' +
      'always gave; a former holder still reads back a command they committed.',
  },
  exchangeAegisFighterWings: {
    actor: [
      ['active-player', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedAlphaRevision', 'expectedBravoRevision'],
    callSite: 'Player path needs activeConsoleRoleId wing-commander plus requireConsoleAuthority; ' +
      'GM path needs a scoped GM ship write grant for aegis; requires a running, unpaused Team ' +
      'Phase of the current cycle.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
    openQuestion: 'Non-GM path does not require role === \'player\'; ' +
      'requirePlayerShipActionAuthority only refuses escape when role is player.',
    handlerAuthorization: 'Before the receipt: a pending replacement, a mutinous AEGIS and the ' +
      'console rules are refused, and a GM needs a scoped GM ship write grant for aegis.',
  },
  executeCandidateAction: {
    actor: [
      ['active-player', 'player-role'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: { exception: 'A fresh candidate action is refused while the current Wolf attack is ' +
      'unresolved (Coordination is closed); an exact original receipt still replays.' },
    revision: 'required',
    revisionFields: ['expectedRevision', 'expectedGroupId'],
    callSite: 'A player must belong to the expected current fleet group, which must hold an entitled ' +
      'arrival or scout discovery of the candidate. Ship actions need the ship counter authority of an ' +
      'active role aboard that ship, or a GM scoped ship write grant; research needs the current Shepherd ' +
      'Scientist holding Endeavour; an Engineering Shuttle needs its current holder; Ring sabotage is ' +
      'facilitator-only. Fresh actions need the active phase and an open Coordination Phase. In-play ' +
      'refusal: shipActionClosureRefusal refuses any action for a ship out of the fleet\'s play, even ' +
      'through the GM (#587).' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
    handlerAuthorization: 'Ring sabotage and fleet-group choice are facilitator-only in the domain step; ' +
      'ship, research and shuttle actions are limited to the current ship crew, Scientist or shuttle holder.',
  },
  extendAirspaceWindow: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedTurn'],
    callSite: 'Active gameplay phase; the requested window must still be the live one.',
  },
  finishWolfCommanderTargetingRerolls: {
    actor: [['active-player', 'player-role']],
    wolfAttack: { exception: 'Requires a declared attack in its targeting step with the Commander ' +
      'reroll window still open.' },
    revision: 'required',
    revisionFields: ['expectedTurn', 'expectedRevision'],
    callSite: 'Named role: Wolf Commander (replacementRoleId wolf-commander); pending replacement ' +
      'refused.',
    openQuestion: 'Does not check that the caller is the single assigned Commander, unlike ' +
      'commitWolfCommanderAttackDial and publishWolfCommanderAddress.',
    handlerAuthorization: HANDLER_AUTHORIZATION.WOLF_COMMANDER_ROLE,
  },
  fleeDestroyedShip: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedSetupRevision'],
    callSite: 'Caller must have its own pending escape state for a ship that is still destroyed; ' +
      'a setup revision mismatch records and returns a stale receipt without mutating anything; a ' +
      'held seat pointer must match its claimed seat.',
  },
  getAegisCommandAndControl: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: { exception: 'Read-only; reports waiting or not-targeting when no attack is in ' +
      'its targeting step instead of refusing.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Console: the active AEGIS Battle Sheet operator console (the Executive Officer while one is seated, ' +
      'otherwise the Admiral; #628) bound to the caller\'s seat, ' +
      'current fleet-group berth aboard aegis; pending replacement refused; aegis must be usable; ' +
      'read-only projection.',
  },
  getAegisEnrichedWarheadChoice: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: { exception: 'Read-only; reports pending only while the attack-start warhead ' +
      'choice is open and unavailable otherwise, without refusing.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Console: the active AEGIS Battle Sheet operator console (the Executive Officer while one is seated, ' +
      'otherwise the Admiral; #628) bound to the caller\'s seat, ' +
      'current fleet-group berth aboard aegis; pending replacement refused; aegis usable; read-only ' +
      'projection.',
  },
  getAegisFighterWingLaunch: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: { exception: 'Read-only view that throws unless a current-turn attack document ' +
      'exists and reports a wing as eligible only during a declared targeting step with restricted, ' +
      'unpaused airspace.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Active AEGIS Wing Commander console bound to the caller\'s assigned role or seat ' +
      'and a current berth aboard AEGIS; pending replacement refused; AEGIS must not be in mutiny; ' +
      'read-only projection.',
  },
  getBoardingSecurityTeamLocations: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only facilitator projection, active phase only.',
  },
  getCommissarPurgeAuthority: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only refresh of the caller\'s private projection (also rewrites that ' +
      'projection doc); pending replacement refused; caller must be the active Commissar ' +
      'replacement or a current ship Captain, otherwise permission-denied.',
    openQuestion: 'No escape-state check.',
  },
  getCurrentMemberSession: {
    actor: [['connected-player', 'player-role'], ['connected-player', 'gm-role']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only projection; player path needs exactly one matching current fleet group; ' +
      'GM path sees all active vessels without a live GM instance check; observers are refused.',
  },
  getDioneMaliadesLaunch: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: { exception: 'Returns a waiting view when no attack document exists; otherwise ' +
      'requires the declared attack at its targeting step with restricted airspace.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Active Dione Engineer console bound to the assigned role or seat; pending ' +
      'replacement refused; Dione not in mutiny; the Engineer must hold a current berth aboard the ' +
      'Dione in the attacked part (#645, as the pass); no Maliades custody check; read-only projection.',
    openQuestion: 'Like passWolfFighterLaunchChoice (Maliades source), but unlike the escort range ' +
      'choices, the get and launch Maliades callables check no Maliades shuttle custody.',
  },
  getGorgoneionMissionSupportProjection: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Only the sole current Gorgoneion Captain replacement holder (no core console or ' +
      'seat, no pending replacement), Gorgoneion admitted and docked at an active host, before the ' +
      'first mission card is dealt and support unused; writes the caller\'s private view document.',
  },
  getNebulaJumpWorkspace: {
    actor: [['active-player', 'player-role'], ['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only fleet-group projection: a player reads only their own current fleet group, a ' +
      'facilitator names a group from a live owned GM instance; readable in every session phase so a ' +
      'committed Deep Nebula result survives reconnect and the ending. Only the facilitator view carries ' +
      'the private scouting modifier, earlier losses and calculations.',
  },
  getPdfEscortWingLaunch: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: { exception: 'Returns a waiting view unless the declared attack is at its ' +
      'targeting step with restricted airspace.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Active P.D.F. Colonel console bound to the assigned role or seat; pending ' +
      'replacement refused; Refinery 124 not in mutiny; the Colonel must hold a current berth aboard ' +
      'Refinery 124 in the attacked part (#645, as the pass); read-only projection.',
  },
  getPdfFighterAceCombatView: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Read-only view of the current Wolf attack: returns a waiting view ' +
      'with no attack and never refuses because an attack is running.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Caller must be the current P.D.F. Fighter Ace replacement (no pending replacement, ' +
      'no active console) berthed aboard Refinery 124 in its fleet group; Refinery 124 must be ' +
      'usable. While the fleet is split (#645, #648 audience), an Ace aboard a Refinery 124 the attack ' +
      'spares gets the waiting view with no attack.',
    openQuestion: 'No escape-state check on this read (currentPdfFighterAce does not check ' +
      'escapeState), while commitPdfFighterAceCombat and grantPdfFighterAcePermission refuse an ' +
      'escaping Ace through currentPdfFighterAceOwners. Console-holder here ' +
      'means holding the Fighter Ace replacement role, not a console.',
  },
  getPdfFighterAcePermissionView: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: { exception: 'Read-only view of the current Wolf attack range; reports ' +
      'closed/waiting when no declared attack range is open; refuses only a source ship outside the ' +
      'attacked part of a split fleet (#645, #648 audience), as the defenders\' own views do.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Console is the P.D.F. Colonel (pdf-escort-fighter-wing source) or AEGIS Wing ' +
      'Commander (fighter-wing-alpha/bravo); pending replacement refused; source host ship must be ' +
      'usable; same-fleet check with the Ace only when an Ace is present.' +
      ' While the fleet is split (#645), the source officer\'s console ship (AEGIS or Refinery 124) must be' +
      ' in the officer\'s current part of the fleet. The waiting reason is decided from that part alone' +
      ' (#645 risk review M1): Refinery 124 in another part, or no current Fighter Ace ready aboard' +
      ' Refinery 124 here; it never depends on the other part\'s players or their presence.',
  },
  getSessionPresence: {
    actor: [['active-player']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Rate-limited read that returns only the connected player count.',
  },
  getSmallShipJumpWorkspace: {
    actor: [
      ['active-player', 'player-role', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Player path requires the small ship\'s Captain replacement role with no core ' +
      'console and pending replacement refused; read-only workspace in active phase.',
  },
  getWolfAmnestyView: {
    actor: [['active-player']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only projection: any active member passes, but only role gm (no live GM ' +
      'instance verified), the assigned Wolf Commander or the offer\'s current target captain see ' +
      'the offer; everyone else gets offer null.',
    openQuestion: 'The GM visibility branch uses role gm without verifying a live GM instance.',
  },
  getAncientStationReactorView: {
    actor: [['player-role']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only: returns the same unavailable view to anyone who is not an unreplaced, non-escaping ' +
      'core crew member of a ship in the liberated Station\'s fleet group, and before liberation.',
    handlerAuthorization: 'The caller must hold a core console of a ship in the Station\'s liberating fleet group.',
  },
  getWolfAttackThreatWindowOptions: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only GM projection for a current active fleet group; active gameplay phase.',
  },
  getWolfBoardingDefenceChoice: {
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: { exception: 'Requires the declared attack at its boarding step with completed ' +
      'range receipts and restricted, unpaused airspace.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Pending replacement refused; caller must have a validated fleet berth on an ' +
      'attacked target ship; returns a no-choice result unless the caller is in the current defence ' +
      'stage\'s crew actor set (which excludes kicked, replacement-pending and escaping players); ' +
      'read-only projection.',
    openQuestion: 'not-escaping is enforced only indirectly, through the stage actor set built ' +
      'from currentRolePlayer, not by a direct check on the caller.',
  },
  getWolfBoardingSpecialChoice: {
    actor: [
      [],
      ['active-player', 'player-role', 'not-escaping', 'console-holder'],
      ['active-player', 'player-role', 'not-escaping'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: { exception: 'Requires the declared attack at its boarding step with restricted, ' +
      'unpaused airspace.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Any caller with a player record (no presence, role or kick check) gets a no-choice ' +
      'result for complete, lock-rolls and defence stages or when not the stage actor; choice views ' +
      'need the stage actor: Wolf Commander replacement, Pallas/Chepu shuttle holder or Pallas ' +
      'reroll holder, Rosal Militia Leader replacement berthed at the target, or the AEGIS Battle ' +
      'Sheet operator console (Executive Officer while seated, otherwise Admiral; #628) aboard AEGIS; ' +
      'the commander-ruling view needs a verified facilitator instance.',
    openQuestion: 'The [] path admits any player record, even kicked or stale, but returns only a ' +
      'no-choice reason; the commander and militia read paths do not call ' +
      'requirePlayerShipActionAuthority, so escape is refused only through the stage actor set.',
  },
  getWolfCommanderCycleAttackDial: {
    actor: [['active-player', 'player-role']],
    wolfAttack: { exception: 'Read-only; reports the dial as unavailable (attack-in-progress) ' +
      'when a prior attack is not a verifiable finalization instead of refusing.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Named role: single currently assigned Wolf Commander; pending replacement refused; ' +
      'read-only projection.',
  },
  getWolfCommanderRangeTargetDial: {
    actor: [['active-player', 'player-role']],
    wolfAttack: { exception: 'Read-only; refuses unless the attack is at a long, medium or short ' +
      'range step.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Named role: Wolf Commander (replacementRoleId wolf-commander); pending replacement ' +
      'refused; read-only projection.',
    openQuestion: 'Does not check that the caller is the single assigned Commander, unlike ' +
      'commitWolfCommanderAttackDial and publishWolfCommanderAddress.',
  },
  getWolfCommanderTargeting: {
    actor: [['active-player', 'player-role']],
    wolfAttack: { exception: 'Read-only; returns waiting or not-targeting when no attack is in ' +
      'its targeting step.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Named role: Wolf Commander (replacementRoleId wolf-commander); pending replacement ' +
      'refused; read-only projection; not run in a transaction.',
    openQuestion: 'Does not check that the caller is the single assigned Commander, unlike ' +
      'commitWolfCommanderAttackDial and publishWolfCommanderAddress.',
  },
  getWolfEscortRangeActionChoice: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: { exception: 'Requires the declared attack at the requested medium or short range ' +
      'step with restricted, unpaused airspace.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Active Dione Engineer (Maliades) or P.D.F. Colonel (escort wing) console, role ' +
      'active in the session, berth aboard Dione or Refinery 124, and for Maliades current shuttle ' +
      'custody (holderUid); host ship not in mutiny; read-only projection. While the fleet is split, ' +
      'refuses a host ship outside the attacked part (#648 audience; #645 risk review S1), as the ' +
      'defenders\' own views do.',
  },
  getWolfFighterRangeActionChoice: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: { exception: 'Requires the declared attack at the requested medium or short range ' +
      'step with restricted, unpaused airspace.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Active AEGIS Wing Commander console and a current berth aboard AEGIS; pending ' +
      'replacement refused; AEGIS not in mutiny; read-only projection.',
  },
  getWolfForceFieldChoice: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires the declared attack at its targeting step with locked, ' +
      'restricted and unpaused airspace (pre-target choice).' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Caller must be the unique current Gorgoneion Captain replacement ' +
      '(replacementRoleId gorgoneion-captain, pending replacement refused) aboard the configured ' +
      'Gorgoneion host with matching docking revision; read-only projection.',
    openQuestion: 'Escape state is not refused for the Gorgoneion Captain (no ' +
      'requirePlayerShipActionAuthority or escapeState check), unlike the AEGIS and escort combat ' +
      'choices.',
  },
  getWolfRangeActionChoice: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: { exception: 'Returns an unavailable view unless the attack is at a long, medium ' +
      'or short range step, and then requires the live declared attack with restricted, unpaused ' +
      'airspace.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Active AEGIS Battle Sheet operator console (the Executive Officer while one is seated, otherwise ' +
      'the Admiral; #628) and a current berth aboard AEGIS; pending ' +
      'replacement refused; AEGIS not in mutiny; read-only projection of opaque contacts.',
  },
  getWolfRangeSupportActionChoice: {
    actor: [
      ['active-player', 'player-role', 'not-escaping', 'console-holder'],
      ['active-player', 'player-role', 'console-holder'],
    ],
    wolfAttack: { exception: 'Requires the declared attack at the requested range step with ' +
      'restricted, unpaused airspace.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Highwall/Boa path: Icebreaker Miner or Capybara Recycler console open and active ' +
      'plus current shuttle custody (holderUid) and berth aboard the docked host; Gorgoneion path: ' +
      'the unique current Gorgoneion Captain replacement (pending replacement refused) aboard ' +
      'Gorgoneion\'s current host; caller must equal the server-derived support owner; read-only ' +
      'projection.',
    openQuestion: 'The Gorgoneion Missile Array path does not refuse an escape state ' +
      '(pending/fled), while the Highwall and Boa paths of the same callable do via ' +
      'requirePlayerShipActionAuthority.',
  },
  grantPdfFighterAcePermission: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires a declared Wolf attack with airspace locked, the matching ' +
      'attackId and an open, unlocked range in the current Team Phase.' },
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Console is the P.D.F. Colonel or AEGIS Wing Commander for the chosen source, ' +
      'aboard the source host ship and in the same fleet group as the unique current Fighter Ace; ' +
      'pending replacement refused.' +
      ' While the fleet is split (#647), the source officer\'s console ship (AEGIS or Refinery 124) must be in the officer\'s current part of the fleet,' +
      ' and (#645, risk review M1) so must Refinery 124, with a current Fighter Ace aboard it; both are judged' +
      ' from the officer\'s own part only.',
    handlerAuthorization: HANDLER_AUTHORIZATION.SETTLED_CONSOLE_CREW,
  },
  investigateAsIntelligenceAgent: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Caller must hold the private Intelligence Agent loyalty card with a matching ' +
      'census entry; pending replacement refused; target must be another active player in the ' +
      'caller\'s fleet group; one investigation per cycle; expectedCycle must equal the current ' +
      'cycle; an exact replay is returned without revalidating the target.',
    openQuestion: 'Escape state is not refused for the Intelligence Agent, unlike the Wolf ' +
      'actions next to it, which refuse it through wolfActionAuthorization. expectedCycle is a ' +
      'required cycle guard, not a state revision.',
    handlerAuthorization: 'Before the receipt: the caller must hold the private Intelligence Agent ' +
      'loyalty card with no pending replacement, so a retry is refused once either is lost.',
  },
  joinSession: {
    actor: [[]],
    wolfAttack: { exception: 'Reads Wolf attack state only to reconcile the presence timer; it ' +
      'never refuses because of an attack.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Valid join code (attempt-limited); session not closed or retiring; caller not ' +
      'kicked; no other active session membership.',
  },
  jumpShip: {
    actor: [
      ['active-player', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Non-GM path needs an active configured console role aboard the named ship (any ' +
      'ship role, not a specific station) and refuses a pending replacement or historical ' +
      'replacement role; GM path needs the scoped GM ship console write grant for that ship; ' +
      'mutiny-resolution allowance skips requireUsableShip; refused in single-player demo; during a ' +
      'pursuit emergency window only an emergency jump while the window is offered.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
    openQuestion: 'Role is not checked on the non-GM path, so the escape/replacement refusal only ' +
      'applies while role is player; a non-gm, non-player record holding a ship console role would ' +
      'bypass it.',
    handlerAuthorization: 'Before the receipt: a non-facilitator needs a configured active role aboard ' +
      'the named ship that its replacement still allows, with no pending replacement (a mutinous ship ' +
      'may still jump); a GM needs the scoped GM ship console write grant for that ship. The single-player ' +
      'Demo refusal then runs in authorize, after the declared actor and crew authority and before the ' +
      'receipt, so a Demo replay is refused too (#481).',
  },
  jumpSmallShip: {
    // The split-out jump module receives the caller's authority as the
    // injected small-ship Captain authority (index.ts) and runs it before the
    // receipt, as before; the actor module cannot read its result.
    actor: [[]],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: [
      'expectedMovementRevision',
      'expectedDockingRevision',
      'expectedCycleRevision',
      'expectedOrigin',
    ],
    callSite: 'Same small-ship Captain replacement authority as the workspace; the current host ' +
      'coordinate is compared with expectedOrigin like a revision.' +
      ' While the fleet is split (#647), the Captain must be in the docked craft\'s current part of the fleet (a fail-closed reading: a craft belongs to its host\'s part).' +
      ' Refused while a pursuit emergency window is open, after the actor check and the exact replay (#679 round 13).',
    handlerAuthorization: 'Before the receipt, as before: the injected small-ship Captain authority (an active ' +
      'player; a pending replacement, then an escaping player, refused; a live GM instance or the craft\'s ' +
      'Captain replacement role), then only the entitled Captain, never a GM, may jump.',
  },
  jumpVoyage33: {
    actor: [
      ['active-player', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedMovementRevision', 'expectedDockingRevision'],
    callSite: 'Same host-ship console authority as dock (role not checked on the non-GM path); ' +
      'Coordination phase; Voyage must still be docked with the selected host.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.' +
      ' Refused while a pursuit emergency window is open, after the actor check and the exact replay (#679 round 14).',
    ownReceipt: 'Its domain receipt in voyage33MovementRequests answers every retry and must agree with its ' +
      'shared command marker: a domain receipt without its marker is refused, and the marker\'s stored ' +
      'reply must equal the domain reply. A stored stale reply also stages the movement header. The ' +
      'module replays a domain receipt alone, sees only the domain record on replay and writes no ' +
      'domain writes for a stale reply.',
  },
  kickGmInstance: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Caller\'s own named instance must be live; may remove any other instance; demotes ' +
      'the target uid to role player when it was that uid\'s last instance.',
  },
  kickPlayer: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Cannot kick own uid; target must be an active player record whose role is not gm.',
  },
  launchAegisFighterWing: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires the current declared attack at its targeting step with ' +
      'restricted, unpaused airspace; the launch exists only inside an attack.' },
    revision: 'required',
    revisionFields: ['expectedRevision', 'expectedWingRevision'],
    callSite: 'Active AEGIS Wing Commander console and a current berth aboard AEGIS; pending ' +
      'replacement refused; AEGIS not in mutiny; expectedTurn must also match; no GM path.',
    handlerAuthorization: HANDLER_AUTHORIZATION.SETTLED_CONSOLE_CREW,
  },
  launchDioneMaliades: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires the declared attack at its targeting step with restricted ' +
      'airspace; the launch exists only inside an attack.' },
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Active Dione Engineer console; pending replacement refused; Dione not in mutiny; ' +
      'expectedTurn must also match; no Maliades custody check; no GM path.',
    openQuestion: 'Maliades custody is not checked here, as in passWolfFighterLaunchChoice, but ' +
      'commitWolfEscortRangeActionChoice requires berth plus Maliades custody.',
    handlerAuthorization: 'After the console check and before the receipt, as before: a pending ' +
      'replacement, then an escaping player (failed-precondition), is refused, and (#645, as the pass) ' +
      'the Engineer must hold a current berth aboard the Dione in the attacked part.',
  },
  launchPdfEscortWing: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires the declared attack at its targeting step with restricted ' +
      'airspace; the launch exists only inside an attack.' },
    revision: 'required',
    revisionFields: ['expectedRevision', 'expectedWingRevision'],
    callSite: 'Active P.D.F. Colonel console; pending replacement refused; Refinery 124 not in ' +
      'mutiny; escort wing not committed to a mission; expectedTurn must also match; no GM path.',
    handlerAuthorization: 'After the console check and before the receipt, as before: a pending ' +
      'replacement, then an escaping player (failed-precondition), is refused, and (#645, as the pass) ' +
      'the Colonel must hold a current berth aboard Refinery 124 in the attacked part.',
  },
  listGmInstances: {
    actor: [['active-player']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only projection open to any active member of any role (observers included); ' +
      'expensive-callable rate limit; private write grant returned only for the caller\'s own ' +
      'instances.',
  },
  listGmScoutResolutionLog: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only GM log of committed scout audits (at most 50); session must be active.',
  },
  listMyScoutReports: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only list of the caller\'s own scout requests; pending replacementStatus ' +
      'refused; session must be active.',
    openQuestion: 'Escape state is not refused.',
  },
  listPendingScoutRequests: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only GM list of pending request coordinates; session must be active.',
  },
  listUnresolvedJumpFailures: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only projection of current adjudicable failures; active gameplay phase.',
  },
  loginGmAccess: {
    actor: [[]],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Requires the GM access password; writes only gmAccess/{uid}.',
  },
  logoutGmAccess: {
    actor: [[]],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Deletes only the caller\'s own gmAccess and, in the named session, the named GM instance with the ' +
      'caller\'s records there that are no longer live, or (instanceId null, or a named instance the caller does not ' +
      'hold there) every instance the caller owns there, ' +
      'in one transaction; when the caller keeps no live instance there, demotes a connected caller to player and ' +
      'removes the caller from the Wolf assignment audience.',
  },
  moveShipToLocation: {
    // An escaping player hears the escape refusal before the facilitator one.
    actor: [['active-player', 'player-not-escaping', 'verified-facilitator']],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'GM-only (canAdjustShipCounter with gmOnly=true) without a scoped ship write grant; ' +
      'ship must be active; facilitator movement action phase; refused in single-player demo; stale ' +
      'revision returns a stale envelope without mutating.',
    openQuestion: 'Unlike jumpShip and setShipConsoleLock, the GM path here does not require the ' +
      'scoped gm ship console write grant.',
    handlerAuthorization: 'The single-player Demo refusal runs in authorize, after the declared actor and ' +
      'before the receipt, so a Demo replay is refused too (#481).',
  },
  openPrivateMissionDiscards: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedSetupRevision'],
    callSite: 'A mismatch records and returns a stale reply.',
  },
  parkShuttlesAtAirspaceClosure: {
    actor: [],
    trigger: 'task-queue',
    wolfAttack: { exception: 'While an attack blocks normal movement the task is stale and parks ' +
      'nothing.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Private Cloud Tasks queue; re-reads the session in its transaction and parks only ' +
      'when the task still matches the live turn, ordinary airspace window and deadline, otherwise ' +
      'it retries early, reschedules a successor or drops as stale.',
  },
  passAegisCommandAndControl: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires a declared attack in its targeting step after Commander ' +
      'rerolls are finished or no Commander is assigned.' },
    revision: 'required',
    revisionFields: ['expectedTurn', 'expectedRevision'],
    callSite: 'Console: the active AEGIS Battle Sheet operator console (the Executive Officer while one is seated, ' +
      'otherwise the Admiral; #628) bound to the caller\'s seat, ' +
      'current fleet-group berth aboard aegis; pending replacement refused; aegis usable; once per ' +
      'attack.',
    handlerAuthorization: HANDLER_AUTHORIZATION.SETTLED_CONSOLE_CREW,
  },
  passWolfFighterLaunchChoice: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires the source\'s launch view to be eligible, which needs the ' +
      'declared attack at its targeting step with restricted airspace.' },
    revision: 'required',
    revisionFields: ['expectedRevision', 'expectedWingRevision'],
    callSite: 'By source: AEGIS Wing Commander console aboard AEGIS, P.D.F. Colonel console ' +
      'aboard Refinery 124 (wing not mission-committed), or Dione Engineer console aboard Dione; ' +
      'pending replacement refused; host not in mutiny; expectedWingRevision required for AEGIS and ' +
      'PDF wings and forbidden for Maliades; expectedTurn must also match.',
    openQuestion: 'This pass checks no Maliades custody, while the escort range choices do.',
    handlerAuthorization: 'After the console check and before the receipt, as before: a pending ' +
      'replacement, then an escaping player (failed-precondition), is refused; the source owner must be ' +
      'aboard its host ship. The gameplay phase and pause, host and launch view are checked after the ' +
      'exact replay (#660).',
  },
  popShipConfetti: {
    // The firing console is the named role or a short crew's crewmate role
    // (canOperateRole), or the Press holder, so its handler authorization checks it.
    actor: [
      ['active-player', 'player-role', 'not-escaping'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Player path: the named ship role, or a crewmate\'s role while that ship\'s full crew ' +
      'is not connected (canOperateRole), with replacement authority allowing it; officer ' +
      'dispensers may need a second connected officer\'s approval; Press shuttle needs the active ' +
      'Press Officer holder with no core station. GM path: live instance plus a ship console write ' +
      'grant for that ship. AEGIS dispenser disabled; one use per ship except Press.' +
      ' While the fleet is split (#647), a player may fire only a dispenser on a ship in their current part of the fleet; the Press shuttle and the GM path are unchanged.',
    handlerAuthorization: 'Before the Press receipt, as before: a pending replacement, a GM\'s ship ' +
      'write grant, the ship and its part of the fleet, the Press holder or console rule and the ' +
      'role\'s firing decision. Active gameplay, the pause and a spent dispenser are checked after the ' +
      'exact replay (#660).',
  },
  proposePermissionedDismantling: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedControlRevision', 'expectedTargetRevision'],
    callSite: 'Caller must hold the engineering craft\'s shuttle control with the craft docked at ' +
      'the target ship in active phase and no pursuit emergency window (#679; every craft is ' +
      'checked after its exact replay); Macaw additionally requires the Capybara Captain console, ' +
      'no pending replacement and a fleet group containing the target and Capybara; non-Macaw ' +
      'crafts do not refuse a pending replacement.',
    openQuestion: 'expectedControlRevision is required but expectedTargetRevision is optional on ' +
      'propose (compared only when sent); a mismatch returns a stale reply without writing.',
    ownReceipt: 'Its retry key is a domain record, not a request id: the proposal document at its proposalId, replayed while still pending for the same exact request. No command receipt, stored ' +
      'fingerprint or stored reply exists to replay; the reply is rebuilt from that record, so moving it ' +
      'onto the module would add a commandReceipts document and change stored shapes (#481).',
  },
  publishAdmiralDirectiveCommand: {
    actor: [
      ['active-player', 'player-role', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Player must operate the AEGIS Admiral console via requireConsoleAuthority (another ' +
      'AEGIS role may operate it when the AEGIS crew is not fully connected; AEGIS not in mutiny; ' +
      'pending replacement refused); GM path needs a scoped AEGIS write grant; turn one or later.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
    handlerAuthorization: 'Before the receipt: the AEGIS console rules (a pending replacement, a ' +
      'mutinous AEGIS, which crew member may operate the Admiral console) and, for a GM, a scoped ' +
      'AEGIS write grant.',
  },
  publishPressDispatch: {
    actor: [
      ['active-player', 'player-role', 'not-escaping', 'console-holder'],
      ['active-player', 'gm-role', 'console-holder'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Caller must have activeConsoleRoleId press-officer, no core station, and match ' +
      'pressHolderUid when set; Press must be enabled; requestId is optional.',
    handlerAuthorization: HANDLER_AUTHORIZATION.PRESS_ENABLED,
    openQuestion: 'A GM holding the press-officer console passes with no live GM instance check, ' +
      'unlike other GM paths.',
  },
  publishWolfCommanderAddress: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedCycle'],
    callSite: 'Named role: single currently assigned Wolf Commander; pending replacement refused; ' +
      'live Team Phase only; once per cycle.',
    handlerAuthorization: HANDLER_AUTHORIZATION.SINGLE_WOLF_COMMANDER,
  },
  readAwayMissionSecretRoll: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read of the committed secret d6 for a card K away mission; a current GM of the session ' +
      'with a live facilitator instance only; no player path. Its only write replaces an old member ' +
      'pointer that still holds the thresholds with the redacted projection; a repeat writes nothing.',
  },
  readFacilitatorDropOffShips: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read of the ships a facilitator delivery of a resolved away mission may target now; a current ' +
      'GM of the session with a live facilitator instance only; no player path. It derives the same context ' +
      'facilitatorDropOff checks and writes nothing.',
  },
  redactLegacyAwayMissionPointers: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Session-wide facilitator pass that rewrites pre-0.5.77 card K member pointers to the redacted ' +
      'projection; a current GM of the session with a live facilitator instance only; reveals nothing.',
  },
  readBoaMissionReclamationWorkspace: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only workspace for the assigned Capybara Recycler who holds Boa shuttle ' +
      'control, is a member of a current fleet group containing Boa\'s single docked host, with ' +
      'pending replacement and replacement role refused, Capybara expansion enabled, active phase ' +
      'and current cycle; a candidate-disposition player is refused.',
  },
  readCandidateWorkspace: {
    actor: [
      ['active-player', 'player-role'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only candidate workspace for the caller\'s current fleet group (a player) or a chosen ' +
      'group (the GM); only entitled discoveries appear; private calculations reach only a verified GM ' +
      'instance; it stays readable after the ending so original results remain available.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
  },
  readEndeavourEcmDeviceWorkspace: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only ECM workspace for the core-seated Shepherd Scientist holding Endeavour ' +
      'in the Shepherd fleet group; session must be active; no GM path.',
  },
  readEndeavourResearchWorkspace: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only private research workspace for the core-seated Shepherd Scientist ' +
      'holding Endeavour in the Shepherd fleet group; session must be active; no GM path.',
  },
  readFacilitatorFleetGroupNotes: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read only; a current GM of the session with a live facilitator instance reads every current ' +
      "part's group notes (#620); no player path. Authority is checked before any part or note is read.",
  },
  readFleetGroupMessages: {
    actor: [['active-player']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read only; caller must be a member of the expected current fleet group; role is ' +
      'not checked.',
  },
  readFleetGroupNavigation: {
    actor: [['active-player', 'player-role'], ['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedNavigationRevision', 'expectedFleetPartitionRevision'],
    callSite: 'Read only; player path limited to the caller\'s expected current fleet group; GM ' +
      'path names viewerShipId with instanceId; rate limited.',
    openQuestion: 'This is a read that requires both revisions and refuses a mismatch; recorded ' +
      'as required although it mutates nothing. No escape-state check on the player path.',
  },
  readMyScoutDiscoveryNote: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only own note: the caller\'s current role ship (with no pending ' +
      'replacementStatus) must equal the note\'s ship, that ship must be active, and the caller\'s ' +
      'current fleet group must contain it.',
    openQuestion: 'Escape state is not refused.',
  },
  readPrivateScoutResult: {
    actor: [['active-player', 'player-role'], ['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Read-only projection: the player path returns only the caller\'s own result as ' +
      'requester with no pending replacementStatus; the GM path needs an instanceId naming a live ' +
      'connected gmInstances doc owned by the caller; session must be active.',
    openQuestion: 'The player path does not refuse an escape state.',
  },
  rechargeHostConsoleFromShuttle: {
    // A replay still re-checks the holder, with its conflict reply, after its
    // receipt is read, as before.
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedControlRevision', 'expectedMaintenanceRevision'],
    callSite: 'Current service-shuttle holder in a fleet group containing the docked host; ' +
      'Coordination phase; expectedCycle also compared; a mismatch returns a stale reply.' +
      ' While the fleet is split (#645), the shuttle\'s docked host must be in the holder\'s current part of the fleet.' +
      ' While a Wolf attack holds another part of a split fleet (#651), the recharge runs where the shuttle\'s dock is outside that part.',
    actorAfterReceipt: 'On a split fleet, first the shuttle\'s docked host in the holder\'s part (#645, permission-denied); ' +
      'then the current service-shuttle holder, refused with the failed-precondition conflict a new ' +
      'recharge always gave; a non-holder\'s stale command is refused, not answered, by the recharge procedure ' +
      'its stale reply re-runs.',
  },
  reconcileAirspaceClosureTasks: {
    actor: [],
    trigger: 'schedule',
    wolfAttack: { exception: 'Enqueues no deadline task for a session whose attack blocks normal ' +
      'movement.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Every five minutes, one bounded page of active sessions; enqueues a missing or due ' +
      'deadline task, writes only its page cursor and never mutates a session.',
  },
  recordApproachingVesselResponse: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedCrisisRevision', 'expectedResponseRevision'],
    callSite: 'Only for the current debated Approaching Vessel crisis.',
  },
  recordCivilUnrestResolution: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Only for the current Civil Unrest crisis; expectedRevision is the crisis revision.',
  },
  recordPresidentActionCommand: {
    actor: [
      ['active-player', 'player-role'],
      ['active-player', 'player-role', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'A destroyed-ship escape is refused by the office authority: an escaping elected ' +
      'President is no longer the current President (permission-denied), and an escaping station ' +
      'President hears the shared flee refusal from requireConsoleAuthority. ' +
      'Elected President (presidentialOffices.presidentUid, no pending replacement) needs ' +
      'no console; without an elected office the bound Dione President station holder must pass ' +
      'requireConsoleAuthority; GM path needs a scoped Dione write grant; addresses only in Team ' +
      'Phase.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
  },
  recordPresidentialVisit: {
    actor: [
      ['active-player', 'player-role'],
      ['active-player', 'player-role', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedCapitalRevision', 'expectedVesselRevision'],
    callSite: 'Same President office authority as recordPresidentActionCommand; Coordination ' +
      'phase only; target ship must be active and have unrest above zero. In-play refusal: ' +
      'requireShipInPlay refuses a target ship out of the fleet\'s play (#587).' +
      ' While the fleet is split (#647), the visited ship must be in the President\'s current part of the fleet.',
  },
  recordWolfAmnestyConsequence: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Active gameplay phase; offer must be ready for a facilitator ruling.',
    handlerAuthorization: 'Before the receipt: a current amnesty offer must exist, so a retry is ' +
      'refused once it is gone.',
  },
  recordZealotryResponse: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Only for the current Religious Zealotry crisis; expectedRevision is the crisis ' +
      'revision.',
  },
  recycleWithBoa: {
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedControlRevision', 'expectedRecyclingRevision', 'expectedCycle'],
    callSite: 'Assigned Capybara Recycler holding Boa control, fleet group membership, Capybara ' +
      'enabled, live Coordination window; expectedCycle also compared.' +
      ' While the fleet is split (#647), the Capybara console works only for a player in Capybara\'s current part of the fleet.' +
      ' While a Wolf attack holds another part of a split fleet (#651), recycling runs where the Boa\'s dock is outside that part.',
    handlerAuthorization: HANDLER_AUTHORIZATION.REPLACEMENT_SETTLED,
    actorAfterReceipt: 'The assigned Capybara Recycler, refused with permission-denied, then the current Boa ' +
      'holder, refused with the failed-precondition conflict its recycling procedure always gave; a former holder ' +
      'still reads back a recycling they committed, and a stale command from either is refused by the procedure ' +
      'its stale reply re-runs.',
  },
  refreshWolfAttackDecisionSummaryOnPlayerChange: {
    actor: [],
    trigger: 'document-write',
    wolfAttack: { exception: 'It runs the attack\'s own continuation, as advanceWolfAttackLifecycle does: it acts ' +
      'only while an attack is declared with airspace locked, and does nothing otherwise.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Runs on each write of a player record that changes its connection, kick, replacement, console, ' +
      'role, seat or fleet group; then, as the lifecycle trigger does, re-reads the session and attack in its ' +
      'transaction, refreshes the facilitator\'s decision summary and advances a step only while the attack\'s ' +
      'turn and revision match the live session in its restricted airspace phase with no timer pause, otherwise ' +
      'it changes nothing.',
  },
  refreshPresence: {
    actor: [['active-player']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Presence must already be fresh (isActiveSessionMember), so a lapsed lease must reconnect ' +
      'first; an instanceId, if sent, must be a live GM instance owned by the caller; selecting a ' +
      'console refuses pending replacement, escape state (role player) and a replacement role, and ' +
      'needs the assigned role or seat (role player) or the Press rules. In a closed session (#615) a ' +
      'heartbeat that sends no activeConsoleRoleId is a no-op that renews nothing and grants no ' +
      'station, and one that sends activeConsoleRoleId (even null) is refused as terminal-session.',
  },
  relayPdfColonelNews: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: 'holds',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Console is the P.D.F. Colonel; pending replacement refused; caller must be in the ' +
      'expected current fleet group; Press hand-off needs Press enabled.' +
      ' While the fleet is split (#647), the Refinery 124 console works only for a player in Refinery 124\'s current part of the fleet.',
    handlerAuthorization: 'Before the receipt: a pending replacement is refused, and the caller ' +
      'must still be in the expected fleet group of a session in its gameplay phase.',
  },
  releaseGmInstance: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Only the caller\'s own instance (instanceId must equal targetInstanceId); a caller ' +
      'whose instance is no longer live but who is still an active player may only replay its exact ' +
      'committed receipt.',
    ownReceipt: 'Its original caller may replay its committed receipt after the released instance ' +
      'stopped being live, which the module\'s actor check, run before any receipt, would refuse; that ' +
      'check is never relaxed for one action.',
  },
  releaseRole: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Casting window only; target must be active and hold a core assignment (not Press).',
  },
  releaseSeat: {
    actor: [['active-player'], ['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedSetupRevision'],
    callSite: 'Holder path: the caller must be the seat\'s holderUid and the holder record must ' +
      'agree with the seat (no role or escape check); GM path: a live instance plus a release ' +
      'reason for another holder\'s or a stale seat; casting window only; a setup revision mismatch ' +
      'returns a stale receipt without mutating.',
  },
  repairAllShipDamage: {
    // An escaping player hears the escape refusal before the facilitator one.
    actor: [['active-player', 'player-not-escaping', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'GM-only via requireShipCounterAuthority gmOnly=true with a scoped GM ship write ' +
      'grant.',
    handlerAuthorization: HANDLER_AUTHORIZATION.GM_SHIP_WRITE_GRANT,
  },
  repairConsolesFromAlly: {
    // An escaping holder hears the Ally permission refusal, which the shared
    // escape denial (a failed precondition) would change, so the handler
    // refuses it; see handlerAuthorization.
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedControlRevision', 'expectedRepairRevision', 'expectedCycle'],
    callSite: 'Caller must hold the active Joint Engineering Union role ' +
      '(replacementRoleId/assignedRoleId/activeConsoleRoleId resolves to it) and be the Ally ' +
      'shuttle-control holder, be in a fleet group containing the requested host ship, and act only ' +
      'in a live Coordination window (a hold with time left keeps it open, #679); a pending ' +
      'replacement (replacementStatus) is not ' +
      'checked; no GM path.',
    handlerAuthorization: 'The active Joint Engineering Union role, no pending escape (refused as ' +
      'permission-denied), and a fleet group containing the requested host ship.',
    openQuestion: 'A stale expected revision is not thrown; it returns a \'stale\' reply without ' +
      'mutating (recorded as required). Unlike repairGorgoneionWithDrones and ' +
      'repairWarriorWithDrones, this repair does not refuse a pending replacement ' +
      '(replacementStatus).',
  },
  repairConsolesFromBlacksmith: {
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedControlRevision', 'expectedRepairRevision', 'expectedCycle'],
    callSite: 'Current Blacksmith control holder (no named role checked), fleet group containing ' +
      'the docked host, live Coordination window (airspace lifted and before the deadline, or held ' +
      'with time left, #679); expectedCycle and expectedHostShipId also compared.' +
      ' While the fleet is split (#645), the Blacksmith\'s docked host must be in the holder\'s current part of the fleet.' +
      ' While a Wolf attack holds another part of a split fleet (#651), the repair runs where the Blacksmith\'s dock is outside that part.',
    actorAfterReceipt: 'On a split fleet, first the Blacksmith\'s docked host in the holder\'s part (#645, permission-denied); ' +
      'then the current Blacksmith holder, refused with the failed-precondition conflict its repair ' +
      'procedure always gave; a former holder still reads back a repair they committed.',
  },
  repairConsolesFromChacau: {
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedControlRevision', 'expectedRepairRevision', 'expectedCycle'],
    callSite: 'Refinery 124 Engineer both assigned and on console, holding Chacau control, fleet ' +
      'group containing the docked host, live Coordination window; expectedCycle also compared.' +
      ' While the fleet is split (#647), the Refinery 124 console works only for a player in Refinery 124\'s current part of the fleet,' +
      ' and (#645) the Chacau\'s docked host must be in that player\'s part too.' +
      ' While a Wolf attack holds another part of a split fleet (#651), the repair runs where the Chacau\'s dock is outside that part.',
    actorAfterReceipt: 'The Refinery 124 Engineer, assigned and on console, then the Chacau holder, each refused ' +
      'with the failed-precondition conflict a new repair always gave, before any stale reply; a former holder ' +
      'still reads back a repair they committed.',
  },
  repairCrewEscapeRecord: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Active gameplay only; the target must be a player whose stored escape record no longer parses (#620), ' +
      'or a re-roled player whose record reads but names a ship other than the replacement role\'s ship (#620 N11). ' +
      'Any other record that reads, or none, is refused unchanged, and so is a repair whose escape is unclear ' +
      'because the crew member holds more than one lost ship. The repair returns a holder of a lost ship to its ' +
      'escape choice and clears the record of anyone else; no player path.',
  },
  repairConsolesFromMacaw: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedControlRevision', 'expectedRepairRevision'],
    callSite: 'Active Capybara Captain console (activeConsoleRoleId plus bound assignment and seat, #645) holding ' +
      'Macaw control, fleet group containing the docked ' +
      'host, live Coordination window; expectedCycle and expectedHostShipId also compared.' +
      ' While the fleet is split (#647), the Capybara console works only for a player in Capybara\'s current part of the fleet,' +
      ' and (#645) the Macaw\'s docked host must be in that player\'s part too.' +
      ' While a Wolf attack holds another part of a split fleet (#651), the repair runs where the Macaw\'s dock is outside that part.',
    openQuestion: 'Its pursuit emergency window check comes through requireActionPhase rather than ' +
      'an explicit call, while permissioned dismantling calls requirePursuitEmergencyWindowAbsent.',
    handlerAuthorization: HANDLER_AUTHORIZATION.SETTLED_CONSOLE_CREW,
  },
  repairConsolesFromPhilia: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedControlRevision', 'expectedRepairRevision', 'expectedCycle'],
    callSite: 'Active Dione Engineer console (activeConsoleRoleId plus bound assignment) holding ' +
      'Philia control, fleet group containing the docked host, live Coordination window; ' +
      'expectedCycle and expectedHostShipId also compared.' +
      ' While the fleet is split (#647), the Dione console works only for a player in Dione\'s current part of the fleet,' +
      ' and (#645) the Philia\'s docked host must be in that player\'s part too.' +
      ' While a Wolf attack holds another part of a split fleet (#651), the repair runs where Philia\'s dock is outside that part.',
    handlerAuthorization: HANDLER_AUTHORIZATION.SETTLED_CONSOLE_CREW,
  },
  repairGorgoneionWithDrones: {
    // The Captain is a replacement role with no console, so the handler checks it.
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRepairRevision', 'expectedDockingRevision', 'expectedCycle'],
    callSite: 'Caller must be the current Gorgoneion Captain replacement role (replacementRoleId ' +
      '\'gorgoneion-captain\', no pending replacementStatus, no seat or active console); Gorgoneion ' +
      'must be admitted, docked at the expected host and not in mutiny; live Coordination window ' +
      'only (a hold with time left keeps it open, #679); no GM path.' +
      ' While the fleet is split (#647), the Captain must be in the docked craft\'s current part of the fleet (a fail-closed reading: a craft belongs to its host\'s part).',
    handlerAuthorization: 'Before the receipt, as before: an escaping player is refused with the ' +
      'Captain refusal (permission-denied), then anyone but the current Gorgoneion Captain replacement.',
  },
  repairMaliades: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision', 'expectedControlRevision', 'expectedCycle'],
    callSite: 'Caller must be the core-seated Dione Engineer with activeConsoleRoleId ' +
      '\'dione-engineer\' holding Maliades, in a fleet group containing the expected host where ' +
      'Maliades is docked and fuelled; refused during a pursuit emergency window; live Team Phase ' +
      'only; pending replacementStatus is not checked; no GM path.' +
      ' While the fleet is split (#647), the Dione console works only for a player in Dione\'s current part of the fleet.',
    openQuestion: 'A stale expected revision returns a \'stale\' reply without mutating rather than ' +
      'throwing (recorded as required). The Team Phase check does not refuse a timerPause, unlike ' +
      'other Team Phase actions here. Like repairConsolesFromAlly but unlike the drone repairs, it ' +
      'does not refuse a pending replacement.',
    handlerAuthorization: 'Before the receipt, as before: an escaping player hears the Dione Engineer ' +
      'console refusal (permission-denied).',
  },
  repairWarriorWithDrones: {
    // The Captain is a replacement role with no console, so the handler checks it.
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRepairRevision', 'expectedDockingRevision', 'expectedCycle'],
    callSite: 'Caller must be the current Warrior Captain replacement role (replacementRoleId ' +
      '\'warrior-captain\', no pending replacementStatus, no seat or active console); Warrior must be ' +
      'admitted, docked at the expected host and not in mutiny; live Coordination window only (a ' +
      'hold with time left keeps it open, #679); no GM path.' +
      ' While the fleet is split (#647), the Captain must be in the docked craft\'s current part of the fleet (a fail-closed reading: a craft belongs to its host\'s part).',
    handlerAuthorization: 'Before the receipt, as before: an escaping player is refused with the ' +
      'Captain refusal (permission-denied), then anyone but the current Warrior Captain replacement.',
  },
  replayTurnStartAnnouncement: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Active gameplay phase; a current-cycle announcement must exist.',
  },
  requestScout: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Caller must hold the printed scout entitlement through its bound role or seat ' +
      '(requireScoutEntitlement); craft entitlements also need activeConsoleRoleId equal to the ' +
      'craft owner role; anchor and receiving ships not in mutiny; Scouting action phase; no GM ' +
      'path.' +
      ' While the fleet is split (#647), the scout entitlement works only for a player in its anchor ship\'s current part of the fleet.' +
      ' While a Wolf attack holds another part of a split fleet (#651), the request runs where the entitlement\'s anchor ship, and a craft\'s dock, are outside that part.',
    handlerAuthorization: HANDLER_AUTHORIZATION.REPLACEMENT_SETTLED,
  },
  requestShuttleDeparture: {
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedControlRevision'],
    callSite: 'Current shuttle holder in its fleet group; craft not committed to an away mission; ' +
      'SNN Press shuttle refused when Press is disabled; open airspace or Press access; ' +
      'expectedCycle also compared. In-play refusal: requireShipInPlay refuses a destination out of ' +
      'the fleet\'s play (#598).' +
      ' While a Wolf attack holds another part of a split fleet (#651), the hold spares a departure whose origin dock and destination are both outside that part.',
    handlerAuthorization: HANDLER_AUTHORIZATION.PRESS_SHUTTLE_WHILE_DISABLED,
    actorAfterReceipt: 'The current shuttle holder, refused with the failed-precondition conflict its domain step ' +
      'always gave; a former holder still reads back a command they committed.',
  },
  rerollHostedShipMaintenance: {
    actor: [
      ['active-player', 'player-role', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedMaintenanceRevision', 'expectedGrantRevision'],
    callSite: 'Player must hold an active role aboard the target ship (or a Joint Engineering ' +
      'role covering it), plus requireConsoleAuthority for an optional consoleRoleId; pending ' +
      'replacement refused; GM path also needs the scoped GM ship-console write grant; ' +
      'expectedCycle must equal the current turn; ship must be usable; maintenance step 4 window.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
    handlerAuthorization: 'Before the receipt, in its preflight and its commit, requireMaintenanceRoleAuthority\'s ' +
      'actor-admitted variant (the console holder is maintenanceConsoleHolderUid): a pending replacement, the ' +
      'configured role and replacement rules aboard the ship, the console named by consoleRoleId, a GM\'s scoped ' +
      'ship write grant and a usable ship; then expectedCycle must equal the current turn.',
  },
  rerollVipUnrest: {
    actor: [
      ['active-player', 'player-role', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'The console holder is a role aboard the ship, a Joint Engineering role for it or the ' +
      'Dione VIP Host replacement (maintenanceConsoleHolderUid); the caller must own the unspent VIP ' +
      'card; unrest-check reroll window at step 4; Maintenance action phase. A replay is answered ' +
      'before any die is rolled; a stale revision rolls nothing and the command transaction stores ' +
      'its reply.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
    handlerAuthorization: 'Before the receipt, requireMaintenanceRoleAuthority\'s actor-admitted variant ' +
      'with mutiny allowed: a pending replacement, the configured role and replacement rules aboard ' +
      'the ship, the console named by consoleRoleId, and a GM\'s scoped ship write grant.',
  },
  resolveArrestCaseDisposition: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedCycle', 'expectedSetupRevision', 'expectedRevision'],
    callSite: 'The cycle and setup revision are compared before the case revision.',
  },
  resolveArrestPosse: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Also requires expectedCycle to equal the current turn; target and every present ' +
      'posse member must be active player-role records (members without pending replacement).' +
      ' While the fleet is split (#647), every posse member must be in the arrest target\'s current part of the fleet.',
  },
  resolveMaliadesMedium: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: ['expectedRevision', 'expectedCycle'],
    callSite: 'Admits only the core-seated Dione Engineer with the Dione Engineer console holding ' +
      'Maliades, then always refuses with \'not available for this attack\' and mutates nothing; ' +
      'reads outside a transaction; no GM path.',
    openQuestion: 'Disabled stub: the request must carry expectedRevision and expectedCycle but ' +
      'they are never compared because nothing is written; the message mentions an attack but no ' +
      'Wolf attack state is read.',
  },
  resolveMaliadesShort: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: ['expectedRevision', 'expectedCycle'],
    callSite: 'Admits only the core-seated Dione Engineer with the Dione Engineer console holding ' +
      'Maliades, then always refuses with \'not available for this attack\' and mutates nothing; ' +
      'reads outside a transaction; no GM path.',
    openQuestion: 'Disabled stub: the request must carry expectedRevision and expectedCycle but ' +
      'they are never compared because nothing is written; the message mentions an attack but no ' +
      'Wolf attack state is read.',
  },
  resolvePendingScoutRequest: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'GM resolves an existing committed scout request in active phase; the module ' +
      'applies its own presence-freshness and live-lease check rather than ' +
      'requireFacilitatorInstance.',
  },
  resolvePresidentialElection: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Facilitator-only; the close cycle\'s Team window must have ended.',
    handlerAuthorization: 'Before the receipt: a valid configured election must exist. The live game, ' +
      'pause and the end of its close cycle\'s Team window are checked after the exact replay (#660).',
  },
  resolveShipMutiny: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision', 'expectedEligibilityRevision'],
    callSite: 'Facilitator-only through the declared facilitator path; the revision compared is ' +
      'the recovery mode\'s own (small craft or Voyage 33-0 cycle revision, else the ship\'s ' +
      'vessel revision); expectedEligibilityRevision is ' +
      'required only for replacement-transfer mode and must be absent otherwise; new captain must ' +
      'be an active non-escaping player with no replacement role.',
  },
  resolveWolfAttackAftermath: {
    // An escaping player is refused by the action's own role or shuttle
    // operator check, with its permission-denied wording, as before.
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: { exception: 'Requires the named attackId to be the current resolved Wolf attack ' +
      '(same turn for doctor and warrior-salvage) without applying wolfAttackBlocksNormalMovement, ' +
      'while collecting carried Scrap from an earlier attack is refused when the current attack ' +
      'state blocks normal movement.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Per action: doctor needs the current Doctor replacement role and warrior-salvage ' +
      'the current Warrior Captain replacement role (no seat or active console), collect-scrap ' +
      'needs the Macaw holder (capybara-captain, active console) or Boa Recycler ' +
      '(capybara-recycler) holding that shuttle control, in a fleet group with the target ship; ' +
      'pending replacementStatus is refused on every path; no GM path.' +
      ' Refused while a pursuit emergency window is open, after the actor check and the exact replay (#679 round 13).',
    openQuestion: 'The current-attack path checks only status \'resolved\' and attackId/turn, not ' +
      'airspaceLocked or the parking release condition that wolfAttackBlocksNormalMovement checks.',
    handlerAuthorization: 'Before the receipt, as before: the current Doctor or Warrior Captain ' +
      'replacement role (no seat or console), or the Macaw holder or Boa Recycler holding that ' +
      'shuttle control; each refuses an escaping caller or a pending replacement as permission-denied.',
  },
  resolveWolfConsoleSabotage: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Needs an observing console visit from this cycle within its timing window; the ' +
      'observed player must still be a live non-escaping Wolf in the same cover role; expectedCycle ' +
      'must equal the current cycle.' +
      ' While the fleet is split (#647), the visited ship must still be in the Wolf\'s current part of the fleet.',
    openQuestion: 'expectedCycle is a required cycle guard, not a state revision; classified ' +
      'not-applicable.',
  },
  respondToWolfAmnesty: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Console: must be the offer\'s target uid and currently Captain (Admiral for aegis) ' +
      'of the offered ship; pending replacement refused.' +
      ' While the fleet is split (#647), the captain answers only from the offered ship\'s current part of the fleet.',
    handlerAuthorization: 'Before the receipt: a pending replacement is refused, a current offer ' +
      'must exist, and the caller must be its target uid.',
    openQuestion: 'Escape state is not checked for the responding captain.',
  },
  resumeSession: {
    actor: [[]],
    wolfAttack: { exception: 'Reads Wolf attack state only to reconcile the presence timer; it ' +
      'never refuses because of an attack.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Caller\'s own player record must exist and not be kicked (connected is not ' +
      'required); session not closed or retiring; no other active membership; rate limited.',
  },
  retargetShuttleTransit: {
    // Escape is refused only for a player, so it is the handler's.
    actor: [['active-player']],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: ['expectedControlRevision'],
    callSite: 'Holder of both the transit and the shuttle control, caller\'s fleet group must ' +
      'equal the transit\'s; role is not checked, and escape and pending replacement are refused ' +
      'only when role is player; open airspace; expectedCycle also compared. In-play refusal: ' +
      'requireShipInPlay refuses a new destination out of the fleet\'s play (#598).' +
      ' While a Wolf attack holds another part of a split fleet (#651), the hold spares a retarget whose origin, current destination and new destination are all outside that part.',
    openQuestion: 'retargetShuttleTransit does not require role player, while ' +
      'requestShuttleDeparture, beginShuttleTransit and completeShuttleArrival do.',
    handlerAuthorization: 'Before the receipt, as before: a pending replacement and, for role ' +
      'player, an escape are refused, then the SNN Press shuttle while Press is disabled.',
    actorAfterReceipt: 'The holder of both the shuttle control and its stored transit, refused with the ' +
      'failed-precondition conflict its domain step always gave; a former holder still reads back a command ' +
      'they committed.',
  },
  revealAndroidProof: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Pending replacement refused; caller must be the sole visibleToUids holder of their ' +
      'Android loyalty secret.',
    openQuestion: 'No escape-state check on this player path.',
    handlerAuthorization: 'Before the receipt: no pending replacement and sole possession of a canonical ' +
      'Android loyalty secret, so a retry is refused once either is lost. The live game and pause are ' +
      'checked after the exact replay (#660).',
  },
  revokePermissionedDismantlingConsent: {
    actor: [[]],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Only the uid that granted the consent may revoke it, in active phase; the caller\'s ' +
      'player record is never read.',
    openQuestion: 'No active-player, role or escape check on revoke, unlike consent and decline: ' +
      'a disconnected, kicked or escaping consenter can still revoke.',
    ownReceipt: 'Its retry key is a domain record, not a request id: the consent\'s revoked status, replayed for the uid that granted it. No command receipt, stored ' +
      'fingerprint or stored reply exists to replay; the reply is rebuilt from that record, so moving it ' +
      'onto the module would add a commandReceipts document and change stored shapes (#481).',
  },
  rollbackMaintenance: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Facilitator-only via requireFacilitatorInstance plus requireShipCounterAuthority ' +
      'gmOnly with a scoped GM ship write grant; current-turn undo entry required; Maintenance ' +
      'action phase.',
    handlerAuthorization: HANDLER_AUTHORIZATION.GM_SHIP_WRITE_GRANT,
  },
  rollDice: {
    actor: [['active-player']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Any active session member of any role (no role, console or escape check); requires ' +
      'active gameplay phase and passes the expensive-callable rate limit.',
  },
  rollHummingbirdHarvest: {
    actor: [['active-player', 'player-role', 'not-escaping', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Caller must operate the Quellon Explorer console (pending replacement refused) ' +
      'with fuelled Hummingbird docked to a ship in the caller\'s fleet group; no candidate ' +
      'disposition; Quellon and host not in mutiny; Scouting action phase; no GM path.' +
      ' While the fleet is split (#647), the Quellon console works only for a player in Quellon\'s current part of the fleet.' +
      ' While a Wolf attack holds another part of a split fleet (#651), the roll runs where the Hummingbird\'s host is outside that part.',
    handlerAuthorization: HANDLER_AUTHORIZATION.HUMMINGBIRD_EXPLORER,
  },
  runHighwallMining: {
    // The holder, dock and group are checked before the receipt by the handler,
    // in their original order after a pending replacement and an escape.
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision', 'expectedControlRevision', 'expectedCycle'],
    callSite: 'Caller must be the current Highwall shuttle holder (shuttleControl.highwall ' +
      'holderUid, owner icebreaker-miner) with Highwall docked to a ship in the caller\'s fleet ' +
      'group; host ship not in mutiny; needs lifted airspace in the live Coordination window; no GM ' +
      'path.' +
      ' Refused while a pursuit emergency window is open, after the actor check and the exact replay (#679 round 13).',
    openQuestion: 'No Wolf attack-state read; the lifted-airspace requirement may indirectly ' +
      'block mining during an attack because attack state keeps airspace restricted.',
    handlerAuthorization: 'Before the receipt, as before: a pending replacement, an escape ' +
      '(failed-precondition), then the Highwall configuration, holder (permission-denied), dock, fleet ' +
      'group, fuel and mining state.',
  },
  runMaintenance: {
    actor: [
      ['active-player', 'player-role', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Player paths: a role aboard the ship (requireShipCounterAuthority, plus ' +
      'requireConsoleAuthority for any consoleRoleId), a Joint Engineering role for that ship, or ' +
      'the Dione VIP Host replacement; GM path needs a scoped GM ship write grant; ship not in ' +
      'mutiny; Maintenance action phase. The console holder is maintenanceConsoleHolderUid. A replay ' +
      'is answered before any die is rolled; a stale revision stores its reply with the fixed server inputs.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
    handlerAuthorization: 'Before the receipt, requireMaintenanceRoleAuthority\'s actor-admitted variant: a ' +
      'pending replacement, the configured role and replacement rules aboard the ship, the console named by ' +
      'consoleRoleId, a GM\'s scoped ship write grant and a usable ship.',
  },
  runSmallShipMaintenance: {
    actor: [
      ['active-player', 'player-role', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Player path must hold the small-craft Captain replacement role for that craft ' +
      '(replacementRoleId, activeConsoleRoleId null, no pending replacement); GM path needs no ' +
      'scoped ship grant; craft docked with an active host and not in mutiny; Maintenance action ' +
      'phase.' +
      ' While the fleet is split (#647), the Captain must be in the docked craft\'s current part of the fleet (a fail-closed reading: a craft belongs to its host\'s part); the GM path is exempt.',
    handlerAuthorization: 'Before the receipt, as before: a pending replacement is refused, and the craft must be ' +
      'well formed and docked with an active host, except when a retry\'s receipt binds the host it was ' +
      'committed with.',
  },
  runVoyage33Maintenance: {
    actor: [
      ['active-player', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision', 'expectedDockingRevision', 'expectedCycle'],
    callSite: 'Player path needs an active configured console role aboard Voyage 33-0\'s current ' +
      'host ship (requireShipCounterAuthority, host not in mutiny, pending replacement refused); GM ' +
      'path needs no scoped grant; reconcileOnly mode is a GM-instance-only read; Maintenance ' +
      'action phase.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
    openQuestion: 'Player path does not require role === \'player\' (requireShipCounterAuthority ' +
      'checks only non-GM role aboard the host); escape refusal applies only when role is player.',
    handlerAuthorization: 'Voyage 33-0\'s admission, well-formed state and docked host are checked before the ' +
      'caller, as before. Before the receipt, the host must be a known active ship, then a crew member\'s pending ' +
      'replacement, a usable host, the replacement rules and an active configured role aboard it; a retry is ' +
      'admitted against the host its stored reply names. reconcileOnly admits only a verified facilitator.',
  },
  runVulcanAdditionalLabour: {
    actor: [
      ['active-player', 'player-role', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision', 'targetExpectedRevision'],
    callSite: 'Player path must hold the Vulcan Captain replacement role (activeConsoleRoleId ' +
      'null; pending replacement refused by requirePlayerShipActionAuthority); GM path needs no ' +
      'scoped grant; Vulcan docked with an active host and not in mutiny; Transfer action phase.' +
      ' While the fleet is split (#647), the Captain must be in the docked craft\'s current part of the fleet (a fail-closed reading: a craft belongs to its host\'s part), and so must the target ship; the GM path is exempt.' +
      ' While a Wolf attack holds another part of a split fleet (#651), the labour runs where Vulcan\'s host and the target ship are both outside that part.',
    handlerAuthorization: 'Before the receipt, as before: a pending replacement is refused, and Vulcan must be ' +
      'well-formed and docked with an active fleet host.',
  },
  runWolfAgentDetectorTest: {
    actor: [['active-player', 'player-role', 'console-holder']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision', 'expectedCycle'],
    callSite: 'Caller must have assignedRoleId and activeConsoleRoleId \'shepherd-scientist\', no ' +
      'pending replacementStatus, hold Endeavour and be in the Shepherd fleet group; target must be ' +
      'another active player with a loyalty secret; live unpaused Team Phase only; no GM path.' +
      ' While the fleet is split (#647), the tested player must be in the Scientist\'s current part of the fleet.' +
      ' Refused while a pursuit emergency window is open, after the actor check and the exact replay (#679 round 13).',
    openQuestion: 'No escape-state check, unlike advanceEndeavourResearchTrack, ' +
      'buildEndeavourScienceDevice and activateEndeavourEcmDevice, which refuse an escaping Scientist.',
    handlerAuthorization: 'Before the receipt, as before: no pending replacement, the Shepherd Scientist assignment ' +
      'and selected console, the Shepherd fleet state (failed-precondition) and fleet group, then the current ' +
      'cycle of active play (failed-precondition), so a retry in another cycle is refused too.',
  },
  scavengeDestroyedShipStores: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'GM-only: no player path; source-ship vessel revision mismatch returns a stale ' +
      'receipt without mutation; requires active gameplay phase and the destroyed ship not already ' +
      'scavenged. In-play refusal: a source lost in the Deep Nebula is refused (its stores were lost ' +
      'with it; any other source closure fails closed, #595), and requireShipInPlay refuses every ' +
      'recipient out of the fleet\'s play (#594).',
  },
  scheduleAirspaceClosureParking: {
    actor: [],
    trigger: 'document-write',
    wolfAttack: { exception: 'Plans no deadline task while an attack blocks normal movement.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Runs on each session write whose closure schedule changed; enqueues the deadline or ' +
      'pause-watch task and never mutates a session.',
  },
  selectCandidateEdition: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision', 'expectedGroupId'],
    callSite: 'Only the verified GM instance, while the session is active; the N/O rules edition locks once ' +
      'any fleet group starts a Ring or Nebula action.',
  },
  sendFleetGroupMessage: {
    actor: [['active-player']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Caller must be a member of the expected current fleet group; role and escape state ' +
      'are not checked.',
  },
  sendScoutTaxiCourier: {
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: { exception: 'A new delivery waits until the attack releases the ' +
      'fleet, unless the attack holds another part of a split fleet and the shuttle\'s dock and the ' +
      'target ship are both outside it (#651); reconcileOnly delivers nothing and is never held.' },
    revision: 'required',
    revisionFields: ['expectedControlRevision', 'expectedNavigationRevision'],
    callSite: 'Console is Starlight or Hummingbird shuttle control (holderUid and ownerUid are ' +
      'the caller, printed owner role, no replacement role); pending replacement refused; ' +
      'expectedCycle must match; Coordination with airspace lifted, or the spared part\'s open airspace; ' +
      'mission craft not committed; ' +
      'reconcileOnly path skips phase and attack checks but delivers nothing. An exact replay checks only its ' +
      'saved visit and scan (this request, actor and origin part), not the live window, pause, attack or ' +
      'endpoints (#660).' +
      ' While a Wolf attack holds another part of a split fleet (#651), a delivery runs where the shuttle\'s dock and the target ship are both outside that part.',
    handlerAuthorization: 'Before the receipt: a pending replacement, the scout rosters and fleet ' +
      'groups, and the locked navigation authority are refused.',
    actorAfterReceipt: 'The shuttle\'s printed owner who owns and holds its control, for a delivery, refused ' +
      'with the failed-precondition its courier plan always gave, for a new delivery only. An exact replay ' +
      'and a reconcile of a committed courier check only the saved visit and scan against this request, actor ' +
      'and origin part, and never re-run the plan (#660).',
  },
  sendScoutTaxiTransfer: {
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: 'holds',
    revision: 'required',
    revisionFields: [
      'expectedControlRevision',
      'expectedNavigationRevision',
      'expectedFleetPartitionRevision',
    ],
    callSite: 'Console is Starlight or Hummingbird shuttle control (holderUid is the caller, ' +
      'printed owner role); pending replacement refused; caller must be in expectedGroupId; ' +
      'expectedCycle must match; Coordination with airspace lifted, or the spared part\'s open airspace.' +
      ' While a Wolf attack holds another part of a split fleet (#651), the hold spares a taxi whose dock and target ship are both outside that part.',
    handlerAuthorization: 'Before the receipt: a pending replacement and an unlocked or missing ' +
      'navigation authority are refused.',
    actorAfterReceipt: 'The shuttle\'s printed owner who owns and holds its control, refused with the ' +
      'failed-precondition its taxi plan always gave; a former holder still reads back a taxi they committed.',
  },
  setActiveRoleConfiguration: {
    actor: [[]],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Disabled legacy setup mutation: after the sign-in check it always throws ' +
      'failed-precondition and changes nothing.',
  },
  setActiveRoleEnabled: {
    actor: [[]],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Disabled legacy setup mutation: after the sign-in check it always throws ' +
      'failed-precondition and changes nothing.',
  },
  setCandidatePlanCheckpoint: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Cycle 6 only; the navigation revision is incremented without an expected value.',
  },
  setCapybaraEnabled: {
    actor: [[]],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Always refuses after the auth check (rejectLegacySetupMutation); no state can ' +
      'change.',
  },
  setDebriefMode: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Refused only when the session is closed (allowed in terminal success/failure ' +
      'phases); idempotent when already in the requested state.',
  },
  setDioneEnabled: {
    actor: [[]],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Always refuses after the auth check (rejectLegacySetupMutation); no state can ' +
      'change.',
  },
  setDiseaseQuarantine: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedCrisisRevision', 'expectedQuarantineRevision'],
    callSite: 'Requires a delivered current Disease Outbreak crisis. No in-play refusal: a ship that ' +
      'reached New Eden stays under a quarantine delivered before it arrived, and the facilitator ' +
      'may still release it so the outbreak can close (#595).',
  },
  setEmergencyTimerPaused: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: { exception: 'Without requestId it is refused while an attack blocks movement; ' +
      'with requestId it is an attack-clock intervention that requires a declared, blocking attack ' +
      'and a reason plus danger confirmation.' },
    revision: 'required',
    revisionFields: ['expectedTurn', 'expectedAttackRevision'],
    callSite: 'Only the scoped request fields are accepted; expectedAttackRevision, reason and ' +
      'dangerConfirmed are required on the attack-intervention path; refused during Cycle 0 and ' +
      'before the cycle briefing clears.',
  },
  setFacilitatorCensusNote: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Target must be in the current loyalty census.',
  },
  setFacilitatorResponsibility: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedSetupRevision'],
    callSite: 'Casting window only; the target instance must be a live GM instance; a mismatch ' +
      'records a stale reply.',
  },
  setFighterWingCount: {
    // An escaping player hears the escape refusal before the facilitator one.
    actor: [['active-player', 'player-not-escaping', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'GM-only correction on aegis, which must be active in the session; revision is the ' +
      'per-wing count revision; no scoped GM ship write grant; a new correction must fit the ' +
      'Construction Bay capacity.',
  },
  setFleetRedAlert: {
    actor: [
      ['active-player', 'player-role', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Player must operate the AEGIS Admiral console via requireConsoleAuthority (another ' +
      'AEGIS role may operate it when the crew is not fully connected); GM path needs a scoped ' +
      'AEGIS write grant; raising has a 10-minute cooldown; requestId is optional.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
    handlerAuthorization: 'Before the receipt: a player must operate the Admiral console under ' +
      'requireConsoleAuthority (pending replacement, mutinous AEGIS, replacement and crew rules); a GM ' +
      'needs the scoped AEGIS write grant.',
  },
  setGmControlsLocked: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Active gameplay phase.',
  },
  setGmShipConsoleWriteGrant: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Instance claimedAt must equal the supplied claimedAt lease token; target ship must ' +
      'be active when enabling.',
    openQuestion: 'claimedAt is a lease token, not a state revision; recorded as not-applicable.',
  },
  setPressEnabled: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Inline live-instance check (role gm plus isLiveSetupGm); active gameplay phase, ' +
      'checked after the exact replay (#660); a ' +
      'stale revision that already matches the requested value is accepted as a no-op instead of ' +
      'refused.',
  },
  setReplacementEligibility: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision', 'expectedSetupRevision'],
    callSite: 'Target must be a player-role record; a revision mismatch returns a stored "stale" ' +
      'result instead of throwing.',
  },
  setShipConsoleLock: {
    actor: [
      ['active-player', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Not GM-only: any active configured console role aboard the named ship may lock or ' +
      'unlock it (requireUsableShip applies); GM path needs the scoped GM ship console write grant; ' +
      'pending replacement refused; active gameplay phase.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
    openQuestion: 'Role is not checked on the non-GM path, so the escape/replacement refusal only ' +
      'applies while role is player.',
    handlerAuthorization: 'Before the receipt: a non-facilitator needs a configured active role aboard ' +
      'the named ship that its replacement still allows, with no pending replacement and the ship not ' +
      'in mutiny; a GM needs the scoped GM ship console write grant for that ship.',
  },
  setShipPreference: {
    actor: [['active-player']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Casting window only; any active member role (including GM or observer) passes; the ' +
      'selected vessel must be in the locked setup.',
  },
  setSmallShipDocking: {
    // An escaping player hears the escape refusal before the facilitator one.
    actor: [['active-player', 'player-not-escaping', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'GM-only on an active host ship (for an undock, the host its receipt was bound to); ' +
      'instanceId required; no scoped GM ship write grant; craft not mission-committed or in ' +
      'mutiny; lifted airspace when a phase clock exists.' +
      ' While the fleet is split (#647), an attached craft re-docks only with a host in its current host\'s part of the fleet.',
    openQuestion: 'No Wolf attack-state read; the lifted-airspace requirement may indirectly ' +
      'block docking during an attack.',
  },
  setUnionCraftStartingHost: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedSetupRevision'],
    callSite: 'Facilitator-only via requireFacilitatorInstance during the casting window after ' +
      'setup confirmation (turn zero).',
  },
  setWolfAttackWindow: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: { exception: 'Reads attack state to refuse reopening the first window once an ' +
      'attack exists and to require the previous attack to be finalized before selecting another ' +
      'window.' },
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Inline live-instance check; session phase must be active; a commander-site window ' +
      'requires the assigned Commander\'s committed current-cycle dial; small ships must be docked ' +
      'before marking due.',
  },
  shareKnownSystemDetails: {
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedNavigationRevision'],
    callSite: 'Pending replacement refused; caller\'s ship must be in the expected current fleet ' +
      'group and the coordinate known to it.',
    handlerAuthorization: 'Before the receipt: a pending replacement is refused, and the sender must ' +
      'still be in the expected fleet group with its ship in that group. The live game and pause are ' +
      'checked after the exact replay (#660).',
  },
  stageWolfAttackPreparation: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: { exception: 'Reads attack state only to refuse manually staging a P Station ' +
      'repeat after a resolved P attack this cycle; it does not refuse during a declared attack.' },
    revision: 'required',
    revisionFields: ['expectedRevision', 'turn'],
    callSite: 'Inline live-instance check; session phase must be active; turn must equal the ' +
      'current cycle; window threat source and Commander dial must be live.',
  },
  startGame: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedSetupRevision'],
    callSite: 'Live GM instance checked in a preflight and again in the transaction; a mismatch ' +
      'returns a stale reply.',
  },
  startSinglePlayerDemo: {
    actor: [['active-player']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Any role; only from Cycle 0 and only when the caller is the sole player record ' +
      'with connected true; refused when the session is closed.',
  },
  startWolfConsoleVisit: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'The target player must be a live, active, unreplaced, non-escaping Wolf agent or ' +
      'cultist in its assigned cover role (and the active Press holder if the cover is Press) with ' +
      'no Wolf action yet this cycle; expectedCycle must equal the current cycle.' +
      ' While the fleet is split (#647), the sabotaged ship must be in the Wolf\'s current part of the fleet.',
    openQuestion: 'expectedCycle is a required cycle guard (used as the fingerprint ' +
      'expectedRevision), not a state revision, so revision is recorded as not-applicable.',
  },
  submitCivilUnrestGrievance: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedCrisisRevision', 'expectedGrievanceRevision'],
    callSite: 'Team Phase only; pending replacement refused (no role resolves); the caller\'s ' +
      'current role must belong to an affected active ship team.',
    openQuestion: 'No escape-state check on this player path.',
    handlerAuthorization: 'Before the receipt: the caller\'s current role on an affected active ship ' +
      'team and that ship\'s part of a split fleet, then the Civil Unrest crisis, so a retry is refused ' +
      'once any of them has changed; the crisis revision is a declared field the module compares before ' +
      'the receipt too. The live game, pause and Team Phase are checked after the exact replay (#660).',
  },
  submitWolfHomingBeacon: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'A destroyed-ship escape is refused by the Wolf authority (permission-denied, for a ' +
      'new action, not a replay). Same Wolf authority as other Wolf actions (secret Wolf loyalty, assigned cover ' +
      'role, no replacement, Press cover must hold the Press station); one Wolf action per cycle; ' +
      'expectedCycle must equal the current cycle; schedules next-cycle pressure and never declares ' +
      'an attack.',
    openQuestion: 'expectedCycle is a required cycle guard, not a state revision; classified ' +
      'not-applicable.',
    actorAfterReceipt: 'The live active Wolf in its assigned cover role, a Press cover holding the enabled ' +
      'Press station, refused with the permission-denied its step always gave; an earlier action still replays.',
  },
  submitWolfIntelligence: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'A destroyed-ship escape is refused by the Wolf authority (permission-denied, for a ' +
      'new action, not a replay). Same Wolf authority as other Wolf actions (secret Wolf loyalty, assigned cover ' +
      'role, no replacement, Press cover must hold the Press station); one Wolf action per cycle; ' +
      'expectedCycle must equal the current cycle.',
    openQuestion: 'expectedCycle is a required cycle guard, not a state revision; classified ' +
      'not-applicable.',
    actorAfterReceipt: 'The live active Wolf in its assigned, active cover role, a Press cover holding the ' +
      'enabled Press station, refused with the permission-denied its step always gave; an earlier action still ' +
      'replays.',
  },
  submitWolfSupplySabotage: {
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'A destroyed-ship escape is refused by the Wolf authority (permission-denied, for a ' +
      'new action, not a replay). Caller must hold a private Wolf agent or cult loyalty card and an assigned cover ' +
      'role on the wolf assignment, with no replacement role or pending replacement; an open ' +
      'console must match the cover role; a Press cover must be the active Press holder; one Wolf ' +
      'action per cycle; expectedCycle must equal the current cycle.',
    openQuestion: 'expectedCycle is a required cycle guard, not a state revision; classified ' +
      'not-applicable. The cover-role console check passes when no console is open, so ' +
      'console-holder is not listed.',
    actorAfterReceipt: 'The live active Wolf in its assigned cover role, a Press cover holding the enabled ' +
      'Press station, refused with the permission-denied its step always gave; an earlier action still replays.',
  },
  transferBaseCapybaraCargo: {
    // The Captain is a replacement role with no console, so the handler checks it.
    actor: [['active-player', 'player-role']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision', 'expectedDockingRevision', 'expectedCycle'],
    callSite: 'Caller must be the sole current base Capybara Captain replacement role holder ' +
      '(replacementRoleId \'capybara-small-captain\', no pending replacementStatus, no seat or active ' +
      'console); base-capybara vessel mode, small ship admitted, docked at the expected host and ' +
      'not in mutiny; live Coordination window only (a hold with time left keeps it open, #679); ' +
      'no GM path.' +
      ' While the fleet is split (#647), the Captain must be in the docked craft\'s current part of the fleet (a fail-closed reading: a craft belongs to its host\'s part).',
    handlerAuthorization: 'Before the receipt, as before: an escaping player, or anyone but the sole ' +
      'current base Capybara Captain replacement, hears the Captain refusal (permission-denied).',
  },
  transferShuttleCargoCommand: {
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedControlRevision'],
    callSite: 'Current shuttle control holder in a fleet group containing the docked host; ' +
      'Coordination phase; pending replacement refused.' +
      ' While the fleet is split (#645), the shuttle\'s docked host must be in the holder\'s current part of the fleet.' +
      ' While a Wolf attack holds another part of a split fleet (#651), cargo moves where the shuttle\'s dock is outside that part.',
    actorAfterReceipt: 'The current shuttle holder, refused with the failed-precondition conflict a new transfer ' +
      'always gave, then on a split fleet the shuttle\'s docked host in the holder\'s part (#645, permission-denied), ' +
      'before any stale reply; a former holder still reads back a transfer they committed.',
  },
  transferShuttleControlCommand: {
    // The printed owner, not the current control holder, may act; an unavailable or
    // ambiguous owner is a failed precondition, so the handler checks the owner
    // (handlerAuthorization) instead of a console-holder requirement.
    actor: [
      ['active-player', 'player-role', 'not-escaping'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Player path is the shuttle\'s printed owner (owner role holder), not necessarily ' +
      'the current holder, and must not send instanceId; the target must be an active player in the ' +
      'owner\'s fleet group; Coordination phase, except that a verified facilitator may transfer in ' +
      'Team phase while the Wolf attack\'s boarding is held over a destroyed ship\'s craft custody, ' +
      'its remedy, only a craft docked at a ship the held draw destroys; the held attack is then ' +
      're-checked at once. In-play refusal: after the ' +
      'quarantine limit (#595), requireShipInPlay refuses a handoff or reclaim that would dock the shuttle at a ship out of the ' +
      'fleet\'s play; a shuttle already docked there may still be handed to a ship in play (#598).' +
      ' While the fleet is split (#647), a reclaim or hand-off needs the craft\'s current dock, its new dock and the new holder in the owner\'s current part of the fleet.' +
      ' While a Wolf attack holds another part of a split fleet (#651), a transfer runs where the shuttle\'s dock is outside that part, and a reclaim where its previous and new hosts both are.' +
      ' A hold\'s remedy changes custody only, so its recipient needs no ship the craft could dock at (#624).',
    openQuestion: 'The printed owner role, not the current control holder, is the player who may ' +
      'transfer control.',
    handlerAuthorization: 'Before the receipt, as before: a pending replacement, a player presenting a GM ' +
      'instance (permission-denied), an unavailable or ambiguous printed owner (failed-precondition), then a ' +
      'player who is not that printed owner (permission-denied). A verified facilitator\'s reclaim of a craft ' +
      'whose printed owner role nobody holds is admitted and leaves the craft with no custody, as it starts (#624).',
  },
  transferVipCard: {
    actor: [['active-player', 'player-role'], ['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'Player path checks only that the caller currently owns the unspent card (no ' +
      'console, ship or replacement check); GM path needs a scoped Dione write grant; target must ' +
      'be an active player; Transfer action phase.' +
      ' While the fleet is split (#647), the recipient must be in the giver\'s current part of the fleet.' +
      ' While a Wolf attack holds another part of a split fleet (#651), a card changes hands where every ship in the players\' part is outside the attacked part; the facilitator\'s path reads the target\'s part.',
    handlerAuthorization: 'Before the receipt, for a facilitator only: Dione is active in the ' +
      'session and the presented GM instance holds a scoped Dione write grant.',
    openQuestion: 'The player path does not refuse escaping players or a pending replacement, ' +
      'while drawVipCard and rerollVipUnrest (requireMaintenanceRoleAuthority) refuse both; the GM path ' +
      'likely cannot succeed because the card owner must be the caller.',
  },
  transitionCrisis: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision'],
    callSite: 'In-play refusal: a Disease Outbreak naming a ship out of the fleet\'s play is refused ' +
      'when it is drafted or delivered (requireShipInPlay, #594).',
  },
  triggerDradisContact: {
    actor: [['active-player', 'verified-facilitator']],
    wolfAttack: 'allowed',
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Requires active nonterminal gameplay phase with no pursuit emergency window.',
  },
  unlockPressAirspace: {
    actor: [
      ['active-player', 'not-escaping', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: { exception: 'Reads attack state only to keep airspace restricted and never lifts ' +
      'it while an attack blocks movement, but it still grants the Press access exception during ' +
      'the attack.' },
    revision: 'not-applicable',
    revisionFields: [],
    callSite: 'Player path: the Admiral console, or another AEGIS role when the full AEGIS crew ' +
      'is not connected, with replacement authority allowing it and no pending replacement (role ' +
      'player is not required); GM path: live instance plus a ship console write grant for AEGIS; ' +
      'AEGIS not in mutiny; Press must be enabled.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
  },
  updatePoliticalCapital: {
    actor: [
      ['active-player', 'player-role'],
      ['active-player', 'player-role', 'console-holder'],
      ['active-player', 'verified-facilitator'],
    ],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedRevision', 'crisisRevision'],
    callSite: 'Same President office authority as recordPresidentActionCommand; the named ' +
      'resolved crisis outcome must match crisisRevision exactly; turn one or later.' +
      ' While the fleet is split (#647), a player\'s console ship must be in the player\'s current part of the fleet; facilitators are exempt.',
  },
  upgradeEndeavourFieldTargets: {
    actor: [['active-player', 'player-role', 'not-escaping']],
    wolfAttack: 'allowed',
    revision: 'required',
    revisionFields: ['expectedControlRevision', 'expectedUpgradeRevision', 'expectedCycle'],
    callSite: 'Shepherd Scientist bound assignment with no replacement role, holding Endeavour ' +
      'control, Endeavour docked in the holder\'s fleet group and targets on ships in that group, ' +
      'live Coordination window.' +
      ' While the fleet is split (#647), the Shepherd console works only for a player in Shepherd\'s current part of the fleet,' +
      ' and (#645) the Endeavour\'s docked host and every target ship must be in that player\'s part too.' +
      ' While a Wolf attack holds another part of a split fleet (#651), the upgrade runs where the Endeavour\'s dock and every target ship are outside that part.',
    handlerAuthorization: HANDLER_AUTHORIZATION.REPLACEMENT_SETTLED,
    actorAfterReceipt: 'The bound Shepherd Scientist with no replacement role, refused with the failed-precondition ' +
      'conflict, then the Endeavour holder, refused with permission-denied, as a new upgrade always did, before any ' +
      'stale reply; a former holder still reads back an upgrade they committed.',
  },
} as const satisfies Readonly<Record<string, ActionAdmissionDeclaration>>;

export type DeclaredActionName = keyof typeof ACTION_ADMISSION;
