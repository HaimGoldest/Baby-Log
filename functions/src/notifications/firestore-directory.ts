import {
  Timestamp,
  type CollectionReference,
  type DocumentReference,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import { PUSH_REGISTRATIONS_COLLECTION, USERS_COLLECTION } from './collections';
import { stringList } from './model';
import type { PushRegistration, RecipientDirectory } from './recipients';

/** Firestore's limit of writes per batch. */
const BATCH_LIMIT = 500;
/** Firestore's limit of values in one `in` filter. */
const IN_FILTER_LIMIT = 30;
/** The only registration fields the pipeline reads. */
const REGISTRATION_FIELDS = ['fid', 'updatedAt'] as const;

/** Reads profiles and push registrations with the Admin SDK (rules do not apply). */
export class FirestoreDirectory implements RecipientDirectory {
  constructor(private readonly db: Firestore) {}

  public async babiesOf(userUids: readonly string[]): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    if (!userUids.length) {
      return result;
    }
    const refs = userUids.map((uid) => this.db.collection(USERS_COLLECTION).doc(uid));
    const snapshots = await this.db.getAll(...refs, { fieldMask: ['babiesUids'] });
    for (const snapshot of snapshots) {
      if (snapshot.exists) {
        result.set(snapshot.id, stringList(snapshot.get('babiesUids')));
      }
    }
    return result;
  }

  public async registrationsOf(userUids: readonly string[]): Promise<PushRegistration[]> {
    const perUser = await Promise.all(
      [...new Set(userUids)].map(async (userUid) => {
        const snapshot = await this.registrations(userUid).select(...REGISTRATION_FIELDS).get();
        return snapshot.docs.flatMap((doc) => toRegistration(doc, userUid));
      }),
    );
    return perUser.flat();
  }

  /**
   * Needs the collection-group index on `pushRegistrations.fid` in
   * `firestore.indexes.json`; without it the query fails, and nothing is sent.
   */
  public async registrationsOfFids(fids: readonly string[]): Promise<PushRegistration[]> {
    const unique = [...new Set(fids)];
    const chunks: string[][] = [];
    for (let start = 0; start < unique.length; start += IN_FILTER_LIMIT) {
      chunks.push(unique.slice(start, start + IN_FILTER_LIMIT));
    }
    const perChunk = await Promise.all(
      chunks.map(async (chunk) => {
        const snapshot = await this.db
          .collectionGroup(PUSH_REGISTRATIONS_COLLECTION)
          .where('fid', 'in', chunk)
          .select(...REGISTRATION_FIELDS)
          .get();
        return snapshot.docs.flatMap((doc) => {
          const userUid = ownerOf(doc.ref);
          return userUid ? toRegistration(doc, userUid) : [];
        });
      }),
    );
    return perChunk.flat();
  }

  public async deleteRegistrations(registrations: readonly PushRegistration[]): Promise<void> {
    for (let start = 0; start < registrations.length; start += BATCH_LIMIT) {
      const batch = this.db.batch();
      for (const registration of registrations.slice(start, start + BATCH_LIMIT)) {
        batch.delete(this.registrations(registration.userUid).doc(registration.docId));
      }
      await batch.commit();
    }
  }

  private registrations(userUid: string): CollectionReference {
    return this.db
      .collection(USERS_COLLECTION)
      .doc(userUid)
      .collection(PUSH_REGISTRATIONS_COLLECTION);
  }
}

/** The registration a document holds, or none when it has no usable FID. */
function toRegistration(doc: QueryDocumentSnapshot, userUid: string): PushRegistration[] {
  const fid: unknown = doc.get('fid');
  const updatedAt: unknown = doc.get('updatedAt');
  if (typeof fid !== 'string' || !fid) {
    return [];
  }
  return [{
    userUid,
    docId: doc.id,
    fid,
    updatedAtMs: updatedAt instanceof Timestamp ? updatedAt.toMillis() : 0,
  }];
}

/**
 * The uid of the user whose `users/{uid}/pushRegistrations` holds the
 * document, or null for a `pushRegistrations` collection anywhere else.
 */
function ownerOf(ref: DocumentReference): string | null {
  const user = ref.parent.parent;
  if (!user) {
    return null;
  }
  const users = user.parent;
  return users.id === USERS_COLLECTION && users.parent === null ? user.id : null;
}
