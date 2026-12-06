import { useEffect, useId, useState } from 'react';
import './AutomaticProcedureReceiptsPanel.css';
import { subscribeGmActionAuditDetails, type GmActionAuditDetail } from '@/lib/firestore';
import { useResumeGeneration } from '@/lib/useResumeGeneration';
import type { ActionAuditDetailValue } from '../../functions/src/actionAudit';
import { personName, roleTitle, shipSystemName, vesselName, type NamedPlayer } from '@/lib/personName';
import { findVessel } from '@/data/ships';
import { SHUTTLECRAFT } from '@/data/shuttles';

interface Props {
  readonly sessionId: string | undefined;
  readonly isGm: boolean;
  /** #645: the facilitator's roster, so a receipt names its actor; the uid is never shown. */
  readonly players?: readonly NamedPlayer[];
  /** Facilitator consoles, so a ruling names the console that made it. */
  readonly facilitators?: readonly Readonly<{ uid: string; name: string }>[];
}

type ActorName = (uid: string) => string;

function actionLabel(action: string): string {
  const words = action.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What a recorded field names, so its value prints by the game's printed names (#645). */
type FieldKind = 'vessel' | 'system' | 'person' | 'role';
function fieldKind(key: string): FieldKind | undefined {
  if (/(?:^(?:ship|vessel|craft|shuttle)|(?:Ship|Vessel|Craft|Shuttle))Ids?$/.test(key)) return 'vessel';
  if (/(?:^s|S)ystemIds?$/.test(key)) return 'system';
  if (/(?:^u|U)ids?$/.test(key)) return 'person';
  if (/(?:^r|R)oleIds?$/.test(key)) return 'role';
  return undefined;
}

/** The receipt's printed context: its ship, for consoles, and the facilitator's roster, for people. */
type PrintContext = Readonly<{ shipId: string | undefined; person: ActorName }>;

function recordShipId(values: Readonly<Record<string, ActionAuditDetailValue>>): string | undefined {
  const ship = Object.entries(values).find(([key, value]) => typeof value === 'string' && fieldKind(key) === 'vessel' &&
    /(?:^s|S)hipId$/.test(key));
  return ship?.[1] as string | undefined;
}

function printedId(kind: FieldKind | undefined, id: string, context: PrintContext): string {
  if (kind === 'vessel') {
    return findVessel(id) || SHUTTLECRAFT.some((craft) => craft.id === id) ? vesselName(id) : id;
  }
  if (kind === 'system') {
    const name = shipSystemName(context.shipId, id);
    return name === 'an unlisted console' ? id : name;
  }
  if (kind === 'person') return context.person(id);
  if (kind === 'role') return roleTitle(id) ?? id;
  return id;
}

/**
 * Facilitator copy for recorded field names (#645): words, never camel-case keys; an id field reads by
 * what it names ("host ship", "systems", "holder"). The game's round is a cycle, and a reply's revision
 * is not the audit's committed revision shown in the heading.
 */
function fieldLabel(key: string, reply: boolean): string {
  if (key === 'turn') return 'cycle';
  if (reply && key === 'revision') return 'reply revision';
  const named = fieldKind(key) === undefined ? key : key.replace(/(?:Id|Uid|id|uid)(s?)$/, '$1');
  return (named || key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
}

function valueText(value: ActionAuditDetailValue, key: string, context: PrintContext): string {
  if (value === null) return 'none';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (Array.isArray(value)) return value.map((entry) => valueText(entry, key, context)).join(', ');
  if (typeof value === 'object') {
    // Array.isArray does not narrow a readonly array, so the record is named here.
    const record = value as Readonly<Record<string, ActionAuditDetailValue>>;
    const inner = { ...context, shipId: recordShipId(record) ?? context.shipId };
    return Object.entries(record).map(([entryKey, entry]) =>
      `${fieldLabel(entryKey, false)}: ${valueText(entry, entryKey, inner)}`).join('; ');
  }
  return typeof value === 'string' ? printedId(fieldKind(key), value, context) : String(value);
}

function DetailList({ label, values, context, reply = false }: {
  readonly label: string;
  readonly values: Readonly<Record<string, ActionAuditDetailValue>>;
  readonly context: PrintContext;
  readonly reply?: boolean;
}) {
  const id = useId();
  const entries = Object.entries(values);
  return (
    <div role="group" aria-labelledby={id}>
      <h6 className="gm-console__hint" id={id}>{label}</h6>
      {entries.length === 0
        ? <p className="gm-console__hint">None recorded.</p>
        : (
          <dl>
            {entries.map(([key, value]) => (
              <div key={key}>
                <dt>{fieldLabel(key, reply)}</dt>
                <dd>{valueText(value, key, context)}</dd>
              </div>
            ))}
          </dl>
        )}
    </div>
  );
}

function Receipt({ detail, actorName }: { readonly detail: GmActionAuditDetail; readonly actorName: ActorName }) {
  const id = useId();
  const context: PrintContext = { shipId: recordShipId(detail.choice) ?? recordShipId(detail.result), person: actorName };
  return (
    <li>
      <article className="automatic-receipts-panel__receipt" aria-labelledby={id}>
        <h5 className="gm-console__status" id={id}>
          {actionLabel(detail.action)} // {detail.requestId}
        </h5>
        <p className="gm-console__hint">
          {detail.resolutionSource.replace(/-/g, ' ')} // committed revision {detail.revision} // actor{' '}
          <span className="automatic-receipts-panel__identifier">{actorName(detail.actorUid)}</span>
          {detail.createdAt ? ` // ${detail.createdAt}` : ''}
        </p>
        <DetailList label="Choice" values={detail.choice} context={context} />
        <DetailList label="Committed result" values={detail.result} context={context} reply />
      </article>
    </li>
  );
}

/** One audience's receipts under its own heading, newest first. */
function ReceiptGroup({ title, empty, details, announce, actorName }: {
  readonly actorName: ActorName;
  readonly title: string;
  readonly empty: string;
  readonly details: readonly GmActionAuditDetail[];
  readonly announce: boolean;
}) {
  const id = useId();
  return (
    <section className="automatic-receipts-panel__group" aria-labelledby={id}>
      <h4 className="gm-console__status" id={id}>{title}</h4>
      {details.length === 0
        ? <p className="gm-console__status" role={announce ? 'status' : undefined}>{empty}</p>
        : (
          <ul className="automatic-receipts-panel__list">
            {details.map((detail) => <Receipt detail={detail} actorName={actorName} key={detail.requestId} />)}
          </ul>
        )}
    </section>
  );
}

/**
 * Facilitator-only log of automatic procedures, with facilitator rulings
 * (counter clicks, repairs and rule calls) kept under their own heading. It reads the server-written
 * choice and committed result; players never open this read path.
 */
export default function AutomaticProcedureReceiptsPanel({ sessionId, isGm, players = [], facilitators = [] }: Props) {
  const [details, setDetails] = useState<readonly GmActionAuditDetail[]>([]);
  // Rules end this listener while the facilitator is expired; it reopens on each accepted resume.
  const resumeGeneration = useResumeGeneration();

  useEffect(() => {
    if (!isGm || !sessionId) return;
    let active = true;
    const stop = subscribeGmActionAuditDetails(sessionId, (next) => {
      if (active) setDetails(next);
    });
    return () => {
      active = false;
      stop();
    };
  }, [isGm, resumeGeneration, sessionId]);

  if (!isGm) return null;
  const actorName: ActorName = (uid) => {
    const console = facilitators.find((candidate) => candidate.uid === uid);
    if (console) return console.name ? `facilitator // ${console.name}` : 'facilitator';
    return personName(uid, { players });
  };
  return (
    <section
      className="gm-console__module automatic-receipts-panel cic-frame"
      aria-label="Automatic procedure receipts"
    >
      <h3 className="gm-console__section-title">Automatic procedure receipts</h3>
      <ReceiptGroup
        title="Automatic procedures"
        empty="No automatic procedure receipts yet."
        details={details.filter((detail) => detail.resolutionSource !== 'facilitator')}
        announce
        actorName={actorName}
      />
      <ReceiptGroup
        title="Facilitator rulings"
        empty="No facilitator rulings yet."
        details={details.filter((detail) => detail.resolutionSource === 'facilitator')}
        announce={false}
        actorName={actorName}
      />
    </section>
  );
}
