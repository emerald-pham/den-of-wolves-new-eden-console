# Den of Wolves: New Eden Console

A multiplayer companion console that players, Press and GMs use to run a game
of the Den of Wolves: New Eden megagame.

## Language

### Access

**Site password**:
The one shared password that everyone allowed to use the console is given.
Without a site unlock, the site shows nothing but its entry screen.
_Avoid_: Access code, passcode, app password, login

**Site unlock**:
A browser's state after it has accepted the site password.
_Avoid_: Login, sign-in, authentication

**GM access password**:
The separate password that grants GM mode to a browser that already has a site
unlock. It never grants a site unlock by itself. Only its digest is stored, in
the server-only Firestore document `serverConfig/gmAccess`, never in the
repository.
_Avoid_: Admin password, site password

### Actions

**Actor**:
The caller of a server action, as the server sees it from the records the action
has already read: signed-in uid, player record, presence, kicked and escape
state, role, console holding and GM instance.
_Avoid_: User, requester

**Admission declaration**:
One reviewed row per server action saying which actors it admits, whether a
Wolf attack holds it and whether it needs the current revision. The
command-receipt module enforces the row for each action that runs through it;
for every other action the row records behaviour the action still checks itself.
Authorization a row cannot express, such as "only the session owner", stays
before the receipt is read, because a replay skips the action's preconditions.
_Avoid_: Permission list, access rules

**Command (client)**:
One game action a browser sends to the server through the client command
module: a callable name, a payload and a reply parser. The module checks
session freshness, reuses the request id only while the outcome is unknown,
binds the reply to the request and turns any failure into player-safe copy.
Its transport is the only client code that calls the Functions SDK; the
session outbox sends its queued commands through the same transport.
_Avoid_: Callable call, request, mutation

**Command receipt**:
The private server record of one game action's request id: the command's
fingerprint and the reply it committed, replied stale or left unchanged. A retry
with the same fingerprint replays that reply; any other reuse is refused. The
command-receipt module runs the receipt, replay, audit and stale steps inside
the action's own transaction.
_Avoid_: Idempotency record, request log

### Facilitator

**Facilitator feed**:
The one source of a GM console's facilitator-only live data. Its crisis
listeners wait until the live GM instance manifest lists this device's GM
instance; its other private listeners open while that check is still running,
on the device's own record of its GM authority. When the manifest drops this
instance or a manifest or crisis link fails, the feed revokes authority: it
stops the manifest and crisis listeners, clears the instance list, rosters and
crisis data, and takes the device offline for GM recovery. The console must
then disconnect the feed, as it does whenever the authority facts change.
Disconnecting stops every remaining listener and clears the remaining private
data, but leaves the event log, damage draws, Wolf attack window, GM instance
list, connected roster and approaching-vessel response as they were. A feed
supports one connection at a time.
_Avoid_: GM listeners, GM subscriptions, private feeds

### Session state

**Session reconciliation**:
The one client rule set that decides what a browser's session holds after an
event: a live listener snapshot, a listener error, a command result, an outbox
replay, a feature reply or a join or resume result. It keeps the projections a
player has already accepted across a public header update and withdraws
freshness-gated projections when server freshness is lost. A command or
feature reply names the session it was built from; it is dropped only when that
session changed before the reply was dispatched. That drop is a backstop:
callers read the session after the callable returns, so keeping a reply off a
newer snapshot that lands during the call is the job of each writer's authority
checkpoint (`isCurrentSessionAuthority` and the snapshot authority version),
not of the reconciliation. Capturing the session before the call is tracked on #461. Only
its store wiring writes the client session, with these store-internal
exceptions: `setMe`, `setGmInstance`, `setConnection` and the freshness setters
strip the Voyage 33 movement when they withdraw its authority;
`setVoyage33MovementProjection` is driven by the reconciliation's signals; and
disconnect or reset clear the session.
_Avoid_: Session merge, snapshot sync, store update
