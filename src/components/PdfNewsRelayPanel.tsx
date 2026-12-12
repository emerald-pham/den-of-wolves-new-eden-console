import { useEffect, useRef, useState } from 'react';
import {
  createCurrentFleetGroupActions, keptPdfNewsRelay, restorePdfNewsRelay, type KeptPdfNewsRelay, type PdfNewsRelayReply,
} from '@/lib/fleetGroupService';
import { isServerAnsweredGroupFailure } from '@/lib/serverAnsweredGroupFailure';
import { useCommandClient } from '@/lib/commandClientContext';
import type { CommandTransport } from '@/lib/commandClient';
import {
  clearSessionDraft,
  readSessionDraft,
  writeSessionDraft,
  type SessionDraftScope,
} from '@/lib/sessionDraftStorage';
import { useSessionStore } from '@/store/useSessionStore';
import { PDF_ROLE_CONSOLE } from '@/data/pdfConsoles';
import './PdfNewsRelayPanel.css';
import { caughtErrorMessage } from '@/lib/commandClient';
import { isUncertainGroupAction, isUnconfirmedGroupAction, pendingUncertainActionText } from '@/lib/clientGuardError';
import { readerFleetPartShipIds } from '@/lib/fleetPart';
import { fleetPartShipNames, readerFleetAudience } from '@/lib/fleetPartName';

const PDF_COLONEL_ROLE_ID = PDF_ROLE_CONSOLE.roleId;
const MAX_RELAY_LENGTH = 240;

/**
 * One unsent relay draft per session, player and fleet group: a later group
 * never sees text written for another audience, and returning to a group or
 * reselecting the station in it restores that group's draft.
 */
function relayDraftScope(sessionId: string, uid: string, groupId: string): SessionDraftScope {
  return { kind: 'pdf-news-relay-draft', sessionId, uid, scope: groupId };
}

function readDraft(scope: SessionDraftScope | null): string {
  return scope ? readSessionDraft(scope, (value) => typeof value === 'string' ? value : null) ?? '' : '';
}

function writeDraft(scope: SessionDraftScope | null, text: string): void {
  if (!scope) return;
  if (text) writeSessionDraft(scope, text);
  else clearSessionDraft(scope);
}

/**
 * The relay attempt kept for an exact replay, in the tab's session storage beside the draft (#666 edge (a)). Unlike a
 * draft, it holds a request id: it is never sent on restore, and only a relay of exactly its text and Press choice, by
 * the same member in the same session and part of the fleet, replays it, which the server's receipt answers once. It is
 * written before the request leaves, so a reload during the flight finds it, and it goes when the attempt ends: relayed,
 * refused, or answered by a server failure (which only the open panel keeps, as before).
 */
function attemptKey(scope: SessionDraftScope): string | null {
  if (!scope.sessionId || !scope.uid || !scope.scope) return null;
  return ['pc10', 'pdf-news-relay-attempt', encodeURIComponent(scope.sessionId), encodeURIComponent(scope.uid),
    encodeURIComponent(scope.scope)].join(':');
}
function readAttempt(scope: SessionDraftScope): KeptPdfNewsRelay | null {
  const key = attemptKey(scope);
  if (!key || typeof window === 'undefined') return null;
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(key) ?? 'null');
    if (typeof parsed !== 'object' || parsed === null) return null;
    const value = parsed as Record<string, unknown>;
    return value.version === 1 && value.sessionId === scope.sessionId && value.actorUid === scope.uid &&
      value.groupId === scope.scope && typeof value.text === 'string' && value.text.trim() === value.text &&
      value.text.length > 0 && value.text.length <= MAX_RELAY_LENGTH && typeof value.handToPress === 'boolean' &&
      typeof value.requestId === 'string' && /^group-[\w-]{1,120}$/.test(value.requestId)
      ? { sessionId: scope.sessionId!, actorUid: scope.uid!, groupId: scope.scope, text: value.text,
        handToPress: value.handToPress, requestId: value.requestId } : null;
  } catch {
    return null;
  }
}
function rememberAttempt(scope: SessionDraftScope, kept: KeptPdfNewsRelay): void {
  const key = attemptKey(scope);
  if (!key || typeof window === 'undefined' || kept.sessionId !== scope.sessionId || kept.actorUid !== scope.uid ||
      kept.groupId !== scope.scope) return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ version: 1, ...kept }));
  } catch {
    // Storage is a convenience only; the page keeps the attempt while it is open.
  }
}
/** Forgets the stored attempt for this scope, only if it is the one named (another page's attempt stays). */
function forgetAttempt(scope: SessionDraftScope, requestId: string | undefined): void {
  const key = attemptKey(scope);
  if (!key || typeof window === 'undefined' || !requestId || readAttempt(scope)?.requestId !== requestId) return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Storage is a convenience only.
  }
}

/** Member wording (docs/PLAYER_COPY_LEXICON.md) for a relay the server may have taken (#666 0.6.2 review N9). */
const RELAY_REPLY_LOST = 'News may not have been relayed: the fleet link dropped before it was confirmed. ' +
  'Press Relay again; it will not be relayed twice. Your draft is kept.';
const RELAY_NOT_CONFIRMED = 'News may not have been relayed: the fleet link could not confirm it. ' +
  'Press Relay again; it will not be relayed twice. Your draft is kept.';
/** The server answered with a failure that is not a refusal; the link held, so the line does not blame it (R2-c). */
const RELAY_SERVER_FAILED = 'News may not have been relayed: the server reported a problem. ' +
  'Your draft is kept; press Relay again to retry it.';
/** While a relay that may not have been relayed is kept, only it may be relayed again; this names it. */
function keptRelayNotice(pending: string): string {
  let text = '';
  try {
    const parsed: unknown = JSON.parse(pending);
    if (typeof parsed === 'object' && parsed !== null && 'text' in parsed && typeof parsed.text === 'string') text = parsed.text;
  } catch { /* the kept relay is always the service's JSON; without it the line names no text */ }
  return 'Your last news may not have been relayed. Relay it again unchanged, with the same Press choice, before new news; ' +
    `it will not be relayed twice.${text ? ` It read: “${text}”` : ''}`;
}
/** A relay the server answered with a failure that is never a refusal; a link failure keeps the page-long hold (R2-c). */
const serverAnsweredFailure = isServerAnsweredGroupFailure;
function relayFailureMessage(cause: unknown): string {
  if (serverAnsweredFailure(cause)) return RELAY_SERVER_FAILED;
  if (isUncertainGroupAction(cause)) return RELAY_REPLY_LOST;
  if (isUnconfirmedGroupAction(cause)) return RELAY_NOT_CONFIRMED;
  const kept = pendingUncertainActionText(cause);
  if (kept !== undefined) return keptRelayNotice(kept);
  return caughtErrorMessage(cause, 'The P.D.F. news relay failed. Your draft is kept.');
}

/** #645: the confirmation names the audience the field and button named, as the fleet stands when the reply lands. */
function relayedNotice(handedToPress: boolean): string {
  const relayedTo = `Relayed to ${readerFleetAudience(readerFleetPartShipIds(useSessionStore.getState().session) !== undefined)}.`;
  return handedToPress
    ? `${relayedTo} Handed to the Press; the Press decides whether to publish it.`
    : `${relayedTo} Not handed to the Press.`;
}

type RelayActions = ReturnType<typeof createCurrentFleetGroupActions>;
/**
 * A relay's actions, with the Press choice of the attempt they keep, if any (#666 0.6.2 re-check R2-d), and the relay
 * they have out, if any, so a panel mounted during its flight joins it rather than showing its text as unsent (edge (b)).
 */
type RelayFlight = { promise: Promise<PdfNewsRelayReply>; sent: string; press: boolean };
type RelayHold = { actions: RelayActions; keptPress: boolean | undefined; flight: RelayFlight | null };
/**
 * The relay's actions, per command transport and draft scope, outlive the panel: the draft is kept in the tab's
 * session storage, so a Colonel who leaves the console and comes back sees it restored. Its kept attempt lives as long
 * (in this page), so relaying a restored draft whose reply was lost replays the same request id (#666 0.6.2 review N6).
 * A relay the server answered with a failure is released from here and kept by its panel alone, as before round 2, so
 * leaving the console ends it, not only a page reload (R2-c).
 */
const relayHolds = new WeakMap<CommandTransport, Map<string, RelayHold>>();
function relayHoldFor(transport: CommandTransport, key: string | null): RelayHold {
  let byKey = relayHolds.get(transport);
  if (!byKey) { byKey = new Map(); relayHolds.set(transport, byKey); }
  const id = key ?? '';
  let hold = byKey.get(id);
  if (!hold) {
    hold = { actions: createCurrentFleetGroupActions(transport), keptPress: undefined, flight: null };
    // Edge (a): a page reload restores the draft from the tab's storage, and its kept attempt with it, but only while
    // the restored draft is that attempt's text; otherwise the stored attempt is stale and goes.
    const scope = key ? JSON.parse(key) as SessionDraftScope : null;
    const kept = scope ? readAttempt(scope) : null;
    if (scope && kept) {
      if (readDraft(scope).trim() === kept.text) {
        restorePdfNewsRelay(hold.actions, kept);
        hold.keptPress = kept.handToPress;
      } else forgetAttempt(scope, kept.requestId);
    }
    byKey.set(id, hold);
  }
  return hold;
}
function pageHeld(transport: CommandTransport, key: string | null, hold: RelayHold): boolean {
  return relayHolds.get(transport)?.get(key ?? '') === hold;
}
/** Puts an attempt back in the page-long hold for its scope (R3-2). */
function holdRelay(transport: CommandTransport, key: string | null, hold: RelayHold): void {
  let byKey = relayHolds.get(transport);
  if (!byKey) { byKey = new Map(); relayHolds.set(transport, byKey); }
  byKey.set(key ?? '', hold);
}
function releaseRelayHold(transport: CommandTransport, key: string | null, hold: RelayHold): void {
  const byKey = relayHolds.get(transport);
  if (byKey?.get(key ?? '') === hold) byKey.delete(key ?? '');
}

/** The P.D.F. Colonel relays news to the current fleet group; a Press hand-off is a separate explicit choice. */
export default function PdfNewsRelayPanel({ enabled }: Readonly<{ enabled: boolean }>) {
  const session = useSessionStore(state => state.session);
  const me = useSessionStore(state => state.me);
  const connection = useSessionStore(state => state.connection);
  const freshness = useSessionStore(state => state.sessionSnapshotFreshness);
  const isPdfColonel = me?.role === 'player' && me.activeConsoleRoleId === PDF_COLONEL_ROLE_ID &&
    (me.assignedRoleId === PDF_COLONEL_ROLE_ID || me.seatId === PDF_COLONEL_ROLE_ID) &&
    (!me.assignedRoleId || !me.seatId || me.assignedRoleId === me.seatId);
  const groupId = me?.fleetGroupId ?? '';
  // Table parity (A3): the relay names the reader's part by its ships, never the group id.
  const partShipIds = readerFleetPartShipIds(session);
  const authorized = enabled && isPdfColonel && !!session && session.phase === 'active' &&
    me?.sessionId === session.id && /^fleet-[1-9][0-9]*$/.test(groupId);
  const ready = authorized && connection === 'live' && freshness === 'server';
  const pressAvailable = session?.pressEnabled !== false;
  const draftSessionId = authorized && session ? session.id : null;
  const draftUid = authorized && me ? me.uid : null;
  const draftScope = draftSessionId && draftUid ? relayDraftScope(draftSessionId, draftUid, groupId) : null;
  const draftKey = draftScope ? JSON.stringify(draftScope) : null;
  // A new audience gets fresh actions, so an uncertain attempt never retries into another group.
  const { transport } = useCommandClient();
  // A hold released after a server failure stays with this panel, for its own scope only (R2-c).
  const panelHold = useRef<{ key: string | null; hold: RelayHold } | null>(null);
  if (panelHold.current && panelHold.current.key !== draftKey) panelHold.current = null;
  const hold = panelHold.current?.hold ?? relayHoldFor(transport, draftKey);
  const activeKey = useRef(draftKey);
  activeKey.current = draftKey;
  const [draft, setDraft] = useState(() => readDraft(draftScope));
  // The shown draft as of the last render; the box is disabled while a relay is out, so it is the relayed text
  // unless the Colonel edited it after the reply landed elsewhere.
  const draftNow = useRef(draft);
  draftNow.current = draft;
  const [handToPress, setHandToPress] = useState(() => hold.flight?.press ?? hold.keptPress ?? false);
  // R3-c (KP8): a Press relay kept when the facilitator closed the Press still goes with its Press choice, shown ticked
  // and fixed. If it was relayed, the server's receipt answers the replay; if not, the closed Press refuses it, which
  // ends the attempt, and the member can relay the news without the Press.
  const pressFixed = !pressAvailable && hold.keptPress === true;
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const scope = draftSessionId && draftUid ? relayDraftScope(draftSessionId, draftUid, groupId) : null;
    const key = scope ? JSON.stringify(scope) : null;
    const scopeHold = panelHold.current?.key === key ? panelHold.current.hold : relayHoldFor(transport, key);
    const flight = scopeHold.flight;
    setDraft(readDraft(scope));
    // A kept relay comes back with its Press choice, so Relay as shown replays it (R2-d).
    setHandToPress(flight?.press ?? scopeHold.keptPress ?? false);
    setNotice('');
    setError('');
    setBusy(false);
    if (!flight) return undefined;
    // Edges (b) and (c): a relay out when this panel mounted (it was left, or the member moved back, during the flight)
    // is followed: its outcome is shown here as if this panel had sent it, and a commit clears the box while it still
    // shows the relayed text. The box stays editable (a draft edited meanwhile is the member's new text, and stays),
    // and a press of Relay with the same text joins the flight rather than sending again. A failure the server answered
    // stays with this panel, which is the one open (R2-c).
    let current = true;
    flight.promise.then((reply) => {
      if (!current) return;
      if (draftNow.current === flight.sent) {
        setDraft('');
        setHandToPress(false);
      }
      // The outcome replaces whatever a press during the flight showed, such as its pending refusal (review N2).
      setError('');
      setNotice(relayedNotice(reply.handedToPress));
    }, (cause: unknown) => {
      if (!current) return;
      if (serverAnsweredFailure(cause)) panelHold.current = { key, hold: scopeHold };
      setHandToPress(scopeHold.keptPress ?? false);
      setError(relayFailureMessage(cause));
    });
    return () => { current = false; };
  }, [draftSessionId, draftUid, groupId, transport]);

  if (!authorized) return null;

  const updateDraft = (text: string) => {
    setDraft(text);
    writeDraft(draftScope, text);
  };

  const relay = async () => {
    const key = draftKey;
    const scope = draftScope;
    const sent = draft;
    const pressChoice = pressFixed || (pressAvailable && handToPress);
    const used = hold;
    setBusy(true);
    setNotice('');
    setError('');
    // Edge (c): a retry of the attempt this panel holds after a server failure (its exact text and Press choice) goes
    // back to the page-long hold before it leaves, so a panel that remounts or moves back while it is out finds it.
    // New text is refused as pending without a request, and leaves the attempt with the panel.
    const kept = keptPdfNewsRelay(used.actions);
    if (panelHold.current?.hold === used && kept && kept.text === sent.trim() && kept.handToPress === pressChoice) {
      holdRelay(transport, key, used);
      panelHold.current = null;
    }
    const promise = used.actions.relayPdfNews(sent, pressChoice);
    // Edge (a): the attempt now out is in the tab's storage before anything awaits, so a reload during the flight, or
    // after a lost reply, finds it with the restored draft.
    const attempt = keptPdfNewsRelay(used.actions);
    if (scope && attempt && pageHeld(transport, key, used)) rememberAttempt(scope, attempt);
    const flight = { promise, sent, press: pressChoice };
    used.flight = flight;
    try {
      const reply = await promise;
      used.keptPress = undefined;
      // The server relayed it, so the group's kept draft of this text is forgotten, even if the Colonel moved
      // meanwhile: a return to the group cannot relay it a second time under a fresh request id (#666, review N3).
      // A draft edited since the relay left is the Colonel's new text, and stays. The stored clear follows the stored
      // text; the shown reset follows the shown text, so it holds when the tab's session storage cannot be used (B1).
      if (readDraft(scope) === sent) writeDraft(scope, '');
      if (activeKey.current !== key) return;
      if (draftNow.current === sent) {
        setDraft('');
        setHandToPress(false);
      }
      setNotice(relayedNotice(reply.handedToPress));
    } catch (cause) {
      // The attempt is kept on any failure that is not a refusal; it remembers its Press choice (R2-d). A failure the
      // server answered moves it from the page-long hold to this panel's own (R2-c); a later dropped or unconfirmed
      // reply to it moves it back, since that retry may have been relayed (R3-2).
      const uncertain = isUncertainGroupAction(cause) || isUnconfirmedGroupAction(cause);
      if (uncertain) used.keptPress = pressChoice;
      else if (pendingUncertainActionText(cause) === undefined) used.keptPress = undefined;
      if (serverAnsweredFailure(cause)) {
        releaseRelayHold(transport, key, used);
        if (activeKey.current === key) panelHold.current = { key, hold: used };
      } else if (uncertain && panelHold.current?.hold === used) {
        holdRelay(transport, key, used);
        panelHold.current = null;
      }
      if (activeKey.current !== key) return;
      setError(relayFailureMessage(cause));
    } finally {
      if (used.flight === flight) used.flight = null;
      // The stored attempt follows the page-long hold: kept while it keeps an attempt, gone once that attempt ends or
      // only this panel keeps it.
      const now = keptPdfNewsRelay(used.actions);
      if (scope && now && pageHeld(transport, key, used)) rememberAttempt(scope, now);
      else if (scope) forgetAttempt(scope, attempt?.requestId);
      if (activeKey.current === key) setBusy(false);
    }
  };

  return <section className="console-workspace__section pdf-news-relay" aria-labelledby="pdf-news-relay-title">
    <h3 id="pdf-news-relay-title">P.D.F. Colonel news relay</h3>
    <p>Relay news to {partShipIds ? `your part of the fleet (${fleetPartShipNames(partShipIds)})` : 'the whole fleet'} outside
      Wolf attacks. Replies appear in {partShipIds ? 'your part of the fleet’s' : 'the fleet’s'} notes.</p>
    {!ready && <p role="status">Reconnect and refresh current P.D.F. Colonel authority to relay news.</p>}
    <label className="pdf-news-relay__field" htmlFor="pdf-news-relay-text">News for {readerFleetAudience(partShipIds !== undefined)}</label>
    <textarea id="pdf-news-relay-text" maxLength={MAX_RELAY_LENGTH} value={draft} disabled={busy}
      onChange={event => updateDraft(event.target.value)} />
    {(pressAvailable || pressFixed) && <label className="pdf-news-relay__press">
      <input type="checkbox" checked={pressFixed || handToPress} disabled={busy || pressFixed}
        aria-describedby="pdf-news-relay-press-note"
        onChange={event => setHandToPress(event.target.checked)} />
      Also hand to the Press
    </label>}
    {(pressAvailable || pressFixed) && <p id="pdf-news-relay-press-note" className="pdf-news-relay__note">
      Off by default. Only this message text goes to the Press, and the Press decides whether to publish it.
    </p>}
    <div className="pdf-news-relay__actions">
      <button className="cic-action-button" type="button" disabled={!ready || busy || !draft.trim()}
        onClick={() => void relay()}>{busy ? 'Relaying…' : `Relay to ${readerFleetAudience(partShipIds !== undefined)}`}</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
