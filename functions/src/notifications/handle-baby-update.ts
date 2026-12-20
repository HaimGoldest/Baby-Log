import { authorsOf, findAdditions, listAdditions } from './diff';
import { formatPush, toFcmData, type PushType } from './formatter';
import { parseBaby } from './model';
import {
  candidateRecipients,
  confirmMembership,
  selectTargets,
  type RecipientDirectory,
} from './recipients';
import { deliver, type PushTransport } from './sender';

export interface BabyUpdateDependencies {
  directory: RecipientDirectory;
  transport: PushTransport;
}

/** What one baby update led to; logged, and asserted by the tests. */
export type BabyUpdateOutcome =
  | { status: 'no-additions' }
  | { status: 'no-recipients'; added: number; type: PushType }
  | { status: 'no-targets'; added: number; type: PushType; recipients: number }
  | {
      status: 'sent';
      added: number;
      type: PushType;
      recipients: number;
      targets: number;
      delivered: number;
      failed: number;
      pruned: number;
    };

/**
 * Notifies a baby's other members about the items one update added:
 * 1. diffs the three lists by uid, and stops unless something was added;
 * 2. builds one notification (the item, or a summary of several);
 * 3. picks the members other than the authors who still list the baby;
 * 4. reads the recipients' browsers, then every user's registration of them,
 *    and keeps the browsers a recipient registered last;
 * 5. sends, then deletes the registrations FCM reports as gone.
 *
 * @param before The document data before the update (`undefined` if absent).
 * @param after The document data after the update.
 */
export async function handleBabyUpdate(
  babyId: string,
  before: unknown,
  after: unknown,
  { directory, transport }: BabyUpdateDependencies,
): Promise<BabyUpdateOutcome> {
  const previous = parseBaby(before);
  const current = parseBaby(after);
  const items = listAdditions(findAdditions(previous, current));
  if (!items) {
    return { status: 'no-additions' };
  }

  const push = formatPush(babyId, current.name, items);
  const summary = { added: items.length, type: push.type };

  const authors = authorsOf(items);
  const candidates = candidateRecipients(current.usersUids, authors);
  const recipients = candidates.length
    ? confirmMembership(candidates, await directory.babiesOf(candidates), babyId)
    : [];
  if (!recipients.length) {
    return { status: 'no-recipients', ...summary };
  }

  // Whoever registered a browser last holds it now, whether or not they
  // belong to this baby, so every user's copy is read, not only the family's.
  const owned = await directory.registrationsOf(recipients);
  const fids = [...new Set(owned.map((registration) => registration.fid))];
  const copies = fids.length ? await directory.registrationsOfFids(fids) : [];
  const targets = selectTargets(copies, new Set(recipients));
  if (!targets.length) {
    return { status: 'no-targets', ...summary, recipients: recipients.length };
  }

  const report = await deliver(
    transport,
    targets.map((target) => target.fid),
    toFcmData(push),
  );

  // Every copy of a dead FID goes, whichever user holds it.
  const gone = new Set(report.unregisteredFids);
  const stale = copies.filter((registration) => gone.has(registration.fid));
  if (stale.length) {
    await directory.deleteRegistrations(stale);
  }

  return {
    status: 'sent',
    ...summary,
    recipients: recipients.length,
    targets: targets.length,
    delivered: report.delivered,
    failed: report.failed,
    pruned: stale.length,
  };
}
