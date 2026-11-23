import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { classifyChangedFiles, classifyDeploymentRange, deploymentSelector } from './deployment-targets.mjs';

const DEPLOYMENT_BASELINE = '3d2aa54140ced8b80add86b460516568ed7c58c7';
const TRACKER_CANDIDATE = '3e8709755e9d03680c8823b0e273f71ec85462ab';
const PUBLISHED_MAIN = 'aa2c89f5d369d42b94a91ecadaa4244d0d1c2d08';
const TRACKER_SNAPSHOT = 'docs/tracker/github-snapshot.json';

function packageAt(revision) {
  return JSON.parse(execFileSync('git', ['show', `${revision}:package.json`], { encoding: 'utf8' }));
}

test('tracker snapshot and reviewed command aliases do not select application deployment', () => {
  const snapshot = classifyChangedFiles([TRACKER_SNAPSHOT]);
  assert.deepEqual(snapshot.targets, []);
  assert.deepEqual(snapshot.unknownFiles, []);
  assert.deepEqual(snapshot.ignoredFiles, [TRACKER_SNAPSHOT]);

  const packageResult = classifyChangedFiles(['package.json'], {
    packageJsonChange: {
      beforePackage: packageAt(DEPLOYMENT_BASELINE),
      afterPackage: packageAt(TRACKER_CANDIDATE),
    },
  });
  assert.deepEqual(packageResult.targets, []);
  assert.deepEqual(packageResult.unknownFiles, []);
  assert.deepEqual(packageResult.ignoredFiles, ['package.json']);
  assert.equal(packageResult.riskGates.lint, true);
  assert.equal(packageResult.riskGates.unit, true);
  assert.equal(packageResult.riskGates.webBuild, true);
});

test('the real deployment range keeps tracker tooling out of app targets and retains its gates', () => {
  const result = classifyDeploymentRange({
    before: DEPLOYMENT_BASELINE,
    verificationBefore: PUBLISHED_MAIN,
    after: TRACKER_CANDIDATE,
    currentMainTip: TRACKER_CANDIDATE,
  });
  assert.deepEqual(result.targets, []);
  assert.deepEqual(result.unknownFiles, []);
  assert.ok(result.ignoredFiles.includes(TRACKER_SNAPSHOT));
  assert.ok(result.ignoredFiles.includes('package.json'));
  assert.equal(result.riskGates.lint, true);
  assert.equal(result.riskGates.unit, true);
});

test('package deploy suppression requires the exact aliases and fails closed for other changes', () => {
  const beforePackage = packageAt(DEPLOYMENT_BASELINE);
  const afterPackage = packageAt(TRACKER_CANDIDATE);

  const exactAliasResult = classifyChangedFiles(['package.json'], {
    packageJsonChange: { beforePackage, afterPackage },
  });
  assert.deepEqual(exactAliasResult.targets, []);
  assert.deepEqual(exactAliasResult.ignoredFiles, ['package.json']);

  const changedDependency = structuredClone(afterPackage);
  changedDependency.dependencies.firebase = '^12.99.0';
  const dependencyResult = classifyChangedFiles(['package.json'], {
    packageJsonChange: { beforePackage, afterPackage: changedDependency },
  });
  assert.deepEqual(dependencyResult.targets, ['hosting']);
  assert.deepEqual(dependencyResult.ignoredFiles, []);

  const changedCommand = structuredClone(afterPackage);
  changedCommand.scripts['prompt-tracker'] = 'node scripts/other.mjs';
  const commandResult = classifyChangedFiles(['package.json'], {
    packageJsonChange: { beforePackage, afterPackage: changedCommand },
  });
  assert.deepEqual(commandResult.targets, ['hosting']);

  const missingComparison = classifyChangedFiles(['package.json']);
  assert.deepEqual(missingComparison.targets, ['hosting']);
});

test('tracker snapshot exception is exact and unknown paths remain fail closed', () => {
  const adjacent = classifyChangedFiles(['docs/tracker/another-export.json']);
  assert.deepEqual(adjacent.targets, ['hosting', 'firestore', 'functions']);
  assert.deepEqual(adjacent.unknownFiles, ['docs/tracker/another-export.json']);
});

test('classifies the isolated PC01 review entry as Hosting', () => {
  const result = classifyChangedFiles(['pc01-review.html']);
  assert.deepEqual(result.targets, ['hosting']);
  assert.deepEqual(result.unknownFiles, []);
});

test('classifies the isolated PC02 review entry as Hosting', () => {
  const result = classifyChangedFiles(['pc02-review.html']);
  assert.deepEqual(result.targets, ['hosting']);
  assert.deepEqual(result.unknownFiles, []);
});

test('classifies the isolated PC03 review entry as Hosting', () => {
  const result = classifyChangedFiles(['pc03-review.html']);
  assert.deepEqual(result.targets, ['hosting']);
  assert.deepEqual(result.unknownFiles, []);
});

test('classifies the isolated PC04 review entry as Hosting', () => {
  const result = classifyChangedFiles(['pc04-review.html']);
  assert.deepEqual(result.targets, ['hosting']);
  assert.deepEqual(result.unknownFiles, []);
});

test('classifies the isolated PC06 review entry as Hosting', () => {
  const result = classifyChangedFiles(['pc06-review.html']);
  assert.deepEqual(result.targets, ['hosting']);
  assert.deepEqual(result.unknownFiles, []);
});

// Moved from the retired per-checkpoint selector files.
test('classifies the PC07, PC08, PC09 and PC10.1 review entries as Hosting', () => {
  for (const file of ['pc07-review.html', 'pc08-review.html', 'pc09-review.html', 'pc10-1-review.html']) {
    const result = classifyChangedFiles([file]);
    assert.deepEqual(result.targets, ['hosting'], file);
    assert.deepEqual(result.unknownFiles, [], file);
  }
});

test('ignores only the three generated PC07 roadmap data artifacts', () => {
  const files = ['docs/PC07_ROADMAP_GANTT.csv', 'docs/PC07_ROADMAP_GANTT.html', 'docs/PC07_ROADMAP_GANTT.json'];
  const result = classifyChangedFiles(files);
  assert.deepEqual(result.targets, []);
  assert.deepEqual(result.unknownFiles, []);
  assert.deepEqual(result.ignoredFiles, files);
  assert.equal(result.riskGates.documentationOnly, true);
  assert.equal(result.riskGates.roadmapChanged, true);
  for (const gate of ['unit', 'functions', 'firestore', 'webBuild', 'ticker', 'font', 'typography', 'render', 'bundle']) {
    assert.equal(result.riskGates[gate], false, `${gate} must not be selected for generated planning exports`);
  }
  const adjacent = classifyChangedFiles(['docs/PC07_ROADMAP_GANTT.js']);
  assert.deepEqual(adjacent.targets, ['hosting', 'firestore', 'functions']);
  assert.deepEqual(adjacent.unknownFiles, ['docs/PC07_ROADMAP_GANTT.js']);
});

test('PC01 selects its new callables and existing ship-map writers for deployment', () => {
  const before = '9fc824f5';
  const after = '33fb746d';
  const files = execFileSync('git', ['diff', '--name-only', `${before}..${after}`], {
    encoding: 'utf8',
  }).trim().split('\n');
  const selected = deploymentSelector({ before, after, files, targets: ['hosting', 'firestore', 'functions'] });
  for (const name of [
    'requestScout', 'resolvePendingScoutRequest', 'readPrivateScoutResult',
    'listPendingScoutRequests', 'listMyScoutReports', 'readMyScoutDiscoveryNote',
    'activateEndeavourEcmDevice', 'readEndeavourEcmDeviceWorkspace',
    'advanceTurn', 'jumpShip', 'moveShipToLocation', 'runMaintenance', 'joinSession', 'resumeSession',
  ]) {
    assert.ok(selected.includes(`functions:${name}`), `${name} must receive the PC01 ship-map contract`);
  }
});

test('ignores stored rendered evidence without treating it as a deployable file', () => {
  const files = [
    'evidence/prompt-428-gm-control/README.md',
    'evidence/prompt-428-gm-control/phone-320-full.png',
  ];
  const result = classifyChangedFiles(files);
  assert.deepEqual(result.targets, []);
  assert.deepEqual(result.unknownFiles, []);
  assert.deepEqual(result.ignoredFiles, files);

  const unexpectedArtifact = classifyChangedFiles([
    'evidence/prompt-428-gm-control/unexpected.ts',
  ]);
  assert.deepEqual(unexpectedArtifact.unknownFiles, [
    'evidence/prompt-428-gm-control/unexpected.ts',
  ]);
  assert.deepEqual(unexpectedArtifact.targets, ['hosting', 'firestore', 'functions']);
});

function selectedFunctions(selected) {
  return selected.split(',').filter((target) => target.startsWith('functions:')).sort();
}

function functionTargets(names) {
  return names.map((name) => `functions:${name}`).sort();
}

// PC10.4 integration tip: every game callable imports the telemetry onCall.
const SECURITY_DENIAL_WIRED_REVISION = '35c5366f0cdf74ef36ab74918cb3d7eefd5969fe';
test('a security-denial telemetry change redeploys every wrapped callable and nothing else', () => {
  const file = 'functions/src/securityDenialTelemetry.ts';
  const atWired = path => execFileSync('git', ['show', `${SECURITY_DENIAL_WIRED_REVISION}:${path}`], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024,
  });
  const selected = selectedFunctions(deploymentSelector({
    before: 'base', after: 'candidate', files: [file], targets: ['hosting', 'functions'],
    isAncestor: () => false,
    sourceAtRevision: (revision, path) => path === file && revision === 'candidate'
      ? `${atWired(path)}\n// later telemetry change\n` : atWired(path),
    filesAtRevision: () => execFileSync('git', ['ls-tree', '-r', '--name-only', SECURITY_DENIAL_WIRED_REVISION, '--', 'functions/src'], {
      encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    }).split('\n').filter(Boolean),
  }));
  // 207 index onCall exports, 19 module onCall exports and 2 factory-built
  // callables (TypeScript symbol trace of the wired revision).
  assert.equal(selected.length, 228);
  for (const name of ['rollDice', 'joinSession', 'addShipDamage', 'repairConsolesFromAlly',
    'listGmScoutResolutionLog', 'resolvePendingScoutRequest', 'completeShuttleArrival',
    'repairMaliades', 'runWolfAgentDetectorTest', 'buildEndeavourScienceDevice']) {
    assert.ok(selected.includes(`functions:${name}`), `${name} runs through the telemetry wrapper`);
  }
  for (const name of ['castingCompanionCommand', 'expireStalePlayers', 'deleteInactiveSessions',
    'automaticallyResolveScoutRequest', 'parkShuttlesAtAirspaceClosure', 'scheduleAirspaceClosureParking',
    'advanceWolfAttackLifecycle']) {
    assert.ok(!selected.includes(`functions:${name}`), `${name} does not use the telemetry wrapper`);
  }
});

// PC10.4 fix branch: casting and the game wrapper share callableDenialReporting.ts.
const SHARED_DENIAL_REPORTING_REVISION = '086c545ac';
test('a shared denial-reporting change redeploys every wrapped callable and the casting command', () => {
  const file = 'functions/src/callableDenialReporting.ts';
  const atRevision = path => execFileSync('git', ['show', `${SHARED_DENIAL_REPORTING_REVISION}:${path}`], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024,
  });
  const selected = selectedFunctions(deploymentSelector({
    before: 'base', after: 'candidate', files: [file], targets: ['hosting', 'functions'],
    isAncestor: () => false,
    sourceAtRevision: (revision, path) => path === file && revision === 'base'
      ? `${atRevision(path)}\n// earlier shared reporting\n` : atRevision(path),
    filesAtRevision: () => execFileSync('git', ['ls-tree', '-r', '--name-only', SHARED_DENIAL_REPORTING_REVISION, '--', 'functions/src'], {
      encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    }).split('\n').filter(Boolean),
  }));
  assert.equal(selected.length, 229);
  for (const name of ['castingCompanionCommand', 'rollDice', 'repairConsolesFromAlly', 'completeShuttleArrival']) {
    assert.ok(selected.includes(`functions:${name}`), `${name} reports denials through the shared helper`);
  }
  assert.ok(!selected.includes('functions:expireStalePlayers'));
});

// PC10.4 fix tip: every wrapped callable is built with the telemetry onCall,
// which shares callableDenialReporting.ts with the casting transport.
const PC10_4_FIX_TIP = '36d62736f7ea7fa32d8c8dad5ba3c32ffc4f5545';
const atFixTip = path => execFileSync('git', ['show', `${PC10_4_FIX_TIP}:${path}`], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024,
});
const fixTipFiles = () => execFileSync('git', ['ls-tree', '-r', '--name-only', PC10_4_FIX_TIP, '--', 'functions/src'], {
  encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
}).split('\n').filter(Boolean);
const TELEMETRY_FILE = 'functions/src/securityDenialTelemetry.ts';
function selectChangedHelperAtFixTip(file, overrides = {}, extraFiles = []) {
  return deploymentSelector({
    before: 'base', after: 'candidate', files: [file], targets: ['hosting', 'functions'],
    isAncestor: () => false,
    sourceAtRevision: (revision, path) => {
      if (revision === 'base') return path === file ? `${atFixTip(path)}\n// earlier helper\n` : atFixTip(path);
      return Object.hasOwn(overrides, path) ? overrides[path] : atFixTip(path);
    },
    filesAtRevision: revision => revision === 'candidate' ? [...fixTipFiles(), ...extraFiles] : fixTipFiles(),
  });
}

test('the telemetry resolver lists every wrapped callable at the fix tip', () => {
  const selected = selectedFunctions(selectChangedHelperAtFixTip(TELEMETRY_FILE));
  assert.equal(selected.length, 228);
  assert.ok(selected.includes('functions:runWolfAgentDetectorTest'));
});

const PC05_REVIEWED_CANDIDATE = 'c27842ff6d9e240209bbfc5798f7dbeff519110a';
test('PC05 setup and maintenance candidate selects runtime consumers before release', () => {
  const before = '7782840d';
  const after = PC05_REVIEWED_CANDIDATE;
  const files = execFileSync('git', ['diff', '--name-only', `${before}..${after}`], {
    encoding: 'utf8',
  }).trim().split('\n');
  const selected = deploymentSelector({ before, after, files, targets: ['hosting', 'functions'] });
  for (const name of [
    'startGame', 'confirmSetup', 'joinSession', 'resumeSession', 'assignLoyalty',
    'runMaintenance', 'rerollVipUnrest', 'resolveShipMutiny',
    'runSmallShipMaintenance', 'runVoyage33Maintenance', 'jumpShip',
  ]) {
    assert.ok(selected.split(',').includes(`functions:${name}`), `${name} must receive the PC05 contract`);
  }
});

test('includes unchanged callable bodies affected by PC05 index-local authority helpers', () => {
  const before = '7782840d';
  const after = PC05_REVIEWED_CANDIDATE;
  const selected = deploymentSelector({ before, after, files: ['functions/src/index.ts'], targets: ['functions'] }).split(',');
  for (const name of ['transferShuttleCargoCommand', 'recycleWithBoa', 'requestShuttleDeparture',
    'beginShuttleTransit', 'retargetShuttleTransit', 'publishPressDispatch', 'dismissPressDispatch',
    'getWolfCommanderTargeting', 'applyWolfCommanderTargetRerolls', 'finishWolfCommanderTargetingRerolls',
    'startGame', 'setReplacementEligibility', 'assignReplacementRole', 'setFacilitatorCensusNote',
    'calculateArrestPosse', 'deliverWolfCultIntelligence', 'transitionCrisis', 'setDiseaseQuarantine',
    'recordZealotryResponse', 'recordCivilUnrestResolution', 'submitCivilUnrestGrievance',
    'authorArbourVision', 'authorFacilitatorRuleCall', 'setCandidatePlanCheckpoint', 'revealAndroidProof',
    'triggerDradisContact', 'setPressEnabled', 'setGmControlsLocked', 'advanceTurn',
    'startSinglePlayerDemo', 'replayTurnStartAnnouncement', 'beginOpenAirspacePhase',
    'extendAirspaceWindow', 'setEmergencyTimerPaused', 'declareWolfAttack',
    'advanceWolfAttackToLongRange', 'startWolfConsoleVisit', 'resolveWolfConsoleSabotage',
    'submitWolfSupplySabotage', 'submitWolfHomingBeacon', 'submitWolfIntelligence',
    'investigateAsIntelligenceAgent', 'fleeDestroyedShip', 'rollDice']) {
    assert.ok(selected.includes(`functions:${name}`), `${name} consumes a changed shared authority helper`);
  }
});

// These gates prove a historical PC06 source transition. New checkpoint code is
// covered by its own exact current candidate audit; it cannot rewrite history.
const PC06_RELEASE_SHA = 'bf222fbaf4661ed31c154528a49e8f47344b1846';
const releasedPc06Source = file => execFileSync('git', ['show', `${PC06_RELEASE_SHA}:${file}`], {
  encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
});
const PC06_IMPLEMENTATION_CANDIDATE = '033260dede184135406aba608a3f58093e94df0a';
const pc06SourceAtRevision = (revision, file) => {
  if (revision === PC06_IMPLEMENTATION_CANDIDATE && file === 'functions/src/missionCraftCommitment.ts') return releasedPc06Source(file);
  try { return execFileSync('git', ['show', `${revision}:${file}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 }); }
  catch { if (revision === PC05_REVIEWED_CANDIDATE) return ''; throw new Error(`Missing candidate source ${file}`); }
};
const selectPc06 = (files, sourceAtRevision = pc06SourceAtRevision) => deploymentSelector({
  before: PC05_REVIEWED_CANDIDATE, after: PC06_IMPLEMENTATION_CANDIDATE,
  files, targets: ['functions'], sourceAtRevision, isAncestor: () => false,
});
test('selects the PC06 private navigation and shared index helper writers', () => {
  const navigation = selectedFunctions(selectPc06(['functions/src/navigationProjection.ts']));
  for (const name of ['commitAwayMissionLifecycleCommand', 'confirmFleetPartition', 'joinSession', 'resumeSession', 'jumpShip', 'moveShipToLocation']) assert.ok(navigation.includes(`functions:${name}`), name);
  const index = selectedFunctions(selectPc06(['functions/src/index.ts']));
  for (const name of ['recycleWithBoa', 'publishPressDispatch', 'runMaintenance', 'sendFleetGroupMessage', 'jumpSmallShip']) assert.ok(index.includes(`functions:${name}`), name);
});

const partitionSourceAtRevision = (revision, file) => execFileSync('git', [
  'show', `${revision === 'base' ? 'a43a7acd2037941a05108588515b8c7e12564551' : 'db16d3ee615d3c2e78f79e877b01cf261e76485a'}:${file}`,
], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
test('deploys the fleet partition repair and its exact mission eligibility helper', () => {
  assert.deepEqual(selectedFunctions(deploymentSelector({
    before: 'base', after: 'candidate', files: ['functions/src/index.ts', 'functions/src/missionEligibility.ts'],
    targets: ['functions'], sourceAtRevision: partitionSourceAtRevision, isAncestor: () => false,
  })), ['functions:confirmFleetPartition']);
});

const taxiSourceAtRevision = (revision, file) => revision === 'base' && file === 'functions/src/scoutTaxiCommunication.ts'
  ? '' : execFileSync('git', ['show', `${revision === 'base' ? 'de80e029d242f750690fa0460a46dc9ef9c82b00' : '137bd64b'}:${file}`],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
test('deploys the separate scout taxi courier and only its exact new contract consumer', () => {
  assert.deepEqual(selectedFunctions(deploymentSelector({ before: 'base', after: 'candidate',
    files: ['functions/src/index.ts', 'functions/src/scoutTaxiCommunication.ts'], targets: ['functions'],
    sourceAtRevision: taxiSourceAtRevision, isAncestor: () => false,
  })), ['functions:sendScoutTaxiCourier']);
});

const starlightRepairSourceAtRevision = (revision, file) => execFileSync('git', ['show',
  `${revision === 'base' ? 'a1fd66dc5014ff3c9ea8035edecd8ca394e3d76c' : 'f274dd44'}:${file}`,
], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
test('deploys both exact current Starlight fuel policy consumers', () => {
  assert.deepEqual(selectedFunctions(deploymentSelector({ before: 'base', after: 'candidate',
    files: ['functions/src/starlightScout.ts'], targets: ['functions'],
    sourceAtRevision: starlightRepairSourceAtRevision, isAncestor: () => false,
  })), ['functions:requestScout', 'functions:sendScoutTaxiCourier']);
});

const voyageCycleSourceAtRevision = (revision, file) => execFileSync('git', ['show',
  `${revision === 'base' ? 'a1fd66dc5014ff3c9ea8035edecd8ca394e3d76c' : 'ebd0e6fd'}:${file}`,
], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
test('deploys the captured-cycle Voyage command and its sole local receipt helper consumer', () => {
  assert.deepEqual(selectedFunctions(deploymentSelector({ before: 'base', after: 'candidate',
    files: ['functions/src/index.ts'], targets: ['functions'],
    sourceAtRevision: voyageCycleSourceAtRevision, isAncestor: () => false,
  })), ['functions:runVoyage33Maintenance']);
});

test('casting bundle sources select Functions and Hosting without Firestore deployment',()=>{
 for(const file of ['companion/casting.mjs','companion/csv.mjs','companion/session-contract.mjs','scripts/build-casting-companion-core.mjs']){const result=classifyChangedFiles([file]);assert.deepEqual(result.targets,['hosting','functions']);assert.deepEqual(result.unknownFiles,[]);}
 assert.deepEqual(classifyChangedFiles(['casting/index.html']).targets,['hosting']);
});

const FIREBASE_HEADER_BASELINE = '56bc3d0fbac935ceb7a11e05fa44675f9b69ea3f';
const FIREBASE_HEADER_CANDIDATE = 'e0a6eed9085b0d597e9fbdae23ee81568c8145fc';

function firebaseAt(revision) {
  return JSON.parse(execFileSync('git', ['show', `${revision}:firebase.json`], { encoding: 'utf8' }));
}

test('a firebase.json change confined to hosting selects Hosting only', () => {
  const result = classifyChangedFiles(['firebase.json'], {
    firebaseJsonChange: {
      beforeFirebase: firebaseAt(FIREBASE_HEADER_BASELINE),
      afterFirebase: firebaseAt(FIREBASE_HEADER_CANDIDATE),
    },
  });
  assert.deepEqual(result.targets, ['hosting']);
  assert.deepEqual(result.unknownFiles, []);
});

test('the site-wide robots header range deploys Hosting without demanding a callable proof', () => {
  const result = classifyDeploymentRange({
    before: FIREBASE_HEADER_BASELINE,
    after: FIREBASE_HEADER_CANDIDATE,
    currentMainTip: FIREBASE_HEADER_CANDIDATE,
    changedFiles: ['firebase.json'],
    verificationChangedFiles: ['firebase.json'],
  });
  assert.deepEqual(result.targets, ['hosting']);
  assert.equal(result.deployOnly, 'hosting');
});

test('firebase.json sections map to their own targets and emulators deploy nothing', () => {
  const beforeFirebase = firebaseAt(FIREBASE_HEADER_BASELINE);
  const classify = (mutate) => {
    const afterFirebase = structuredClone(beforeFirebase);
    mutate(afterFirebase);
    return classifyChangedFiles(['firebase.json'], { firebaseJsonChange: { beforeFirebase, afterFirebase } }).targets;
  };
  assert.deepEqual(classify((config) => { config.firestore = { ...config.firestore, rules: 'other.rules' }; }), ['firestore']);
  assert.deepEqual(classify((config) => { config.functions = { source: 'other-functions' }; }), ['functions']);
  assert.deepEqual(classify((config) => { config.emulators = { ui: { enabled: false } }; }), []);
});

test('a functions section change in firebase.json still requires a named callable proof', () => {
  const beforeFirebase = firebaseAt(FIREBASE_HEADER_BASELINE);
  const afterFirebase = structuredClone(beforeFirebase);
  afterFirebase.functions = { source: 'other-functions' };
  const { targets } = classifyChangedFiles(['firebase.json'], { firebaseJsonChange: { beforeFirebase, afterFirebase } });
  assert.ok(targets.includes('functions'));
  assert.throws(() => deploymentSelector({
    before: 'base', after: 'candidate', files: ['firebase.json'], targets,
    sourceAtRevision: () => '', isAncestor: () => false,
  }), /no named callable deployment could be proven/);
});

test('firebase.json falls back to every target when unreadable, added, removed, or another key changes', () => {
  const config = firebaseAt(FIREBASE_HEADER_BASELINE);
  const all = ['hosting', 'firestore', 'functions'];
  const classify = (firebaseJsonChange) => classifyChangedFiles(['firebase.json'], { firebaseJsonChange }).targets;
  assert.deepEqual(classify(undefined), all);
  assert.deepEqual(classify({ beforeFirebase: undefined, afterFirebase: config }), all);
  assert.deepEqual(classify({ beforeFirebase: config, afterFirebase: undefined }), all);
  assert.deepEqual(classify({ beforeFirebase: config, afterFirebase: { ...config, storage: { rules: 'storage.rules' } } }), all);
  assert.deepEqual(classify({ beforeFirebase: config, afterFirebase: ['not', 'an', 'object'] }), all);
});

// #477: the command-receipt module is a shared dependency of every callable
// that runs its envelope, so a change to it redeploys each of them and no
// callable that does not import it.
test('a command-receipt module change redeploys every callable that runs through it', () => {
  const file = 'functions/src/commandReceipt.ts';
  const working = path => (existsSync(path) ? readFileSync(path, 'utf8') : null);
  const selected = selectedFunctions(deploymentSelector({
    before: 'base', after: 'candidate', files: [file], targets: ['hosting', 'functions'],
    isAncestor: () => false,
    sourceAtRevision: (revision, path) => {
      const source = working(path);
      return revision === 'base' && path === file && source !== null ? `${source}\n// earlier receipt module\n` : source;
    },
  }));
  assert.ok(selected.includes('functions:buildFighter'), 'fighter builds run through the command-receipt module');
  for (const name of ['setFighterWingCount', 'exchangeAegisFighterWings', 'expireStalePlayers']) {
    assert.ok(!selected.includes(`functions:${name}`), `${name} keeps its hand-written envelope`);
  }
});

// The lane A review range changed functions/tsconfig.json, an input every
// Function is built from, so it redeploys every Function by name in batches.
test('the review range that changed the Functions compiler settings deploys every Function by name', () => {
  const before = '627852b83';
  const after = '17e58229e';
  const result = classifyDeploymentRange({ before, after, currentMainTip: after, isAncestor: () => true });
  const names = selectedFunctions(result.deployOnly);
  assert.ok(names.length > 200, `selected ${names.length} Functions`);
  for (const name of ['functions:buildFighter', 'functions:parkShuttlesAtAirspaceClosure', 'functions:expireStalePlayers']) {
    assert.ok(names.includes(name), name);
  }
});
