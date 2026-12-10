import { useEffect, useRef, useState } from 'react';
import { createCurrentFleetGroupActions } from '@/lib/fleetGroupService';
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

/** Member wording (docs/PLAYER_COPY_LEXICON.md) for a relay the server may have taken (#666 0.6.2 review N9). */
const RELAY_REPLY_LOST = 'News may not have been relayed: the fleet link dropped before it was confirmed. ' +
  'Press Relay again; it will not be relayed twice. Your draft is kept.';
const RELAY_NOT_CONFIRMED = 'News may not have been relayed: the fleet link could not confirm it. ' +
  'Press Relay again; it will not be relayed twice. Your draft is kept.';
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
function relayFailureMessage(cause: unknown): string {
  if (isUncertainGroupAction(cause)) return RELAY_REPLY_LOST;
  if (isUnconfirmedGroupAction(cause)) return RELAY_NOT_CONFIRMED;
  const kept = pendingUncertainActionText(cause);
  if (kept !== undefined) return keptRelayNotice(kept);
  return caughtErrorMessage(cause, 'The P.D.F. news relay failed. Your draft is kept.');
}

type RelayActions = ReturnType<typeof createCurrentFleetGroupActions>;
/**
 * The relay's actions, per command transport and draft scope, outlive the panel: the draft is kept in the tab's
 * session storage, so a Colonel who leaves the console and comes back sees it restored. Its kept attempt lives as long
 * (in this page), so relaying a restored draft whose reply was lost replays the same request id (#666 0.6.2 review N6).
 */
const relayActions = new WeakMap<CommandTransport, Map<string, RelayActions>>();
function relayActionsFor(transport: CommandTransport, key: string | null): RelayActions {
  let byKey = relayActions.get(transport);
  if (!byKey) { byKey = new Map(); relayActions.set(transport, byKey); }
  const id = key ?? '';
  let actions = byKey.get(id);
  if (!actions) {
    actions = createCurrentFleetGroupActions(transport);
    byKey.set(id, actions);
  }
  return actions;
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
  const actions = relayActionsFor(transport, draftKey);
  const activeKey = useRef(draftKey);
  activeKey.current = draftKey;
  const [draft, setDraft] = useState(() => readDraft(draftScope));
  // The shown draft as of the last render; the box is disabled while a relay is out, so it is the relayed text
  // unless the Colonel edited it after the reply landed elsewhere.
  const draftNow = useRef(draft);
  draftNow.current = draft;
  const [handToPress, setHandToPress] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDraft(readDraft(draftSessionId && draftUid ? relayDraftScope(draftSessionId, draftUid, groupId) : null));
    setHandToPress(false);
    setNotice('');
    setError('');
    setBusy(false);
  }, [draftSessionId, draftUid, groupId]);

  if (!authorized) return null;

  const updateDraft = (text: string) => {
    setDraft(text);
    writeDraft(draftScope, text);
  };

  const relay = async () => {
    const key = draftKey;
    const scope = draftScope;
    const sent = draft;
    const pressChoice = pressAvailable && handToPress;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const reply = await actions.relayPdfNews(sent, pressChoice);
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
      // #645: the confirmation names the audience the field and button named.
      const relayedTo = `Relayed to ${readerFleetAudience(partShipIds !== undefined)}.`;
      setNotice(reply.handedToPress
        ? `${relayedTo} Handed to the Press; the Press decides whether to publish it.`
        : `${relayedTo} Not handed to the Press.`);
    } catch (cause) {
      if (activeKey.current !== key) return;
      setError(relayFailureMessage(cause));
    } finally {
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
    {pressAvailable && <label className="pdf-news-relay__press">
      <input type="checkbox" checked={handToPress} disabled={busy}
        aria-describedby="pdf-news-relay-press-note"
        onChange={event => setHandToPress(event.target.checked)} />
      Also hand to the Press
    </label>}
    {pressAvailable && <p id="pdf-news-relay-press-note" className="pdf-news-relay__note">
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
