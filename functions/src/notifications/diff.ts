import type { BabyItem, BabySnapshot } from './model';

/** What an update did to an item. */
export type ChangeAction = 'added' | 'edited' | 'deleted';

/** One item an update changed. */
export interface ItemChange {
  action: ChangeAction;
  /** As it is after the update or, for a deleted item, as it was before it. */
  item: BabyItem;
}

/** A list with at least one entry. */
export type NonEmpty<T> = readonly [T, ...T[]];

const MINUTE_MS = 60_000;

/**
 * The minute an item is dated to. The app's event form works in minutes and
 * drops the seconds an event was logged with, so saving it untouched moves
 * the stored time without changing anything the user sees.
 */
function minuteOf(whenMs: number | null): number | null {
  return whenMs === null ? null : Math.floor(whenMs / MINUTE_MS);
}

/**
 * What a family member sees of an item, as one comparable value. Everything
 * else on it, such as an event's `lastEditedBy`, changes without counting as
 * an edit.
 */
function contentOf(item: BabyItem): string {
  const when = minuteOf(item.whenMs);
  switch (item.kind) {
    case 'event':
      return JSON.stringify([when, item.categoryValue, item.comment]);
    case 'measurement':
      return JSON.stringify([when, item.weight, item.height, item.headMeasure]);
    case 'milestone':
      return JSON.stringify([when, item.description]);
  }
}

/** The items by uid, in list order; the first of a duplicated uid wins. */
function byUid(items: readonly BabyItem[]): Map<string, BabyItem> {
  const result = new Map<string, BabyItem>();
  for (const item of items) {
    if (!result.has(item.uid)) {
      result.set(item.uid, item);
    }
  }
  return result;
}

/** The changes to one list: additions and edits in its new order, then deletions. */
function changesIn(
  before: readonly BabyItem[],
  after: readonly BabyItem[],
): ItemChange[] {
  const previous = byUid(before);
  const current = byUid(after);
  const changes: ItemChange[] = [];
  for (const [uid, item] of current) {
    const old = previous.get(uid);
    if (!old) {
      changes.push({ action: 'added', item });
    } else if (contentOf(old) !== contentOf(item)) {
      changes.push({ action: 'edited', item });
    }
  }
  for (const [uid, item] of previous) {
    if (!current.has(uid)) {
      changes.push({ action: 'deleted', item });
    }
  }
  return changes;
}

/**
 * The items one update added, edited or deleted: events, then measurements,
 * then milestones. Items are matched by uid. A write that leaves an item's
 * visible content as it was is not an edit, and a change to any other field
 * of the baby is not a change here.
 */
export function findChanges(
  before: BabySnapshot,
  after: BabySnapshot,
): ItemChange[] {
  return [
    ...changesIn(before.events, after.events),
    ...changesIn(before.measurements, after.measurements),
    ...changesIn(before.milestones, after.milestones),
  ];
}

/**
 * The user who made this update's edits and deletes, or null when it doesn't
 * say. The stamp stays on the baby after the write that set it, and app
 * versions from before it write around it, so it counts only when this very
 * update renewed it: otherwise it names whoever made some earlier change.
 */
export function mutationActor(
  before: BabySnapshot,
  after: BabySnapshot,
): string | null {
  const stamp = after.lastMutation;
  if (!stamp || before.lastMutation?.at.isEqual(stamp.at)) {
    return null;
  }
  return stamp.byUid;
}

/**
 * The users who made these changes: the authors of the added items, and the
 * one who edited or deleted the others. The author of an item someone else
 * changed is not among them. Items added before authors were stamped
 * contribute nobody, so whoever added one is notified too.
 */
export function authorsOf(
  changes: readonly ItemChange[],
  actor: string | null,
): Set<string> {
  const authors = new Set<string>();
  if (actor) {
    authors.add(actor);
  }
  for (const { action, item } of changes) {
    if (action === 'added' && item.createdByUid) {
      authors.add(item.createdByUid);
    }
  }
  return authors;
}
