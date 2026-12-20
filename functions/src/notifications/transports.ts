import { FirebaseError } from 'firebase-admin/app';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  getMessaging,
  type BatchResponse,
  type FidMulticastMessage,
  type SendResponse,
} from 'firebase-admin/messaging';
import { EMULATOR_PUSH_CAPTURES_COLLECTION } from './collections';
import type { PushTransport } from './sender';

/**
 * FIDs with this prefix fail as unregistered in the emulator transport, so
 * tests can exercise pruning. Real FIDs never start with it.
 */
export const EMULATOR_UNREGISTERED_FID_PREFIX = 'emulator-unregistered-';

/**
 * Records each message in `emulatorPushCaptures` instead of sending it, and
 * answers like FCM: success for every FID except the prefixed ones above.
 * Lets the emulator run Firestore → function → "send" end to end without FCM
 * or credentials.
 */
export class EmulatorCaptureTransport implements PushTransport {
  constructor(private readonly db: Firestore) {}

  public async sendEachForMulticast(message: FidMulticastMessage): Promise<BatchResponse> {
    const capture = this.db.collection(EMULATOR_PUSH_CAPTURES_COLLECTION).doc();
    // A JSON round trip drops undefined fields, which Firestore rejects.
    await capture.set({
      message: JSON.parse(JSON.stringify(message)) as unknown,
      capturedAt: FieldValue.serverTimestamp(),
    });

    const responses = message.fids.map((fid, index): SendResponse =>
      fid.startsWith(EMULATOR_UNREGISTERED_FID_PREFIX)
        ? {
            success: false,
            error: new FirebaseError({
              code: 'messaging/installation-id-not-registered',
              message: 'Emulated: the installation is no longer registered.',
            }),
          }
        : { success: true, messageId: `emulator/${capture.id}/${String(index)}` },
    );
    const successCount = responses.filter((response) => response.success).length;
    return { responses, successCount, failureCount: responses.length - successCount };
  }
}

/**
 * FCM, except inside the Functions emulator, where messages are captured
 * unless `PUSH_TRANSPORT=fcm` (for example in `functions/.env.local`) asks
 * for real delivery with the developer's credentials.
 */
export function createTransport(env: NodeJS.ProcessEnv, db: Firestore): PushTransport {
  if (env.FUNCTIONS_EMULATOR === 'true' && env.PUSH_TRANSPORT !== 'fcm') {
    return new EmulatorCaptureTransport(db);
  }
  return getMessaging();
}
