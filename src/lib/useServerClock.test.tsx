import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession } from '@/types/game';
import * as serverClock from './useServerClock';

// #617 round 2 (617-A1 extension, 0.5.99): one server-time floor for every countdown and every
// one-time airspace gate. The session's server-written `updatedAt` is the reference, measured from
// the moment it reached this device, not from the moment a view first looked at it.
const initialStore = useSessionStore.getState();
const at = (iso: string) => Date.parse(iso);

beforeEach(() => {
  // This device's clock reads 12:00:00 when the session arrives; the server already reads 12:03:00.
  vi.useFakeTimers({ now: new Date('2026-09-07T12:00:00.000Z') });
  useSessionStore.setState({ session: { updatedAt: '2026-09-07T12:03:00.000Z' } as unknown as GameSession });
});

afterEach(() => {
  vi.useRealTimers();
  useSessionStore.setState(initialStore, true);
});

it('gives services the same floor without a hook: the server time plus the time since it arrived', () => {
  vi.advanceTimersByTime(30_000);
  expect(serverClock.sessionServerNow()).toBe(at('2026-09-07T12:03:30.000Z'));
});

it('keeps the device clock without a server time, or when the device already runs ahead', () => {
  useSessionStore.setState({ session: null });
  expect(serverClock.sessionServerNow()).toBe(at('2026-09-07T12:00:00.000Z'));
  useSessionStore.setState({ session: { updatedAt: '2026-09-07T11:59:00.000Z' } as unknown as GameSession });
  expect(serverClock.sessionServerNow()).toBe(at('2026-09-07T12:00:00.000Z'));
});

it('counts from the moment the server time arrived, even for a view that mounts later', () => {
  vi.advanceTimersByTime(30_000);
  const { result } = renderHook(() => serverClock.useSessionServerClock());
  expect(result.current()).toBe(at('2026-09-07T12:03:30.000Z'));
});
