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
unlock. It never grants a site unlock by itself.
_Avoid_: Admin password, site password

### Facilitator

**Facilitator feed**:
The one source of a GM console's facilitator-only live data. It opens those
private listeners only while this device's GM instance is verified, and when GM
authority is lost it stops every one of them and clears the private data.
_Avoid_: GM listeners, GM subscriptions, private feeds

### Session state

**Session reconciliation**:
The one client rule set that decides what a browser's session holds after an
event, such as a live listener snapshot or a listener error. It keeps the
projections a player has already accepted across a public header update and
withdraws freshness-gated ones when server freshness is lost.
_Avoid_: Session merge, snapshot sync, store update
