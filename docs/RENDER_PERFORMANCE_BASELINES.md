# Render performance baselines

Prompt 637 is enforced by `npm run test:performance:p637`. The command builds
the production application, launches local production and component-harness
servers, and measures the real React surfaces in headless Chromium. It never
contacts production Firebase.

The versioned budgets live in
[`config/render-performance-baseline.json`](../config/render-performance-baseline.json):

| Surface | Budget |
| --- | ---: |
| Complete application JavaScript, raw | 1,880,773 bytes |
| Complete application JavaScript, gzip | 514,410 bytes |
| Largest JavaScript chunk | 512,000 bytes |
| Landing startup, p95 of five cold contexts | 2,500 ms |
| Role Select startup from a cached session, p95 of five cold contexts | 2,500 ms |
| DRADIS update, p95 of 30 renders | 150 ms |
| DRADIS label layout reads, 20 contacts across initial render and 30 updates | at most 12,400 total |
| Hostile attack update, p95 of 30 renders | 120 ms |
| Eight simultaneous private mission hands, p95 of 30 updates | 100 ms |
| Mobile frame interval at 390×844, p95 of 120 update frames | 120 ms |

The route probe deliberately presents the real application with an offline
cached session. This keeps the measurement local and deterministic while still
exercising production routing, store hydration, the persistent header and
DRADIS shell, and Role Select. The component harness is compiled separately
with Vite's production JSX transform and serves the production `ContactPlot`,
`ShipPlot`, and `AwayMissionDiscardPanel` implementations with bounded
worst-case fixtures. It never enters the deployable application output. Two
animation frames are included in each discrete update sample so layout and
paint scheduling contribute to the threshold. The component workload advances
its sweep callbacks, timeouts and CSS/Web Animation phases on a fixed 60 Hz
timeline, independent of host waits. The budgeted duration still uses native
`performance.now()` and includes the two native frame/paint waits; separately
reported work cost is diagnostic only. See
[`DRADIS_BENCHMARK.md`](DRADIS_BENCHMARK.md) for the repeatability evidence and
clock regression tests. Real milliseconds can vary on shared runners even with
identical workloads. The mobile-sized probe uses the same fixed sweep timeline
with one production sweep batch and a 20-contact update per retained native
frame. Its durations remain native frame-to-frame intervals, including actual
work and paint waits. The 390×844 Chromium viewport runs on the CI host, not a
physical device, and all 120 samples remain in its p95 and long-frame checks.

CI runs the gate after the production build and Playwright installation. Its
machine-readable evidence is uploaded as the `render-performance-p637`
artifact. A failure identifies the breached surface and measured value; budget
failures write and upload those measurements before the check fails. Budget
increases therefore require an explicit edit to the versioned baseline rather
than silently accepting drift.

Baseline version 2 is calibrated from GitHub Actions run `35460826760`: its
shared Linux runner measured a 108.5 ms DRADIS p95 and an 83.3 ms mobile-update
p95 with 49 frames over 50 ms. The enforced limits leave bounded runner
headroom while still rejecting roughly doubled render cost or a sustained drop
below about eight update frames per second. Local results are expected to be
faster and do not replace the CI-host baseline.

Baseline version 4 raises only the complete raw-JavaScript ceiling from
1,660,000 to 1,700,000 bytes after GitHub Actions run `35749928263` measured
1,676,531 bytes for the reviewed universal status and playable Philia repair
releases. The gzip ceiling remains 460,000 bytes, the largest-chunk ceiling
remains 512,000 bytes, and every startup, render-update, and mobile-frame
budget is unchanged. This keeps the intentional feature growth explicit while
retaining the network-size and runtime-performance regression limits.

Baseline version 5 raises only the complete raw-JavaScript ceiling from
1,700,000 to 1,702,000 bytes for the reviewed Macaw repair console. GitHub
Actions run `35793837388` measured 1,701,408 bytes before release. The final
candidate first removed duplicate repair-ledger parsing and redundant ship-data
imports, reducing the measured application to 1,700,842 bytes. Gzip remains
below its existing 460,000-byte ceiling, and the largest-chunk, startup,
render-update, and mobile-frame budgets are unchanged.

Baseline version 6 raises only the complete raw-JavaScript ceiling from
1,702,000 to 1,711,000 bytes for the reviewed Chacau repair console. The exact
P383 candidate measured 1,709,250 raw bytes and 456,914 gzip bytes locally after
adding its production panel, typed ledger hydration, and callable client. The
gzip, largest-chunk, startup, render-update, and mobile-frame budgets remain
unchanged; the raw ceiling retains 1,750 bytes of headroom over that measured
candidate.

Baseline version 7 raises only the complete raw-JavaScript ceiling from
1,711,000 to 1,720,000 bytes for the reviewed Ally repair console. The exact
P384 candidate measured 1,718,751 raw bytes and 457,459 gzip bytes locally after
adding its production panel, typed ledger hydration, and callable client. Its
landing startup p95 was 116.83 ms, cached Role Select startup p95 was 94.5 ms,
DRADIS, hostile-attack, and mission-hand update p95 values were 33.5 ms, 33.5
ms, and 33.5 ms, and the 390x844 mobile probe measured a 16.7 ms p95 with zero
long frames. The gzip, largest-chunk, startup, render-update, and mobile-frame
budgets remain unchanged; the raw ceiling retains 1,249 bytes of headroom over
that measured candidate.

Baseline version 8 raises only the complete raw-JavaScript ceiling from
1,720,000 to 1,728,000 bytes for Prompt 608's focus-managed private-result,
facilitator-call, and endgame dialogs. The exact 0.5.8 candidate at
`825737ed14a6df282c75abff2d3284b0262fcfd6` measured 1,725,076 raw bytes and
459,146 gzip bytes. Its largest chunk was 496,263 bytes; landing and cached
Role Select startup p95 were 97.35 ms and 92.28 ms; DRADIS, attack, and
mission-hand update p95 values were 33.4 ms, 33.5 ms, and 33.4 ms; and the
390x844 mobile probe measured a 16.7 ms p95 with zero long frames. The gzip,
largest-chunk, startup, render-update, and mobile-frame budgets remain
unchanged; the raw ceiling retains 2,924 bytes of headroom over this measured
candidate.

Baseline version 9 raises only the complete raw-JavaScript ceiling from
1,728,000 to 1,736,000 bytes and gzip ceiling from 460,000 to 463,000 bytes
for Prompt 578's Boa recycling panel and callable client. The exact 0.5.9
candidate at `a59c175b08d1c42cbf003dac3c626bf9bec3231b` measured 1,732,938 raw
bytes and 460,873 gzip bytes. Its largest chunk was 496,263 bytes; landing and
cached Role Select startup p95 were 99.44 ms and 95.35 ms; DRADIS, attack, and
mission-hand update p95 values were 33.4 ms, 33.4 ms, and 34.6 ms; and the
390x844 mobile probe measured a 16.8 ms p95 with zero long frames. The largest
chunk, startup, render-update, and mobile-frame budgets remain unchanged; the
new ceilings retain 3,062 raw bytes and 2,127 gzip bytes of headroom over this
measured candidate.

Baseline version 10 raises the complete application JavaScript ceilings to
1,754,000 raw and 469,000 gzip bytes after several production features landed
since version 9. GitHub Actions run `35901421680` measured 1,751,133 raw and
466,468 gzip bytes for the 0.5.18 candidate, including its existing release
history. The unchanged largest chunk measured 496,263 bytes. On that CI host,
landing and cached Role Select startup p95 were 269.6 ms and 215.45 ms;
DRADIS, attack, and mission-hand update p95 values were 134.2 ms, 33.4 ms, and
33.5 ms; the 390x844 mobile probe measured a 66.7 ms p95 with 43 long frames.
All remain within their unchanged runtime budgets. The new size ceilings leave
2,867 raw bytes and 2,532 gzip bytes of headroom over this measured candidate.
The exact version 10 release at `da1077551ddb7c0d818adb63d77be537d4e7c902`
passed the hosted ticker and render gates in Deploy run `35903792629`. Its
uploaded render artifact measured the same raw and gzip sizes, a 77.3 ms
DRADIS update p95, and seven long mobile frames; Hosting reports 0.5.18.

Baseline version 11 raises the complete application JavaScript ceilings to
1,768,000 raw and 473,000 gzip bytes for Prompt 436's private targeting reroll
completion and AEGIS Command and Control redirect. The production bundle for
source candidate `2c5c1d1624d9ce92d4ae974559ae1da0431e7501` measured 1,764,544
raw bytes, 468,652 gzip bytes, and a 496,263-byte largest chunk across nine
JavaScript chunks. Its local P637 run at `2026-09-23T22:04:05.164Z` measured
landing and cached Role Select startup p95 at 121.83 ms and 86.35 ms; DRADIS,
attack, and mission-hand update p95 at 34.4 ms, 34.5 ms, and 35 ms; and the
390x844 mobile probe at 16.7 ms p95 with zero long frames. The unchanged
largest-chunk, startup, render-update, and mobile-frame budgets remain in
force; the new size ceilings retain 3,456 raw bytes and 4,348 gzip bytes of
headroom over the measured candidate.

Baseline version 12 raises only the complete application JavaScript raw ceiling
from 1,768,000 to 1,778,000 bytes for Prompt 212's private Endeavour research
writer and reachable Scientist controls. The exact 0.5.22 candidate at
`9b44b32adb6ef90c521d9836fc3674a849072c7d` measured 1,774,570 raw bytes,
471,583 gzip bytes, and a 496,263-byte largest chunk across nine JavaScript
chunks. Its local P637 run measured landing and cached Role Select startup p95
at 84.18 ms and 80.28 ms; DRADIS, attack, and mission-hand update p95 at 35 ms,
35 ms, and 34.9 ms; and the 390x844 mobile probe at 16.8 ms p95 with zero long
frames. The existing 473,000-byte gzip ceiling, largest-chunk, startup,
render-update, and mobile-frame budgets remain unchanged; the raw ceiling
retains 3,430 bytes of headroom over this measured candidate.

Baseline version 13 raises the complete application JavaScript raw ceiling
from 1,778,000 to 1,781,000 bytes and the gzip ceiling from 473,000 to 474,000
bytes for Prompt 541's arrival-derived, current-group candidate reveal. The
exact candidate at `39abc8b6c4c563382af4ed0f59e8eef6ba186c1b` measured
1,779,168 raw bytes, 473,522 gzip bytes, and a 496,263-byte largest chunk
across nine JavaScript chunks in GitHub Actions run `35948547382`. That run
failed only the former gzip ceiling. Its uploaded render artifact measured
landing and cached Role Select startup p95 at 264.44 ms and 222.55 ms; DRADIS,
attack, and mission-hand update p95 at 100 ms, 33.6 ms, and 33.8 ms; and the
390x844 mobile probe at 66.7 ms p95 with 30 long frames. These measurements
remain within their unchanged limits. The local P637 run at
`2026-09-24T02:11:54.013Z` at `b45b0763007b5ebefb6aed684a3b7dc62be15ced`
measured the same 1,779,168 raw bytes and 472,795 gzip bytes before the
CSS-only candidate-panel padding change. The unchanged largest-chunk, startup,
render-update, and mobile-frame budgets remain in force; the new size ceilings
retain 1,832 raw bytes and 478 gzip bytes of headroom over the CI candidate.
P541 remains partial pending ordinary authorized production-path evidence; no
scout-triggered reveal is claimed.

Baseline version 14 raises the complete application JavaScript ceilings to
1,790,000 raw and 477,000 gzip bytes for Prompt 238's reachable Gorgoneion
Repair Drones control and callable client. The P238 source candidate at
`a7a1e9dc2a0bddb1b6a46d9183f76f826ad01d40` measured 1,787,246 raw bytes,
474,963 gzip bytes, and the unchanged 496,263-byte largest chunk across nine
JavaScript chunks. Its local P637 run at `2026-09-24T04:36:49.036Z` measured
landing and cached Role Select startup p95 at 85.18 ms and 80.3 ms; DRADIS,
attack, and mission-hand update p95 at 34.4 ms, 34.5 ms, and 34 ms; and the
390x844 mobile probe at 16.8 ms p95 with zero long frames. Against version 13,
only the raw and gzip ceilings were exceeded. The new size ceilings retain
2,754 raw bytes and 2,037 gzip bytes of headroom; the largest-chunk, startup,
render-update, and mobile-frame budgets remain unchanged. P238 remains partial
until an ordinary authorized repair succeeds end to end against the deployed
exact SHA; no live repair proof is recorded yet.

Baseline version 15 adds 512 bytes to the raw JavaScript ceiling for the
optional-ship admission and Gorgoneion integration. The exact pre-calibration
source SHA `9b24b2ea7643b655b319b4322e2268b1a71dbf25` measured 1,789,974 raw
bytes, 475,779 gzip bytes, a 496,263-byte largest chunk across nine chunks,
landing and cached Role Select startup p95 at 82.71 ms and 79.62 ms, DRADIS,
attack, and mission-hand update p95 at 34.6 ms, 34.6 ms, and 34.4 ms, and a
390x844 mobile frame p95 of 16.7 ms with zero long frames. The revised raw
ceiling is 1,790,512 bytes, leaving 538 bytes over that exact measurement; the
gzip ceiling retains 1,221 bytes of headroom. Version 15 changes only the raw
bundle ceiling. Gzip, largest-chunk, startup, render-update, and mobile-frame
ceilings remain unchanged, and the admission parser remains full-map and
fail-closed.

Baseline version 16 raises the complete application JavaScript ceilings to
1,801,000 raw and 478,500 gzip bytes for Prompt 244's Warrior Repair Drones
panel and client. The exact deployed 0.5.25 source at
`92931e92cdd0f6aafaca1f806e340b6adb9ad902` measured 1,789,974 raw bytes,
475,779 gzip bytes, and a 496,263-byte largest chunk across nine chunks in a
local P637 run on 2026-09-24. The pre-calibration P244 candidate at
`388e090ce4fce1f74ece9d2cce25f6de8481f7c3` measured 1,798,767 raw bytes,
477,200 gzip bytes, and the same 496,263-byte largest chunk. P244 therefore
added 8,793 raw bytes and 1,421 gzip bytes over the deployed source. Its
landing and cached Role Select startup p95 were 119.19 ms and 113 ms; DRADIS,
attack, and mission-hand update p95 were 34.5 ms, 33.5 ms, and 33.5 ms; and the
390x844 mobile frame measured 16.8 ms p95 with zero long frames. The new
ceilings retain 2,233 raw bytes and 1,300 gzip bytes of headroom over that
measured candidate. Only the raw and gzip size limits change; largest-chunk,
startup, render-update, and mobile-frame limits remain unchanged. These are
local Chromium measurements, not CI-host or production telemetry. P244 remains
partial until an ordinary authorized production repair succeeds end to end.

After the Warrior Captain authority correction, exact candidate
`e25ca0122fe9e03b46f55f93fca2aa84e08a83a8` was measured with baseline v16 on
2026-09-24. It measured 1,798,767 raw bytes, 477,200 gzip bytes, and a
496,263-byte largest chunk across nine chunks. Landing and cached Role Select
startup p95 were 119.58 ms and 115.95 ms; DRADIS, attack, and mission-hand
update p95 were 35.2 ms, 34.7 ms, and 34.8 ms; the 390x844 mobile frame was
16.7 ms p95 with zero long frames. This confirms the corrected authority path
did not increase the measured bundle or runtime costs, leaving 2,233 raw and
1,300 gzip bytes below the approved ceilings.

Baseline version 17 raises only the complete application JavaScript ceilings
for Prompt 241c's base Capybara Cargo Transfer panel and client. The exact live
pre-calibration source at `01060c498b3be210585d736c5e08b4308de915cb` measured
1,798,767 raw bytes and 477,200 gzip bytes. Exact pre-calibration candidate
`b67383efbaae405e14378122447b297975075d7d` measured 1,807,262 raw bytes,
479,031 gzip bytes, and a 496,263-byte
largest chunk across nine chunks. The feature added 8,495 raw and 1,831 gzip
bytes against the live source; the new ceilings retain 2,238 raw and 1,469
gzip bytes above the candidate. Landing and cached Role Select startup p95
were 149.01 ms and 114.60 ms; DRADIS, attack, and mission-hand update p95 were
33.7 ms, 33.5 ms, and 33.5 ms; the 390x844 mobile frame measured 16.8 ms p95
with zero long frames. The largest-chunk, startup, render-update, and
mobile-frame limits remain unchanged. These are local Chromium measurements,
not CI-host or production telemetry. Prompt 241c remains partial until an
ordinary authorized production cargo transfer is observed with before/after
inventory evidence.

Exact calibrated candidate
`9f6781db0a4a3a93816e3953e985ff2ee612a840` passed baseline v17 on
2026-09-24. It measured 1,807,262 raw bytes, 479,031 gzip bytes, and a
496,263-byte largest chunk across nine chunks. Landing and cached Role Select
startup p95 were 115.92 ms and 111.68 ms; DRADIS, attack, and mission-hand
update p95 were 34.7 ms, 33.4 ms, and 33.5 ms; the 390x844 mobile frame was
16.8 ms p95 with zero long frames. The measured bundle retains 2,238 raw and
1,469 gzip bytes below the version 17 ceilings.

After the independent authority review repairs, exact code candidate
`6217e80bac945d92ccddd02ce19183583d6d790b` passed baseline v17 at
`2026-09-24T09:59:28.268Z`. It measured the same 1,807,262 raw bytes,
479,031 gzip bytes, and 496,263-byte largest chunk across nine chunks. Landing
and cached Role Select startup p95 were 155.54 ms and 103.32 ms; DRADIS,
attack, and mission-hand update p95 were 34.7 ms, 34.9 ms, and 34.5 ms; the
390x844 mobile frame measured 16.8 ms p95 with zero long frames. The exact
candidate retains 2,238 raw and 1,469 gzip bytes below the version 17 ceilings;
all largest-chunk, startup, render-update, and mobile-frame limits are
unchanged.

Before the client authority follow-up, Prompt 241c's rendered panel matrix
passed all eight combinations: 320x844 and 390x844 phones, 844x390 short
landscape, and 1440x900 desktop, each under normal and reduced motion. Every
case had no horizontal overflow, a reachable 44px transfer button, visible keyboard focus
(2px solid orange outline), and the expected monospace font stack. The narrow
phone panel requires vertical scrolling, and keyboard navigation scrolled the
focused transfer control into view. Screenshots and detailed measurements were
captured in the local `/tmp/p241c-rendered-20260924` run; those temporary
artifacts are not part of the repository.

After the client-side host and stale-reply checks were added, exact code
candidate `163d7d6cf967a9a71377b68d973ed397295115c1` passed baseline v17 at
`2026-09-24T10:13:25.226Z`. It measured 1,807,815 raw bytes, 479,105 gzip
bytes, and a 496,263-byte largest chunk across nine chunks. Landing and cached
Role Select startup p95 were 100.27 ms and 100.72 ms; DRADIS, attack, and
mission-hand update p95 were 34.3 ms, 35.4 ms, and 34.9 ms; the 390x844 mobile
frame measured 16.7 ms p95 with zero long frames. This leaves 1,685 raw and
1,395 gzip bytes below the v17 ceilings; all other P637 limits remain
unchanged.

The responsive panel matrix was rerun against that client candidate and passed
the same eight phone, short-landscape, desktop, normal-motion, and
reduced-motion combinations. The dock host had an explicit undestroyed damage
projection, so fresh transfer was enabled. All cases still had no horizontal
overflow, a visible focused 44px transfer control, a 2px solid orange focus
outline, and the monospace font stack. New screenshots and measurements are in
the local `/tmp/p241c-rendered-20260924-v2` run; those temporary artifacts are
not part of the repository.

Baseline version 18 calibrates only the complete-application JavaScript byte
ceilings for Prompt 503a's global facilitator alert and player notice runtime.
Verified live source `c64741b8fdddb14eb3847dc789838d70cd8db2d7` measured
1,807,815 raw bytes and 479,105 gzip bytes in the archived origin/main build.
The P503a candidate with the durable sequence feed measured 1,821,830 raw
bytes, 482,957 gzip bytes, and a 500,784-byte largest chunk across nine chunks:
+14,015 raw and +3,852 gzip bytes over that source. The version 18 raw and gzip
ceilings are 1,822,830 and 483,957 bytes, each 1,000 bytes above the measured
candidate; the largest chunk ceiling and every timing/frame limit remain
unchanged. Its landing and cached Role Select startup p95 were 103.46 ms and
106.05 ms; DRADIS, attack, and mission-hand update p95 were 35.3 ms, 33.5 ms,
and 35.4 ms; the 390x844 mobile frame p95 was 16.7 ms with zero long frames.
These are local Node 23.10 Chromium measurements, not CI-host or production
telemetry. The exact candidate and calibrated v18 rerun are recorded in
`/tmp/p503a-p637-feed-20260924/results.json`; remeasure if reviewed application
code changes.

Baseline version 19 calibrates only the complete-application JavaScript byte
ceilings for Prompt 513's private arrest-posse calculator. The implementation
candidate at `27563a7b73b70ea80acb1c53cf8e3c93923068ec` measured 1,829,603 raw
bytes and 484,147 gzip bytes across eight chunks, adding 7,773 raw bytes and
1,190 gzip bytes over the version 18 P503a candidate. The v19 raw and gzip
ceilings are 1,830,603 and 485,147 bytes, each 1,000 bytes above that measured
candidate. The largest chunk measured 501,157 bytes and remains below its
unchanged 512,000-byte ceiling. Landing and cached Role Select startup p95 were
104.94 ms and 102.53 ms; DRADIS, attack, and mission-hand update p95 were
34.6 ms, 35.0 ms, and 34.6 ms; the 390x844 mobile frame p95 was 16.8 ms with
zero long frames. These measurements are local Node 23.10 Chromium results,
not CI-host or production telemetry. Exact source measurements are recorded in
`/tmp/p637-render-performance/results.json`; remeasure if reviewed application
code changes.

Baseline version 20 calibrates only the complete-application JavaScript byte
ceilings for the reviewed Maliades state integration. The exact clean main
source at `3bf93ced10aed8240214077240df087ee0cd8584` measured 1,842,219 raw
bytes and 488,383 gzip bytes across nine chunks, already 11,616 raw and 3,236
gzip bytes above v19. Candidate `d0e2c3dff750b79091627ac39f4bb2520fe0a918`
measured 1,849,458 raw bytes, 490,219 gzip bytes, and a 506,760-byte largest
chunk across nine chunks: +7,239 raw and +1,836 gzip bytes over clean main.
The v20 raw and gzip ceilings are 1,850,458 and 491,219 bytes, each exactly
1,000 bytes above the measured candidate. Largest chunk remains below the
unchanged 512,000-byte ceiling by 5,240 bytes.

Candidate landing and cached Role Select startup p95 were 103.8 ms and
95.52 ms; DRADIS, attack, and mission-hand update p95 were 33.4 ms, 33.5 ms,
and 35.1 ms; the 390x844 mobile frame p95 was 16.8 ms with zero long frames.
The corresponding clean-main values were 102.13 ms, 99.22 ms, 34.8 ms,
34.4 ms, 34.9 ms, and 16.8 ms with zero long frames. The largest-chunk,
startup, render-update, and mobile-frame budgets remain unchanged. These are
same-toolchain local Node 23.10 Chromium measurements, not CI-host or
production telemetry. The clean-main and candidate results are recorded in
`/tmp/p397-main-p637/results.json` and
`/tmp/p397-candidate-no-lazy-p637/results.json`; the candidate is 0.5.31 with
P397/P453 still partial pending source-supported production paths. Remeasure
if reviewed application code changes.

Baseline version 21 adds a layout-read limit for the crowded 20-contact
DRADIS probe without increasing any timing or bundle budget. GitHub Actions
run `36371534522` measured a 258.9 ms DRADIS update p95 against the existing
150 ms ceiling after the PC02 label placement change. The new counter found
70,452 synchronous label-box reads in the pre-repair 31-render probe. It
allows at most 12,400 reads, including the initial render, so a return to
per-row forced layout fails even on a faster local machine. This counter
records browser layout reads, not live production telemetry; the 150 ms
CI-host timing ceiling remains the release gate.

Baseline version 23 removes the limit on the count of mobile update frames
over 50 ms. The owner authorized loosening or removing it on 2026-11-05.
Version 22 had first raised the ceiling to 120, the number of sampled frames, so
it could not fail; version 23 deletes the ceiling and its assertion. The count
is still measured and written to the evidence artifact as
`mobileFrame.longFrames`. Every other budget is unchanged, including the 120 ms
mobile frame p95, which still catches a sustained slowdown.

The reason is that this count tracks the GitHub-hosted runner's CPU model, not
the code. In a controlled run on `ubuntu-latest`, the same PC10.1 release
(0.5.74) measured 4 to 12 frames on an Intel Xeon 6975P-C, 64 to 78 on an AMD
EPYC 7763, and the pre-release main code measured 20 to 56 on AMD EPYC 9V45 and
9V74 hosts. The release failed the old limit of 70 with 78, 77 and 82 frames on
slower hosts and passed on faster ones, with the measured component code and
emitted CSS identical to main. The limit sat inside the range a single revision
produces across the runner pool, so it could fail a correct commit. A future
calibration should either pin the runner hardware or gate on a statistic that
does not depend on it.

Baseline version 24 raises only the landing gzip JavaScript ceiling, from
491,219 to 494,632 bytes, for the batch D (0.5.94) player-facing copy and
code. The 0.5.94 release candidate `2c94fa3d7` measured 493,132 gzip bytes,
1,913 over version 23, and the #617 notice repair head on
`ticket/617-notice-cap` measured 493,130 gzip bytes and 1,820,258 raw bytes
across 34 landing chunks. The new ceiling is 1,500 bytes above the higher of
the two. The growth is new code in the landing graph, such as the Jump Drive
console changes and the escape-record repair notice on the eagerly loaded
escape route; batch D adds no static import of a lazily loaded module. The raw
ceiling still holds, 30,200 bytes clear, and stays at 1,850,458 bytes. The
largest chunk, startup, render-update and mobile-frame budgets are unchanged.
These are local Node 22.12 Chromium measurements, not CI-host or production
telemetry.

Baseline version 25 raises only the landing gzip JavaScript ceiling, from
494,632 to 496,370 bytes, because version 24 was calibrated on a local machine
and the CI host measures the same bundle larger. GitHub Actions run
`47303591244` (Node 22.23.5 on Linux) measured 494,870 gzip bytes for the
0.5.94 release head `4348390c4` and failed version 24. The same head built
locally (Node 22.12 on macOS) measures 494,397 gzip bytes and 1,823,627 raw
bytes across 34 landing chunks, both with `VITE_CASTING_ENABLED=1`, as CI
builds, and without it: the flag reaches only the casting entry, not the
landing graph. The 473-byte gap is the host's gzip, not different JavaScript.
The component harness bundle has the same content hash and raw size (1,253.65
kB) on both hosts, yet gzips to 328.69 kB on CI and 327.29 kB locally. The new
ceiling is 1,500 bytes above the CI-host measurement, the same margin as
version 24. The raw ceiling stays at 1,850,458 bytes, 26,831 bytes clear, and
the largest chunk, startup, render-update and mobile-frame budgets are
unchanged. From now on, a calibration builds with `VITE_CASTING_ENABLED=1`, as
CI does, and takes its gzip figure from the CI host: the failing assertion or
the `render-performance-p637` artifact. A local gzip reading runs about 0.1%
low.

Baseline version 26 raises only the landing gzip JavaScript ceiling, from
496,370 to 497,937 bytes, for the 0.5.95 release. The release head
`47cab303a`, built locally with `VITE_CASTING_ENABLED=1` as CI builds (Node
22.12 on macOS), measures 495,964 gzip bytes and 1,828,136 raw bytes across 34
landing chunks (largest chunk 340,131 bytes); an earlier run of the same build
measured 495,959. That leaves 406 bytes under version 25 locally, and the CI
host gzips the same bundle about 473 bytes larger (version 25), so CI would
measure about 496,437 and fail version 25. The growth is the 0.5.95 lanes' own
client code in the landing graph (#666's member-actor inheritance and refusal
classification and #670/#671's brief listener restarts in the session
listener, the #530 airspace hold in `TurnPhaseCoordinator`, the #596 attack
view ordering and the held-briefing sign-in polish), not an import mistake.
The new ceiling is the local figure plus 473 bytes for the CI host plus the
usual 1,500-byte margin. If CI still fails on gzip, the next calibration takes
the CI-host figure from the failing assertion, plus 1,500. The raw ceiling
stays at 1,850,458 bytes, 22,322 bytes clear, and the largest chunk, startup,
render-update and mobile-frame budgets are unchanged (local p95: landing
startup 135.92 ms, route startup 148.68 ms, DRADIS update 33.9 ms, attack
update 35.1 ms, mission hand update 35 ms, mobile frame 33.3 ms with no long
frames).

Baseline version 27 raises only the landing gzip JavaScript ceiling, from
497,937 to 500,060 bytes, for the 0.5.96 release. The release head
`37eeb62ad` (application code identical to `c072f65a4`), built locally with
`VITE_CASTING_ENABLED=1` as CI builds (Node 22.12 on macOS), measures 498,087
gzip bytes and 1,833,733 raw bytes across 34 landing chunks (largest chunk
342,729 bytes); an earlier build at `6e8b02374`, before one changelog line was
reworded, measured 498,090. That is 150 bytes over version 26 locally, and the
CI host gzips the same bundle about 473 bytes larger (version 25). The growth,
about 2,120 bytes since 0.5.95's 495,964, is the 0.5.96 lanes' own client code
in the landing graph (#666's read limits, Reconnecting state and bounded
resume in the session service, store and `App`; #645's role-following
navigation and withheld-part views; #672's facilitator lanes and quiet
re-reads; #669's per-part candidate reveals; #596's attack parser and range
wait section; #671's Press return) and the twelve new changelog lines, not an
import mistake. The new ceiling is the local figure plus 473 bytes for the CI
host plus the usual 1,500-byte margin. If CI still fails on gzip, the next
calibration takes the CI-host figure from the failing assertion, plus 1,500.
The raw ceiling stays at 1,850,458 bytes, 16,725 bytes clear, and the largest
chunk, startup, render-update and mobile-frame budgets are unchanged (local
p95 on the passing version 27 run: landing startup 121.5 ms, route startup
134.44 ms, DRADIS update 35 ms, attack update 35.1 ms, mission hand update
34.8 ms, mobile frame 16.7 ms with no long frames).

Baseline version 28 raises only the landing gzip JavaScript ceiling, from
500,060 to 503,484 bytes, for the 0.5.97 release. The release head
`94c13e665`, built locally with `VITE_CASTING_ENABLED=1` as CI builds (Node
22.12 on macOS), measures 501,511 gzip bytes and 1,844,724 raw bytes across 35
landing chunks (largest chunk 345,924 bytes). That is 1,451 bytes over version
27 locally, and the CI host gzips the same bundle about 473 bytes larger
(version 25). The growth, about 3,424 bytes since 0.5.96's 498,087, is the
0.5.97 lanes' own client code in the landing graph (#645's passenger console
truth and aboard-ship views, with the new `passengerBerth` module and a wider
use of `fleetPartName` in the ship plot, navigation and role console templates;
#617's local clock times, with the new `clockTime` module and the Wolf attack
DRADIS and step labels; #596's lapse lines and boarding wait copy) and the nine new
changelog lines, not an import mistake. The new ceiling is the local figure
plus 473 bytes for the CI host plus the usual 1,500-byte margin. If CI still
fails on gzip, the next calibration takes the CI-host figure from the failing
assertion, plus 1,500. The raw ceiling stays at 1,850,458 bytes, now 5,734
bytes clear, and the largest chunk, startup, render-update and mobile-frame
budgets are unchanged.

Baseline version 29 raises the landing gzip JavaScript ceiling from 503,484 to
507,998 bytes and the raw ceiling from 1,850,458 to 1,856,482 bytes, for the
0.5.99 release. The release head `936bc54ce`, built locally with
`VITE_CASTING_ENABLED=1` as CI builds (Node 22.12 on macOS), measures 506,025
gzip bytes and 1,854,982 raw bytes across 37 landing chunks (largest chunk
345,481 bytes): 2,541 gzip and 4,524 raw bytes over version 28 locally. The
final 0.5.98 `main` (`76b3c7a25`), built the same way, measures 502,933 gzip and
1,848,464 raw bytes across 35 landing chunks, so the growth is 3,092 gzip and
6,518 raw bytes, the 0.5.99 lanes' own client code in the landing graph: the
two new landing chunks `phaseWindow` (#679's closed-window client gates) and
`useServerClock` (#617's server-time clock), the closed-window notices and
plain-language copy (#679, #681), printed names in facilitator records (#645),
not an import mistake. The new gzip ceiling is
the local figure plus 473 bytes for the CI host plus the usual 1,500-byte
margin. The raw ceiling, unchanged since version 20, is the local figure plus
the same 1,500-byte margin; raw bytes do not differ on the CI host. That is
500 bytes looser than the 1,000-byte raw margin of versions 18 to 20 (strict
parity would be 1,855,982), and within the 1,249 to 3,456 bytes of headroom
that versions 7 to 16 left. If CI still
fails on gzip, the next calibration takes the CI-host figure from the failing
assertion, plus 1,500. The largest chunk, startup, render-update and
mobile-frame budgets are unchanged.

Baseline version 30 raises the landing gzip JavaScript ceiling from 507,998 to
509,553 bytes and the raw ceiling from 1,856,482 to 1,862,286 bytes, for the
0.6.0 release. The release head `7a16ca1ca`, built locally with
`VITE_CASTING_ENABLED=1` as CI builds (Node 22.12 on macOS), measures 507,580
gzip bytes and 1,860,786 raw bytes across 37 landing chunks (largest chunk
350,070 bytes). It failed version 29 on raw bytes by 4,304, and its gzip figure
plus the CI host's 473 bytes would have failed by 55. The final 0.5.99 `main`
(`fe54f82df`), built the same way, measures 506,025 gzip and 1,854,982 raw
bytes across the same 37 landing chunks, so the growth is 1,555 gzip and 5,804
raw bytes, with no landing chunk added or removed. It is the 0.6.0 lanes' own
client code in the two session chunks: `session-firestore` grows 4,589 raw
bytes (#596's readers for the settleable hold, the stored settlement and the
craft's boarding defence notice in `src/lib/firestore.ts`, and #660's refusal
reasons in `src/lib/commandErrors.ts`, which that chunk bundles) and
`session-runtime` 1,135 (`src/lib/sessionService.ts`: #596's settlement request
and #530's heartbeat station-loss gate for a recovering view), not an import
mistake. The new gzip
ceiling is the local figure plus 473 bytes for the CI host plus the usual
1,500-byte margin; the raw ceiling is the local figure plus the same 1,500-byte
margin, as in version 29. If CI still fails on gzip, the next calibration takes
the CI-host figure from the failing assertion, plus 1,500. The largest chunk,
startup, render-update and mobile-frame budgets are unchanged.

Baseline version 31 raises the landing gzip JavaScript ceiling from 509,553 to
510,235 bytes and the raw ceiling from 1,862,286 to 1,865,412 bytes, for the
0.6.1 release. The release head `c41dab962`, built locally with
`VITE_CASTING_ENABLED=1` as CI builds (Node 22.12 on macOS), measures 508,262
gzip bytes and 1,863,912 raw bytes across 37 landing chunks (largest chunk
351,215 bytes). It failed version 30 on raw bytes by 1,626; its gzip figure
plus the CI host's 473 bytes would have passed, by 818. The final 0.6.0 `main`
(`fed2956a7`), built the same way, measures 507,579 gzip and 1,860,786 raw
bytes across the same 37 landing chunks, so the growth is 683 gzip and 3,126
raw bytes, with no landing chunk added or removed. It is the 0.6.1 lanes' own
client code: `session-runtime` grows 1,225 raw bytes (#672's GM claim
recovery in `src/lib/sessionService.ts`), `session-firestore` 1,145 (#596's range note
reader in `src/lib/firestore.ts`), `ShipNavigationWorkspace` 404 and
`passengerBerth` 346 (#645's console of a ship in another part of the fleet),
and four chunks move by 63 bytes or less, not an import mistake. The new gzip
ceiling is the local figure plus 473 bytes for the CI host plus the usual
1,500-byte margin; the raw ceiling is the local figure plus the same 1,500-byte
margin, as in versions 29 and 30. The CI host's own gzip figure still waits on
the owner's decision about a gzip library for local parity (#530). If CI still
fails on gzip, the next calibration takes the CI-host figure from the failing
assertion, plus 1,500. The largest chunk, startup, render-update and
mobile-frame budgets are unchanged.

Baseline version 32 raises the landing gzip JavaScript ceiling from 510,235 to
511,978 bytes and the raw ceiling from 1,865,412 to 1,870,557 bytes, for the
0.6.2 release. The release head's web build (`ecb3d376b`, built locally with
`VITE_CASTING_ENABLED=1` as CI builds, Node 22.12 on macOS) measures 510,005
gzip bytes and 1,869,057 raw bytes across 37 landing chunks (largest chunk
352,736 bytes). It failed version 31 on raw bytes by 3,645; its gzip figure
plus the CI host's 473 bytes would also have failed, by 243. The final 0.6.1
`main` (`eb25e233d`), built the same way, measures 508,262 gzip and 1,863,912
raw bytes across the same 37 landing chunks (the figures version 31 was set
from), so the growth is 1,743 gzip and 5,145 raw bytes, with no landing chunk
added or removed. It is the 0.6.2 lanes' own client code: `index` grows 2,519
raw bytes (the shell: #692's rate-limited reconnect wait in `src/App.tsx`,
`src/components/CommunicationError.tsx` and `src/lib/commandErrors.ts`, and
#666's note and relay guards), `session-firestore` 1,521 (#596's range-hold
reader in `src/lib/firestore.ts`, and #692's wait), `session-runtime` 854
(`src/lib/sessionService.ts`: #694's dropped facilitator claim watch and
#692's hold) and `SessionWaiver` 251 (#596's Settings Disconnect line for a
shuttle holder); no other landing chunk changes, and the changelog entry is a
separate JSON asset, not landing JavaScript. The new gzip ceiling is the local
figure plus 473 bytes for the CI host plus the usual 1,500-byte margin; the raw
ceiling is the local figure plus the same 1,500-byte margin, as in versions 29
to 31. The CI host's own gzip figure still waits on the owner's decision about
a gzip library for local parity (#530). If CI still fails on gzip, the next
calibration takes the CI-host figure from the failing assertion, plus 1,500.
The largest chunk, startup, render-update and mobile-frame budgets are
unchanged.

The CI host gap has grown. For version 32's tree, GitHub Actions measured
510,512 gzip bytes against the local 510,005: a 507-byte gap, not the 473 that
versions 25 to 32 assume (0.6.2 release record, "Findings"). Version 32's
511,978-byte limit still holds 1,466 bytes of margin, so it stays. The next
calibration uses the local casting figure plus 507 bytes for the CI host plus
1,500, or, better, the CI host's own figure from the `render-performance-p637`
artifact plus 1,500 (#530).

Baseline version 33 raises the landing gzip JavaScript ceiling from 511,978 to
514,410 bytes and the raw ceiling from 1,870,557 to 1,877,938 bytes, for the
0.6.3 release. The 0.6.3 candidate (`fe5d5a6d0`) measured 1,876,438 raw and
512,910 gzip bytes on the CI host (run 48963223918, `render-performance-p637`
artifact) across 37 landing chunks (largest chunk 354,254 bytes), and failed
version 32 on raw bytes by 5,881. The release head's web build (`fb7c0849c`,
built locally with `VITE_CASTING_ENABLED=1` as CI builds, Node 22.12 on macOS)
measures the same 1,876,438 raw bytes and 512,394 gzip bytes, so the CI host's
gzip gap is now 516 bytes. The final 0.6.2 build (CI's `web-dist` artifact from
run 48773577087, the same 37 landing chunks) measures 1,869,057 raw bytes, so
the growth is 7,381 raw bytes, with no landing chunk added or removed. It is
the 0.6.3 lanes' own client code: `index` grows 4,693 bytes (the app shell,
where 0.6.3 changes `src/App.tsx`, `AppHeader`, `CicNotice`,
`CommunicationError` and `src/lib/commandErrors.ts`), `session-firestore` 1,518
(#596's range-hold causes in `src/lib/firestore.ts`), `session-runtime` 1,146
(`src/lib/sessionService.ts`: the #692, #694 and #672 recovery) and
`SessionWaiver` 24; no other landing chunk changes, and the changelog entry is
a separate JSON asset, not landing JavaScript. As version 32's note asks, the
new gzip ceiling is the CI host's own figure plus the usual 1,500-byte margin;
the raw ceiling is the figure plus the same 1,500 bytes. The largest chunk,
startup, render-update and mobile-frame budgets are unchanged.

Baseline version 34 raises the landing raw JavaScript ceiling from 1,877,938
to 1,880,773 bytes, for the 0.6.4 release, and keeps the gzip ceiling at
514,410 bytes. The release head's web build (`da5a95347`, built locally with
`VITE_CASTING_ENABLED=1` as CI builds, Node 22.12 on macOS) measures 1,879,273
raw and 513,232 gzip bytes across 37 landing chunks (largest chunk 354,578
bytes), and failed version 33 on raw bytes by 1,335. The 0.6.3 tree
(`b0365a4ec`), built the same way on the same host, gives the 0.6.3 figure of
1,876,438 raw bytes, so the growth is 2,835 raw bytes with no landing chunk
added or removed. It is the 0.6.4 lanes' own client code: `session-runtime`
grows 1,042 bytes (`src/lib/sessionService.ts`: #672's facilitator sign-out
form and its fallback), `SessionWaiver` 841 (`src/hooks/useDialogFocus.ts`:
#617's alerts take focus without scrolling and return it to a control on
screen), `index` 596 (the app shell, where the reconnect-limit countdown in
`CommunicationError` and the notice region in `CicNotice` live),
`session-firestore` 324 and `WolfAttackDradis` 32; the changelog entry is a
separate JSON asset, not landing JavaScript. The candidate's integration CI run (49082093837) stopped before the
render-performance step, so no CI host figure exists for it; the raw ceiling
is the local figure plus the usual 1,500 bytes, since the CI host's raw bytes
matched the local build's exactly for 0.6.3 (version 33). The gzip
figure stays under its ceiling: with 0.6.3's CI host gap of 516 bytes it would
read about 513,748 there, 662 bytes of headroom. The largest chunk, startup,
render-update and mobile-frame budgets are unchanged.
