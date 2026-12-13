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
  keepScrollableTabStop(region);
  return region;
}

/**
 * The shared region scrolls on its own where its notices outgrow it (200% text on a phone or in short
 * landscape, or under a facilitator's tall header). While it can scroll it is a named Tab stop, so a keyboard
 * user reaches and scrolls it, in Safari too (Option-Tab skips a scroller that takes no focus); elsewhere it
 * costs no Tab press (#617, 0.6.2 typography review S1). The region lives for the page, so its observers do too.
 *
 * It re-measures when a notice changes size, when the root's style changes (the header publishes its height
 * there, which caps the region on a facilitator's short screen) and when the window resizes, in the next frame.
 * It does not observe the region itself: the region sits shallower than the header, so a ResizeObserver on it
 * that the header's height change resized again in the same frame left WebKit reporting a ResizeObserver loop.
 *
 * Where it scrolls, it opens with the newest notice's closing line (its last line before the reference: the #692
 * wait line, say) in view: when it starts to scroll, when a notice arrives and when its own height changes, never
 * when a notice only re-measures, so a position the reader chose stays (#617, 0.6.3 round 5 R4-N1). In phone
 * landscape the facilitator's region is only a few lines tall below the header, and showed the heading instead.
 */
function keepScrollableTabStop(region: HTMLElement): void {
  if (typeof ResizeObserver === 'undefined') return;
  let scrolled = false;
  let arrived = false;
  let height = -1;
  const closingLine = (): Element | undefined => {
    const notice = region.lastElementChild;
    const lines = notice ? [...notice.children].filter((part) => !part.matches('button, .cic-notice__reference')) : [];
    return lines.at(-1);
  };
  const revealClosingLine = () => {
    const line = closingLine();
    if (!line) return;
    const view = region.getBoundingClientRect();
    const below = line.getBoundingClientRect().bottom - view.bottom;
    if (below > 0) region.scrollTop += below;
    const above = view.top - line.getBoundingClientRect().top;
    if (above > 0) region.scrollTop -= above;
  };
  const measure = () => {
    // The region is never shorter than the newest notice's closing line, so that line can show whole at rest (the
    // stylesheet's floor reads it). The line's height depends on the region's width, not its height, so this settles.
    const closing = closingLine()?.getBoundingClientRect().height ?? 0;
    region.style.setProperty('--cic-notice-closing-line', `${Math.ceil(closing) + 1}px`);
    const scrolls = region.scrollHeight > region.clientHeight + 1;
    if (scrolls) {
      region.tabIndex = 0;
      region.setAttribute('role', 'region');
      region.setAttribute('aria-label', 'Notices');
      if (!scrolled || arrived || region.clientHeight !== height) revealClosingLine();
    } else {
      region.removeAttribute('tabindex');
      region.removeAttribute('role');
      region.removeAttribute('aria-label');
    }
    scrolled = scrolls;
    arrived = false;
    height = region.clientHeight;
  };
  let frame = 0;
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      measure();
    });
  };
  const resize = new ResizeObserver(schedule);
  const observeParts = () => {
    for (const part of region.children) resize.observe(part);
  };
  observeParts();
  new MutationObserver((records) => {
    // A dismissed notice leaves the observer, so the page-lived region holds no notice it no longer shows.
    for (const record of records) {
      for (const node of record.removedNodes) if (node instanceof Element) resize.unobserve(node);
      if (record.addedNodes.length > 0) arrived = true;
    }
    observeParts();
    schedule();
  }).observe(region, { childList: true });
  new MutationObserver(schedule).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  window.addEventListener('resize', schedule);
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
