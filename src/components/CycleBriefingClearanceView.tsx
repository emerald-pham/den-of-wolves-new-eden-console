import {useEffect, useState, type Ref} from 'react';
import CycleBriefingGmAccess from './CycleBriefingGmAccess';

/** Presentation shared by the real held clock and the isolated owner review. */
export default function CycleBriefingClearanceView({online, clearing, error = '', onClear, buttonRef}: {
  readonly online: boolean;
  readonly clearing: boolean;
  readonly error?: string;
  readonly onClear: () => void;
  readonly buttonRef?: Ref<HTMLButtonElement>;
}) {
  return <section className="turn-interstitial-clear cic-frame" aria-label="Cycle briefing clearance">
    <p role="status">Cycle clock held // preserved time resumes when this briefing clears.</p>
    <button ref={buttonRef} className="cic-action-button" type="button" disabled={!online || clearing} onClick={onClear}>
      {clearing ? 'Clearing cycle briefing…' : 'Clear cycle briefing // resume clock'}
    </button>
    {!online && <p>Reconnect to clear the briefing.</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

/** What a device without the clear control reads while the facilitator holds the briefing. */
export function CycleBriefingHoldNotice({noticeRef, stationHeld = false}: {
  readonly noticeRef?: Ref<HTMLElement>;
  /** This device is seated or cast at a core station, so GM access does not give it the clear control. */
  readonly stationHeld?: boolean;
}) {
  // Mount the live region empty, then fill it, so screen readers announce the hold.
  const [announced, setAnnounced] = useState(false);
  useEffect(() => setAnnounced(true), []);
  return <section ref={noticeRef} tabIndex={-1} className="turn-interstitial-notice cic-frame" aria-label="Cycle briefing hold">
    <p role="status">{announced
      ? 'Cycle clock held // the facilitator clears this briefing to resume the clock. Stand by.' : ''}</p>
    <CycleBriefingGmAccess stationHeld={stationHeld} />
  </section>;
}
