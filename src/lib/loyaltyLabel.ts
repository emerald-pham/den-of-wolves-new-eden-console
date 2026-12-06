/** Printed loyalty card titles, keyed by the stored kind (#645: never shown as the raw kind). */
const LOYALTY_LABELS: Readonly<Record<string, string>> = {
  'fleet-loyalist': 'Fleet Loyalist',
  'wolf-agent': 'Wolf Agent',
  'universal-arbour': 'Universal Arbour',
  'wolf-cult': 'Wolf Cult',
  friend: 'Friend',
  'intelligence-agent': 'Intelligence Agent',
  arbour: 'Arbour',
  cult: 'Cult',
  android: 'Android',
};

export function loyaltyKindLabel(kind: string): string {
  return LOYALTY_LABELS[kind] ?? kind.replace(/[-_]/g, ' ');
}
