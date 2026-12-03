# Batch C lane `ticket-629-table-parity`: table-parity repairs

Candidates [#629](https://github.com/emerald-pham/den-of-wolves-new-eden-console/issues/629),
[#630](https://github.com/emerald-pham/den-of-wolves-new-eden-console/issues/630),
[#624](https://github.com/emerald-pham/den-of-wolves-new-eden-console/issues/624),
[#635](https://github.com/emerald-pham/den-of-wolves-new-eden-console/issues/635) and
[#115](https://github.com/emerald-pham/den-of-wolves-new-eden-console/issues/115). Branch
`ticket/629-table-parity`; base `integration/batch-c-20261203`. The items follow the table-parity audit
of 2026-12-03 (C1 to C4 and the Admiral defect). Every functional change has a failing test committed
before its code, in a separate commit, with the red observed.

Evidence class: local unit and Functions tests (mocked Firestore), local builds and headless Chromium
renders of seeded state. None of this is deployed gameplay, CI or production evidence.

## What changed

- **Admiral Battle Sheet calls.** With no Executive Officer seated, the Admiral operates the AEGIS Battle
  Sheet (#628, 635-A2). The server already admitted the Admiral; the web client refused the Admiral's range
  choice, target assignment, Command and Control and enriched-warhead calls before sending them. The client
  now sends them from either Battle Sheet console and the server decides, as before.
- **C3, Wolf contacts and a range release.** The operator's target list names each contact as
  "Wolf contact N — attacking SHIP", says what a contact is, and says plainly that Wolf ship types and damage
  taken are not shown on the console yet. When the facilitator releases a range nobody can assign, the
  attacked part's attack results say how many locked AEGIS hits went unassigned and why.
- **C2, craft lost with a destroyed ship.** The member projection carries the craft lost with a destroyed
  ship to that ship's own part only, and the ship console lists them with the reason.
- **C1, pursuit receipt.** Each pursuit recalculation (cycle start, ship movement, fleet split) records its
  before and after score and distance and why, in the protected navigation state. Each member's discovery
  projection carries only its own part's receipt, shown under the pursuit track.

## Assumptions (new; rules-silent choices)

- **TP-A1 (C3).** The Wolf ship cards lie open on the battle table (Facilitator's Guide, room layout and
  components; Player's Guide, Wolf Attacks worked example), so their types are open to the attacked part.
  Publishing types, damage taken and locked faces is a member-view schema change that needs its own risk
  review, so this lane does the copy only and names the gap on the console instead of hiding it.
- **TP-A2 (C3).** The AEGIS dice are rolled at the battle table in front of the players, so the number of
  locked AEGIS hits a release dropped is open to the attacked part. Only the count and the weapon are
  published, after the lock and the release; no face, Wolf identity or target is.
- **TP-A3 (C2).** A destroyed ship's crew see its table, so the part holding that ship learns which craft were
  lost with it (Facilitator's Guide, destroyed ships). The parts of a split fleet cannot communicate
  (Facilitator's Guide, split fleet), so another part learns nothing. After a rejoin the merged part reads
  every loss of its ships. No holder or custody record is published.
- **TP-A4 (C1).** The track is public at the table and the assistant facilitator recalculates it aloud
  (Player's Guide, Pursuit Track; Facilitator's Guide, assistant facilitator), so a part may read the
  arithmetic of its own last change. Another part's distance would reveal where that part went, so it is
  never projected. A rejoin clears the receipts of the groups it merged, and a receipt is shown only while
  its score still matches the current score, so a later facilitator adjustment never pairs with a stale
  reason. Ship movement covers both a jump and a facilitator move, which use the same recalculation.

## Open

- **C3 (L).** Publish each contact's Wolf ship type, damage taken and per-range card effect to the attacked
  part after declaration, and the locked faces after the use/pass lock. Needs an independent risk review of
  timing (nothing before the lock) and audience (attacked part only).
- **C1 (GM).** Give the facilitator the same receipt per group.
- **C4.** An optional facilitator-written public note on a counter ruling, through an authorized callable,
  never derived from the receipt. Not started.
