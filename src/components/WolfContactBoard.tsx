import type { WolfAttackMemberContact, WolfAttackMemberLockedRange } from '@/types/game';
import {
  COMMANDER_DIAL_PENDING_NOTE, contactEffectText, contactSummaryText, lockedRollText, rangeTitle,
} from '@/lib/wolfContactCopy';
import './WolfContactBoard.css';

/**
 * #659 E5 / table parity C3-L: the Wolf ship cards on the battle table, as the
 * server publishes them to the attacked part.
 */
export function WolfContactList({ contacts, range, dialPendingContactIds }: Readonly<{
  contacts: readonly WolfAttackMemberContact[];
  /** The current range step, when there is one. */
  range: string | null;
  /** D4-3: contacts with a pending Commander dial, on an operator's panel only. */
  dialPendingContactIds?: ReadonlySet<string>;
}>) {
  return (
    <ul className="wolf-contact-board" aria-label="Wolf contacts">
      {contacts.map((contact) => {
        const effect = range ? contactEffectText(contact, range) : null;
        return (
          <li key={contact.contactId} data-destroyed={String(contact.destroyed)}>
            <span>{contactSummaryText(contact)}</span>
            {effect && <span className="wolf-contact-board__effect">{effect}</span>}
            {dialPendingContactIds?.has(contact.contactId) &&
              <span className="wolf-contact-board__effect">{COMMANDER_DIAL_PENDING_NOTE}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** C3-L: the faces of each locked range, from every source that rolled at it (N6). Callers pass only locked ranges. */
export function WolfLockedDiceList({ lockedDice, showRange = true }: Readonly<{
  lockedDice: readonly WolfAttackMemberLockedRange[];
  showRange?: boolean;
}>) {
  const lines = lockedDice.flatMap(({ range, dice }) => dice.map((roll) => ({
    key: `${range}-${roll.actionId}`,
    text: `${showRange ? `${rangeTitle(range)}: ` : ''}${lockedRollText(roll, range)}`,
  })));
  if (lines.length === 0) return null;
  return (
    <ul className="wolf-contact-board wolf-contact-board--dice" aria-label="Locked dice">
      {lines.map(({ key, text }) => <li key={key}>{text}</li>)}
    </ul>
  );
}
