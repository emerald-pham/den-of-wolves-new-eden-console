/**
 * Typed builders for the requests and events that tests hand to Cloud
 * Functions handlers through `.run(...)`, and for the SDK doubles that tests
 * inject in place of Firestore.
 *
 * Every builder returns the real Firebase type the handler declares, so the
 * Functions test type-check (#529) checks each test against the handler's
 * signature. Two boundaries are deliberate:
 *
 * - Callable `data` is `unknown`. A client can send any JSON and every
 *   callable validates it at runtime, so tests send malformed payloads on
 *   purpose. The handler's declared input type is inferred from where the
 *   request is passed; with no such context it is `never`, which every
 *   handler accepts.
 * - SDK classes a test cannot construct in memory (an Express request, a
 *   Firestore document snapshot, the Firestore client) are built as
 *   type-checked partials or doubles and narrowed once, here, instead of in
 *   every test file.
 *
 * It is test-only: `functions/tsconfig.json` keeps `src/testing` out of the
 * deployed build.
 */
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { DocumentData, Firestore } from 'firebase-admin/firestore';
import type { CallableRequest, Request } from 'firebase-functions/v2/https';
import type { Change, DocumentSnapshot, FirestoreEvent } from 'firebase-functions/v2/firestore';
import type { ScheduledEvent } from 'firebase-functions/v2/scheduler';

/** The App Check result on a callable request; firebase-functions/v2 does not export it by name. */
type AppCheckData = NonNullable<CallableRequest['app']>;

const TEST_PROJECT = 'den-of-wolves-test';
const TEST_EPOCH_SECONDS = Date.parse('2026-01-01T00:00:00.000Z') / 1000;

/** The verified ID token claims the callable transport attaches for `uid`. */
export function decodedIdToken(uid: string): DecodedIdToken {
  return {
    aud: TEST_PROJECT,
    auth_time: TEST_EPOCH_SECONDS,
    exp: TEST_EPOCH_SECONDS + 3600,
    iat: TEST_EPOCH_SECONDS,
    iss: `https://securetoken.google.com/${TEST_PROJECT}`,
    sub: uid,
    uid,
    firebase: { identities: {}, sign_in_provider: 'anonymous' },
  };
}

/** The verified App Check claims the callable transport attaches for `appId`. */
export function appCheckData(appId: string): AppCheckData {
  return {
    appId,
    token: {
      iss: `https://firebaseappcheck.googleapis.com/${TEST_PROJECT}`,
      sub: appId,
      aud: [`projects/${TEST_PROJECT}`],
      exp: TEST_EPOCH_SECONDS + 3600,
      iat: TEST_EPOCH_SECONDS,
      app_id: appId,
    },
  };
}

export type CallableRequestOptions = Readonly<{
  /** Raw HTTP headers on the underlying request, such as `authorization`. */
  headers?: Readonly<Record<string, string>>;
  /** The client address the underlying request arrived from. */
  ip?: string;
  /** The App Check app the request was verified for; absent when unverified. */
  appId?: string;
}>;

/**
 * A callable request carrying client-supplied `data`, signed in as `uid`, or
 * unauthenticated when `uid` is omitted or null.
 */
export function callableRequest<T = never>(
  data: unknown,
  uid?: string | null,
  options: CallableRequestOptions = {},
): CallableRequest<T> {
  const rawRequest: Partial<Request> = {
    headers: { ...options.headers },
    rawBody: Buffer.alloc(0),
    ...(options.ip === undefined ? {} : { ip: options.ip }),
  };
  return {
    // The transport delivers unvalidated client JSON under the handler's
    // declared input type; handlers validate it before use.
    data: data as T,
    rawRequest: rawRequest as Request,
    acceptsStreaming: false,
    ...(typeof uid === 'string'
      ? { auth: { uid, token: decodedIdToken(uid), rawToken: `test-id-token:${uid}` } }
      : {}),
    ...(options.appId === undefined ? {} : { app: appCheckData(options.appId) }),
  };
}

/** A Firestore document trigger event for the document path parameters `params`. */
export function firestoreEvent<Params extends Record<string, string>, Data = undefined>(
  params: Params,
  data?: Data,
): FirestoreEvent<Data | undefined, Params> {
  const document = Object.entries(params).map(([key, value]) => `${key}/${value}`).join('/');
  return {
    specversion: '1.0',
    id: `test-event:${document}`,
    source: `//firestore.googleapis.com/projects/${TEST_PROJECT}/databases/(default)`,
    type: 'google.cloud.firestore.document.v1.written',
    time: new Date(TEST_EPOCH_SECONDS * 1000).toISOString(),
    location: 'us-central1',
    project: TEST_PROJECT,
    database: '(default)',
    namespace: '(default)',
    document,
    params,
    data,
  };
}

/** A document snapshot holding `fields`, or a missing document when `fields` is undefined. */
export function documentSnapshot(path: string, fields?: DocumentData): DocumentSnapshot {
  const snapshot: Partial<DocumentSnapshot> = {
    exists: fields !== undefined,
    id: path.split('/').at(-1) ?? '',
    data: () => fields,
    get: (field: string) => fields?.[field],
  };
  // A Firestore DocumentSnapshot cannot be constructed outside the SDK.
  return snapshot as DocumentSnapshot;
}

/** The before/after pair a document-written trigger receives. */
export function documentChange(
  path: string,
  before: DocumentData | undefined,
  after: DocumentData | undefined,
): Change<DocumentSnapshot> {
  return { before: documentSnapshot(path, before), after: documentSnapshot(path, after) };
}

/** A Cloud Scheduler invocation, as delivered to an `onSchedule` handler. */
export function scheduledEvent(scheduleTime = new Date(TEST_EPOCH_SECONDS * 1000)): ScheduledEvent {
  return { scheduleTime: scheduleTime.toISOString() };
}

/**
 * The options a mocked trigger factory captured, when a test replaces
 * `onDocumentWritten`, `onSchedule` or `onTaskDispatched` with a mock that
 * returns `{ options, run }`. Undefined when the function carries none.
 */
export function mockedTriggerOptions(fn: object): unknown {
  return 'options' in fn ? fn.options : undefined;
}

/** The least an in-memory Firestore double must offer to stand in for the client. */
export interface FirestoreDouble {
  doc(path: string): object;
  runTransaction(work: (transaction: unknown) => Promise<unknown>): Promise<unknown>;
}

/**
 * An in-memory Firestore double injected where a module takes the Firestore
 * client. The double implements only the members the module uses, with
 * simplified references and snapshots.
 */
export function injectedFirestore(double: FirestoreDouble): Firestore {
  // The Firestore client cannot be constructed without a project; the double
  // stands in for the members the module calls.
  return double as object as Firestore;
}
