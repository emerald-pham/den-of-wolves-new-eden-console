import { useEffect, useId, useState } from 'react';
import './AutomaticProcedureReceiptsPanel.css';
import { subscribeGmActionAuditDetails, type GmActionAuditDetail } from '@/lib/firestore';
import { useResumeGeneration } from '@/lib/useResumeGeneration';
import type { ActionAuditDetailValue } from '../../functions/src/actionAudit';
import { personName, type NamedPlayer } from '@/lib/personName';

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

function valueText(value: ActionAuditDetailValue): string {
  if (value === null) return 'none';
  if (Array.isArray(value)) return value.map((entry) => valueText(entry)).join(', ');
  if (typeof value === 'object') {
    return Object.entries(value).map(([key, entry]) => `${key}: ${valueText(entry)}`).join('; ');
  }
  return String(value);
}

/**
 * Facilitator copy for recorded field names: the game's round is a cycle, and a
 * reply's revision is not the audit's committed revision shown in the heading.
 */
function fieldLabel(key: string, reply: boolean): string {
  if (key === 'turn') return 'cycle';
  if (reply && key === 'revision') return 'reply revision';
  return key;
}

function DetailList({ label, values, reply = false }: {
  readonly label: string;
  readonly values: Readonly<Record<string, ActionAuditDetailValue>>;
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
                <dd>{valueText(value)}</dd>
              </div>
            ))}
          </dl>
        )}
    </div>
  );
}

function Receipt({ detail, actorName }: { readonly detail: GmActionAuditDetail; readonly actorName: ActorName }) {
  const id = useId();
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
        <DetailList label="Choice" values={detail.choice} />
        <DetailList label="Committed result" values={detail.result} reply />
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
