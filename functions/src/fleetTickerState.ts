import { createHmac } from 'node:crypto';

export type FleetTickerSource = 'automatic' | 'admiral' | 'press';
export type FleetTickerTone = 'danger' | 'normal';
export type FleetTickerGap = 'standard' | 'long';

export type FleetTickerMessage = Readonly<{
  id: string;
  sequence: number;
  source: FleetTickerSource;
  priority: number;
  text: string;
  tone: FleetTickerTone;
  gap: FleetTickerGap;
  sourceId?: string;
  passCount?: number;
  /** Legacy server deadline; new finite presentation uses local completion. */
  expiresAt?: string;
  createdAt: string;
}>;

export type FleetTickerDismissal = Readonly<{
  id: string;
  sequence: number;
  revision: number;
  dismissedAt: string;
}>;

export type FleetTickerState = Readonly<{
  revision: number;
  nextSequence: number;
  /** Latest sequence a reconnecting client must have observed to be current. */
  replayCursor: number;
  current: FleetTickerMessage | null;
  queued: readonly FleetTickerMessage[];
  draining: readonly FleetTickerMessage[];
  dismissed: readonly FleetTickerDismissal[];
  /**
   * Present only while the fleet is split. Players may not communicate between
   * the parts of a split fleet, so each part runs its own stream; the fields
   * above stay the facilitator's combined stream.
   */
  split?: FleetTickerSplit;
}>;

/** One audience's stream: the same shape without a nested split. */
export type FleetTickerStream = Omit<FleetTickerState, 'split'>;

export type FleetTickerSplit = Readonly<{
  /** Server-only key that keeps split message identities from revealing a count. */
  salt: string;
  sequence: number;
  parts: Readonly<Record<string, FleetTickerStream>>;
  /** The part holding AEGIS, which the Admiral's warning and Stand Down reach. */
  aegisGroupId?: string;
}>;

export type FleetTickerTransmission = Readonly<{
  source: FleetTickerSource;
  priority: number;
  text: string;
  tone: FleetTickerTone;
  gap?: FleetTickerGap;
  sourceId?: string;
  passCount?: number;
  expiresAt?: string;
  /** While split, the fleet group whose part receives this copy; absent means every part. */
  audienceGroupId?: string;
}>;

export const FLEET_TICKER_PRIORITIES = {
  // Press is the normal eligible bulletin pool. Airspace is its fallback;
  // urgent AEGIS/Admiral copy still preempts both.
  press: 50,
  turnZero: 30,
  airspace: 50,
  emergency: 60,
  turnStart: 70,
  admiral: 80,
  debrief: 100,
} as const;

const MAX_QUEUE = 12;
const MAX_DRAINING = 12;
const MAX_DISMISSED = 24;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonNegativeInteger(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : fallback;
}

function validInstant(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function message(value: unknown): FleetTickerMessage | null {
  // Retire the obsolete global Iris lock from live and persisted streams.
  if (record(value) && value.source === 'automatic' && value.sourceId === 'turn-zero') return null;
  if (!record(value) || typeof value.id !== 'string' || value.id.length === 0 ||
      typeof value.sequence !== 'number' || !Number.isSafeInteger(value.sequence) || value.sequence < 1 ||
      (value.source !== 'automatic' && value.source !== 'admiral' && value.source !== 'press') ||
      typeof value.priority !== 'number' || !Number.isSafeInteger(value.priority) || value.priority < 0 ||
      typeof value.text !== 'string' || value.text.length === 0 || value.text.length > 1_000 ||
      (value.tone !== 'danger' && value.tone !== 'normal') ||
      (value.gap !== 'standard' && value.gap !== 'long') ||
      (value.sourceId !== undefined && (typeof value.sourceId !== 'string' || value.sourceId.length === 0 || value.sourceId.length > 128)) ||
      (value.passCount !== undefined &&
        (typeof value.passCount !== 'number' || !Number.isSafeInteger(value.passCount) || value.passCount < 1)) ||
      (value.expiresAt !== undefined && !validInstant(value.expiresAt)) ||
      !validInstant(value.createdAt)) return null;
  const airspacePhaseAlert = value.source === 'automatic' && (
    /^airspace:[1-9]\d*:(?:restricted|lifted)$/.test(value.sourceId ?? '') ||
    /^wolf-attack:[1-9]\d*$/.test(value.sourceId ?? '')
  );
  return {
    id: value.id,
    sequence: value.sequence,
    source: value.source,
    // Normalize persisted pre-contract Press records so an old priority 20
    // cannot preempt the source ordering after the next phase update.
    priority: value.source === 'press' || airspacePhaseAlert
      ? FLEET_TICKER_PRIORITIES.press : value.priority,
    text: value.text,
    tone: value.tone,
    gap: value.gap,
    ...(value.sourceId === undefined ? {} : { sourceId: value.sourceId }),
    ...(airspacePhaseAlert ? { passCount: 1 }
      : value.passCount === undefined ? {} : { passCount: value.passCount }),
    ...(value.expiresAt === undefined ? {} : { expiresAt: value.expiresAt }),
    createdAt: value.createdAt,
  };
}

function dismissal(value: unknown): FleetTickerDismissal | null {
  if (!record(value) || typeof value.id !== 'string' || value.id.length === 0 ||
      typeof value.sequence !== 'number' || !Number.isSafeInteger(value.sequence) || value.sequence < 1 ||
      typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 1 ||
      !validInstant(value.dismissedAt)) return null;
  return {
    id: value.id,
    sequence: value.sequence,
    revision: value.revision,
    dismissedAt: value.dismissedAt,
  };
}

function sortQueue(messages: readonly FleetTickerMessage[]): readonly FleetTickerMessage[] {
  return [...messages].sort((left, right) =>
    right.priority - left.priority || left.sequence - right.sequence);
}

function queueKey(entry: FleetTickerMessage): string {
  return entry.source === 'press' && entry.sourceId !== undefined
    ? `press:${entry.sourceId}`
    : `message:${entry.id}`;
}

/** Keep one queue identity per press dispatch while retaining required press copy. */
function queueMessages(
  existing: readonly FleetTickerMessage[],
  additions: readonly FleetTickerMessage[],
  required: readonly FleetTickerMessage[] = [],
): readonly FleetTickerMessage[] {
  const byKey = new Map<string, FleetTickerMessage>();
  for (const entry of [...existing, ...additions]) byKey.set(queueKey(entry), entry);
  const all = sortQueue([...byKey.values()]);
  const requiredKeys = new Set(required.map(queueKey));
  const retainedRequired = all.filter((entry) => requiredKeys.has(queueKey(entry))).slice(0, MAX_QUEUE);
  if (retainedRequired.length === MAX_QUEUE) return retainedRequired;
  const remaining = all
    .filter((entry) => !requiredKeys.has(queueKey(entry)))
    .slice(0, MAX_QUEUE - retainedRequired.length);
  return sortQueue([...retainedRequired, ...remaining]);
}

function pruneExpired(state: FleetTickerStream, now: string): FleetTickerStream {
  const nowMs = Date.parse(now);
  let current = state.current && (
    state.current.expiresAt === undefined || Date.parse(state.current.expiresAt) > nowMs
  ) ? state.current : null;
  let queued = state.queued.filter((entry) =>
    entry.expiresAt === undefined || Date.parse(entry.expiresAt) > nowMs);
  const draining = state.draining.filter((entry) =>
    entry.expiresAt === undefined || Date.parse(entry.expiresAt) > nowMs);
  if (!current && queued.length > 0) {
    const [next, ...rest] = sortQueue(queued);
    current = next ?? null;
    queued = rest;
  }
  return { ...state, current, queued, draining };
}

export function emptyFleetTickerState(): FleetTickerState {
  return {
    revision: 0,
    nextSequence: 0,
    replayCursor: 0,
    current: null,
    queued: [],
    draining: [],
    dismissed: [],
  };
}

/** Fail closed when a client or an old document supplies a malformed stream. */
function parseStream(value: unknown): FleetTickerStream {
  if (!record(value)) return emptyFleetTickerState();
  const current = value.current === null || value.current === undefined
    ? null : message(value.current);
  const queued = Array.isArray(value.queued)
    ? value.queued.map(message).filter((entry): entry is FleetTickerMessage => entry !== null)
    : [];
  const draining = Array.isArray(value.draining)
    ? value.draining.map(message).filter((entry): entry is FleetTickerMessage => entry !== null)
    : [];
  const dismissed = Array.isArray(value.dismissed)
    ? value.dismissed.map(dismissal).filter((entry): entry is FleetTickerDismissal => entry !== null)
    : [];
  const nextSequence = nonNegativeInteger(value.nextSequence);
  const revision = nonNegativeInteger(value.revision);
  const replayCursor = Math.min(nonNegativeInteger(value.replayCursor), nextSequence);
  return {
    revision,
    nextSequence,
    replayCursor,
    current,
    queued: sortQueue(queued).slice(0, MAX_QUEUE),
    draining: draining.slice(-MAX_DRAINING),
    dismissed: dismissed.slice(-MAX_DISMISSED),
  };
}


function nextMessage(
  sessionId: string,
  state: FleetTickerStream,
  input: FleetTickerTransmission,
  now: string,
  id?: string,
): FleetTickerMessage {
  const sequence = state.nextSequence + 1;
  return {
    id: id ?? `${sessionId}:fleet-ticker:${sequence}`,
    sequence,
    source: input.source,
    priority: input.priority,
    text: input.text,
    tone: input.tone,
    gap: input.gap ?? 'standard',
    ...(input.sourceId === undefined ? {} : { sourceId: input.sourceId }),
    ...(input.passCount === undefined ? {} : { passCount: input.passCount }),
    ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt }),
    createdAt: now,
  };
}

function withDraining(
  state: FleetTickerStream,
  outgoing: FleetTickerMessage | null,
): readonly FleetTickerMessage[] {
  return outgoing === null
    ? state.draining
    : [...state.draining.filter((entry) => entry.id !== outgoing.id), outgoing].slice(-MAX_DRAINING);
}

const WOLF_ATTACK_AIRSPACE_REOPENED = /^wolf-attack-airspace-reopened:([1-9]\d*)$/;

function isAirspaceTickerMessage(entry: Pick<FleetTickerMessage, 'source' | 'sourceId'>): boolean {
  return entry.source === 'automatic' && typeof entry.sourceId === 'string' &&
    (entry.sourceId === 'turn-zero-atc' ||
      /^airspace:[1-9]\d*:(?:restricted|lifted)$/.test(entry.sourceId) ||
      WOLF_ATTACK_AIRSPACE_REOPENED.test(entry.sourceId) ||
      /^wolf-attack:[1-9]\d*$/.test(entry.sourceId));
}

/** A Wolf attack's airspace reopening announces the same state as the cycle's lift. */
function airspaceStateSourceId(sourceId: string | undefined): string | undefined {
  const reopened = WOLF_ATTACK_AIRSPACE_REOPENED.exec(sourceId ?? '');
  return reopened ? `airspace:${reopened[1]}:lifted` : sourceId;
}

/** Retire generated ATC notices, optionally retaining the current phase source. */
function retireAirspaceStream(
  value: unknown,
  now: string,
  keepSourceId?: string,
): FleetTickerStream {
  const normalized = pruneExpired(parseStream(value), now);
  const shouldRetire = (entry: FleetTickerMessage) => isAirspaceTickerMessage(entry) &&
    airspaceStateSourceId(entry.sourceId) !== keepSourceId;
  const currentTarget = normalized.current && shouldRetire(normalized.current)
    ? normalized.current : null;
  const queuedTargets = normalized.queued.filter(shouldRetire);
  if (!currentTarget && queuedTargets.length === 0) return normalized;

  const retired = currentTarget ? [currentTarget, ...queuedTargets] : queuedTargets;
  const revision = normalized.revision + 1;
  return {
    ...normalized,
    revision,
    replayCursor: Math.max(normalized.replayCursor, ...retired.map(({ sequence }) => sequence)),
    current: currentTarget ? null : normalized.current,
    queued: normalized.queued.filter((entry) => !shouldRetire(entry)),
    draining: currentTarget ? withDraining(normalized, currentTarget) : normalized.draining,
    dismissed: [...normalized.dismissed, ...retired.map((entry) => ({
      id: entry.id,
      sequence: entry.sequence,
      revision,
      dismissedAt: now,
    }))].slice(-MAX_DISMISSED),
  };
}

/**
 * Append one server-authored transmission. Priority decides whether it
 * replaces the visible current message or waits behind it; sequence order is
 * deterministic because the caller runs this reducer inside one transaction.
 */
function publishStream(
  sessionId: string,
  value: unknown,
  input: FleetTickerTransmission,
  now: string,
  id?: string,
): FleetTickerStream {
  // Only the latest phase bulletin may wait behind an alert. Preserve the
  // priorities of other sources and the visible outgoing text's drain.
  const normalized = isAirspaceTickerMessage(input)
    ? retireAirspaceStream(value, now)
    : pruneExpired(parseStream(value), now);
  const next = nextMessage(sessionId, normalized, input, now, id);
  const replaces = normalized.current !== null && input.priority >= normalized.current.priority;
  const current = replaces || normalized.current === null ? next : normalized.current;
  const preservedPress = replaces && normalized.current?.source === 'press'
    ? [normalized.current]
    : [];
  const queued = replaces || normalized.current === null
    ? queueMessages(normalized.queued, preservedPress, preservedPress)
    : queueMessages(normalized.queued, [next], next.source === 'press' ? [next] : []);
  return {
    ...normalized,
    revision: normalized.revision + 1,
    nextSequence: next.sequence,
    replayCursor: next.sequence,
    current,
    queued,
    draining: withDraining(normalized, replaces ? normalized.current : null),
  };
}

/** Remove a queued item immediately, or let a visible item drain once. */
function dismissStream(
  value: unknown,
  messageId: string,
  now: string,
): FleetTickerStream {
  const normalized = pruneExpired(parseStream(value), now);
  const queuedTarget = normalized.queued.find((entry) => entry.id === messageId);
  const queued = normalized.queued.filter((entry) => entry.id !== messageId);
  const currentTarget = normalized.current?.id === messageId ? normalized.current : null;
  const drainingTarget = normalized.draining.find((entry) => entry.id === messageId) ?? null;
  const target = currentTarget ?? drainingTarget;
  if (!target && queued.length === normalized.queued.length) return normalized;
  const cleanedDraining = queuedTarget && drainingTarget
    ? normalized.draining.filter((entry) => entry.id !== messageId)
    : normalized.draining;
  const revision = normalized.revision + 1;
  const [next, ...remaining] = sortQueue(queued);
  return {
    ...normalized,
    revision,
    replayCursor: Math.max(normalized.replayCursor, target?.sequence ?? queuedTarget?.sequence ?? 0),
    current: currentTarget ? (next ?? null) : normalized.current,
    queued: currentTarget ? remaining : queued,
    // A draining item has already left current/queued. Keep it in the drain
    // so viewers which have started the pass can finish their local tail.
    draining: currentTarget
      ? withDraining({ ...normalized, draining: cleanedDraining }, currentTarget)
      : cleanedDraining,
    dismissed: [...normalized.dismissed, {
      id: messageId,
      sequence: target?.sequence ?? queuedTarget?.sequence ?? 0,
      revision,
      dismissedAt: now,
    }].slice(-MAX_DISMISSED),
  };
}

/** Resolve a source-owned dismissal to the stream identity allocated by the server. */
function dismissSourceStream(
  value: unknown,
  sourceId: string,
  now: string,
): FleetTickerStream {
  const state = parseStream(value);
  const target = [state.current, ...state.queued, ...state.draining]
    .find((entry) => entry?.sourceId === sourceId);
  return target ? dismissStream(state, target.id, now) : state;
}

/** Recover active press copy from a pre-fix drain without reviving dismissed or expired notices. */
function recoverStream(
  value: unknown,
  activeSourceIds: readonly string[],
  now: string,
): FleetTickerStream {
  const normalized = pruneExpired(parseStream(value), now);
  const active = new Set(activeSourceIds);
  const represented = new Set(
    [normalized.current, ...normalized.queued]
      .filter((entry): entry is FleetTickerMessage => entry !== null && entry.source === 'press' && entry.sourceId !== undefined)
      .map((entry) => entry.sourceId!),
  );
  const dismissed = new Set(normalized.dismissed.map((entry) => entry.id));
  const recovered = new Map<string, FleetTickerMessage>();
  for (const entry of normalized.draining) {
    if (entry.source !== 'press' || entry.sourceId === undefined ||
        !active.has(entry.sourceId) || represented.has(entry.sourceId) || dismissed.has(entry.id)) continue;
    const prior = recovered.get(entry.sourceId);
    if (!prior || entry.sequence > prior.sequence) recovered.set(entry.sourceId, entry);
  }
  if (recovered.size === 0) return normalized;
  return pruneExpired(parseStream({
    ...normalized,
    queued: queueMessages(normalized.queued, [...recovered.values()], [...recovered.values()]),
  }), now);
}

// ---------------------------------------------------------------------------
// Split fleet audiences
//
// While the fleet is split each part keeps its own stream. A part's stream is
// produced by exactly the same reducers as an unsplit fleet, fed only the
// messages that part may receive, so every handoff rule in TICKER_BEHAVIOR.md
// holds inside a part. The root fields remain the facilitator's combined view.
// ---------------------------------------------------------------------------

const FLEET_GROUP_ID = /^fleet-[1-9]\d*$/;
const MAX_SPLIT_PARTS = 32;

function parseSplit(value: unknown): FleetTickerSplit | undefined {
  if (value === undefined) return undefined;
  // A malformed split fails closed: no part reads another part's copy.
  if (!record(value) || typeof value.salt !== 'string' || value.salt.length === 0 || value.salt.length > 128 ||
      !record(value.parts)) {
    return { salt: record(value) && typeof value.salt === 'string' ? value.salt : '', sequence: 0, parts: {} };
  }
  const parts = Object.fromEntries(Object.entries(value.parts)
    .filter(([groupId, part]) => FLEET_GROUP_ID.test(groupId) && record(part))
    .slice(0, MAX_SPLIT_PARTS)
    .map(([groupId, part]) => [groupId, parseStream(part)]));
  return { salt: value.salt, sequence: nonNegativeInteger(value.sequence), parts,
    ...(typeof value.aegisGroupId === 'string' && FLEET_GROUP_ID.test(value.aegisGroupId)
      ? { aegisGroupId: value.aegisGroupId } : {}) };
}

/** Fail closed when a client or an old document supplies a malformed stream. */
export function fleetTickerState(value: unknown): FleetTickerState {
  const stream = parseStream(value);
  const split = record(value) ? parseSplit(value.split) : undefined;
  return split ? { ...stream, split } : stream;
}

function streamOnly(state: FleetTickerState): FleetTickerStream {
  const { split: _split, ...stream } = state;
  void _split;
  return stream;
}

/** Apply one per-stream reducer to the combined stream and to each part. */
function mapStreams(
  state: FleetTickerState,
  reduce: (stream: FleetTickerStream, groupId: string | null) => FleetTickerStream,
): FleetTickerState {
  const root = reduce(streamOnly(state), null);
  if (!state.split) return root;
  const parts = Object.fromEntries(Object.entries(state.split.parts)
    .map(([groupId, part]) => [groupId, reduce(part, groupId)]));
  return { ...root, split: { ...state.split, parts } };
}

function inAudience(groupId: string | null, audienceGroupId: string | undefined): boolean {
  return groupId === null || audienceGroupId === undefined || groupId === audienceGroupId;
}

/** Project deadline expiry and queued promotion without authoring a mutation. */
export function reconcileFleetTicker(value: unknown, now: string): FleetTickerState {
  return mapStreams(fleetTickerState(value), (stream) => pruneExpired(stream, now));
}

/**
 * Retire generated ATC notices, optionally retaining the current phase source.
 * With an audience, only the combined stream and that part change.
 */
export function retireAirspaceFleetTicker(
  value: unknown,
  now: string,
  keepSourceId?: string,
  audienceGroupId?: string,
): FleetTickerState {
  return mapStreams(fleetTickerState(value), (stream, groupId) => inAudience(groupId, audienceGroupId)
    ? retireAirspaceStream(stream, now, keepSourceId) : stream);
}

/**
 * Append one server-authored transmission. Priority decides whether it
 * replaces the visible current message or waits behind it; sequence order is
 * deterministic because the caller runs this reducer inside one transaction.
 * While split, a transmission with an audience reaches only that part.
 */
export function publishFleetTicker(
  sessionId: string,
  value: unknown,
  input: FleetTickerTransmission,
  now: string,
): FleetTickerState {
  const state = fleetTickerState(value);
  if (!state.split) return publishStream(sessionId, state, input, now);
  return publishFleetTickerToStreams(sessionId, state, input, now,
    (_stream, groupId) => inAudience(groupId, input.audienceGroupId));
}

/**
 * Publish one transmission into the streams a caller selects (the combined
 * stream is `null`). Every selected stream receives the same identity; while
 * split that identity is keyed so a part cannot count other parts' messages.
 */
export function publishFleetTickerToStreams(
  sessionId: string,
  value: unknown,
  input: FleetTickerTransmission,
  now: string,
  select: (stream: FleetTickerStream, groupId: string | null) => boolean,
): FleetTickerState {
  const state = fleetTickerState(value);
  if (!state.split) return select(state, null) ? publishStream(sessionId, state, input, now) : state;
  const sequence = state.split.sequence + 1;
  const id = `${sessionId}:fleet-ticker:${createHmac('sha256', state.split.salt)
    .update(String(sequence)).digest('hex').slice(0, 24)}`;
  let published = false;
  const next = mapStreams(state, (stream, groupId) => {
    if (!select(stream, groupId)) return stream;
    published = true;
    return publishStream(sessionId, stream, input, now, id);
  });
  return published && next.split ? { ...next, split: { ...next.split, sequence } } : next;
}

/** Remove a queued item immediately, or let a visible item drain once. */
export function dismissFleetTicker(
  _sessionId: string,
  value: unknown,
  messageId: string,
  now: string,
): FleetTickerState {
  return mapStreams(fleetTickerState(value), (stream) => dismissStream(stream, messageId, now));
}

/**
 * Resolve a source-owned dismissal to the stream identity allocated by the
 * server. With an audience, only the combined stream and that part change.
 */
export function dismissFleetTickerSource(
  _sessionId: string,
  value: unknown,
  sourceId: string,
  now: string,
  audienceGroupId?: string,
): FleetTickerState {
  return mapStreams(fleetTickerState(value), (stream, groupId) => inAudience(groupId, audienceGroupId)
    ? dismissSourceStream(stream, sourceId, now) : stream);
}

/** Recover active press copy from a pre-fix drain without reviving dismissed or expired notices. */
export function recoverActivePressMessages(
  value: unknown,
  activeSourceIds: readonly string[],
  now: string,
): FleetTickerState {
  // Each part recovers only from its own drain, so recovery never crosses parts.
  return mapStreams(fleetTickerState(value), (stream) => recoverStream(stream, activeSourceIds, now));
}

/**
 * The stream one reader may receive. An unsplit fleet reads the combined
 * stream; while split a reader receives only its own part, and a part with
 * no stream receives an empty one rather than any other part's copy.
 */
export function fleetTickerAudienceView(value: unknown, groupId: string): FleetTickerStream {
  const state = fleetTickerState(value);
  if (!state.split) return state;
  return state.split.parts[groupId] ?? emptyFleetTickerState();
}

/** The facilitator's combined stream, without the split audiences or their key. */
export function combinedFleetTicker(value: unknown): FleetTickerStream {
  return streamOnly(fleetTickerState(value));
}

/** True when the reader's stream still carries a live copy from this source. */
export function fleetTickerAudienceHasSource(value: unknown, groupId: string, sourceId: string): boolean {
  const view = fleetTickerAudienceView(value, groupId);
  return [view.current, ...view.queued].some((entry) => entry?.sourceId === sourceId);
}

/** True when the combined stream or any part still carries a live copy from this source. */
export function fleetTickerHasLiveSource(value: unknown, sourceId: string): boolean {
  const state = fleetTickerState(value);
  return [state, ...Object.values(state.split?.parts ?? {})].some((stream) =>
    [stream.current, ...stream.queued].some((entry) => entry?.sourceId === sourceId));
}

function isRedAlertMessage(entry: FleetTickerMessage): boolean {
  return entry.sourceId?.startsWith('red-alert:') === true;
}

/** Remove messages a part may not receive, promoting the next eligible copy. */
function filteredStream(
  stream: FleetTickerStream,
  keep: (entry: FleetTickerMessage) => boolean,
  now: string,
): FleetTickerStream {
  return pruneExpired({
    ...stream,
    current: stream.current && keep(stream.current) ? stream.current : null,
    queued: stream.queued.filter(keep),
    draining: stream.draining.filter(keep),
  }, now);
}

/** Union of parts that rejoin. A copy withdrawn in any of them stays withdrawn. */
function mergeStreams(streams: readonly FleetTickerStream[], now: string): FleetTickerStream {
  const [base, ...others] = streams;
  if (!base) return emptyFleetTickerState();
  if (others.length === 0) return base;
  const withdrawn = new Set(streams.flatMap((stream) => stream.dismissed.map(({ id }) => id)));
  const kept = filteredStream(base, (entry) => !withdrawn.has(entry.id), now);
  const present = new Set([kept.current, ...kept.queued]
    .filter((entry): entry is FleetTickerMessage => entry !== null).map(({ id }) => id));
  const additions = sortQueue(others.flatMap((stream) => [stream.current, ...stream.queued])
    .filter((entry): entry is FleetTickerMessage => entry !== null && !withdrawn.has(entry.id)))
    .filter((entry) => {
      if (present.has(entry.id)) return false;
      present.add(entry.id);
      return true;
    })
    .map((entry, index) => ({ ...entry, sequence: kept.nextSequence + index + 1 }));
  const dismissedIds = new Set<string>();
  const dismissed = streams.flatMap((stream) => stream.dismissed).filter((entry) => {
    if (dismissedIds.has(entry.id)) return false;
    dismissedIds.add(entry.id);
    return true;
  }).slice(-MAX_DISMISSED);
  const nextSequence = kept.nextSequence + additions.length;
  return pruneExpired({
    ...kept,
    revision: Math.max(...streams.map(({ revision }) => revision)) + 1,
    nextSequence,
    replayCursor: nextSequence,
    queued: queueMessages(kept.queued, additions, additions.filter(({ source }) => source === 'press')),
    dismissed,
  }, now);
}

export type FleetTickerPartition = Readonly<{
  /** Each resulting fleet group and the groups its ships or crew came from. */
  groups: readonly Readonly<{ id: string; sourceGroupIds: readonly string[] }>[];
  /** The part holding the Press Officer when a fleet first splits. */
  pressGroupId?: string;
  /** The part holding AEGIS (the Admiral's warning and Stand Down) when a fleet first splits. */
  aegisGroupId?: string;
  /** A fresh server-only key, used only when the fleet first splits. */
  salt: string;
}>;

/**
 * Follow a fleet partition. A first split seeds each part with the shared
 * history, keeping Press copy with the Press Officer's part and the Admiral's
 * copy with AEGIS's part. Further splits copy the part a group came from.
 * Parts that rejoin merge; a fleet back in one group returns to the combined
 * stream, because the communication restriction ends when the parts rejoin.
 */
export function repartitionFleetTicker(
  value: unknown,
  partition: FleetTickerPartition,
  now: string,
): FleetTickerState {
  const state = fleetTickerState(value);
  const root = streamOnly(state);
  if (partition.groups.length <= 1) return root;
  const aegis = partition.aegisGroupId === undefined ? {} : { aegisGroupId: partition.aegisGroupId };
  if (!state.split) {
    const parts = Object.fromEntries(partition.groups.map(({ id }) => [id, filteredStream(root, (entry) =>
      (entry.source !== 'press' || id === partition.pressGroupId) &&
      (!isRedAlertMessage(entry) || id === partition.aegisGroupId), now)]));
    return { ...root, split: { salt: partition.salt, sequence: 0, parts, ...aegis } };
  }
  const previous = state.split.parts;
  const parts = Object.fromEntries(partition.groups.map(({ id, sourceGroupIds }) => {
    // A continuing group keeps its own stream as the base of any merge.
    const sources = [...new Set(sourceGroupIds)].sort((left, right) =>
      Number(right === id) - Number(left === id) || left.localeCompare(right))
      .flatMap((sourceId) => previous[sourceId] ? [previous[sourceId]!] : []);
    return [id, mergeStreams(sources, now)];
  }));
  const { aegisGroupId: _previousAegis, ...kept } = state.split;
  void _previousAegis;
  return { ...root, split: { ...kept, parts, ...aegis } };
}
