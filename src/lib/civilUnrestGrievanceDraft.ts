import type { SessionDraftScope } from './sessionDraftStorage';

/** The grievance form's draft for one member, crisis and affected ship (#461 story 16). */
export function civilUnrestGrievanceDraft(
  sessionId: string | null | undefined,
  uid: string | null | undefined,
  crisisId: string,
  shipId: string,
): SessionDraftScope {
  return { kind: 'civil-unrest-grievance-draft', sessionId, uid, scope: `${crisisId}:${shipId}` };
}

export interface CivilUnrestGrievanceDraftValue {
  readonly text: string;
  readonly visibility: 'private' | 'public';
}

export function parseCivilUnrestGrievanceDraft(value: unknown): CivilUnrestGrievanceDraftValue | null {
  if (typeof value !== 'object' || value === null) return null;
  const { text, visibility } = value as Record<string, unknown>;
  return typeof text === 'string' && text.length > 0 && text.length <= 2000 &&
    (visibility === 'private' || visibility === 'public') ? { text, visibility } : null;
}
