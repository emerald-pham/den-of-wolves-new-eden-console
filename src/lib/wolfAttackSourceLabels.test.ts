import { describe, expect, it } from 'vitest';
import { wolfAttackSourceLabel } from './wolfAttackSourceLabels';

// #617 round 3: a committed Wolf attack result names its source readably on the DRADIS and the
// attack status. Every source the server commits has a name; an unlisted one still reads as a
// title-cased name, never as lowercase id words.
describe('wolfAttackSourceLabel', () => {
  it('names the PDF Fighter Ace, a source the server commits', () => {
    expect(wolfAttackSourceLabel('pdf-fighter-ace')).toBe('PDF Fighter Ace');
  });

  it('reads an unlisted source as a title-cased name', () => {
    expect(wolfAttackSourceLabel('relay-gunship')).toBe('Relay Gunship');
    expect(wolfAttackSourceLabel('aegis:flak-battery')).toBe('AEGIS Flak Battery');
  });
});
