import { render, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import SiteAccessGate from '@/components/SiteAccessGate';
import { SITE_ACCESS_FORCE_STORAGE_KEY } from '@/lib/siteAccess';

// "wolf pack 7", hashed independently with Node's crypto module. jsdom runs on
// localhost, so the local force-on switch turns the gate on with this hash.
const TEST_PASSWORD_HASH = '53fc70b1aa647f248b02f5abd2b5d2e0d547c3421570537e808812877cb331d5';

// Every published review page, read from the HTML the build bundles.
const reviewPages = import.meta.glob<string>('/*-review.html', { query: '?raw', import: 'default', eager: true });
const reviewEntries = import.meta.glob('/src/*ReviewEntry.tsx');

function entryScript(html: string): string {
  const src = html.match(/<script type="module" src="([^"]+)"/)?.[1];
  if (!src) throw new Error('Review page has no module entry');
  return src;
}

function lockedGateText(): string {
  const { container, unmount } = render(
    <SiteAccessGate access={{ active: true, unlocked: false, passwordHash: TEST_PASSWORD_HASH }} />,
  );
  const text = container.textContent;
  unmount();
  return text;
}

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  localStorage.setItem(SITE_ACCESS_FORCE_STORAGE_KEY, TEST_PASSWORD_HASH);
});

describe('published review pages', () => {
  it('finds every review page the build publishes', () => {
    expect(Object.keys(reviewPages).length).toBeGreaterThanOrEqual(9);
  });

  it.each(Object.entries(reviewPages))('%s shows only the site access gate while locked', async (_page, html) => {
    const expected = lockedGateText();
    const load = reviewEntries[entryScript(html)];
    expect(load, `${entryScript(html)} is not a review entry`).toBeDefined();
    const root = document.createElement('div');
    root.id = 'root';
    document.body.append(root);

    await load!();

    await waitFor(() => expect(within(root).getByLabelText('Site password')).toBeInTheDocument());
    expect(root.textContent).toBe(expected);
  }, 60_000);
});
