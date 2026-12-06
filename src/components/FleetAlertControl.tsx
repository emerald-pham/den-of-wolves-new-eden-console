import { DEFAULT_FLEET_ALERT_MESSAGE, MAX_FLEET_ALERT_LENGTH } from '@/lib/fleetAlertMessage';
import { useEffect, useRef, useState } from 'react';
import { useConsoleAccess } from '@/lib/consoleAccess';
import { useSessionStore } from '@/store/useSessionStore';
import { fleetRedAlertAction } from '@/lib/fleetAlertService';
import { useCommandClient } from '@/lib/commandClientContext';
import { useAwayFromConsoleShip } from '@/lib/passengerBerth';
import { useSessionServerClock } from '@/lib/useServerClock';

const FLEET_ALERT_COOLDOWN_MINUTES = 10;
const FLEET_ALERT_COOLDOWN_MS = FLEET_ALERT_COOLDOWN_MINUTES * 60 * 1000;

export default function FleetAlertControl() {
  const access = useConsoleAccess();
  const session = useSessionStore((state) => state.session);
  const me = useSessionStore((state) => state.me);
  const connection = useSessionStore((state) => state.connection);
  const commands = useCommandClient();
  const defaultMessage = DEFAULT_FLEET_ALERT_MESSAGE.toUpperCase();
  const [text, setText] = useState((session?.fleetRedAlert?.text ?? defaultMessage).toUpperCase());
  const [coverOpen, setCoverOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState('');
  // The same server-time floor as the attack deadline (617-A1); the server still refuses an early alert.
  const serverNow = useSessionServerClock();
  const [now, setNow] = useState(serverNow);
  const active = session?.fleetRedAlert?.active === true;
  const lastRaisedAt = session?.fleetRedAlert?.raisedAt;
  const lastRaisedMs = lastRaisedAt ? Date.parse(lastRaisedAt) : Number.NaN;
  const lockout = !active && Number.isFinite(lastRaisedMs) && now - lastRaisedMs < FLEET_ALERT_COOLDOWN_MS;
  useEffect(() => {
    setNow(serverNow());
    if (!lockout) return;
    const timer = window.setInterval(() => setNow(serverNow()), 1000);
    return () => window.clearInterval(timer);
  }, [lockout, serverNow]);
  // #645 round 2: the alert belongs to the AEGIS's part; a passenger's session does not hold it.
  const away = useAwayFromConsoleShip('aegis', 'AEGIS');
  const authorizedRoleId = access.roleId ?? me?.activeConsoleRoleId;
  if (authorizedRoleId !== 'admiral' || typeof me?.replacementRoleId === 'string') return null;
  const lockoutMinutes = lockout
    ? Math.ceil((FLEET_ALERT_COOLDOWN_MS - (now - lastRaisedMs)) / 60_000)
    : 0;
  const cooldownNotice = lockout
    ? `${lockoutMinutes} ${lockoutMinutes === 1 ? 'MINUTE' : 'MINUTES'} REMAINING // FLEET ALERT COOLDOWN`
    : null;
  const gameplayFrozen = ['success', 'failure', 'debrief', 'closed'].includes(session?.phase ?? '');
  const unavailable = Boolean(away) || !access.writable || connection !== 'live' || gameplayFrozen;
  const execute = async (nextActive = !active) => {
    if (busy.current || unavailable) return;
    busy.current = true; setPending(true); setError('');
    try {
      const outcome = await commands.send(nextActive
        ? fleetRedAlertAction(true, text.trim().toUpperCase())
        : fleetRedAlertAction(false));
      if (outcome.kind === 'error') setError(outcome.error.message.toUpperCase());
      else if (outcome.kind === 'reply') setCoverOpen(false);
    }
    finally { busy.current = false; setPending(false); }
  };
  return <section aria-label="FLEETWIDE RED ALERT"
    className="confetti-dispenser confetti-dispenser--fleet-alert">
    <p className="confetti-dispenser__label">FLEETWIDE RED ALERT</p>
    <label className="fleet-alert-editor">ALERT MESSAGE
      <textarea rows={4} maxLength={MAX_FLEET_ALERT_LENGTH} value={text}
        disabled={pending || unavailable}
        onChange={event => setText(event.target.value.toUpperCase())} />
    </label>
    <button className="cic-action-button" type="button" disabled={pending || unavailable}
      onClick={() => setText(defaultMessage)}>RESTORE DEFAULT</button>
    {active && <button className="cic-action-button" type="button"
      disabled={!coverOpen || pending || unavailable || !text.trim() || text.trim() === (session?.fleetRedAlert?.text ?? defaultMessage).toUpperCase()}
      onClick={() => void execute(true)}>UPDATE ALERT MESSAGE</button>}
    <div className="confetti-dispenser__housing" data-open={String(coverOpen)}>
      <button className="confetti-dispenser__trigger" type="button"
        aria-label={active ? 'STAND DOWN' : 'RAISE FLEETWIDE RED ALERT'}
        disabled={!coverOpen || pending || unavailable || lockout || (!active && !text.trim())}
        onClick={() => void execute()}>
        {pending ? 'TRANSMITTING' : active ? 'STAND DOWN' : 'STAND UP'}
      </button>
      <button className="confetti-dispenser__cover" type="button"
        aria-label={`${coverOpen ? 'CLOSE' : 'OPEN'} RED ALERT COMMAND COVER`}
        aria-pressed={coverOpen}
        disabled={pending || unavailable}
        onClick={() => setCoverOpen((current) => !current)}>
        {coverOpen ? 'COVER OPEN' : 'COMMAND LOCK'}
      </button>
    </div>
    <p className="confetti-dispenser__status">
      FLEET COMMAND // {away
        ? `UNAVAILABLE ${away.toUpperCase()}`
        : gameplayFrozen
          ? 'ENDGAME EVALUATION // COMMAND FROZEN'
          : pending
            ? 'TRANSMITTING'
            : active
              ? 'ALERT ACTIVE'
              : 'STANDING BY'}
    </p>
    {cooldownNotice && <p className="confetti-dispenser__notice">{cooldownNotice}</p>}
    <p className="confetti-dispenser__notice">
      ADMIRAL AUTHORITY REQUIRED // FLEETWIDE TRANSMISSION
    </p>
    {error && <p className="confetti-dispenser__notice" role="alert">{error}</p>}
  </section>;
}
