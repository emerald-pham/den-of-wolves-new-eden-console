import { signInAnonymously } from 'firebase/auth';
import { auth } from './firebase';

/**
 * The console page's only way to start an anonymous sign-in (#461).
 *
 * Firebase signs up a new anonymous account for every sign-in that starts
 * while no user exists, even when another is already in flight. Two callers
 * at startup (the app's connect and a player's join, say) would otherwise
 * create two identities, and whichever answered last would replace the one
 * the player joined with, so the next resume is refused. Concurrent callers
 * share one in-flight sign-in, and nothing signs in while a user exists.
 */
let pendingSignIn: Promise<void> | null = null;

export function ensureSignedIn(): Promise<void> {
  const instance = auth();
  if (instance.currentUser) return Promise.resolve();
  pendingSignIn ??= signInAnonymously(instance)
    .then(() => undefined)
    .finally(() => { pendingSignIn = null; });
  return pendingSignIn;
}
