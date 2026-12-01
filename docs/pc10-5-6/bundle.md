# PC10.5 + PC10.6 bundle lane evidence

Lane `bundle`, branch `lane/bundle-20261201`, built on
`integration/pc10-5-6-20261201` at `3f0b80460` and re-merged with the
integration tip before reporting. One ticket, #593. Tooling and build
configuration only: no player-facing change, no version or changelog entry.

## #593 The session runtime chunk keeps working headroom

- Built: `vite.config.ts` splits two crowded manual chunks along seams the
  build output supports. The per-chunk limit (`MAX_CHUNK_BYTES = 500 * 1024`,
  512,000 B) is unchanged.
  - `session-runtime` (`sessionService.ts` plus `firestore.ts`) becomes
    `session-runtime` (`sessionService.ts` and the modules only it reaches) and
    `session-firestore` (the `firestore.ts` adapter and the modules both
    share). `sessionService.ts` imports the adapter; nothing the adapter
    reaches imports `sessionService.ts`, so the two chunks form no cycle.
  - `firebase-firestore` was also within 25 KB of the limit (497,246 B). The
    SDK stays in `firebase-firestore`; its bundled third-party dependencies
    (`re2js` and the two `@firebase/webchannel-wrapper` entry points) move to
    `firestore-deps`.
- `scripts/check-bundle-size.mjs` gains an optional `--min-headroom <bytes>`
  flag that also fails when a chunk sits within that many bytes of the limit.
  Without the flag it enforces only the limit, as before, so the CI step and
  `npm run test:bundle` behave exactly as they did.
- Commits: `b2887bb8b` (check first: `--min-headroom 25600` failed on the
  unchanged build with `session-runtime` 665 B and `firebase-firestore`
  14,754 B of headroom), `75871da59` (configuration).

### Chunk sizes (production build, bytes)

| Chunk | Before | After | Headroom after |
| --- | ---: | ---: | ---: |
| `session-runtime` | 511,335 | 199,657 | 312,343 |
| `session-firestore` | (in session-runtime) | 311,744 | 200,256 |
| `firebase-firestore` | 497,246 | 300,967 | 211,033 |
| `firestore-deps` | (in firebase-firestore) | 195,704 | 316,296 |

The largest chunk is now `session-firestore` at 311,744 B. Static chunk
import cycles in the build manifest: 0.

After merging integration tip `7f01121a6` (the session lane's work), the tip
itself, without this split, builds `session-runtime` at 514,683 B, which
fails `node scripts/check-bundle-size.mjs`. With the split merged in:

| Chunk | Tip `7f01121a6` | Merged lane head | Headroom |
| --- | ---: | ---: | ---: |
| `session-runtime` | 514,683 | 203,001 | 308,999 |
| `session-firestore` | (in session-runtime) | 311,762 | 200,238 |
| `firebase-firestore` | 497,246 | 300,967 | 211,033 |
| `firestore-deps` | (in firebase-firestore) | 195,704 | 316,296 |

### Landing first-render JavaScript (build manifest)

Measured from `vite build --manifest`: the `index.html` entry plus its static
import closure, which is exactly the set `index.html` loads and modulepreloads
before first render. The P637 gate's landing measurement agrees.

| | Files | Raw bytes | Gzip bytes (default level) |
| --- | ---: | ---: | ---: |
| Before (`3f0b80460`) | 29 | 1,769,572 | 476,548 |
| After (`75871da59`) | 31 | 1,769,516 | 476,959 |

| Tip `7f01121a6` | 30 | 1,773,500 | 478,055 |
| Merged lane head | 32 | 1,773,461 | 478,459 |

Raw first-render JavaScript is 56 B smaller (39 B after the merge). No lazy module moved onto the
landing path: the two new files are the halves of chunks that were already
loaded there. Gzip is 411 B (0.09%) larger because the halves compress
separately; it stays under the P637 landing gzip budget of 491,219 B.

### Focused commands and results

- `node scripts/check-bundle-size.mjs`: pass, before and after.
- `node scripts/check-bundle-size.mjs --min-headroom 25600`: failed before
  (two chunks), passes after.
- `npm run build`: pass.
- `npm run test:performance:p637`: PASS (landing 1,769,516 B raw, 476,959 B
  gzip, largest chunk 311,744 B; landing startup p95 143.68 ms, route startup
  p95 221.4 ms; all other budgets passed).
- After merging tip `7f01121a6`: `npm run build`, both bundle checks,
  `npm run test:performance:p637` (PASS; landing 1,773,461 B raw, 478,459 B
  gzip, largest chunk 311,762 B; startup p95 127.71 ms and 139.48 ms) and
  `npm run test:typography:browser` all pass again; `git diff --check` clean.
- `npm run test:typography:browser`: pass (56 PC01 cases, 7 surfaces, 8 Voyage
  metadata renders, 4 viewports, normal and reduced motion).
- `npm run test:ticker:browser`: pass on the second run (24 smoke cases plus the
  normal and reduced lifecycle proofs). The first run timed out after 5 s in
  one case (`press/pending/normal/1440x900`) while the host load average was
  about 48; the same case passed on the rerun. The gate runs against the Vite
  dev server, where `manualChunks` does not apply, so the chunk split cannot
  change its result.
- `npx vitest run --project unit src/config/siteAccessChunk.test.ts src/releasePipeline.test.ts`:
  72 passed (the site-access chunk pin is unchanged).
- `npm run lint`: 0 errors.

### Gameplay and emulator proof, and limits

None needed: the change moves modules between chunks without changing any
module. The P637 gate loads the split production build in Chromium (landing
and cached-session Role Select startup); the ticker gate runs on the dev
server. No emulator row was claimed.

### Unresolved acceptance

None. The 25 KB headroom was read as 25,600 B (25 KiB), the stricter reading.

### Assumptions

- "No more JavaScript before first render" is measured in raw bytes, as the
  ticket's manifest comparison implies; the gzip change is recorded above.
- The headroom requirement is an opt-in check flag, not a new default, so the
  per-chunk limit stays the only build gate.
