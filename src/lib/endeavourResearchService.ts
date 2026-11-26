import type { ActionSpec, CommandRequest, ReadSpec } from './commandClient';
import { ClientGuardError } from './clientGuardError';
import {
  captureSessionAuthority,
  hasFreshSessionAuthority,
  isCurrentSessionAuthority,
} from './sessionMutationAuthority';
import { useSessionStore } from '@/store/useSessionStore';
import {
  isEndeavourScienceDeviceBuildCost,
  type EndeavourScienceDeviceId,
} from '../../functions/src/endeavourScienceDeviceCosts';

export type { EndeavourScienceDeviceId };
export type EndeavourResearchFunding = 'standard' | 'shepherd-ore';

export interface EndeavourResearchTrackView {
  readonly trackId: string;
  readonly name: string;
  readonly crossedBoxes: number;
  readonly totalBoxes: number;
  readonly currentMaterialCost: number | null;
  readonly complete: boolean;
}

export interface EndeavourResearchChoice {
  readonly trackId: string;
  readonly funding: EndeavourResearchFunding;
  readonly oreCost: 0 | 5;
}

export interface EndeavourResearchWorkspace {
  readonly status: 'ready';
  readonly sessionId: string;
  readonly cycle: number;
  readonly researchRevision: number;
  readonly cadence: Readonly<{
    cycle: number;
    revision: number;
    choices: readonly EndeavourResearchChoice[];
  }>;
  readonly progress: Readonly<Record<string, number>>;
  readonly tracks: readonly EndeavourResearchTrackView[];
  readonly shepherdOre: number;
  readonly fieldUpgradeState: Readonly<{
    upgradeRevision: number;
    targetsUsedThisCycle: number;
  }>;
  readonly scienceDevices?: EndeavourScienceDevicesView;
}

export interface EndeavourScienceDevicesView {
  readonly revision: number;
  readonly ecmBuilt: boolean;
  readonly detectorBuilt: boolean;
  readonly ecmUsed: boolean;
  readonly shepherdMaterials: number;
  readonly buildCosts: Readonly<Record<EndeavourScienceDeviceId, number | null>>;
}

/** The observed revisions one device build is bound to; the command module adds the request id. */
export interface EndeavourScienceDeviceAttempt {
  readonly sessionId: string;
  readonly expectedControlRevision: number;
  readonly expectedResearchRevision: number;
  readonly expectedDeviceRevision: number;
  readonly expectedCycle: number;
  readonly deviceId: EndeavourScienceDeviceId;
}

export interface EndeavourScienceDeviceReply {
  readonly status: 'committed' | 'replayed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly cycle: number;
  readonly deviceId: EndeavourScienceDeviceId;
  readonly deviceRevision: number;
  readonly built: true;
  readonly materialCost: number;
  readonly shepherdMaterials: number;
}

/** The observed revisions one research choice is bound to; the command module adds the request id. */
export interface EndeavourResearchAttempt {
  readonly sessionId: string;
  readonly expectedControlRevision: number;
  readonly expectedResearchRevision: number;
  readonly expectedCycle: number;
  readonly trackId: string;
  readonly funding: EndeavourResearchFunding;
}

export interface EndeavourResearchStaleReply {
  readonly status: 'stale';
  readonly sessionId: string;
  readonly requestId: string;
  readonly trackId: string;
  readonly funding: EndeavourResearchFunding;
  readonly expected: Readonly<{ cycle: number; controlRevision: number; researchRevision: number }>;
  readonly current: Readonly<{ cycle: number; controlRevision: number; researchRevision: number }>;
}

export type EndeavourResearchMutationResult =
  | Readonly<{ status: 'committed' | 'replayed' }>
  | EndeavourResearchStaleReply;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key)) &&
    Object.keys(value).every((key) => keys.includes(key));
}

function isCounter(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function parseWorkspace(value: unknown, expectedSessionId: string): EndeavourResearchWorkspace | null {
  const fields = [
    'status', 'sessionId', 'cycle', 'researchRevision', 'cadence', 'progress', 'tracks', 'shepherdOre',
    'fieldUpgradeState', 'scienceDevices',
  ];
  if (!isRecord(value) || !hasExactKeys(value, fields) || value.status !== 'ready' ||
      value.sessionId !== expectedSessionId || !isCounter(value.cycle) || value.cycle < 1 ||
      !isCounter(value.researchRevision) || !isCounter(value.shepherdOre) ||
      !isRecord(value.progress) || !Array.isArray(value.tracks) || value.tracks.length === 0 ||
      !isRecord(value.fieldUpgradeState) ||
      !hasExactKeys(value.fieldUpgradeState, ['upgradeRevision', 'targetsUsedThisCycle']) ||
      !isCounter(value.fieldUpgradeState.upgradeRevision) ||
      value.fieldUpgradeState.upgradeRevision >= Number.MAX_SAFE_INTEGER ||
      !isCounter(value.fieldUpgradeState.targetsUsedThisCycle) ||
      value.fieldUpgradeState.targetsUsedThisCycle > 4 ||
      !isRecord(value.cadence) || !hasExactKeys(value.cadence, ['cycle', 'revision', 'choices']) ||
      value.cadence.cycle !== value.cycle || value.cadence.revision !== value.researchRevision ||
      !Array.isArray(value.cadence.choices)) return null;

  const rawDevices = value.scienceDevices;
  if (!isRecord(rawDevices) || !hasExactKeys(rawDevices, [
    'revision', 'ecmBuilt', 'detectorBuilt', 'ecmUsed', 'shepherdMaterials', 'buildCosts',
  ]) || !isCounter(rawDevices.revision) || rawDevices.revision > 2 ||
      typeof rawDevices.ecmBuilt !== 'boolean' || typeof rawDevices.detectorBuilt !== 'boolean' ||
      rawDevices.revision !== Number(rawDevices.ecmBuilt) + Number(rawDevices.detectorBuilt) ||
      typeof rawDevices.ecmUsed !== 'boolean' || (rawDevices.ecmUsed && !rawDevices.ecmBuilt) ||
      !isCounter(rawDevices.shepherdMaterials) || !isRecord(rawDevices.buildCosts) ||
      !hasExactKeys(rawDevices.buildCosts, ['ecm-device', 'wolf-agent-detector'])) return null;
  const validBuildCost = (deviceId: EndeavourScienceDeviceId, cost: unknown): cost is number | null =>
    cost === null || isEndeavourScienceDeviceBuildCost(deviceId, cost);
  if (!validBuildCost('ecm-device', rawDevices.buildCosts['ecm-device']) ||
      !validBuildCost('wolf-agent-detector', rawDevices.buildCosts['wolf-agent-detector'])) return null;

  const progress: Record<string, number> = {};
  for (const [trackId, count] of Object.entries(value.progress)) {
    if (!/^[a-z][a-z0-9-]{0,127}$/.test(trackId) || !isCounter(count)) return null;
    progress[trackId] = count;
  }

  const trackIds = new Set<string>();
  const tracks: EndeavourResearchTrackView[] = [];
  for (const rawTrack of value.tracks) {
    const trackFields = ['trackId', 'name', 'crossedBoxes', 'totalBoxes', 'currentMaterialCost', 'complete'];
    if (!isRecord(rawTrack) || !hasExactKeys(rawTrack, trackFields) ||
        typeof rawTrack.trackId !== 'string' || !/^[a-z][a-z0-9-]{0,127}$/.test(rawTrack.trackId) ||
        trackIds.has(rawTrack.trackId) || typeof rawTrack.name !== 'string' || rawTrack.name.length === 0 ||
        !isCounter(rawTrack.crossedBoxes) || typeof rawTrack.totalBoxes !== 'number' ||
        !Number.isSafeInteger(rawTrack.totalBoxes) || rawTrack.totalBoxes < 1 ||
        rawTrack.crossedBoxes > rawTrack.totalBoxes ||
        (rawTrack.currentMaterialCost !== null &&
          (!isCounter(rawTrack.currentMaterialCost) || rawTrack.currentMaterialCost < 1)) ||
        typeof rawTrack.complete !== 'boolean' ||
        rawTrack.complete !== (rawTrack.crossedBoxes === rawTrack.totalBoxes) ||
        (rawTrack.complete !== (rawTrack.currentMaterialCost === null))) return null;
    trackIds.add(rawTrack.trackId);
    tracks.push({
      trackId: rawTrack.trackId,
      name: rawTrack.name,
      crossedBoxes: rawTrack.crossedBoxes,
      totalBoxes: rawTrack.totalBoxes,
      currentMaterialCost: rawTrack.currentMaterialCost as number | null,
      complete: rawTrack.complete,
    });
  }

  const choices: EndeavourResearchChoice[] = [];
  const choiceTracks = new Set<string>();
  let standardCount = 0;
  let oreCount = 0;
  for (const rawChoice of value.cadence.choices) {
    if (!isRecord(rawChoice) || !hasExactKeys(rawChoice, ['trackId', 'funding', 'oreCost']) ||
        typeof rawChoice.trackId !== 'string' || !trackIds.has(rawChoice.trackId) ||
        choiceTracks.has(rawChoice.trackId) ||
        (rawChoice.funding !== 'standard' && rawChoice.funding !== 'shepherd-ore') ||
        rawChoice.oreCost !== (rawChoice.funding === 'standard' ? 0 : 5)) return null;
    choiceTracks.add(rawChoice.trackId);
    if (rawChoice.funding === 'standard') standardCount += 1;
    else oreCount += 1;
    choices.push({
      trackId: rawChoice.trackId,
      funding: rawChoice.funding,
      oreCost: rawChoice.oreCost as 0 | 5,
    });
  }
  if (standardCount > 3 || oreCount > 2 || value.researchRevision < choices.length) return null;

  return {
    status: 'ready',
    sessionId: expectedSessionId,
    cycle: value.cycle,
    researchRevision: value.researchRevision,
    cadence: { cycle: value.cycle, revision: value.researchRevision, choices },
    progress,
    tracks,
    shepherdOre: value.shepherdOre,
    fieldUpgradeState: {
      upgradeRevision: value.fieldUpgradeState.upgradeRevision,
      targetsUsedThisCycle: value.fieldUpgradeState.targetsUsedThisCycle,
    },
    scienceDevices: {
      revision: rawDevices.revision,
      ecmBuilt: rawDevices.ecmBuilt,
      detectorBuilt: rawDevices.detectorBuilt,
      ecmUsed: rawDevices.ecmUsed,
      shepherdMaterials: rawDevices.shepherdMaterials,
      buildCosts: {
        'ecm-device': rawDevices.buildCosts['ecm-device'] as number | null,
        'wolf-agent-detector': rawDevices.buildCosts['wolf-agent-detector'] as number | null,
      },
    },
  };
}

function currentScientistAuthority() {
  const { session, me } = useSessionStore.getState();
  const control = session?.shuttleControl?.endeavour;
  if (!session || !me?.uid || me.sessionId !== session.id || me.role !== 'player' ||
      me.activeConsoleRoleId !== 'shepherd-scientist' ||
      !session.activeRoleIds?.includes('shepherd-scientist') ||
      control?.shuttleId !== 'endeavour' || control.ownerRoleId !== 'shepherd-scientist' ||
      control.holderUid !== me.uid || !Number.isSafeInteger(control.revision) || control.revision < 0) {
    throw new ClientGuardError('Reconnect as the current Shepherd Scientist holding Endeavour.');
  }
  return { session, me, control };
}

/** A reply is kept only while the same Scientist still holds Endeavour (at the expected revisions, if given). */
function isCurrentScientist(
  sessionId: string,
  uid: string,
  expectedControlRevision?: number,
  expectedCycle?: number,
): boolean {
  const { session, me } = useSessionStore.getState();
  const control = session?.shuttleControl?.endeavour;
  return hasFreshSessionAuthority() && Boolean(session && me) && session?.id === sessionId &&
    me?.sessionId === sessionId && me.uid === uid && me.role === 'player' &&
    me.activeConsoleRoleId === 'shepherd-scientist' &&
    session.activeRoleIds?.includes('shepherd-scientist') === true &&
    control?.ownerRoleId === 'shepherd-scientist' && control.holderUid === uid &&
    (expectedControlRevision === undefined || control.revision === expectedControlRevision) &&
    (expectedCycle === undefined || session.currentTurn === expectedCycle);
}

/** Load the Scientist's private research workspace through the command module. */
export function endeavourResearchWorkspaceRead(): ReadSpec<EndeavourResearchWorkspace> {
  const { session, me } = currentScientistAuthority();
  const checkpoint = captureSessionAuthority(session.id, me.uid);
  return {
    callable: 'readEndeavourResearchWorkspace',
    parseReply: (data, request) => {
      if (request.sessionId !== session.id || !isCurrentSessionAuthority(checkpoint) ||
          !isCurrentScientist(session.id, me.uid)) return undefined;
      return parseWorkspace(data, session.id) ?? undefined;
    },
  };
}

export function createEndeavourResearchAttempt(input: Readonly<{
  workspace: EndeavourResearchWorkspace;
  trackId: string;
  funding: EndeavourResearchFunding;
}>): EndeavourResearchAttempt {
  const { session, control } = currentScientistAuthority();
  if (input.workspace.sessionId !== session.id || input.workspace.cycle !== session.currentTurn ||
      !Number.isSafeInteger(input.workspace.researchRevision) ||
      input.workspace.researchRevision >= Number.MAX_SAFE_INTEGER ||
      !input.workspace.tracks.some((track) => track.trackId === input.trackId && !track.complete) ||
      (input.funding !== 'standard' && input.funding !== 'shepherd-ore')) {
    throw new ClientGuardError('Endeavour research changed. Refresh before choosing.');
  }
  return Object.freeze({
    sessionId: session.id,
    expectedControlRevision: control.revision,
    expectedResearchRevision: input.workspace.researchRevision,
    expectedCycle: input.workspace.cycle,
    trackId: input.trackId,
    funding: input.funding,
  });
}

export function createEndeavourScienceDeviceAttempt(input: Readonly<{
  workspace: EndeavourResearchWorkspace;
  deviceId: EndeavourScienceDeviceId;
}>): EndeavourScienceDeviceAttempt {
  const { session, control } = currentScientistAuthority();
  const devices = input.workspace.scienceDevices;
  const built = input.deviceId === 'ecm-device' ? devices?.ecmBuilt : devices?.detectorBuilt;
  const cost = devices?.buildCosts[input.deviceId];
  if (input.workspace.sessionId !== session.id || input.workspace.cycle !== session.currentTurn ||
      !Number.isSafeInteger(input.workspace.researchRevision) ||
      input.workspace.researchRevision >= Number.MAX_SAFE_INTEGER || !devices || built ||
      (input.deviceId === 'ecm-device' && devices.ecmUsed) || !isCounter(devices.revision) ||
      devices.revision > 1 || cost === null || cost === undefined || devices.shepherdMaterials < cost) {
    if (devices && cost !== null && cost !== undefined && devices.shepherdMaterials < cost) {
      throw new ClientGuardError('Shepherd does not have enough materials for this science device.');
    }
    throw new ClientGuardError('Endeavour science device state changed or this purchase is unavailable. Refresh before building.');
  }
  return Object.freeze({
    sessionId: session.id,
    expectedControlRevision: control.revision,
    expectedResearchRevision: input.workspace.researchRevision,
    expectedDeviceRevision: devices.revision,
    expectedCycle: input.workspace.cycle,
    deviceId: input.deviceId,
  });
}

function assertWellFormedScienceDeviceAttempt(
  attempt: EndeavourScienceDeviceAttempt,
  sessionId: string,
): void {
  if (!attempt || attempt.sessionId !== sessionId ||
      !isCounter(attempt.expectedControlRevision) || !isCounter(attempt.expectedResearchRevision) ||
      attempt.expectedResearchRevision >= Number.MAX_SAFE_INTEGER ||
      !isCounter(attempt.expectedDeviceRevision) || attempt.expectedDeviceRevision > 1 ||
      !isCounter(attempt.expectedCycle) || attempt.expectedCycle < 1 ||
      (attempt.deviceId !== 'ecm-device' && attempt.deviceId !== 'wolf-agent-detector')) {
    throw new ClientGuardError('Endeavour science device state changed. Refresh before building.');
  }
}

function parseScienceDeviceReply(
  value: unknown,
  attempt: EndeavourScienceDeviceAttempt & CommandRequest,
): EndeavourScienceDeviceReply | null {
  const fields = [
    'status', 'sessionId', 'requestId', 'cycle', 'deviceId', 'deviceRevision', 'built', 'materialCost',
    'shepherdMaterials',
  ];
  if (!isRecord(value) || !hasExactKeys(value, fields) ||
      (value.status !== 'committed' && value.status !== 'replayed') ||
      value.sessionId !== attempt.sessionId || value.requestId !== attempt.requestId ||
      value.cycle !== attempt.expectedCycle || value.deviceId !== attempt.deviceId || value.built !== true ||
      value.deviceRevision !== attempt.expectedDeviceRevision + 1 || !isCounter(value.materialCost) ||
      !isCounter(value.shepherdMaterials)) return null;
  if (!isEndeavourScienceDeviceBuildCost(attempt.deviceId, value.materialCost)) return null;
  return {
    status: value.status,
    sessionId: attempt.sessionId,
    requestId: attempt.requestId,
    cycle: attempt.expectedCycle,
    deviceId: attempt.deviceId,
    deviceRevision: attempt.expectedDeviceRevision + 1,
    built: true,
    materialCost: value.materialCost,
    shepherdMaterials: value.shepherdMaterials,
  };
}

function scienceDeviceSpec(
  attempt: EndeavourScienceDeviceAttempt,
  uid: string,
  exactRetry: boolean,
): ActionSpec<EndeavourScienceDeviceReply> {
  const payload = {
    expectedControlRevision: attempt.expectedControlRevision,
    expectedResearchRevision: attempt.expectedResearchRevision,
    expectedDeviceRevision: attempt.expectedDeviceRevision,
    expectedCycle: attempt.expectedCycle,
    deviceId: attempt.deviceId,
  };
  return {
    callable: 'buildEndeavourScienceDevice',
    payload,
    parseReply: (data, request) => request.sessionId === attempt.sessionId && isCurrentScientist(
      attempt.sessionId, uid,
      exactRetry ? undefined : attempt.expectedControlRevision,
      exactRetry ? undefined : attempt.expectedCycle,
    ) ? parseScienceDeviceReply(data, { ...attempt, ...request }) ?? undefined : undefined,
  };
}

/** Build one unlocked device using the exact source quote shown in the private workspace. */
export function endeavourScienceDeviceAction(
  attempt: EndeavourScienceDeviceAttempt,
): ActionSpec<EndeavourScienceDeviceReply> {
  const { session, me } = currentScientistAuthority();
  assertWellFormedScienceDeviceAttempt(attempt, session.id);
  if (attempt.expectedCycle !== session.currentTurn ||
      attempt.expectedControlRevision !== session.shuttleControl?.endeavour?.revision) {
    throw new ClientGuardError('Endeavour science device authority changed. Refresh before building.');
  }
  return scienceDeviceSpec(attempt, me.uid, false);
}

/** Confirm an uncertain purchase using its immutable request after a same-holder rollover. */
export function endeavourScienceDeviceRetryAction(
  attempt: EndeavourScienceDeviceAttempt,
): ActionSpec<EndeavourScienceDeviceReply> {
  const { session, me } = currentScientistAuthority();
  assertWellFormedScienceDeviceAttempt(attempt, session.id);
  return scienceDeviceSpec(attempt, me.uid, true);
}

function parseStaleReply(
  value: unknown,
  attempt: EndeavourResearchAttempt & CommandRequest,
): EndeavourResearchStaleReply | null {
  if (!isRecord(value) || !hasExactKeys(value, [
    'status', 'sessionId', 'requestId', 'trackId', 'funding', 'expected', 'current',
  ]) || value.status !== 'stale' || value.sessionId !== attempt.sessionId ||
      value.requestId !== attempt.requestId || value.trackId !== attempt.trackId || value.funding !== attempt.funding ||
      !isRecord(value.expected) || !hasExactKeys(value.expected, ['cycle', 'controlRevision', 'researchRevision']) ||
      !isRecord(value.current) || !hasExactKeys(value.current, ['cycle', 'controlRevision', 'researchRevision'])) return null;
  const expected = value.expected;
  const current = value.current;
  if (!isCounter(expected.cycle) || !isCounter(expected.controlRevision) || !isCounter(expected.researchRevision) ||
      !isCounter(current.cycle) || !isCounter(current.controlRevision) || !isCounter(current.researchRevision) ||
      expected.cycle !== attempt.expectedCycle || expected.controlRevision !== attempt.expectedControlRevision ||
      expected.researchRevision !== attempt.expectedResearchRevision ||
      current.cycle !== attempt.expectedCycle || current.controlRevision !== attempt.expectedControlRevision ||
      current.researchRevision <= attempt.expectedResearchRevision ||
      current.researchRevision >= Number.MAX_SAFE_INTEGER) return null;
  return {
    status: 'stale',
    sessionId: attempt.sessionId,
    requestId: attempt.requestId,
    trackId: attempt.trackId,
    funding: attempt.funding,
    expected: {
      cycle: expected.cycle,
      controlRevision: expected.controlRevision,
      researchRevision: expected.researchRevision,
    },
    current: {
      cycle: current.cycle,
      controlRevision: current.controlRevision,
      researchRevision: current.researchRevision,
    },
  };
}

function parseCommittedReply(
  value: unknown,
  attempt: EndeavourResearchAttempt & CommandRequest,
): EndeavourResearchMutationResult | null {
  const fields = [
    'status', 'sessionId', 'requestId', 'cycle', 'researchRevision', 'trackId', 'funding',
    'oreCost', 'previousMaterialCost', 'currentMaterialCost', 'shepherdOre', 'progress', 'cadence',
  ];
  if (!isRecord(value) || !hasExactKeys(value, fields) ||
      (value.status !== 'committed' && value.status !== 'replayed') ||
      value.sessionId !== attempt.sessionId || value.requestId !== attempt.requestId ||
      value.cycle !== attempt.expectedCycle || value.researchRevision !== attempt.expectedResearchRevision + 1 ||
      value.trackId !== attempt.trackId || value.funding !== attempt.funding ||
      value.oreCost !== (attempt.funding === 'standard' ? 0 : 5) ||
      !isCounter(value.previousMaterialCost) ||
      (value.currentMaterialCost !== null && !isCounter(value.currentMaterialCost)) ||
      !isCounter(value.shepherdOre) || !isRecord(value.progress) || !isRecord(value.cadence)) return null;
  if (Object.getPrototypeOf(value.progress) !== Object.prototype ||
      Object.entries(value.progress).some(([trackId, count]) =>
        !/^[a-z][a-z0-9-]{0,127}$/.test(trackId) || !isCounter(count)) ||
      !isCounter(value.progress[attempt.trackId]) || (value.progress[attempt.trackId] as number) < 1) return null;
  const cadence = value.cadence;
  if (!hasExactKeys(cadence, ['cycle', 'revision', 'choices']) ||
      cadence.cycle !== attempt.expectedCycle || cadence.revision !== attempt.expectedResearchRevision + 1 ||
      !Array.isArray(cadence.choices) || cadence.choices.length === 0 || cadence.choices.length > 5) return null;
  const chosenTracks = new Set<string>();
  let standardChoices = 0;
  let oreChoices = 0;
  const choices = cadence.choices;
  for (const choice of choices) {
    if (!isRecord(choice) || !hasExactKeys(choice, ['trackId', 'funding', 'oreCost']) ||
        typeof choice.trackId !== 'string' || !/^[a-z][a-z0-9-]{0,127}$/.test(choice.trackId) ||
        chosenTracks.has(choice.trackId) ||
        (choice.funding !== 'standard' && choice.funding !== 'shepherd-ore') ||
        choice.oreCost !== (choice.funding === 'standard' ? 0 : 5)) return null;
    chosenTracks.add(choice.trackId);
    if (choice.funding === 'standard') standardChoices += 1;
    else oreChoices += 1;
  }
  const lastChoice = choices.at(-1);
  if (standardChoices > 3 || oreChoices > 2 || !isRecord(lastChoice) ||
      lastChoice.trackId !== attempt.trackId || lastChoice.funding !== attempt.funding ||
      !isCounter(value.previousMaterialCost) || (value.previousMaterialCost as number) < 1 ||
      (value.currentMaterialCost !== null && (value.currentMaterialCost as number) < 1)) return null;
  return { status: value.status };
}

function assertWellFormedAttempt(attempt: EndeavourResearchAttempt, sessionId: string): void {
  if (!attempt || attempt.sessionId !== sessionId ||
      !isCounter(attempt.expectedResearchRevision) || attempt.expectedResearchRevision >= Number.MAX_SAFE_INTEGER ||
      !isCounter(attempt.expectedControlRevision) || !isCounter(attempt.expectedCycle) ||
      typeof attempt.trackId !== 'string' || !/^[a-z][a-z0-9-]{0,127}$/.test(attempt.trackId) ||
      (attempt.funding !== 'standard' && attempt.funding !== 'shepherd-ore')) {
    throw new ClientGuardError('Endeavour research changed. Refresh before choosing.');
  }
}

function researchSpec(
  attempt: EndeavourResearchAttempt,
  uid: string,
  exactRetry: boolean,
): ActionSpec<EndeavourResearchMutationResult> {
  const payload = {
    expectedControlRevision: attempt.expectedControlRevision,
    expectedResearchRevision: attempt.expectedResearchRevision,
    expectedCycle: attempt.expectedCycle,
    trackId: attempt.trackId,
    funding: attempt.funding,
  };
  return {
    callable: 'advanceEndeavourResearchTrack',
    payload,
    parseReply: (data, request) => {
      if (request.sessionId !== attempt.sessionId || !isCurrentScientist(attempt.sessionId, uid)) return undefined;
      const bound = { ...attempt, ...request };
      const stale = parseStaleReply(data, bound);
      if (stale) return stale;
      // A committed first submit still needs its original CAS context. If authority rolled
      // while it was in flight, the outcome stays uncertain until the exact retry confirms it.
      if (!exactRetry && !isCurrentScientist(attempt.sessionId, uid,
        attempt.expectedControlRevision, attempt.expectedCycle)) return undefined;
      return parseCommittedReply(data, bound) ?? undefined;
    },
  };
}

/** Advance one research track for the cycle and control revision the Scientist observed. */
export function endeavourResearchAction(
  attempt: EndeavourResearchAttempt,
): ActionSpec<EndeavourResearchMutationResult> {
  const { session, me } = currentScientistAuthority();
  assertWellFormedAttempt(attempt, session.id);
  if (attempt.expectedCycle !== session.currentTurn ||
      attempt.expectedControlRevision !== session.shuttleControl?.endeavour?.revision) {
    throw new ClientGuardError('Endeavour research changed. Refresh before choosing.');
  }
  return researchSpec(attempt, me.uid, false);
}

/**
 * Confirm an uncertain research choice with its exact request. Exact replay is safe across cycle
 * and control changes because the immutable payload reaches the server's receipt check first.
 */
export function endeavourResearchRetryAction(
  attempt: EndeavourResearchAttempt,
): ActionSpec<EndeavourResearchMutationResult> {
  const { session, me } = currentScientistAuthority();
  assertWellFormedAttempt(attempt, session.id);
  return researchSpec(attempt, me.uid, true);
}
