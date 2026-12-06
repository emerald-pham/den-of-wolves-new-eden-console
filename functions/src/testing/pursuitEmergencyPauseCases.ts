import { describe, expect, it } from 'vitest';
import type { CoordinationWindowCases } from './coordinationWindowCases';

/**
 * #679 round 11: the pursuit emergency pause every crew console callable shares. While a pursuit
 * emergency window is open, a new request is refused with the server's own pause line and writes
 * nothing; the callable's wrong-actor refusal still applies; an exact retry of a request committed
 * before the pause opened still replays; and once the window closes a new request commits again,
 * reading before writing.
 *
 * Each callable test file passes its own in-memory transaction fake, as with
 * `coordinationWindowCases`, and a fixture that commits `command` as the default actor.
 */
type Fields = Record<string, unknown>;

export const PURSUIT_EMERGENCY_AWAITING_LINE =
  'Gameplay is paused while the facilitator decides whether to offer an emergency jump.';
export const PURSUIT_EMERGENCY_OFFERED_LINE =
  'Gameplay is paused until pursuit drops below 10. The facilitator offered an emergency jump; take it from a Jump Drive console.';

export function pursuitEmergencyPauseCases(cases: CoordinationWindowCases): void {
  const { name, mock, run, command, wrongActor } = cases;
  const sessionPath = cases.sessionPath ?? 'sessions/s1';

  describe(`${name} pauses with the fleet for a pursuit emergency (#679)`, () => {
    function session(): Fields {
      return mock.documents.get(sessionPath)!;
    }
    function openWindow(status: 'awaiting-gm-decision' | 'offered'): void {
      const cycle = session().currentTurn;
      session().pursuitEmergencyWindow = {
        type: 'pursuit-emergency-window', status,
        cycle: Number.isSafeInteger(cycle) && (cycle as number) >= 1 ? cycle : 1,
        openedAt: '2026-09-30T16:59:00.000Z',
      };
    }
    function closeWindow(): void {
      delete session().pursuitEmergencyWindow;
    }
    function writes(): number {
      return mock.set.mock.calls.length + mock.update.mock.calls.length;
    }
    function expectNoWrite(requestId: string): void {
      expect(mock.set).not.toHaveBeenCalled();
      expect(mock.update).not.toHaveBeenCalled();
      expect(mock.documents.has(`${sessionPath}/commandReceipts/${requestId}`)).toBe(false);
    }

    it('refuses a new request while the facilitator decides, with the pause line, writing nothing', async () => {
      openWindow('awaiting-gm-decision');
      await expect(run({ ...command, requestId: 'paused-awaiting' }))
        .rejects.toMatchObject({ code: 'failed-precondition', message: PURSUIT_EMERGENCY_AWAITING_LINE });
      expectNoWrite('paused-awaiting');
    });

    it('refuses a new request once an emergency jump is offered, with the offered line, writing nothing', async () => {
      openWindow('offered');
      await expect(run({ ...command, requestId: 'paused-offered' }))
        .rejects.toMatchObject({ code: 'failed-precondition', message: PURSUIT_EMERGENCY_OFFERED_LINE });
      expectNoWrite('paused-offered');
    });

    it('still refuses the wrong actor while the fleet is paused, writing nothing', async () => {
      openWindow('awaiting-gm-decision');
      await expect(run({ ...command, requestId: 'paused-wrong-actor' }, wrongActor.uid))
        .rejects.toMatchObject({ code: wrongActor.code });
      expectNoWrite('paused-wrong-actor');
    });

    it('replays a request committed before the pause opened exactly, writing nothing more', async () => {
      await expect(run(command)).resolves.toMatchObject({ status: 'committed' });
      const committed = writes();
      openWindow('awaiting-gm-decision');
      await expect(run(command)).resolves.toMatchObject({ status: 'replayed' });
      expect(writes()).toBe(committed);
    });

    it('takes a new request again once the window closes, reading before writing', async () => {
      openWindow('offered');
      await expect(run({ ...command, requestId: 'while-paused' })).rejects.toMatchObject({ code: 'failed-precondition' });
      closeWindow();
      await expect(run({ ...command, requestId: 'after-pause' })).resolves.toMatchObject({ status: 'committed' });
      const firstWrite = Math.min(...mock.set.mock.invocationCallOrder, ...mock.update.mock.invocationCallOrder);
      expect(Math.max(...mock.get.mock.invocationCallOrder)).toBeLessThan(firstWrite);
    });
  });
}
