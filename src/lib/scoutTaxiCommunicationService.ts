import type { CommandClient } from './commandClient';

export interface ScoutTaxiCommunicationContext {
  readonly sessionId: string; readonly actorUid: string; readonly groupId: string;
  readonly shuttleId: 'starlight' | 'hummingbird'; readonly cycle: number;
  readonly controlRevision: number; readonly navigationRevision: number; readonly ready: boolean;
}
export interface ScoutTaxiCommunicationReply {
  readonly status: 'committed' | 'replayed'; readonly requestId: string;
  readonly shuttleId: string; readonly targetShipId: string; readonly cycle: number;
}
/** A courier outcome. Every `message` is static client copy or normalised command guidance. */
export type ScoutTaxiCourierOutcome =
  | Readonly<{ kind: 'reply'; reply: ScoutTaxiCommunicationReply }>
  | Readonly<{ kind: 'error'; message: string }>
  | Readonly<{ kind: 'dropped' }>;

const definitive = new Set(['aborted', 'already-exists', 'failed-precondition', 'invalid-argument',
  'not-found', 'out-of-range', 'permission-denied', 'resource-exhausted', 'unauthenticated', 'unimplemented']);
const REPLY_KEYS = ['status', 'requestId', 'shuttleId', 'targetShipId', 'cycle'];
const UNCERTAIN = 'The courier result is uncertain. Retry the exact note and destination.';
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

type CourierReply = Readonly<{ status: ScoutTaxiCommunicationReply['status'] | 'not-delivered' }> &
  Omit<ScoutTaxiCommunicationReply, 'status'>;

/** Retain uncertain requests exactly; never publish a result into a changed audience. */
export function createScoutTaxiCommunicationActions(getContext: () => ScoutTaxiCommunicationContext,
  commands: CommandClient) {
  let pending: { key: string; audience: string; target: string; text: string; fields: Readonly<Record<string, unknown>> } | null = null;
  const current = () => {
    const context = getContext();
    if (!context.ready || !context.sessionId || !context.actorUid || !/^fleet-[1-9][0-9]*$/.test(context.groupId) ||
        !Number.isSafeInteger(context.cycle) || context.cycle < 1 ||
        !Number.isSafeInteger(context.controlRevision) || context.controlRevision < 0 ||
        !Number.isSafeInteger(context.navigationRevision) || context.navigationRevision < 0) {
      return undefined;
    }
    return { context, key: JSON.stringify(context) };
  };
  return { send: async (targetShipId: string, rawText: string): Promise<ScoutTaxiCourierOutcome> => {
    const text = rawText.trim();
    if (!text || rawText.length > 200) return { kind: 'error', message: 'Enter a courier note of 1 to 200 characters.' };
    if (!/^[\w-]{1,128}$/.test(targetShipId)) return { kind: 'error', message: 'Choose a courier destination ship.' };
    const live = current();
    if (!live) return { kind: 'error', message: 'Wait for the live courier holder, cycle and navigation authority.' };
    const { context, key } = live;
    const audience = JSON.stringify([context.sessionId, context.actorUid, context.groupId, context.shuttleId]);
    if (pending && (pending.audience !== audience || pending.target !== targetShipId || pending.text !== text)) {
      return { kind: 'error', message: 'An uncertain courier trip is pending. Retry the exact note and destination with the same authority.' };
    }
    const attempt = pending ?? { key, audience, target: targetShipId, text, fields: {
      shuttleId: context.shuttleId, targetShipId, text, expectedCycle: context.cycle,
      expectedControlRevision: context.controlRevision, expectedNavigationRevision: context.navigationRevision,
    } };
    const reconciling = attempt.key !== key;
    pending = attempt;
    let authorityChanged = false;
    const outcome = await commands.send<CourierReply>({
      callable: 'sendScoutTaxiCourier',
      payload: reconciling ? { ...attempt.fields, reconcileOnly: true } : attempt.fields,
      // A reconciliation retries the uncertain delivery, so it keeps that request id,
      // even when a probe is refused: the refusal says nothing about the earlier delivery.
      retryIdentity: JSON.stringify(attempt.fields),
      keepsUnknownRequestOnRefusal: true,
      parseReply: (reply, request) => {
        if (!record(reply) || Object.keys(reply).some(k => !REPLY_KEYS.includes(k)) ||
            !(reconciling ? ['replayed', 'not-delivered'] : ['committed', 'replayed']).includes(String(reply.status)) ||
            reply.requestId !== request.requestId || reply.shuttleId !== context.shuttleId ||
            reply.targetShipId !== targetShipId || reply.cycle !== attempt.fields.expectedCycle) return undefined;
        // A late receipt for a changed authority stays unsettled until the new authority reconciles it.
        if (current()?.key !== key) {
          authorityChanged = true;
          return undefined;
        }
        return reply as unknown as CourierReply;
      },
    });
    if (outcome.kind === 'dropped') return outcome;
    if (outcome.kind === 'error') {
      if (authorityChanged) return { kind: 'error', message: 'Courier authority changed. Refresh your current group.' };
      if (definitive.has(outcome.error.code) && !reconciling) {
        pending = null;
        return { kind: 'error', message: outcome.error.message };
      }
      return { kind: 'error', message: UNCERTAIN };
    }
    pending = null;
    if (outcome.reply.status === 'not-delivered') {
      return { kind: 'error', message: 'Previous courier was not delivered. Your draft is preserved. Send again with current authority.' };
    }
    return { kind: 'reply', reply: outcome.reply as ScoutTaxiCommunicationReply };
  } };
}
