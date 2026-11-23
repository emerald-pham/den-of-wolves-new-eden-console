import { useSessionStore } from '@/store/useSessionStore';
import { normalizePressDispatch } from './pressDispatchState';
import { defaultCommandClient, expectReply, type ActionSpec, type CommandClient } from './commandClient';

/** The server answers with the dispatch collection; the desk waits for the session projection. */
type PressDispatchReply = Readonly<Record<string, unknown>>;

function pressAction(callable: string, payload: Readonly<Record<string, unknown>>): ActionSpec<PressDispatchReply> {
  return {
    callable,
    payload: { ...payload, expectedRevision: normalizePressDispatch(useSessionStore.getState().session?.pressDispatch).revision },
    offline: 'fail-fast',
    replyEchoesRequest: false,
    parseReply: (data) => typeof data === 'object' && data !== null ? data as PressDispatchReply : undefined,
  };
}

export async function publishPressDispatch(text: string, commands: CommandClient = defaultCommandClient): Promise<void> {
  await expectReply(commands.send(pressAction('publishPressDispatch', { text })));
}

export async function dismissPressDispatch(dispatchId: string, commands: CommandClient = defaultCommandClient): Promise<void> {
  await expectReply(commands.send(pressAction('dismissPressDispatch', { dispatchId })));
}
