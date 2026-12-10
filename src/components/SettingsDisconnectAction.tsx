import { useEffect, useState } from 'react';

/** The same confirmed Settings exit is used in live play and the local review scene. */
export default function SettingsDisconnectAction({
  joinCode,
  queued = false,
  holdsShuttle = false,
  onDisconnect,
}: {
  readonly joinCode: string;
  readonly queued?: boolean;
  /** #596 (596-A11): Disconnect is a Leave, so a held shuttle is not kept if its ship is destroyed meanwhile. */
  readonly holdsShuttle?: boolean;
  readonly onDisconnect: () => void;
}) {
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (queued) setConfirming(false);
  }, [queued]);

  return <>
    <p>Disconnect this device from session {joinCode}.</p>
    {/* Round 3 (risk review R2-B2): a parked craft's custody still names its departed holder, so no "no holder". */}
    {holdsShuttle && <p>Disconnect counts as leaving the session. If a ship carrying a shuttle you hold is destroyed
      before you rejoin, the shuttle docks at another ship instead of staying with you, or is lost with its ship.</p>}
    <button
      className="settings-dialog__disconnect cic-action-button cic-action-button--confirm"
      type="button"
      disabled={queued}
      style={confirming
        ? { color: 'var(--cic-danger)', borderColor: 'var(--cic-danger)' }
        : undefined}
      onBlur={() => setConfirming(false)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        setConfirming(false);
      }}
      onClick={() => {
        if (!confirming) {
          setConfirming(true);
          return;
        }
        setConfirming(false);
        onDisconnect();
      }}
    >
      {queued ? 'Disconnect queued' : confirming ? 'ARE YOU SURE?' : 'Disconnect'}
    </button>
  </>;
}
