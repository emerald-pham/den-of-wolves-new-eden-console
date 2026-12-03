import { useLayoutEffect, type ReactNode } from 'react';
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
  /**
   * A standing notice the player must act beside: while it is shown, the page
   * may reserve `--cic-notice-clearance` below its content so nothing stays
   * under the notice (#461 story 49).
   */
  readonly reserveSpace?: boolean;
}

const CLEARANCE = '--cic-notice-clearance';

/** Publishes how far the notice region reaches up from the bottom of the viewport. */
function useNoticeClearance(active: boolean): void {
  useLayoutEffect(() => {
    if (!active) return;
    const region = noticeRegion();
    const root = document.documentElement;
    const update = () => {
      const top = region.getBoundingClientRect().top;
      root.style.setProperty(CLEARANCE, `${Math.max(0, Math.ceil(window.innerHeight - top))}px`);
    };
    update();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
    observer?.observe(region);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      root.style.removeProperty(CLEARANCE);
    };
  }, [active]);
}

/** The shared square CIC corner notice: heading, body lines and a 44px dismiss control. */
export default function CicNotice({
  role, tone, heading, dismissLabel, onDismiss, children, reserveSpace = false,
}: CicNoticeProps) {
  useNoticeClearance(reserveSpace);
  return createPortal(
    <aside className="cic-notice cic-frame" data-tone={tone} role={role}>
      <strong>{heading}</strong>
      {children}
      <button type="button" aria-label={dismissLabel} onClick={onDismiss}>×</button>
    </aside>,
    noticeRegion(),
  );
}
