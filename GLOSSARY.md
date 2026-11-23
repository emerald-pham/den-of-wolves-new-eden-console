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

### Actions

**Actor**:
The caller of a server action, as the server sees it from the records the action
has already read: signed-in uid, player record, presence, kicked and escape
state, role, console holding and GM instance.
_Avoid_: User, requester

**Admission declaration**:
One reviewed row per server action saying which actors it admits, whether a
Wolf attack holds it and whether it needs the current revision. It records the
action's behaviour; it does not enforce it.
_Avoid_: Permission list, access rules
