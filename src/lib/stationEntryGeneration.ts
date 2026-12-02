/**
 * Which station entry is current (#461, client review finding 3). A newer
 * entry, a station release, or leaving the console route that asked for the
 * station ends a waiting or retrying entry. Kept apart from the session
 * service so a console route can cancel its own entry on unmount.
 */
let generation = 0;
let currentRoleId: string | null = null;

/** Start an entry for `roleId`; it stays current until superseded or cancelled. */
export function beginStationEntry(roleId: string): number {
  generation += 1;
  currentRoleId = roleId;
  return generation;
}

export function stationEntryIsCurrent(entry: number): boolean {
  return entry === generation;
}

/** The latest entry's generation, so a console route can tell whether its own entry is still current. */
export function latestStationEntry(): number {
  return generation;
}

/** End whatever entry is current (a station release). */
export function supersedeStationEntry(): void {
  generation += 1;
}

/** The console route for `roleId` was left: end the current entry if it is that route's. */
export function cancelStationEntry(roleId?: string): void {
  if (roleId === undefined || roleId === currentRoleId) generation += 1;
}
