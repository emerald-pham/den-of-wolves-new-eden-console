import { useSessionStore } from '@/store/useSessionStore';

/**
 * The member's current connection generation, for keying a live listener.
 *
 * While every member is away the server expires them, and Firestore rules
 * then deny member-scoped listeners, which ends them. Each accepted resume
 * issues a new connection generation, so a listener effect that depends on
 * this value reopens once per accepted resume. A listener the member is not
 * entitled to is therefore retried at most once per accepted resume.
 * Effects should keep what they already show while the reopened listener
 * loads, and reset local input only when the session or member changes.
 */
export function useResumeGeneration(): number | undefined {
  return useSessionStore((state) => state.me?.connectionGeneration);
}
