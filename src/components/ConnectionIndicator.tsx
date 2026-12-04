import type { ConnectionStatus } from '@/store/useSessionStore';

// `reconnecting`: a live view is being resumed (a return to the tab). It was
// live a moment ago and is not yet confirmed again (#666).
type IndicatorStatus = ConnectionStatus | 'awaiting-cic' | 'reconnecting';

/**
 * The status light in the header.
 *
 * Colour is the fast signal, but it is never the only one: the label carries
 * the same meaning for anyone who cannot distinguish the dots, and `role`
 * "status" makes a change announce itself politely to a screen reader rather
 * than interrupting whatever the player was doing.
 */

const LABELS: Record<IndicatorStatus, string> = {
  red: 'Offline',
  yellow: 'CONNECTED',
  green: 'In session',
  'awaiting-cic': 'CONNECTED // AWAITING CIC AUTHENTICATION',
  reconnecting: 'Reconnecting',
};

const TITLES: Record<IndicatorStatus, string> = {
  red: 'Fleet link offline',
  yellow: 'Fleet link connected // no active session',
  green: 'Fleet link connected // session active',
  'awaiting-cic': 'Fleet link connected // awaiting CIC authentication',
  reconnecting: 'Reconnecting to the current session',
};

export default function ConnectionIndicator({
  status,
  sessionRecovery = false,
}: {
  status: IndicatorStatus;
  sessionRecovery?: boolean;
}) {
  const label = sessionRecovery ? 'RECONNECTING TO SESSION' : LABELS[status];
  const title = sessionRecovery ? 'Reconnecting to the current session' : TITLES[status];
  return (
    <span
      className="indicator"
      role="status"
      data-status={status}
      title={title}
    >
      <span className="indicator__dot" aria-hidden="true" />
      <span className="indicator__label">{label}</span>
    </span>
  );
}
