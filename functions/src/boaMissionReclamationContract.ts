/**
 * Wire shapes for the Boa mission-reclamation callables. Dependency-free so the
 * web client can import it without pulling server modules into its program.
 */
export interface BoaMissionReclamationTaskOpportunity {
  readonly id: string;
  readonly description: string;
  readonly difficulty: number | null;
  readonly criticalThreshold: number | null;
}

export interface BoaMissionReclamationWorkspaceOpportunity {
  readonly missionOpportunityId: string;
  readonly groupId: string;
  readonly chart: string;
  readonly coordinate: string;
  readonly siteCode: string;
  readonly siteName: string;
  readonly sourceCycle: number;
  readonly taskOpportunities: readonly BoaMissionReclamationTaskOpportunity[];
  readonly choiceRevision: number;
  readonly selectedTaskOpportunityId?: string;
}

/** Why a pre-deal Boa choice did not apply when its mission was dealt. */
export type BoaMissionReclamationLapseReason =
  | 'boa-control-changed' | 'recycler-unavailable' | 'recycler-not-on-mission'
  /** The stored choice no longer matches the dealt location (for example a fleet partition moved it). */
  | 'location-changed';

/** The Recycler's own choice that lapsed at this cycle's deal; the mission was dealt without it. */
export interface BoaMissionReclamationLapsedChoice {
  readonly missionOpportunityId: string;
  readonly siteName: string;
  readonly coordinate: string;
  readonly taskOpportunityId: string;
  readonly reason: BoaMissionReclamationLapseReason;
}

/** Why a fleet regroup cleared a pre-deal Boa choice on an arrival it retired (#620). */
export type BoaMissionReclamationClearReason =
  /** The arrival the regrouped fleet keeps for the site already had a Boa choice. */
  | 'kept-arrival-has-choice'
  /** The regrouped fleet already started that site's away mission. */
  | 'site-mission-started';

/** The Recycler's own choice that a fleet regroup cleared this cycle. */
export interface BoaMissionReclamationClearedChoice {
  readonly missionOpportunityId: string;
  readonly siteName: string;
  readonly coordinate: string;
  readonly taskOpportunityId: string;
  readonly reason: BoaMissionReclamationClearReason;
}

export interface BoaMissionReclamationWorkspaceReply {
  readonly status: 'available';
  readonly sessionId: string;
  readonly actorUid: string;
  readonly groupId: string;
  readonly hostShipId: string;
  readonly controlRevision: number;
  readonly cycle: number;
  readonly opportunities: readonly BoaMissionReclamationWorkspaceOpportunity[];
  readonly lapsedChoices: readonly BoaMissionReclamationLapsedChoice[];
  /** Absent from servers before #620. */
  readonly clearedChoices?: readonly BoaMissionReclamationClearedChoice[];
}

export interface BoaMissionReclamationChoiceReply {
  readonly status: 'committed' | 'replayed';
  readonly sessionId: string;
  readonly requestId: string;
  readonly missionOpportunityId: string;
  readonly taskOpportunityId: string;
  readonly choiceRevision: number;
}

/**
 * Halve the difficulty of the printed Boa reclamation opportunity, rounding
 * an odd difficulty up (owner decision, 2026-11-05; PRODUCT_MILESTONE_ASSUMPTIONS
 * PC10.2-C2). With integer card totals this is equivalent to comparing
 * against the exact half-point. The printed critical threshold is unchanged;
 * the reward replacement (one Scrap, no critical bonus) happens in rewards.
 */
export function halvedBoaReclamationDifficulty(difficulty: number): number {
  return Math.ceil(difficulty / 2);
}
