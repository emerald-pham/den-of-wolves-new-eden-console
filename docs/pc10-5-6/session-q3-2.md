# Lane session: Q3.2 secret roll evidence

Worker evidence for the `session` lane. The lane owner folds this section into
`session.md` when merging `lane/session-roll-20261201`.

## Q3.2 #270

Specified by candidate #461, stories 34 to 40 and the decisions "Entitled reader
for the secret roll" and "Old stored values".

**What was built**

- `readAwayMissionSecretRoll`, a new callable in the away-mission lifecycle
  factory (`functions/src/awayMissionLifecycleCallable.ts`, exported from
  `functions/src/index.ts`). It takes `{ sessionId, missionId, instanceId }`,
  checks the caller with the same `requireActiveGm` dependency that the
  facilitator lifecycle commands use (`requireFacilitatorInstance` in
  production), and reads the server-only mission record. It returns
  `{ sessionId, missionId, siteCode, status, rolls }`, where `rolls` lists
  `{ opportunityId, roll, difficulty, criticalThreshold }`. X is recovered as
  difficulty / 5 and checked against the printed critical offset. The list is
  empty until resolution commits the roll, or when no card reached K-1. Missions
  without a secret roll are refused with `failed-precondition`.
- Old stored values: in the same transaction, the read rewrites any
  participant pointer of that mission whose `lifecyclePublicState` exactly
  matches the pre-0.5.77 form, replacing it with the redacted projection. It
  writes nothing else, so a repeat has no effect. The compatibility branch that
  accepts the legacy form in `requireStoredLifecycleRecord` stays.
- GM surface: on each resolved or complete K mission, the facilitator away-mission
  workspace shows a "Secret roll // facilitator only" block. It stays hidden
  until the facilitator presses "Show secret roll", then shows
  `K-1 // d6 roll X // difficulty 5X // critical 5X+10`
  (`src/components/GmAwayMissionLifecycleWorkspace.tsx`,
  `src/lib/awayMissionSecretRoll.ts`, plus a `children` slot in
  `AwayMissionLifecyclePanel`).
- Registries: an admission row in `functions/src/actionAdmission.ts`, and a
  terminal-freeze exemption, because the read and its redaction must keep
  working after the game ends. The assumption record PC10.3-Q3.2 now points to
  the GM reader.

**Why the cleanup runs inside the GM read**

This is the smaller safe choice. It is bounded to one mission's participant
pointers, needs no query and no new callable, and shares the GM authority check.
The facilitator workspace lists every mission pointer in the session, complete
ones included, so every legacy K mission can be reached from it. A resolved
mission that has not been dropped off is also cleaned by the next lifecycle
command, which already rewrites all pointers.

**Commits** (test, then code)

- `90532f4dc` test, then `71412eb48` code: GM read and denials.
- `d5f2447e0` test, then `fc42e9f53` test repair (a replay returns the current
  state), then `2c514dee2` code: legacy pointer cleanup.
- `239f4d00e` test, then `d6fd182d4` code: GM display.
- `abb70e164`: emulator proof.

**Focused results**

- Functions callable tests: `npx vitest run --project functions
  functions/src/awayMissionLifecycleCallable.test.ts` passed 20 tests.
  - The entitled GM succeeds.
  - These are refused with `permission-denied`, with no roll in the error and
    no write: the Mission Leader, the other participant, a non-participant
    member, a stranger, another session's GM, a former GM, and a GM without a
    live instance.
  - A request with no sign-in is refused as unauthenticated.
  - Before resolution the GM gets an empty `rolls` list; a non-K mission is
    refused.
  - For legacy pointers on a resolved and on a complete mission, the cleanup
    writes exactly the two pointer updates inside the read transaction. The
    pointers then equal what a post-redaction command wrote, a repeat writes
    nothing, the resolution replays, and drop-off commits or replays.
- The full functions project passed: 299 files, 5603 tests.
- Client test: `src/components/GmAwayMissionSecretRoll.test.tsx` passed 3 tests.
  - The value is hidden until the button is pressed, then the exact payload is
    sent.
  - A refused read shows normalised copy without the server text.
  - There is no control before resolution or for a non-K mission.
- Rules: no new readable path, so there is no new rules file. The server-only
  `serverState/**` record stays denied to every client, which the emulator proof
  asserts.
- `npm run test:copy-consistency` passed.

**Emulator proof**

`node scripts/test-pc10-3-mission-privacy.emulator.mjs` passed 4 of 4 tests,
including the new
`Q3.2: only the current GM reads the committed K roll, and that read redacts a pre-0.5.77 pointer once`.

- It uses compiled production callables against native Firestore, with the real
  `firestore.rules` for client reads.
- It covers: the GM read; the five refused actors; client reads of the mission
  record denied; a legacy pointer that the participant could read and that is
  redacted after the GM read; a repeat that leaves the pointer's update time
  unchanged; a replay; drop-off.
- Under a temporary mutation that disabled the cleanup write, the proof failed
  at the cleaned-pointer assertion (`difficulty: 5` against `null`).
- Limits, as in the prior art: authentication and initial state are local
  fixtures; the d6 is unseeded; it is not two-browser and not deployed gameplay.

**Rendered UI**

- The GM workspace was rendered through a temporary Vite harness that used an
  in-memory read; the harness was deleted afterward.
- Sizes checked: 360x780 phone, 1440x900 desktop, and 740x360 landscape with
  reduced motion.
- Results at every size: no horizontal overflow; 16px CIC mono text; the button
  can be reached and pressed from the keyboard; no page errors.
- No new route, so the GM console's existing return controls apply.
- Browser: Playwright Chromium, because the Claude in Chrome extension was not
  connected.

**Unresolved acceptance**

- Story 39 (the owner's ruling) is still provisional; the default is fail-closed.
- If a facilitator never opens the roll of a mission that was complete before
  0.5.77, that mission's pointer keeps the legacy thresholds. Only that
  participant can read it, and they already received the value before 0.5.77.
- The two-browser seam was not run for this slice.

**Assumptions**

- Fail-closed (owner decision 1): players never learn X after resolution.
- Story 40: a successful mission still reveals X through its reward amounts.
  This is unchanged and recorded in PC10.3-Q3.2.
- The value stays hidden until requested, because a facilitator screen may be
  visible to players.
- Only a pointer that exactly matches the legacy form is rewritten. A pointer
  that disagrees with the record is left alone, and the lifecycle command still
  refuses it.
