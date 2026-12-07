import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';

/**
 * #679 round 7: the Coordination window rule every timed console callable shares. A hold that
 * still has time left keeps the window open, even past the original deadline; a hold with none
 * left, a passed deadline and an unreadable clock all close it. The deadline check runs after the
 * receipt replay, so an exact retry of a request committed in time still replays, and the
 * callable's own wrong-actor refusal still applies.
 *
 * Each callable test file passes its own in-memory transaction fake. The cases read the stored
 * session's open-airspace deadline and set the system time around it.
 */
type Fields = Record<string, unknown>;

export interface CoordinationWindowFake {
  readonly documents: Map<string, Fields>;
  readonly get: Mock;
  readonly set: Mock;
  readonly update: Mock;
}

export interface CoordinationWindowCases {
  readonly name: string;
  readonly mock: CoordinationWindowFake;
  /** Runs the callable with this payload as `uid` (the file's default actor when omitted). */
  readonly run: (data: Fields, uid?: string) => Promise<unknown>;
  /** A payload the file's fixture commits. */
  readonly command: Fields;
  /** A caller the callable must refuse whatever the clock says. */
  readonly wrongActor: Readonly<{ uid: string; code: string }>;
  readonly sessionPath?: string;
}

export function coordinationWindowCases(cases: CoordinationWindowCases): void {
  const { name, mock, run, command, wrongActor } = cases;
  const sessionPath = cases.sessionPath ?? 'sessions/s1';
  const MINUTE = 60_000;

  describe(`${name} follows the hold-aware Coordination window (#679)`, () => {
    afterEach(() => vi.useRealTimers());

    function storedPhase(): Fields {
      return mock.documents.get(sessionPath)!.turnPhase as Fields;
    }
    function deadline(): number {
      return Date.parse(storedPhase().openAirspaceEndsAt as string);
    }
    function clockAt(instant: number, timerPause?: Fields): void {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(instant));
      const phase: Fields = { ...storedPhase() };
      delete phase.timerPause;
      mock.documents.get(sessionPath)!.turnPhase = { ...phase, ...(timerPause ? { timerPause } : {}) };
    }
    function heldWith(remainingMs: number): Fields {
      return { window: 'open', remainingMs, pausedAt: new Date(deadline() - 5 * MINUTE).toISOString() };
    }
    function writes(): number {
      return mock.set.mock.calls.length + mock.update.mock.calls.length;
    }
    function expectNoWrite(requestId: string): void {
      expect(mock.set).not.toHaveBeenCalled();
      expect(mock.update).not.toHaveBeenCalled();
      expect(mock.documents.has(`${sessionPath}/commandReceipts/${requestId}`)).toBe(false);
    }

    it('accepts a new request while a hold keeps time left past the original deadline, reading before writing', async () => {
      clockAt(deadline() + 10 * MINUTE, heldWith(5 * MINUTE));
      await expect(run({ ...command, requestId: 'held-open' })).resolves.toMatchObject({ status: 'committed' });
      const firstWrite = Math.min(...mock.set.mock.invocationCallOrder, ...mock.update.mock.invocationCallOrder);
      expect(Math.max(...mock.get.mock.invocationCallOrder)).toBeLessThan(firstWrite);
    });

    it('refuses a new request once the held window has no time left, writing nothing', async () => {
      clockAt(deadline() - 10 * MINUTE, heldWith(0));
      await expect(run({ ...command, requestId: 'held-spent' })).rejects.toMatchObject({ code: 'failed-precondition' });
      expectNoWrite('held-spent');
    });

    it.each([
      ['exactly at the deadline', 0],
      ['after the deadline, before the cycle advances', 5 * MINUTE],
    ])('refuses a new request %s with no hold, writing nothing', async (_label, after) => {
      clockAt(deadline() + after);
      await expect(run({ ...command, requestId: 'late' })).rejects.toMatchObject({ code: 'failed-precondition' });
      expectNoWrite('late');
    });

    it.each([
      ['an unparseable deadline', (phase: Fields): Fields => ({ ...phase, openAirspaceEndsAt: 'not-a-timestamp' })],
      ['a held window with no readable time left', (phase: Fields): Fields => ({
        ...phase, timerPause: { window: 'open', pausedAt: new Date(deadline() - 5 * MINUTE).toISOString() },
      })],
    ])('refuses a new request when the clock is unreadable (%s), writing nothing', async (_label, unreadable) => {
      clockAt(deadline() - 10 * MINUTE);
      mock.documents.get(sessionPath)!.turnPhase = unreadable(storedPhase());
      await expect(run({ ...command, requestId: 'clockless' })).rejects.toMatchObject({ code: 'failed-precondition' });
      expectNoWrite('clockless');
    });

    // R89-N5: a well-formed Team Phase, with time left before the deadline, so only the lifted
    // airspace rule can refuse it.
    it('refuses a new request in Team Phase, before Coordination lifts the airspace, writing nothing', async () => {
      clockAt(deadline() - 10 * MINUTE);
      mock.documents.get(sessionPath)!.turnPhase = {
        ...storedPhase(), airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      };
      await expect(run({ ...command, requestId: 'team-phase' })).rejects.toMatchObject({ code: 'failed-precondition' });
      expectNoWrite('team-phase');
    });

    it('replays a request committed a millisecond before the deadline exactly after it passes', async () => {
      clockAt(deadline() - 1);
      await expect(run(command)).resolves.toMatchObject({ status: 'committed' });
      const committed = writes();
      vi.setSystemTime(new Date(deadline() + 5 * MINUTE));
      await expect(run(command)).resolves.toMatchObject({ status: 'replayed' });
      expect(writes()).toBe(committed);
    });

    it('still refuses the wrong actor while a hold keeps time left, writing nothing', async () => {
      clockAt(deadline() + 10 * MINUTE, heldWith(5 * MINUTE));
      await expect(run({ ...command, requestId: 'held-wrong-actor' }, wrongActor.uid))
        .rejects.toMatchObject({ code: wrongActor.code });
      expectNoWrite('held-wrong-actor');
    });
  });
}
