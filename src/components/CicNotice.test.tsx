import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CicNotice from './CicNotice';

/** Records what the page-lived notice region's ResizeObserver watches. */
const watched = new Set<Element>();
class RecordingResizeObserver {
  observe(target: Element) { watched.add(target); }
  unobserve(target: Element) { watched.delete(target); }
  disconnect() {}
}

beforeEach(() => {
  watched.clear();
  document.body.querySelector(':scope > .cic-notice-region')?.remove();
  vi.stubGlobal('ResizeObserver', RecordingResizeObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// 0.6.3 not-a-weakening review N5: the shared notice region lives for the page, so a dismissed notice must leave its
// ResizeObserver; otherwise every notice a session has shown stays watched, and held, until the page closes.
it('stops watching a corner notice once it leaves the shared region', async () => {
  const { unmount } = render(
    <CicNotice role="status" tone="caution" heading="Station lost" dismissLabel="Dismiss notice" onDismiss={() => {}}>
      <p>Choose a station again.</p>
    </CicNotice>,
  );
  const notice = screen.getByRole('status');
  await waitFor(() => expect(watched.has(notice)).toBe(true));

  unmount();

  await waitFor(() => expect(watched.has(notice)).toBe(false));
});

// 0.6.3 round 5 (R4-N1): in phone landscape the facilitator's notice region stops below the tall header and is only
// about 60 to 80px tall, so at rest it showed the heading and the message while the #692 wait line lay below. Where
// the region scrolls, it opens with the newest notice's closing line (its last line before the reference) in view,
// and it leaves a position the reader chose when the notice only re-measures.
it('opens a scrolling notice region with the newest notice\'s closing line in view, and keeps a position the reader chose', async () => {
  const resized: ResizeObserverCallback[] = [];
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { resized.push(callback); }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
  const isRegion = (element: Element) => element.classList.contains('cic-notice-region');
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) { return isRegion(this) ? 182 : 0; });
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) { return isRegion(this) ? 60 : 0; });
  // The region shows y 284-344; inside its content the wait line is at 94-136 and the reference at 144-165.
  const contentAt: Record<string, [number, number]> = {
    'Error — Wolf Communications Interception Code: resource-exhausted': [17, 38],
    'Too many reconnect requests reached the fleet link.': [45, 87],
    'It stays in session, so no reload is needed. The wait ends in about 39 seconds.': [94, 136],
    'Reference: WCI-RESOURCE-EXHAUSTED': [144, 165],
  };
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const region = document.body.querySelector<HTMLElement>(':scope > .cic-notice-region');
    if (isRegion(this)) return { top: 284, bottom: 344, height: 60 } as DOMRect;
    const at = contentAt[this.textContent ?? ''];
    if (!at || !region || this.tagName === 'ASIDE') return { top: 0, bottom: 0, height: 0 } as DOMRect;
    return { top: 284 + at[0] - region.scrollTop, bottom: 284 + at[1] - region.scrollTop, height: at[1] - at[0] } as DOMRect;
  });

  render(
    <CicNotice role="alert" tone="alert" heading="Error — Wolf Communications Interception Code: resource-exhausted"
      dismissLabel="Dismiss error" onDismiss={() => {}}>
      <span>Too many reconnect requests reached the fleet link.</span>
      <span>It stays in session, so no reload is needed. The wait ends in about 39 seconds.</span>
      <span className="cic-notice__reference">Reference: WCI-RESOURCE-EXHAUSTED</span>
    </CicNotice>,
  );
  const region = screen.getByRole('alert').parentElement!;
  await waitFor(() => expect(region.tabIndex).toBe(0));
  expect(region.scrollTop).toBe(136 - 60);

  region.scrollTop = 0;
  for (const callback of resized) callback([], {} as ResizeObserver);
  expect(region.scrollTop).toBe(0);
});
