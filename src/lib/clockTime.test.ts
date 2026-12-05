import { describe, expect, it } from 'vitest';
import { clockTime } from './clockTime';

// #617: one clock for every Wolf attack screen. A server instant reads as the reader's local
// clock time (as PdfNewsRelayAuditLog, FleetGroupPanel and GmStarmapModule show times), never as
// an ISO token that splits mid-word on a narrow phone.
describe('clockTime', () => {
  it('reads a server instant as a local clock time that keeps its seconds', () => {
    const time = clockTime('2026-10-04T10:07:05.000Z');
    expect(time).toMatch(/^\d{1,2}[:.]\d{2}[:.]05(\s?[AaPp]\.?\s?[Mm]\.?)?$/u);
    expect(time).not.toMatch(/2026|T10|Z|UTC/);
  });

  it('says the time is unavailable rather than printing an invalid date', () => {
    expect(clockTime('not an instant')).toBe('Time unavailable');
  });
});
