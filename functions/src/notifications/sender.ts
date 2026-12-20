import type { BatchResponse, FidMulticastMessage } from 'firebase-admin/messaging';

/**
 * Sends one multicast message. `getMessaging()` satisfies it in production;
 * the Functions emulator and tests supply their own (see transports.ts and
 * the unit tests), so nothing reaches FCM without credentials.
 */
export interface PushTransport {
  sendEachForMulticast(message: FidMulticastMessage): Promise<BatchResponse>;
}

/** FCM's limit of targets per multicast message. */
export const MULTICAST_LIMIT = 500;

/**
 * The errors that mean a browser will never receive messages again (it
 * unsubscribed, or its installation was deleted), so its registration can be
 * deleted. Any other error, such as a malformed payload, which fails every
 * target alike, keeps the registration.
 */
export const UNREGISTERED_ERROR_CODES: ReadonlySet<string> = new Set([
  'messaging/installation-id-not-registered',
  'messaging/registration-token-not-registered',
]);

export interface DeliveryReport {
  delivered: number;
  failed: number;
  /** Targets FCM reported as gone for good. */
  unregisteredFids: string[];
}

function chunks<T>(list: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < list.length; start += size) {
    result.push(list.slice(start, start + size));
  }
  return result;
}

/**
 * Sends a data-only message to every FID, in batches FCM accepts. `Urgency:
 * high` asks the push service to wake a sleeping device, since the family
 * expects the update now.
 */
export async function deliver(
  transport: PushTransport,
  fids: readonly string[],
  data: Readonly<Record<string, string>>,
): Promise<DeliveryReport> {
  const report: DeliveryReport = { delivered: 0, failed: 0, unregisteredFids: [] };

  for (const batch of chunks(fids, MULTICAST_LIMIT)) {
    const response = await transport.sendEachForMulticast({
      fids: batch,
      data: { ...data },
      webpush: { headers: { Urgency: 'high' } },
    });

    // Responses come back in the order of `fids`.
    response.responses.forEach((result, index) => {
      if (result.success) {
        report.delivered++;
        return;
      }
      report.failed++;
      const fid = batch[index];
      if (fid !== undefined && result.error && UNREGISTERED_ERROR_CODES.has(result.error.code)) {
        report.unregisteredFids.push(fid);
      }
    });
  }

  return report;
}
