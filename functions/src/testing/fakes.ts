/**
 * In-memory stand-ins for Firestore and FCM, plus builders for baby
 * documents as the web app writes them. Used by the unit tests only.
 */
import { FirebaseError } from 'firebase-admin/app';
import { Timestamp } from 'firebase-admin/firestore';
import type {
  BatchResponse,
  FidMulticastMessage,
  SendResponse,
} from 'firebase-admin/messaging';
import type { PushRegistration, RecipientDirectory } from '../notifications/recipients';
import type { PushTransport } from '../notifications/sender';

export class FakeDirectory implements RecipientDirectory {
  public readonly deleted: PushRegistration[] = [];
  /** The user lists each call asked about, to check what was read. */
  public readonly babiesCalls: string[][] = [];
  public readonly registrationCalls: string[][] = [];
  public readonly fidCalls: string[][] = [];

  constructor(
    private readonly babiesByUser: Readonly<Record<string, string[]>>,
    private registrations: PushRegistration[],
  ) {}

  public babiesOf(userUids: readonly string[]): Promise<Map<string, string[]>> {
    this.babiesCalls.push([...userUids]);
    const result = new Map<string, string[]>();
    for (const uid of userUids) {
      const babies = this.babiesByUser[uid];
      if (babies) {
        result.set(uid, babies);
      }
    }
    return Promise.resolve(result);
  }

  public registrationsOf(userUids: readonly string[]): Promise<PushRegistration[]> {
    this.registrationCalls.push([...userUids]);
    return Promise.resolve(
      this.registrations.filter((registration) => userUids.includes(registration.userUid)),
    );
  }

  public registrationsOfFids(fids: readonly string[]): Promise<PushRegistration[]> {
    this.fidCalls.push([...fids]);
    return Promise.resolve(
      this.registrations.filter((registration) => fids.includes(registration.fid)),
    );
  }

  public deleteRegistrations(registrations: readonly PushRegistration[]): Promise<void> {
    this.deleted.push(...registrations);
    this.registrations = this.registrations.filter((kept) => !registrations.includes(kept));
    return Promise.resolve();
  }
}

/** Records messages; FIDs mapped in `failures` fail with that error code. */
export class FakeTransport implements PushTransport {
  public readonly messages: FidMulticastMessage[] = [];

  constructor(private readonly failures: Readonly<Record<string, string>> = {}) {}

  public sendEachForMulticast(message: FidMulticastMessage): Promise<BatchResponse> {
    this.messages.push(message);
    const responses = message.fids.map((fid): SendResponse => {
      const code = this.failures[fid];
      return code
        ? { success: false, error: new FirebaseError({ code, message: `fake failure for ${fid}` }) }
        : { success: true, messageId: `fake/${fid}` };
    });
    const successCount = responses.filter((response) => response.success).length;
    return Promise.resolve({ responses, successCount, failureCount: responses.length - successCount });
  }
}

export function registration(
  userUid: string,
  fid: string,
  updatedAtMs = 1_000,
  docId = `${userUid}-${fid}`,
): PushRegistration {
  return { userUid, docId, fid, updatedAtMs };
}

/** When the items below happened, unless a test says otherwise. */
const ITEM_TIME = '2026-12-20T08:00:00Z';

/** A stored time, as Firestore returns it. */
export function timestamp(iso: string): Timestamp {
  return Timestamp.fromDate(new Date(iso));
}

/** The `lastMutation` stamp of an edit or a delete by `byUid`. */
export function stamp(byUid: string, at = '2026-12-20T10:00:00Z'): Record<string, unknown> {
  return { byUid, at: timestamp(at) };
}

/** An event map as the app stores it; `createdByUid: undefined` leaves it out. */
export function eventDoc(
  uid: string,
  createdByUid: string | undefined,
  categoryValue = 'האכלה',
  comment = '',
): Record<string, unknown> {
  return {
    uid,
    category: { id: 'feeding', value: categoryValue, imagePath: 'assets/images/feeding.png' },
    comment,
    time: timestamp(ITEM_TIME),
    createdBy: 'Display Name',
    lastEditedBy: null,
    ...(createdByUid === undefined ? {} : { createdByUid }),
  };
}

export function measurementDoc(
  uid: string,
  createdByUid: string | undefined,
  values: { weight?: number | null; height?: number | null; headMeasure?: number | null } = {},
): Record<string, unknown> {
  return {
    uid,
    date: timestamp(ITEM_TIME),
    weight: values.weight ?? null,
    height: values.height ?? null,
    headMeasure: values.headMeasure ?? null,
    ...(createdByUid === undefined ? {} : { createdByUid }),
  };
}

export function milestoneDoc(
  uid: string,
  createdByUid: string | undefined,
  description = 'צעד ראשון',
): Record<string, unknown> {
  return {
    uid,
    date: timestamp(ITEM_TIME),
    description,
    ...(createdByUid === undefined ? {} : { createdByUid }),
  };
}

export function babyDoc(
  fields: {
    name?: string;
    usersUids?: string[];
    eventsData?: Record<string, unknown>[];
    measurementsData?: Record<string, unknown>[];
    milestonesData?: Record<string, unknown>[];
    lastMutation?: Record<string, unknown>;
  } = {},
): Record<string, unknown> {
  return {
    uid: 'baby-1',
    name: fields.name ?? 'נועה',
    gender: 'Female',
    birthDate: timestamp('2026-06-01T00:00:00Z'),
    imageUrl: null,
    usersUids: fields.usersUids ?? ['author', 'partner'],
    eventsData: fields.eventsData ?? [],
    measurementsData: fields.measurementsData ?? [],
    ...(fields.milestonesData ? { milestonesData: fields.milestonesData } : {}),
    ...(fields.lastMutation ? { lastMutation: fields.lastMutation } : {}),
  };
}

/** Wraps text the way the formatter isolates user-entered values. */
export function isolated(text: string): string {
  return `⁨${text}⁩`;
}
