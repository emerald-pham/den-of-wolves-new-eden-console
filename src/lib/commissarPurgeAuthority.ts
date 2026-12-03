import type { CommissarPurgeAuthority, GameSession, Player } from '@/types/game';

export function commissarPurgeAuthorityIsCurrent(
  authority: CommissarPurgeAuthority,
  session: GameSession | null,
  player: Player | null,
): boolean {
  if (!session || !player || authority.sessionId !== session.id || player.role !== 'player' ||
      player.replacementStatus != null) return false;
  if (authority.role === 'commissar') {
    return player.replacementRoleId === 'commissar' && player.activeConsoleRoleId === null;
  }
  if (player.activeConsoleRoleId !== authority.captainRoleId ||
      (player.replacementRoleId !== null && player.replacementRoleId !== authority.captainRoleId) ||
      !authority.shipId || !session.activeVesselIds?.includes(authority.shipId)) return false;
  const expectedCaptainRole = authority.shipId === 'aegis'
    ? 'admiral' : `${authority.shipId}-captain`;
  return authority.captainRoleId === expectedCaptainRole;
}

type ConsentBasis = { readonly unrest: number; readonly survivors: number };

function nonNegative(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

/** #623: a projected consent's unrest and survivors, both or neither. */
export function commissarConsentBasis(unrest: unknown, survivors: unknown): ConsentBasis | Record<string, never> {
  return nonNegative(unrest) && nonNegative(survivors) ? { unrest, survivors } : {};
}

/** The captain view's `consentUnrest` and `consentSurvivors`, both or neither. */
export function captainConsentBasis(
  unrest: unknown,
  survivors: unknown,
): { readonly consentUnrest: number; readonly consentSurvivors: number } | Record<string, never> {
  return nonNegative(unrest) && nonNegative(survivors) ? { consentUnrest: unrest, consentSurvivors: survivors } : {};
}

/**
 * #623: mirrors the server. A consent holds while the ship's unrest and
 * survivors are those it was given at, whatever else the ship's writes change;
 * a consent projected without them (stored before 0.5.93) holds only at its
 * vessel revision. The server stays the authority: a purge it refuses changes
 * nothing.
 */
export function commissarConsentHolds(
  consent: {
    readonly vesselRevision?: number | undefined;
    readonly unrest?: number | undefined;
    readonly survivors?: number | undefined;
  },
  session: GameSession,
  shipId: string,
): boolean {
  if (consent.unrest === undefined || consent.survivors === undefined) {
    return consent.vesselRevision === (session.vesselActionRevisions?.[shipId] ?? 0);
  }
  return session.shipUnrest?.[shipId] === consent.unrest && session.shipSurvivors?.[shipId] === consent.survivors;
}
