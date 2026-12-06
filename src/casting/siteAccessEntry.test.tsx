import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { currentSiteAccess, recordSiteUnlock, SITE_ACCESS_FORCE_STORAGE_KEY } from '../lib/siteAccess';
import { startCastingAfterSiteUnlock } from './siteAccessEntry';
import siteAccessFixture from '@/test/siteAccessFixture.json';

// The shared test-only password is "wolf pack 7". jsdom runs on localhost, so
// the local force-on switch turns the gate on with its hash.
const TEST_PASSWORD_HASH = siteAccessFixture.passwordHash;

function castingRoot(): HTMLElement {
  document.body.innerHTML = '<main id="casting-app"></main>';
  return document.getElementById('casting-app')!;
}

beforeEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  localStorage.setItem(SITE_ACCESS_FORCE_STORAGE_KEY, TEST_PASSWORD_HASH);
});

describe('casting companion site access', () => {
  it('shows only the site access gate and does not start casting while locked', async () => {
    const start = vi.fn(async () => undefined);
    const root = castingRoot();

    await startCastingAfterSiteUnlock(root, start, { reload: vi.fn() });

    expect(await screen.findByLabelText('Site password')).toBeInTheDocument();
    expect(screen.getByText('Ask your facilitator for the site password.')).toBeInTheDocument();
    expect(start).not.toHaveBeenCalled();
    expect(root).toBeEmptyDOMElement();
  });

  it('reloads into casting after the site unlock, which also unlocks the console', async () => {
    const user = userEvent.setup();
    const start = vi.fn(async () => undefined);
    const reload = vi.fn();
    await startCastingAfterSiteUnlock(castingRoot(), start, { reload });

    await user.type(await screen.findByLabelText('Site password'), 'WOLF PACK 7{Enter}');

    expect(reload).toHaveBeenCalledTimes(1);
    expect(currentSiteAccess().unlocked).toBe(true);
  });

  it('starts casting in place when this browser cannot store the site unlock', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    const user = userEvent.setup();
    const start = vi.fn(async () => undefined);
    const reload = vi.fn();
    const root = castingRoot();
    await startCastingAfterSiteUnlock(root, start, { reload });

    try {
      await user.type(await screen.findByLabelText('Site password'), 'wolf pack 7{Enter}');
    } finally {
      setItem.mockRestore();
    }

    // A reload would read no stored unlock and show the gate again.
    expect(reload).not.toHaveBeenCalled();
    await waitFor(() => expect(start).toHaveBeenCalledWith(root));
    expect(root).toBeVisible();
    expect(screen.queryByLabelText('Site password')).not.toBeInTheDocument();
  });

  it('starts casting straight away for a browser the console already unlocked', async () => {
    recordSiteUnlock(localStorage, TEST_PASSWORD_HASH);
    const start = vi.fn(async () => undefined);
    const root = castingRoot();

    await startCastingAfterSiteUnlock(root, start, { reload: vi.fn() });

    expect(start).toHaveBeenCalledWith(root);
    expect(screen.queryByLabelText('Site password')).not.toBeInTheDocument();
  });
});
