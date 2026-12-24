import { getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { BABIES_COLLECTION } from './collections';
import { FirestoreDirectory } from './firestore-directory';
import { handleBabyUpdate, type BabyUpdateDependencies } from './handle-baby-update';
import { createTransport } from './transports';

let dependencies: BabyUpdateDependencies | undefined;

/** Built on first use, not at load, so deploy analysis never touches the SDKs. */
function resolveDependencies(): BabyUpdateDependencies {
  if (!dependencies) {
    const db = getFirestore();
    dependencies = {
      directory: new FirestoreDirectory(db),
      transport: createTransport(process.env, db),
    };
  }
  return dependencies;
}

/**
 * Pushes a notification to a baby's other members when an update adds, edits
 * or deletes events, measurements or milestones (see `handleBabyUpdate`).
 * Not retried: a lost notification is better than a late duplicate. Updates
 * can still arrive out of order or twice, so each message carries the time its
 * update was committed: the service worker drops one that is no newer than the
 * notification it shows under the same tag.
 */
export const onBabyUpdated = onDocumentUpdated(
  `${BABIES_COLLECTION}/{babyId}` as const,
  async (event) => {
    const change = event.data;
    if (!change) {
      return;
    }
    const { babyId } = event.params;
    const outcome = await handleBabyUpdate(
      babyId,
      change.before.data(),
      change.after.data(),
      change.after.updateTime.toMillis().toString(),
      resolveDependencies(),
    );
    // Counts only: no names, notes or FIDs in the logs.
    logger.info('Baby update handled', { babyId, ...outcome });
  },
);
