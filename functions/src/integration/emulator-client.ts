/**
 * REST access to the Auth and Firestore emulators for the integration tests.
 * Requests made with a user's id token go through firestore.rules; requests
 * made as `owner` bypass them, to seed and inspect data.
 *
 * Reads the hosts and project that `firebase emulators:exec` exports.
 */

type Value =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: Value[] } }
  | { mapValue: { fields?: Record<string, Value> } };

type Fields = Record<string, Value>;

/** A Firestore REST `Write`, built with `setWrite` and friends below. */
export type Write = Record<string, unknown>;

/** Who makes a request: a signed-in user's id token, `owner`, or nobody. */
export type Caller = { idToken: string } | 'owner' | 'anonymous';

export interface TestUser {
  uid: string;
  idToken: string;
}

export interface Reply {
  status: number;
  body: unknown;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set: run the integration tests through firebase emulators:exec.`);
  }
  return value;
}

export function toValue(value: unknown): Value {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value };
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'string') {
    return { stringValue: value };
  }
  if (value instanceof Date) {
    return { timestampValue: value.toISOString() };
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(toValue) } };
  }
  if (typeof value === 'object') {
    return { mapValue: { fields: toFields(value as Record<string, unknown>) } };
  }
  throw new Error(`Cannot encode ${typeof value} for Firestore.`);
}

export function toFields(data: Readonly<Record<string, unknown>>): Fields {
  return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, toValue(value)]));
}

export function fromValue(value: Value): unknown {
  if ('nullValue' in value) return null;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('timestampValue' in value) return new Date(value.timestampValue);
  if ('stringValue' in value) return value.stringValue;
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(fromValue);
  return fromFields(value.mapValue.fields ?? {});
}

export function fromFields(fields: Fields): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, fromValue(value)]));
}

export class EmulatorClient {
  private readonly projectId = requireEnv('GCLOUD_PROJECT');
  private readonly firestoreHost = requireEnv('FIRESTORE_EMULATOR_HOST');
  private readonly authHost = requireEnv('FIREBASE_AUTH_EMULATOR_HOST');

  /** The full resource name of a document, as writes need it. */
  public name(path: string): string {
    return `projects/${this.projectId}/databases/(default)/documents/${path}`;
  }

  /** Creates an email/password account and signs it in. */
  public async signUp(email: string): Promise<TestUser> {
    const response = await fetch(
      `http://${this.authHost}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=emulator-api-key`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'emulator-password', returnSecureToken: true }),
      },
    );
    const body = (await response.json()) as { localId?: string; idToken?: string };
    if (!response.ok || !body.localId || !body.idToken) {
      throw new Error(`Sign-up failed for ${email}: ${JSON.stringify(body)}`);
    }
    return { uid: body.localId, idToken: body.idToken };
  }

  public get(path: string, caller: Caller): Promise<Reply> {
    return this.request('GET', `/${path}`, caller);
  }

  /** Lists a collection (a `list` request in the rules). */
  public list(collectionPath: string, caller: Caller): Promise<Reply> {
    return this.request('GET', `/${collectionPath}?pageSize=1000`, caller);
  }

  public delete(path: string, caller: Caller): Promise<Reply> {
    return this.request('DELETE', `/${path}`, caller);
  }

  /** Applies the writes atomically, as the client SDK's batches and updates do. */
  public commit(writes: readonly Write[], caller: Caller): Promise<Reply> {
    return this.request('POST', ':commit', caller, { writes });
  }

  /** A document's data, read past the rules; null when it does not exist. */
  public async read(path: string): Promise<Record<string, unknown> | null> {
    const reply = await this.get(path, 'owner');
    if (reply.status === 404) {
      return null;
    }
    expectOk(reply, `read ${path}`);
    return fromFields((reply.body as { fields?: Fields }).fields ?? {});
  }

  /** Every document of a collection with its id, read past the rules. */
  public async readAll(collectionPath: string): Promise<{ id: string; data: Record<string, unknown> }[]> {
    const reply = await this.list(collectionPath, 'owner');
    expectOk(reply, `list ${collectionPath}`);
    const documents = (reply.body as { documents?: { name: string; fields?: Fields }[] }).documents ?? [];
    return documents.map((document) => ({
      id: document.name.split('/').pop() ?? '',
      data: fromFields(document.fields ?? {}),
    }));
  }

  /** Writes documents past the rules, to seed a test. */
  public async seed(documents: Readonly<Record<string, Record<string, unknown>>>): Promise<void> {
    const writes = Object.entries(documents).map(([path, data]) => setWrite(this.name(path), data));
    expectOk(await this.commit(writes, 'owner'), 'seed');
  }

  private async request(method: string, suffix: string, caller: Caller, body?: unknown): Promise<Reply> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (caller === 'owner') {
      headers.Authorization = 'Bearer owner';
    } else if (caller !== 'anonymous') {
      headers.Authorization = `Bearer ${caller.idToken}`;
    }
    const response = await fetch(
      `http://${this.firestoreHost}/v1/projects/${this.projectId}/databases/(default)/documents${suffix}`,
      { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) },
    );
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as unknown) : null };
  }
}

export function expectOk(reply: Reply, what: string): void {
  if (reply.status !== 200) {
    throw new Error(`${what} failed with ${String(reply.status)}: ${JSON.stringify(reply.body)}`);
  }
}

interface FieldTransform {
  fieldPath: string;
  setToServerValue?: 'REQUEST_TIME';
  appendMissingElements?: { values: Value[] };
  removeAllFromArray?: { values: Value[] };
}

function serverTimes(fieldPaths: readonly string[]): { updateTransforms?: FieldTransform[] } {
  return fieldPaths.length
    ? {
        updateTransforms: fieldPaths.map(
          (fieldPath): FieldTransform => ({ fieldPath, setToServerValue: 'REQUEST_TIME' }),
        ),
      }
    : {};
}

/** `setDoc`: creates the document or replaces it whole. */
export function setWrite(
  name: string,
  data: Readonly<Record<string, unknown>>,
  serverTimeFields: readonly string[] = [],
): Write {
  return {
    update: { name, fields: toFields(data) },
    ...serverTimes(serverTimeFields),
  };
}

/** `updateDoc`: changes only the given fields of an existing document. */
export function updateWrite(
  name: string,
  data: Readonly<Record<string, unknown>>,
  serverTimeFields: readonly string[] = [],
): Write {
  return {
    update: { name, fields: toFields(data) },
    updateMask: { fieldPaths: Object.keys(data) },
    ...serverTimes(serverTimeFields),
    currentDocument: { exists: true },
  };
}

/**
 * The app's `mutateArray`: rewrites lists of the baby and stamps `byUid` as
 * the one who edited or deleted an item, at the server's time.
 */
export function mutationWrite(
  name: string,
  lists: Readonly<Record<string, readonly unknown[]>>,
  byUid: string,
): Write {
  return updateWrite(name, { ...lists, lastMutation: { byUid } }, ['lastMutation.at']);
}

/** `updateDoc` with `arrayUnion` / `arrayRemove` on one or more fields. */
export function arrayWrite(
  name: string,
  changes: Readonly<Record<string, { union?: readonly unknown[]; remove?: readonly unknown[] }>>,
): Write {
  const updateTransforms = Object.entries(changes).map(([fieldPath, change]): FieldTransform =>
    change.union
      ? { fieldPath, appendMissingElements: { values: change.union.map(toValue) } }
      : { fieldPath, removeAllFromArray: { values: (change.remove ?? []).map(toValue) } },
  );
  return {
    update: { name, fields: {} },
    updateMask: { fieldPaths: [] },
    updateTransforms,
    currentDocument: { exists: true },
  };
}

/** A unique suffix per run, so runs never collide in a long-lived emulator. */
export function runId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Polls until `probe` returns a value other than undefined, or fails after `timeoutMs`. */
export async function eventually<T>(
  what: string,
  probe: () => Promise<T | undefined>,
  timeoutMs = 30_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${what}.`);
    }
    await sleep(250);
  }
}
