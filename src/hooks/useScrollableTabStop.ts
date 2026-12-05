import { useEffect, useState } from 'react';

/**
 * A region that scrolls on its own takes a Tab stop only while it can scroll:
 * there a keyboard user reaches and scrolls it (Safari's Option-Tab skips a
 * scroller that takes no focus); elsewhere it costs no extra Tab press.
 * `axis` names the direction it scrolls in: 'block' (down) or 'inline' (sideways).
 */
export function useScrollableTabStop<T extends HTMLElement>(axis: 'block' | 'inline' = 'block') {
  const [element, setElement] = useState<T | null>(null);
  const [scrolls, setScrolls] = useState(false);

  useEffect(() => {
    if (!element) return undefined;
    const measure = () => setScrolls(axis === 'inline'
      ? element.scrollWidth > element.clientWidth + 1
      : element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    // The region and each part of it: a part growing changes how far it scrolls.
    const resize = new ResizeObserver(measure);
    const observeParts = () => {
      resize.observe(element);
      for (const part of element.children) resize.observe(part);
    };
    observeParts();
    const parts = new MutationObserver(() => {
      observeParts();
      measure();
    });
    parts.observe(element, { childList: true });
    return () => {
      resize.disconnect();
      parts.disconnect();
    };
  }, [element, axis]);

  return { ref: setElement, tabIndex: scrolls ? 0 : undefined } as const;
}
