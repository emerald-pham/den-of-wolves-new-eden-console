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
