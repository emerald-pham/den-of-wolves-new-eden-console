import { SHIPS, SMALL_SHIPS } from '@/data/ships';
import { SHUTTLECRAFT } from '@/data/shuttles';
import type { GameSession } from '@/types/game';

/**
 * Table parity C2 (#630): craft lost with a destroyed ship of the reader's own part. The member projection
 * carries only that part's losses (the parts of a split fleet cannot communicate). Assumption 630-A1: a craft
 * nobody held, with no living ship of its part able to take it, leaves play with the ship.
 */
export default function LostCraftNotice({ lostShuttles }: Readonly<{ lostShuttles: GameSession['lostShuttles'] }>) {
  const entries = Object.values(lostShuttles ?? {});
  if (entries.length === 0) return null;
  return (
    <section className="ship-console__lost-craft cic-frame" aria-label="Craft lost with destroyed ships">
      <p className="cic-overline">Craft lost with destroyed ships</p>
      <ul>
        {entries.map((entry) => {
          const craft = SHUTTLECRAFT.find((candidate) => candidate.id === entry.shuttleId)?.shortName ?? entry.shuttleId;
          const ship = [...SHIPS, ...SMALL_SHIPS].find((candidate) => candidate.id === entry.destroyedHostShipId)?.name ??
            entry.destroyedHostShipId;
          return <li key={entry.shuttleId}>
            Lost with the {ship}: {craft}. Nobody held it, and no ship left in your part of the fleet could take it
            aboard, so it left play with the ship.
          </li>;
        })}
      </ul>
    </section>
  );
}
