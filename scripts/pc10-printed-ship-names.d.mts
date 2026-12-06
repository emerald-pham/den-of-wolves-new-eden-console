/** The printed name the console shows for each vessel, by vessel id (#645). */
export const PRINTED_SHIP_NAMES: Readonly<Record<string, string>>;
/** The printed name for a vessel id; throws for an unknown vessel. */
export function printedShipName(shipId: string): string;
