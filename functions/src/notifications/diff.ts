import type {
  BabyItem,
  BabySnapshot,
  EventItem,
  MeasurementItem,
  MilestoneItem,
} from './model';

/** The items one update added, per list. */
export interface Additions {
  events: EventItem[];
  measurements: MeasurementItem[];
  milestones: MilestoneItem[];
}

/** A list with at least one entry. */
export type NonEmpty<T> = readonly [T, ...T[]];

/**
 * The items of `after` whose uid is not in `before`, each once. Items are
 * matched by uid only, so an edit (same uid, new content) and a delete are
 * not additions, and neither is a change to any other field of the baby.
 */
function added<T extends BabyItem>(
  before: readonly T[],
  after: readonly T[],
): T[] {
  const seen = new Set(before.map((item) => item.uid));
  const result: T[] = [];
  for (const item of after) {
    if (!seen.has(item.uid)) {
      seen.add(item.uid);
      result.push(item);
    }
  }
  return result;
}

/** Compares the uid sets of the baby's three lists before and after. */
export function findAdditions(
  before: BabySnapshot,
  after: BabySnapshot,
): Additions {
  return {
    events: added(before.events, after.events),
    measurements: added(before.measurements, after.measurements),
    milestones: added(before.milestones, after.milestones),
  };
}

/** All additions in one list (events, then measurements, then milestones), or null when there are none. */
export function listAdditions(additions: Additions): NonEmpty<BabyItem> | null {
  const all: BabyItem[] = [
    ...additions.events,
    ...additions.measurements,
    ...additions.milestones,
  ];
  const [first, ...rest] = all;
  return first ? [first, ...rest] : null;
}

/**
 * The users who added these items. Items added before authors were stamped
 * have none and contribute nobody, so their author is notified too.
 */
export function authorsOf(items: readonly BabyItem[]): Set<string> {
  const authors = new Set<string>();
  for (const item of items) {
    if (item.createdByUid) {
      authors.add(item.createdByUid);
    }
  }
  return authors;
}
