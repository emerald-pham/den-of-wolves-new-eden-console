import type { ArbourVision, FacilitatorRuleCall } from '@/types/game';
import type { SessionDraftScope } from './sessionDraftStorage';

/**
 * The facilitator's own form drafts for the queued text commands (#620, from
 * #616): an expired census note, rule call, Wolf Cult intelligence delivery or
 * Arbour vision comes back here for the same session and facilitator, never
 * sent. Restoring only refills the form; the facilitator still sends it.
 */
export type FacilitatorTextDraftScope =
  | `census-note:${string}`
  | 'rule-call'
  | 'wolf-cult-intelligence'
  | 'arbour-vision';

export function facilitatorTextDraft(
  sessionId: string | null | undefined,
  uid: string | null | undefined,
  scope: FacilitatorTextDraftScope,
): SessionDraftScope {
  return { kind: 'facilitator-text-draft', sessionId, uid, scope };
}

function text(value: unknown, max: number, allowEmpty = false): value is string {
  return typeof value === 'string' && value.length <= max && (allowEmpty || value.length > 0);
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export interface CensusNoteDraft { readonly note: string }

export function parseCensusNoteDraft(value: unknown): CensusNoteDraft | null {
  const raw = record(value);
  return raw && text(raw.note, 240) ? { note: raw.note } : null;
}

export interface RuleCallDraft {
  readonly ambiguity: string;
  readonly source: string;
  readonly decision: string;
  readonly audience: FacilitatorRuleCall['audience'];
  readonly recipientUid?: string;
}

export function parseRuleCallDraft(value: unknown): RuleCallDraft | null {
  const raw = record(value);
  if (!raw || !text(raw.ambiguity, 240, true) || !text(raw.source, 240, true) || !text(raw.decision, 500, true) ||
      (raw.audience !== 'gm-only' && raw.audience !== 'selected-player') ||
      (raw.recipientUid !== undefined && !text(raw.recipientUid, 128))) return null;
  return {
    ambiguity: raw.ambiguity, source: raw.source, decision: raw.decision, audience: raw.audience,
    ...(typeof raw.recipientUid === 'string' ? { recipientUid: raw.recipientUid } : {}),
  };
}

export interface WolfCultIntelligenceDraft {
  readonly fortressCoordinate: string;
  readonly suppliesCoordinate: string;
  readonly agentUid: string;
  readonly codeWord: string;
}

export function parseWolfCultIntelligenceDraft(value: unknown): WolfCultIntelligenceDraft | null {
  const raw = record(value);
  return raw && text(raw.fortressCoordinate, 16, true) && text(raw.suppliesCoordinate, 16, true) &&
    text(raw.agentUid, 128, true) && text(raw.codeWord, 80, true)
    ? { fortressCoordinate: raw.fortressCoordinate, suppliesCoordinate: raw.suppliesCoordinate,
      agentUid: raw.agentUid, codeWord: raw.codeWord }
    : null;
}

export interface ArbourVisionDraft {
  readonly targetUid: string;
  readonly kind: ArbourVision['kind'];
  readonly text: string;
}

const ARBOUR_KINDS: readonly string[] = ['location', 'danger', 'suspicion'] satisfies readonly ArbourVision['kind'][];

export function parseArbourVisionDraft(value: unknown): ArbourVisionDraft | null {
  const raw = record(value);
  return raw && text(raw.targetUid, 128) && typeof raw.kind === 'string' && ARBOUR_KINDS.includes(raw.kind) &&
    text(raw.text, 240)
    ? { targetUid: raw.targetUid, kind: raw.kind as ArbourVision['kind'], text: raw.text }
    : null;
}
