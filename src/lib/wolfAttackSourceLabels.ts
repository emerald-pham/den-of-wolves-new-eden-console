/**
 * Readable names for the sources of committed Wolf attack results, shared by the DRADIS and the
 * attack status so a member never reads a raw source id (ticket 617).
 */
const SOURCE_LABELS: Readonly<Record<string, string>> = {
  'aegis:missile-launchers': 'AEGIS // Missile launchers',
  'aegis-missile-launchers': 'AEGIS // Missile launchers',
  'aegis-point-defence-lasers': 'AEGIS // Point defence lasers',
  'aegis-alpha-wing': 'AEGIS // Alpha Fighter Wing',
  'aegis-bravo-wing': 'AEGIS // Bravo Fighter Wing',
  'aegis-weapons': 'AEGIS // Weapons',
  'pdf-escort-wing': 'PDF Escort Wing',
  'gorgoneion-missile-array': 'Gorgoneion // Missile Array',
  'gorgoneion-force-field': 'Gorgoneion // Force Field',
  highwall: 'Highwall Cannon',
  boa: 'Boa Scrap Strike',
  maliades: 'Maliades',
  'wolf-boarding': 'Wolf boarding parties',
  'wolf-attack-damage': 'Wolf attack',
  'doctor-medical-aid': 'Doctor // Medical Aid',
  'warrior-salvage-drones': 'Warrior // Salvage Drones',
  'capybara-scrap-collection-macaw': 'Macaw // Scrap collection',
  'capybara-scrap-collection-boa': 'Boa // Scrap collection',
  'pdf-fighter-ace': 'PDF Fighter Ace',
};

/** Ship and force names the app writes in capitals. */
const ACRONYMS: Readonly<Record<string, string>> = { aegis: 'AEGIS', pdf: 'PDF' };

/** A source's readable name; an unlisted id reads as its title-cased words, never with its dashes. */
export function wolfAttackSourceLabel(sourceId: string): string {
  return SOURCE_LABELS[sourceId] ?? sourceId.split(/[:-]+/).filter(Boolean)
    .map((word) => ACRONYMS[word] ?? `${word.charAt(0).toUpperCase()}${word.slice(1)}`).join(' ');
}
