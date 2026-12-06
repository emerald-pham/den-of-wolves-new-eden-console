# Ticker Behavior

The fleet ticker is a continuous news crawl: one line of text moving from
right to left, like a television news ticker. It remains visible on every joined
screen, including Cycle 0. Messages share one physical track and never overlap.

This is the required product behavior, clarified by the owner on 2026-09-13.
It supersedes conflicting ticker priority, handoff, and Stand Down timing
descriptions elsewhere. Documentation of this contract is not a claim that
every case below has already been implemented or verified in production.

## Sources and priority tiers

| Priority | Source | What it contributes | Playback rule |
| --- | --- | --- | --- |
| Lowest | ATC at Cycle 0 | The initial authoritative **Airspace Closed** status | Repeats while no higher tier is eligible |
| Medium | Press | The current pool of published, eligible news dispatches | Rotates normally |
| Medium | ATC airspace change | The authoritative **Airspace Closed** or **Airspace Open** alert | Plays once, in server order with Press |
| Highest | Aegis | Red Alert and Stand Down | Replaces the future eligible pool; Stand Down plays twice |

Cycle 0 always has **Airspace Closed**. ATC uses **Airspace Closed** or
**Airspace Open** as appropriate. ATC never includes cycle numbers; cycle
information belongs on the pursuit tracker. It never
replays an outdated airspace state. Existing source prefixes identify ATC,
Press, and Aegis; an Admiral warning and Aegis Stand Down are the same source
for priority purposes.

## Split fleet audiences

While the fleet is split (more than one fleet group), every part has a separate
pursuit score and players in different parts may not communicate with each other (Facilitator's
Guide, split fleet). The ticker therefore runs **one stream per part**. Each
part's stream is produced by exactly the same pool, priority and handoff rules
as an unsplit fleet, fed only the messages that part may receive, so every rule
below holds inside each part. A fleet that has never split keeps its single
stream unchanged.

| Source | While split | Reading |
| --- | --- | --- |
| Press | Only the Press Officer's part | Ship-originated news; the rules forbid communication between parts |
| Admiral warning and AEGIS Stand Down | Only the part holding AEGIS | Ship-originated; follows its source |
| ATC at Cycle 0 | Every part | The fleet cannot be split at Cycle 0 |
| ATC airspace change (`AIRSPACE CLOSED` / `AIRSPACE OPEN`) | Every part, as one copy each | Facilitators announce phase and cycle changes to the whole room; the server keeps one shared cycle clock |
| ATC Wolf attack closure and reopening | Every part | Once facilitators call a Wolf attack, every player docks their shuttles; the server keeps one shared attack airspace state |
| Fleet clocks on hold, emergency timer pause | Every part | Facilitator clock control, not player communication |
| Finale credits | Every part | End of the game for the whole room |

- **At the split** each part starts from the shared history it has already
  seen, except that Press copy stays only in the Press Officer's part and the
  Admiral's copy only in AEGIS's part. A part left without an eligible message
  receives the current ATC status.
- **A further split** copies the stream of the part the new group's ships came
  from.
- **Withdrawing** a dispatch changes only the Press Officer's part. Press may
  withdraw only a dispatch running in its own part; a copy left running in
  another part (after a scout taxi or a further split) keeps running there.
- **Rejoining** parts merge: the reunited stream carries every dispatch still
  running in either part, and a dispatch withdrawn in any of them stays
  withdrawn. A fleet back in one group returns to the single stream. The rules
  restrict communication only between separate fleets; once the parts rejoin
  the players share one table and talk freely.
- **Privacy.** The stored streams sit on the facilitator-only session root.
  Players receive only their own part through the current-member projection,
  with only the dispatches on that part. Message identities are keyed so a part
  cannot count another part's messages. A part's broadcast never moves the
  shared airspace flag and writes no entry to the session event stream that
  every member can list. Facilitators see the combined stream.
- While split, the Press console names the ships its dispatches reach.

## The pool and the visible track are separate

The **eligible pool** contains the messages that may enter next. The **visible
track** contains message instances that have already entered the screen.
Changing the pool does not remove, replace, reposition, or accelerate text on
the visible track.

1. Cycle 0 ATC repeats indefinitely until Press or a higher tier is eligible.
2. Press then controls the normal pool. Select the next eligible dispatch in
   the authoritative Press order and continue that rotation.
3. A later ATC airspace alert has equal priority to Press and plays once in
   authoritative server order. It does not erase Press already on the track.
4. Red Alert replaces the eligible pool with Aegis alert copy. That copy
   repeats until the authoritative alert changes or Stand Down arrives.
   Press may continue managing its pool while suspended.
5. Stand Down replaces the alert pool and plays **exactly twice**. Then the
   next eligible Press dispatch follows the second copy. Resume from the
   current Press pool; never resurrect a withdrawn or dismissed dispatch.
6. If no eligible Press dispatch remains, keep the ticker surface present and
   use the current authoritative fallback.
   An empty news pool never removes the ticker.

A new Red Alert takes priority over a pending Stand Down continuation, using
the same visible-text protection. Remove only copies that have not entered;
any visible Stand Down text still finishes its traversal.

## Continuous movement and message handoff

All messages move left at the same constant linear speed. No fade, wipe,
teleport, sudden push, restart, speed change, or early clipping may replace a
visible message. A message instance is removed only after its **last painted
glyph has exited the left edge** of the ticker window.

The next eligible message enters from just outside the **right edge** as soon
as the preceding message's **trailing edge** leaves enough room for the normal
separator gap. Its leading edge must remain behind that trailing edge.

This does **not** mean waiting for the whole outgoing message to disappear.
The old message may still be travelling across the left side while the new
one enters on the right. They can coexist without touching or overlapping.

If a new source becomes eligible after that space is already available, begin
its entrance immediately from offscreen right. If the preceding tail is still
outside the right edge, wait only for the space it occupies. Do not insert an
extra blank-screen interval or allow the new message to catch up with the old
one.

Select from the latest eligible pool at the next entry opportunity. Copies
prepared offscreen are replaceable until they begin entering; visible copies
are committed to finishing. If no copy has entered yet, the single current copy
staged at the right edge is also committed. Later repetitions remain
replaceable. An alert therefore wins the next available place without erasing
the current Press or ATC message.

A committed moving copy keeps the same physical animation instance until its
last glyph exits. Do not replace it with a measured clone during a priority
handoff: mobile compositors may discard the old animation layer before the
replacement paints. Suppress only future offscreen repetitions, append the new
source at the retained tail, and remove the original instance after that tail
has physically left the window.

A compact geometry rule for implementation is:

- The incoming leading edge starts at or beyond the window's right edge.
- It also stays at or beyond the preceding trailing edge plus the separator gap.
- Once visible, every instance advances at the same pixels-per-second rate.

Use the existing deliberate spacing between dispatches. Do not add a new
handoff delay on top of it.

## Stand Down means two complete passes

A pass begins when a copy enters from the right and completes when its last
glyph exits left. The Stand Down sequence schedules two copies, then releases
the next entry opportunity to Press (or ATC if the Press pool is empty).
The second copy retains its full exit even if the resumed Press message has
already entered behind it.

Two passes are a presentation requirement, not an assumed number of seconds.
A fixed 60-second expiry is not a substitute: text length, viewport width, and
scroll speed affect traversal time. The previous timer-based description must
not be used to cut off a pass or start an extra repetition.

The server remains authoritative for source state, message identity, eligibility,
and ordering. Each viewport owns its physical scrolling; it must not write
animation-frame or completed-pass acknowledgements into shared game state.
Reconnect must use the current authoritative stream rather than replaying
retired alerts from saved browser data.

## Accessibility and verification

Reduced motion keeps a stationary, wrapped, readable presentation with the
same source priorities and pool transitions. It must remain visible and must
not require scrolling animation or a client animation acknowledgement to
progress. The two-copy Stand Down sequence needs an accessible presentation
equivalent; this contract does not invent a new fixed dwell duration.

Verify the physical behavior with rendered geometry, not just message text:

- ATC loops from joining Cycle 0; Press takes the next entry opportunity.
- Red Alert suppresses future Press entries while visible Press finishes.
- Stand Down appears twice, followed by the next currently eligible Press item.
- Replacing or dismissing an item never erases any visible part of its text.
- Incoming and outgoing glyph bounds never overlap, including long messages,
  late source changes, resize, and rotation.
- An available next message enters as soon as the right-edge spacing permits.
- Empty pools, navigation, pending fonts, and reduced motion never hide the
  instrument.

## Terminology

**News crawl**, **text crawler**, and **scrolling ticker** are established
broadcast terms. Vimeo's [Studio crawler documentation](https://help.vimeo.com/hc/en-us/articles/31111826242449-Create-a-text-crawler-or-ticker-in-Studio)
uses that terminology, and the [Viz Ticker guide](https://documentation.vizrt.com/viz-ticker-guide-4.1.pdf)
describes a scroller entering from the right and exiting on the left.

For this project's handoff rule, **finish the visible message before removing
it** is the plain-language description. **Non-preemptive playback with
priority-based next-message selection** is useful engineering shorthand, not
a claim that the entire behavior has one standardized broadcast name.

## Initial projection and release verification

The initial server projection is also release-critical: a freshly joined member
must see `AIRSPACE CONTROL // AIRSPACE CLOSED` or
`AIRSPACE CONTROL // AIRSPACE OPEN`, matching the authoritative airspace state,
from the moment a lobby is joined. ATC copy never includes cycle numbers;
cycle information belongs on the pursuit tracker. No standing-by copy or extra lockdown paragraph replaces that
status. This is independent of Press Officer publication or role selection. The
Cycle 0 smoke covers a freshly joined member with no claimed role or Press
dispatch, pending and ready fonts, normal and reduced motion, 320px and
390px phones, wide desktop, navigation, reload, and the authoritative Cycle 1 airspace transition. The
initial ATC projection is separate from the SNN/Press stream and must never
reintroduce the retired Iris lockout ticker.

While a server dispatch is arriving, a neutral
`AIRSPACE CONTROL // AWAITING DISPATCH` preserves the instrument; it must not
guess open/closed status or replay old news. Cover this pending state alongside
the ready initial projection in ticker tests.

## Browser smoke gate

The shared FleetBroadcast ticker is release-critical because it is the only
common live-news surface. Run `npm run test:ticker:browser` when a change can
affect application chrome, joined routes, session projection, global styling,
runtime dependencies, or the ticker harness. The deployment range carries this
risk into exact-SHA CI, so unrelated Functions, rules, documentation, and
tooling releases do not pay for the browser lifecycle gate.

Any change to ticker selection, source priority, queue projection, animation,
responsive geometry, or broadcast session state must prove the live
Press-to-Red-Alert handoff: every painted Press copy remains on the physical
track, unentered repetitions are removed, and Red Alert appends behind the
retained tail without overlap or a blank reset. The smoke must prove an
authoritative current message is painted with non-zero viewport geometry and
visible text in normal and reduced motion at phone and desktop sizes,
including a browser whose document font promise remains pending, after
navigation and reload, without horizontal overflow. Keep its session
projection fixture isolated to the smoke and save a viewport screenshot when a
case fails; do not replace the real ticker with a mock or an offscreen DOM
assertion.

Until its CSS clock reaches 0, every physical group holds its configured
start; it never stacks at the track origin. The smoke holds each group just
before its clock starts and requires it to paint at that start.

The rAF geometry check also accepts start-up clocks seen on slow CI runners,
within the first three intervals while the track is idle at the offscreen edge.
A clock may read from -1 ms up to 0 while the group sits at its configured
start, and may step from 0, or from that negative value, to at most 1 ms. A
clock below -1 ms, a negative clock with the groups stacked at the track origin
or away from their configured starts, a clock still waiting after the third
interval, a clock that jumps or resets, groups that overlap once the clock
runs, and a track that teleports still fail the gate.

When a geometry or lifecycle case fails, its error opens with a short `Ticker
geometry failure summary`: the case label, the failure kind (`overlap`,
`track`, `held-start`, `reduced-motion`, `error`, or a lifecycle check such as
`exits` or `speed`, with the failed check's reasons) and, for each of the first
three samples, the elapsed time, frame width and every group's animation time
and left position, with `n/a` where that capture records no value. The full
JSON snapshot follows it. The per-case geometry files and failure
screenshot are uploaded as the `fleet-ticker-smoke-failure` artifact (with a
shard suffix on sharded runs). To read only the failed step instead of the
whole job log, run `gh run view <run-id> --log-failed` and search for that
summary heading.
