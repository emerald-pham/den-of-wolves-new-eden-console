# Player-facing copy contract

The New Eden Console speaks like an issued fleet instrument. Labels describe a
real reading, authority boundary, or action. They do not expose implementation
vendors, web-product jargon, or retired fictional middleware.

## Approved vocabulary

| Meaning | Use | Avoid |
|---|---|---|
| Numbered game clock | `cycle` | `turn` |
| A player's device surface | `console` | `page`, `dashboard` |
| Joined table and its server-owned state | `session` | database or provider names |
| Connection before the player projection is ready | `session authorization pending` | retired Iris authentication copy |
| Shared connection | `fleet link` | Firebase or backend copy |
| Optional setup controls | `enable` / `disable` | `turn on` / `turn off` |
| Motion control | `Reduce motion` | announcing that an inactive system preference is off |
| A split fleet's separated ships, to their own crews | `your part of the fleet`, named by its ships; `the whole fleet` when unsplit | `fleet group` or a group id in member copy (facilitator controls keep `fleet group`) |
| The person running the game, in anything a player can read | `facilitator` | `GM` in player copy (facilitator-only controls, the GM console and its review scenes may keep `GM`) |

Call the numbered game clock a **cycle** in all player-facing labels, help,
announcements, accessible names, errors, and release notes. Never label it a
turn. Existing wire fields, callable names, document IDs, and internal symbols
such as `currentTurn` remain compatible; this is a product-copy convention.

Name the person running the game the **facilitator** in every line a player can
read: notices, blockers, next-actor lines, the fleet ticker, the debrief, and
server refusals that reach a player. A control only the facilitator can reach
may keep `GM`. Whether a line is player-read depends on who can see the screen
at run time, often in the same file as a facilitator-only control, so the copy
guard fails on every `GM` it finds unless the string, or its whole file, is
reviewed as facilitator-only under `facilitatorWording` in
`config/player-copy-contract.json`, with the reason. A new `GM` therefore fails
until someone decides who reads it: reword it for a player, or review it in
with the guard that keeps players out. A quoted mention ("GM") is not a use, and
release notes frozen under their own version stay as published; the entry being
written for the current release is checked. The guard also reads `functions/src/`
for the text the server stores in documents players can read (notices, ticker
lines and summaries). A thrown refusal reaches a player only as the client's
fixed line from `src/lib/commandErrors.ts`, so literals under a throw, an error
builder or a log call are outside the guard; how far it should reach over
refusal lines is the owner's call.

ATC, Press, Aegis, DRADIS, CIC, fleet, ship, station, role, phase, session,
cycle, and console are established terms. Player-visible errors state what the
operator can do next. Update and installation surfaces may use ordinary device
terms when that is required to explain a real device action.

## Inventory boundary

The deterministic guard scans production TypeScript and TSX string/template
literals, JSX text, visible and accessible attributes, `index.html`, the web
app manifest, command-error copy, update/install copy, and the Settings
changelog. Tests, comments, imports, CSS/class identifiers, persistence keys,
callable names, protocol values, and TypeScript property names are developer
or wire text rather than player copy.

Raw Firebase configuration failures in `src/lib/firebase.ts` and
`src/lib/firebaseConfig.ts` are reviewed developer diagnostics. Reachable
command failures pass through `src/lib/commandErrors.ts`, whose friendly copy
remains inside the scanned inventory.

The machine-readable vocabulary, forbidden patterns, and reviewed exclusions
live in `config/player-copy-contract.json`. `npm run test:copy-consistency`
runs `scripts/player-copy-contract.mjs`, which fails with the source file, line,
rule, and offending literal. The unit gate
runs the guard for every web release candidate.
