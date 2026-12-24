import {
  authorsOf,
  findChanges,
  mutationActor,
  type ChangeAction,
  type ItemChange,
} from './diff';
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

/** How many items an update changed, per action. */
type ChangeCounts = Record<ChangeAction, number>;

interface NotifiedChanges extends ChangeCounts {
  type: PushType;
}

/**
 * What one baby update led to; logged, and asserted by the tests.
 * `unattributed`: only edits and deletes, by an app version from before
 * `lastMutation`, so nobody could be left out and nothing was sent.
 */
export type BabyUpdateOutcome =
  | { status: 'no-changes' }
  | ({ status: 'unattributed' } & ChangeCounts)
  | ({ status: 'no-recipients' } & NotifiedChanges)
  | ({ status: 'no-targets'; recipients: number } & NotifiedChanges)
  | ({
      status: 'sent';
      recipients: number;
      targets: number;
      delivered: number;
      failed: number;
      pruned: number;
    } & NotifiedChanges);

function countChanges(changes: readonly ItemChange[]): ChangeCounts {
  const counts: ChangeCounts = { added: 0, edited: 0, deleted: 0 };
  for (const { action } of changes) {
    counts[action]++;
  }
  return counts;
}

/**
 * Notifies a baby's other members about the items one update added, edited or
 * deleted:
 * 1. diffs the three lists by uid, leaves out the edits and deletes it cannot
 *    attribute, and stops when nothing is left;
 * 2. builds one notification (the item, or a summary of several);
 * 3. picks the members who still list the baby, other than whoever made the
 *    changes;
 * 4. reads the recipients' browsers, then every user's registration of them,
 *    and keeps the browsers a recipient registered last;
 * 5. sends, then deletes the registrations FCM reports as gone.
 *
 * @param before The document data before the update (`undefined` if absent).
 * @param after The document data after the update.
 * @param updatedAtMs When the update was committed, in epoch milliseconds.
 */
export async function handleBabyUpdate(
  babyId: string,
  before: unknown,
  after: unknown,
  updatedAtMs: string,
  { directory, transport }: BabyUpdateDependencies,
): Promise<BabyUpdateOutcome> {
  const previous = parseBaby(before);
  const current = parseBaby(after);
  const changes = findChanges(previous, current);
  if (!changes.length) {
    return { status: 'no-changes' };
  }

  // Added items name their author. An edit or a delete without a fresh stamp
  // could be anyone's, and notifying everyone would include the one who made it.
  const actor = mutationActor(previous, current);
  const [first, ...rest] = actor
    ? changes
    : changes.filter((change) => change.action === 'added');
  if (!first) {
    return { status: 'unattributed', ...countChanges(changes) };
  }
  const notified = [first, ...rest] as const;

  const push = formatPush(babyId, current.name, notified);
  const summary = { ...countChanges(notified), type: push.type };

  const authors = authorsOf(notified, actor);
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
    toFcmData(push, updatedAtMs),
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
