import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { useCanReadLiveSession } from './useCanReadLiveSession';

function setBrowserOnline(online: boolean): void {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: online });
}

describe('useCanReadLiveSession (#682 N3)', () => {
  beforeEach(() => {
    setBrowserOnline(true);
    useSessionStore.setState({ connection: 'live', sessionSnapshotFreshness: 'server' });
  });

  afterEach(() => {
    setBrowserOnline(true);
  });

  it('says a read can go while the view is live and the browser is online', () => {
    const { result } = renderHook(() => useCanReadLiveSession());
    expect(result.current).toBe(true);
  });

  it('holds the read while the view is live but the browser is offline, and allows it once the browser is back online', () => {
    setBrowserOnline(false);
    const { result } = renderHook(() => useCanReadLiveSession());
    expect(result.current).toBe(false);

    act(() => {
      setBrowserOnline(true);
      window.dispatchEvent(new Event('online'));
    });
    expect(result.current).toBe(true);
  });

  it('turns false when the browser goes offline under a live view', () => {
    const { result } = renderHook(() => useCanReadLiveSession());
    act(() => {
      setBrowserOnline(false);
      window.dispatchEvent(new Event('offline'));
    });
    expect(result.current).toBe(false);
  });
});
