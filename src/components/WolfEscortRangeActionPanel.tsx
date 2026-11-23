import { useCallback } from 'react';
import { useSessionStore } from '@/store/useSessionStore';
import type { WolfAttackMemberView } from '@/types/game';
import { useWolfAttackChoiceAuthority, useWolfAttackChoiceController } from '@/lib/wolfAttackChoiceController';
import { wolfEscortRangeAction, wolfEscortRangeRead,
  type WolfEscortRange, type WolfEscortSourceId, type WolfEscortChoiceView } from '@/lib/wolfEscortRangeService';
import { useCommandClient } from '@/lib/commandClientContext';
import { WolfFighterRangeActionPanelView } from './WolfFighterRangeActionPanel';
import { DioneMaliadesRangeActionPanelView } from './DioneMaliadesRangeActions';

export default function WolfEscortRangeActionPanel({ sourceId, range }: Readonly<{
  sourceId: WolfEscortSourceId; range: WolfEscortRange;
}>) {
  const me = useSessionStore((state) => state.me);
  const control = useSessionStore((state) => state.session?.shuttleControl?.maliades);
  const roleId = sourceId === 'maliades' ? 'dione-engineer' : 'refinery-124-pdf-colonel';
  const ownsRole = me?.role === 'player' && me.activeConsoleRoleId === roleId &&
    (me.assignedRoleId === roleId || me.seatId === roleId) &&
    (sourceId !== 'maliades' || control?.holderUid === me.uid);
  const authority = useWolfAttackChoiceAuthority('ship-crew', undefined, ownsRole);
  const commands = useCommandClient();
  // The choice controller shows a thrown error's text, so only normalised or client-authored copy is thrown.
  const read = useCallback(async () => {
    const outcome = await commands.read(wolfEscortRangeRead(range, sourceId));
    if (outcome.kind === 'error') throw new Error(outcome.error.message);
    return outcome.reply;
  }, [commands, range, sourceId]);
  const commit = useCallback(async (view: WolfEscortChoiceView, choices: Parameters<typeof wolfEscortRangeAction>[2]) => {
    const outcome = await commands.send(wolfEscortRangeAction(view, sourceId, choices));
    if (outcome.kind === 'error') throw new Error(outcome.error.message);
  }, [commands, sourceId]);
  const expectedStep = useCallback((member: WolfAttackMemberView) => member.currentStep === range, [range]);
  const readMatches = useCallback((value: WolfEscortChoiceView, member: WolfAttackMemberView) =>
    value.sessionId === member.sessionId && value.attackId === member.attackId && value.turn === member.turn &&
    value.revision === member.revision && value.range === range &&
    (sourceId === 'maliades' ? value.type === 'dione-maliades-range-action-view' : 'wingId' in value && value.wingId === sourceId), [range, sourceId]);
  const { memberView, view, busy, message, error, refresh, runMutation } = useWolfAttackChoiceController({
    authority, actor: 'ship-crew', read,
    expectedStep, readMatches,
    readFailureMessage: 'Could not refresh the current escort range choice.',
    mutationFailureMessage: 'The escort choice could not be committed. Refresh before retrying.',
  });
  if (!ownsRole || !authority.sessionId || !authority.actorReady) return null;
  const label = sourceId === 'maliades' ? 'Maliades' : 'P.D.F. Escort Fighter Wing';
  if (!authority.ready) return <section className="cic-frame" aria-label={`${label} range actions`}>
    <p role="status">Waiting for a live owner session before showing {label} actions.</p>
  </section>;
  if (!memberView || memberView.currentStep !== range) return null;
  if (!view) return <section className="cic-frame" aria-label={`${label} range actions`}>
    <p role="status">{error ?? `Checking the current ${label} range…`}</p>
    <button type="button" className="cic-action-button" disabled={busy} onClick={refresh}>Refresh escort choice</button>
  </section>;
  const displayMessage = error ?? message;
  if ('damage' in view) return <DioneMaliadesRangeActionPanelView view={view} writable={authority.ready} busy={busy}
    {...(displayMessage ? { message: displayMessage } : {})}
    onResolveMedium={(choices) => runMutation(() => commit(view, choices), 'Maliades Medium choices committed.')}
    onResolveShort={(targets) => runMutation(() => commit(view, targets), 'Maliades Short choices committed.')} />;
  return <WolfFighterRangeActionPanelView view={view} busy={busy}
    {...(displayMessage ? { message: displayMessage } : {})}
    onResolveMedium={(choices) => runMutation(() => commit(view, choices), 'PDF Medium choices committed.')}
    onResolveShort={(indexes) => runMutation(() => commit(view, indexes), 'PDF Short choices committed.')} />;
}
