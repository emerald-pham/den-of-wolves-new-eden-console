import { useState } from 'react';
import type { Shuttlecraft } from '@/data/shuttles';
import { findVessel } from '@/data/ships';
import { dismissPressDispatch, publishPressDispatch } from '@/lib/pressDispatchService';
import { normalizePressDispatch } from '@/lib/pressDispatchState';
import { useSessionStore } from '@/store/useSessionStore';
import { commandFailureMessage } from '@/lib/commandClient';
import { useCommandClient } from '@/lib/commandClientContext';
import PressEventLog from './PressEventLog';
import { PressDispatchDesk } from './PressDispatchDesk';

function shipLabel(shipId: string): string {
  const vessel = findVessel(shipId);
  const label = vessel && 'shortName' in vessel && typeof vessel.shortName === 'string'
    ? vessel.shortName : vessel?.name ?? shipId;
  return label.toUpperCase();
}

export default function PressDispatch({ shuttle }: {
  readonly shuttle: Pick<Shuttlecraft, 'captainRoleId' | 'operatorShort'>;
}) {
  const me = useSessionStore((state) => state.me);
  const session = useSessionStore((state) => state.session);
  const connection = useSessionStore((state) => state.connection);
  const commands = useCommandClient();
  const dispatchState = session?.pressDispatch;
  const current = normalizePressDispatch(dispatchState).dispatches;
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [dismissing, setDismissing] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const hasPressAuthority = me?.activeConsoleRoleId === shuttle.captainRoleId;
  // The independent Press desk is explicitly available during Turn 0. Keep
  // the ordinary endgame phase gates and server authority checks intact.
  const gameplayFrozen = ['success', 'failure', 'debrief', 'closed'].includes(session?.phase ?? '');
  const authorized = hasPressAuthority && !gameplayFrozen;
  // While the fleet is split, dispatches reach only the ships in Press's part.
  const reach = session?.broadcastAudience?.vesselIds.map(shipLabel);

  async function publish(): Promise<void> {
    const dispatch = text.trim();
    if (!authorized || connection !== 'live' || sending || !dispatch) return;
    setSending(true);
    setNotice('');
    try {
      await publishPressDispatch(dispatch, commands);
      setText('');
      setNotice('Dispatch transmitted');
    } catch (cause) {
      setNotice(commandFailureMessage(cause));
    } finally {
      setSending(false);
    }
  }

  async function dismiss(dispatchId: string): Promise<void> {
    if (!authorized || connection !== 'live' || sending || dismissing !== null) return;
    setDismissing(dispatchId);
    setNotice('');
    try {
      await dismissPressDispatch(dispatchId, commands);
      setNotice('Dispatch dismissed');
    } catch (cause) {
      setNotice(commandFailureMessage(cause));
    } finally {
      setDismissing(null);
    }
  }

  return (
    <PressDispatchDesk
      operatorShort={shuttle.operatorShort}
      dispatches={current}
      text={text}
      authorized={authorized}
      connectionReady={connection === 'live'}
      sending={sending}
      dismissingId={dismissing}
      notice={notice}
      {...(reach ? { reach } : {})}
      status={gameplayFrozen
        ? 'Endgame evaluation // gameplay dispatches frozen'
        : !authorized ? 'Press Officer authority required' : ''}
      eventLog={<PressEventLog />}
      onTextChange={(value) => {
        setText(value);
        setNotice('');
      }}
      onPublish={() => void publish()}
      onDismiss={(dispatchId) => void dismiss(dispatchId)}
    />
  );
}
