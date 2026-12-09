// #530 (0.6.0 S9 follow-ups): native runner checks that fail as named assertions with evidence,
// and never race the browser's own record of a reply.
import { AssertionError } from 'node:assert';
import { setTimeout as delay } from 'node:timers/promises';

/**
 * PC09 authenticated recovery: the Executive Officer's member read must carry the Maliades state,
 * and it must not carry dice rolls. Returns null when the read meets both, or the failure to report.
 */
export function maliadesMemberReadProblem(member) {
  const session = member?.session;
  if (!session || typeof session !== 'object') return 'The member read returned no session.';
  if (session.maliadesState === undefined) {
    return 'The member read carries no maliadesState, so the Maliades durability allowlist cannot be checked.';
  }
  if (JSON.stringify(session.maliadesState).includes('rolls')) return 'The member maliadesState discloses dice rolls.';
  return null;
}

/**
 * Wait until at least one member's browser has recorded a 200 reply to `name`, sent at or after
 * `since`. Two members can call at once; their transactions contend, and the session can show the
 * result before either browser records its reply, so a single read of the replies races. Either
 * member may be the one that succeeds. Fails with the replies seen if none succeeds in time.
 */
export async function awaitRecordedSuccess(members, { name, since, timeoutMs = 60_000, pollMs = 250 }) {
  const read = () => members.flatMap(member => member.callableResponses
    .filter(reply => reply.name === name && reply.at >= since)
    .map(reply => ({ member: member.label, at: reply.at, httpStatus: reply.httpStatus, error: reply.error ?? null })));
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const replies = read();
    const openedBy = replies.filter(reply => reply.httpStatus === 200).map(reply => reply.member);
    if (openedBy.length > 0) return { openedBy, replies };
    if (Date.now() >= deadline) {
      throw new AssertionError({ message: `No returning member recorded a 200 reply to ${name} within ${timeoutMs} ms ` +
        `of the check; replies seen: ${JSON.stringify(replies)}` });
    }
    await delay(pollMs);
  }
}
