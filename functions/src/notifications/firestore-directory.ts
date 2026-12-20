import {
  Timestamp,
  type CollectionReference,
  type Firestore,
} from 'firebase-admin/firestore';
import { PUSH_REGISTRATIONS_COLLECTION, USERS_COLLECTION } from './collections';
import { stringList } from './model';
import type { PushRegistration, RecipientDirectory } from './recipients';

/** Firestore's limit of writes per batch. */
const BATCH_LIMIT = 500;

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
        const snapshot = await this.registrations(userUid).get();
        return snapshot.docs.flatMap((doc): PushRegistration[] => {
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
        });
      }),
    );
    return perUser.flat();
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
