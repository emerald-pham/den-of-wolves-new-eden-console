import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

const REGION_CLASS = 'cic-notice-region';

/**
 * Every corner notice shares one fixed region, created on first use, so notices
 * raised by unrelated parts of the console stack in arrival order instead of
 * being positioned independently on top of each other.
 */
function noticeRegion(): HTMLElement {
  const existing = document.body.querySelector<HTMLElement>(`:scope > .${REGION_CLASS}`);
  if (existing) return existing;
  const region = document.createElement('div');
  region.className = REGION_CLASS;
  document.body.append(region);
  return region;
}

interface CicNoticeProps {
  /** `alert` for a failure the player should hear now, `status` for a standing state. */
  readonly role: 'alert' | 'status';
  /** `alert` paints the heading in the danger colour; `caution` in amber. */
  readonly tone: 'alert' | 'caution';
  readonly heading: ReactNode;
  readonly dismissLabel: string;
  readonly onDismiss: () => void;
  readonly children: ReactNode;
}

/** The shared square CIC corner notice: heading, body lines and a 44px dismiss control. */
export default function CicNotice({ role, tone, heading, dismissLabel, onDismiss, children }: CicNoticeProps) {
  return createPortal(
    <aside className="cic-notice cic-frame" data-tone={tone} role={role}>
      <strong>{heading}</strong>
      {children}
      <button type="button" aria-label={dismissLabel} onClick={onDismiss}>×</button>
    </aside>,
    noticeRegion(),
  );
}
