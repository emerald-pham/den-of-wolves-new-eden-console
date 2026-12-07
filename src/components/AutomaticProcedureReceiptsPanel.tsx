import { useEffect, useId, useState } from 'react';
import './AutomaticProcedureReceiptsPanel.css';
import { subscribeGmActionAuditDetails, type GmActionAuditDetail } from '@/lib/firestore';
import { useResumeGeneration } from '@/lib/useResumeGeneration';
import type { ActionAuditDetailValue } from '../../functions/src/actionAudit';
import { personName, roleTitle, shipSystemName, vesselName, type NamedPlayer } from '@/lib/personName';
import { ALL_VESSEL_DEFINITIONS, findVessel } from '@/data/ships';
import { SHUTTLECRAFT } from '@/data/shuttles';
import { RESOURCE_DEFINITIONS } from '@/data/resources';
import { FIGHTER_WING_IDS, fighterWingCallsign } from '@/data/aegisConsoles';
import { fleetGroupPartName } from '@/lib/fleetPartName';

interface Props {
  readonly sessionId: string | undefined;
  readonly isGm: boolean;
  /** #645: the facilitator's roster, so a receipt names its actor; the uid is never shown. */
  readonly players?: readonly NamedPlayer[];
  /** Facilitator consoles, so a ruling names the console that made it (by its uid or its console id). */
  readonly facilitators?: readonly Readonly<{ uid: string; name: string; id?: string }>[];
  /** #645: the session's parts of the fleet, so a recorded fleet group reads by its ships, never its id. */
  readonly shipFleetGroupIds?: Readonly<Record<string, string>> | undefined;
  readonly activeVesselIds?: readonly string[] | undefined;
}

type ActorName = (uid: string) => string;

function actionLabel(action: string): string {
  const words = action.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

type Value = ActionAuditDetailValue;
type ValueRecord = Readonly<Record<string, Value>>;

/**
 * Keys that only repeat the receipt's own identity (its session, request, idempotency and audit ids, the
 * reply's type tag and the rule call's constant label); the heading already shows the request id.
 */
const IDENTITY_KEYS = new Set(['sessionId', 'requestId', 'idempotencyKey', 'auditId', 'callId', 'type', 'label']);

/** What a recorded field names, so its value prints by the game's printed names (#645). */
type FieldKind = 'vessel' | 'system' | 'person' | 'role' | 'resource' | 'wing' | 'research' | 'group' | 'console'
  | 'words' | 'steps' | 'allocations' | 'call';
function fieldKind(key: string): FieldKind | undefined {
  if (/(?:^(?:ship|vessel|craft|shuttle)|(?:Ship|Vessel|Craft|Shuttle))Ids?$/.test(key)) return 'vessel';
  if (/(?:^s|S)ystemIds?$/.test(key) || key === 'consoleId') return 'system';
  if (/(?:^u|U)ids?$/.test(key)) return 'person';
  if (/(?:^r|R)oleIds?$/.test(key)) return 'role';
  if (key === 'resourceId' || key === 'resource') return 'resource';
  if (key === 'wingId') return 'wing';
  if (key === 'trackIds' || key === 'researchIds') return 'research';
  if (key === 'groupId') return 'group';
  if (key === 'instanceId') return 'console';
  if (key === 'audience' || key === 'requiredChoice' || key === 'action') return 'words';
  if (key === 'steps' || key === 'appliedSteps') return 'steps';
  if (key === 'allocations') return 'allocations';
  if (key === 'supersedesCallId') return 'call';
  return undefined;
}

const FIELD_LABELS: Readonly<Record<string, string>> = {
  turn: 'cycle', groupId: 'fleet group', instanceId: 'facilitator console', trackIds: 'research tracks',
  researchIds: 'research tracks', supersedesCallId: 'supersedes call',
};

/** The receipt's printed context: its ship, for consoles, and the facilitator's roster, consoles and parts. */
type PrintContext = Readonly<{
  shipId: string | undefined;
  person: ActorName;
  console: (instanceId: string) => string | undefined;
  group: (groupId: string) => string;
}>;

function isRecord(value: Value): value is ValueRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function recordShipId(values: ValueRecord): string | undefined {
  const ship = Object.entries(values).find(([key, value]) => typeof value === 'string' && fieldKind(key) === 'vessel' &&
    /(?:^s|S)hipId$/.test(key));
  return ship?.[1] as string | undefined;
}

function knownVessel(id: string): boolean {
  return findVessel(id) !== undefined || SHUTTLECRAFT.some((craft) => craft.id === id);
}

function resourceLabel(id: string): string | undefined {
  return RESOURCE_DEFINITIONS.find((resource) => resource.id === id)?.label;
}

/** A console by its printed name: on the receipt's ship first, then on any ship that prints it. */
function consoleName(shipId: string | undefined, id: string): string | undefined {
  const onShip = shipSystemName(shipId, id);
  if (onShip !== 'an unlisted console') return onShip;
  for (const vessel of ALL_VESSEL_DEFINITIONS) {
    const system = vessel.systems?.find((candidate) => candidate.id === id);
    if (system) return system.name;
  }
  return undefined;
}

function signedSteps(steps: readonly number[]): string {
  return steps.map((step) => (step > 0 ? `+${step}` : String(step))).join(', ');
}

function printedId(kind: FieldKind | undefined, id: string, context: PrintContext): string {
  switch (kind) {
    case 'vessel': return knownVessel(id) ? vesselName(id) : id;
    case 'system': return consoleName(context.shipId, id) ?? id;
    case 'research': return consoleName(undefined, id) ?? id;
    case 'person': return context.person(id);
    case 'role': return roleTitle(id) ?? id;
    case 'resource': return resourceLabel(id) ?? id;
    case 'wing': return (FIGHTER_WING_IDS as readonly string[]).includes(id)
      ? `Fighter Wing ${fighterWingCallsign(id as (typeof FIGHTER_WING_IDS)[number])}` : id;
    case 'group': return context.group(id);
    case 'console': return context.console(id) ?? id;
    case 'words': return id === 'gm-only' ? 'facilitator only' : id.replace(/-/g, ' ');
    case 'steps': {
      const steps = id.split(',').map(Number);
      return steps.every(Number.isFinite) ? signedSteps(steps) : id;
    }
    case 'allocations': {
      // The scavenge choice records its allocations as one JSON string: ship → resource → amount.
      try {
        const parsed = JSON.parse(id) as Value;
        return isRecord(parsed) ? recordText(parsed, context) : id;
      } catch {
        return id;
      }
    }
    default: return id;
  }
}

/**
 * Facilitator copy for recorded field names (#645): words, never camel-case keys; an id field reads by
 * what it names ("host ship", "systems", "holder"). The game's round is a cycle, and a reply's revision
 * is not the audit's committed revision shown in the heading.
 */
function fieldLabel(key: string, reply: boolean): string {
  if (reply && key === 'revision') return 'reply revision';
  const fixed = FIELD_LABELS[key];
  if (fixed) return fixed;
  const named = fieldKind(key) === undefined ? key : key.replace(/(?:Id|Uid|id|uid)(s?)$/, '$1');
  return (named || key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
}

/** A key inside a nested record: a ship or a resource by its printed name, else the field's words. */
function entryLabel(key: string): string {
  if (knownVessel(key)) return vesselName(key);
  return resourceLabel(key) ?? fieldLabel(key, false);
}

function visibleEntries(record: ValueRecord): [string, Value][] {
  return Object.entries(record).filter(([key]) => !IDENTITY_KEYS.has(key) &&
    // A damage card's printed console name repeats the console its id already names.
    !(key === 'systemName' && typeof record.systemId === 'string'));
}

/** A short summary for the recorded structures that read badly as key lists, else undefined. */
function summary(record: ValueRecord, context: PrintContext): string | undefined {
  const entries = Object.entries(record);
  // Resource amounts ("Strytium Fuel 2, Water 1").
  if (entries.length > 0 && entries.every(([key, value]) => resourceLabel(key) !== undefined && typeof value === 'number')) {
    return entries.map(([key, value]) => `${resourceLabel(key)} ${value as number}`).join(', ');
  }
  // A damage card ("A♥ on Reactor").
  if (typeof record.card === 'string' && typeof record.systemId === 'string') {
    const recycle = record.recycleAfterResolution === true ? ', recycled after resolution' : '';
    return `${record.card} on ${consoleName(context.shipId, record.systemId) ?? record.systemId}${recycle}`;
  }
  // One ship's resources ("AEGIS: Strytium Fuel 2").
  const ship = entries.find(([key, value]) => fieldKind(key) === 'vessel' && typeof value === 'string');
  if (entries.length === 2 && ship && isRecord(record.resources ?? null)) {
    return `${printedId('vessel', ship[1] as string, context)}: ${valueText(record.resources!, 'resources', context)}`;
  }
  return undefined;
}

function recordText(record: ValueRecord, context: PrintContext): string {
  const inner = { ...context, shipId: recordShipId(record) ?? context.shipId };
  const short = summary(record, inner);
  if (short !== undefined) return short;
  return visibleEntries(record).map(([key, value]) => {
    const text = valueText(value, key, inner);
    // A nested key list is bracketed so its separators stay apart from this one's.
    return `${entryLabel(key)}: ${isRecord(value) && summary(value, inner) === undefined ? `(${text})` : text}`;
  }).join('; ');
}

function valueText(value: Value, key: string, context: PrintContext): string {
  if (value === null) return 'none';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (Array.isArray(value)) {
    const entries = value as readonly Value[];
    if (fieldKind(key) === 'steps' && entries.every((entry) => typeof entry === 'number')) {
      return signedSteps(entries as readonly number[]);
    }
    return entries.map((entry) => valueText(entry, key, context)).join(entries.some(isRecord) ? '; ' : ', ');
  }
  if (isRecord(value)) return recordText(value, context);
  return typeof value === 'string' ? printedId(fieldKind(key), value, context) : String(value);
}

function DetailList({ label, values, context, reply = false }: {
  readonly label: string;
  readonly values: Readonly<Record<string, ActionAuditDetailValue>>;
  readonly context: PrintContext;
  readonly reply?: boolean;
}) {
  const id = useId();
  const entries = visibleEntries(values);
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

type ReceiptNames = Omit<PrintContext, 'shipId'>;

function Receipt({ detail, names }: { readonly detail: GmActionAuditDetail; readonly names: ReceiptNames }) {
  const id = useId();
  const actorName = names.person;
  const context: PrintContext = { ...names, shipId: recordShipId(detail.choice) ?? recordShipId(detail.result) };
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
function ReceiptGroup({ title, empty, details, announce, names }: {
  readonly names: ReceiptNames;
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
            {details.map((detail) => <Receipt detail={detail} names={names} key={detail.requestId} />)}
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
export default function AutomaticProcedureReceiptsPanel({ sessionId, isGm, players = [], facilitators = [],
  shipFleetGroupIds, activeVesselIds }: Props) {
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
  const names: ReceiptNames = {
    person: actorName,
    console: (instanceId) => facilitators.find((candidate) => candidate.id === instanceId)?.name,
    // Facilitator copy: a recorded part reads by the ships in it now, never by its id.
    group: (groupId) => fleetGroupPartName(groupId, shipFleetGroupIds, activeVesselIds),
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
        names={names}
      />
      <ReceiptGroup
        title="Facilitator rulings"
        empty="No facilitator rulings yet."
        details={details.filter((detail) => detail.resolutionSource === 'facilitator')}
        announce={false}
        names={names}
      />
    </section>
  );
}
