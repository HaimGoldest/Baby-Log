/**
 * The parts of a `babies/{id}` document the notification pipeline reads,
 * parsed defensively: documents are written by clients of several app
 * versions, so any field may be missing or malformed. Mirrors the web app's
 * `src/app/models/baby.model.ts`.
 */
import { Timestamp } from 'firebase-admin/firestore';

export type ItemKind = 'event' | 'measurement' | 'milestone';

interface ItemBase {
  uid: string;
  /** Absent on items added before the app stamped authors. */
  createdByUid: string | null;
  /** The event's `time`, or the other items' `date`; null when missing or malformed. */
  whenMs: number | null;
}

export interface EventItem extends ItemBase {
  kind: 'event';
  /** The category's Hebrew name, as the app shows it. */
  categoryValue: string;
  comment: string;
}

export interface MeasurementItem extends ItemBase {
  kind: 'measurement';
  /** Kilograms. */
  weight: number | null;
  /** Centimetres. */
  height: number | null;
  /** Centimetres. */
  headMeasure: number | null;
}

export interface MilestoneItem extends ItemBase {
  kind: 'milestone';
  description: string;
}

export type BabyItem = EventItem | MeasurementItem | MilestoneItem;

/**
 * Who last edited or deleted an item, stamped on the baby in the same write.
 * The rules require `byUid` to be the writer and `at` the time of the write.
 */
export interface MutationStamp {
  byUid: string;
  at: Timestamp;
}

export interface BabySnapshot {
  name: string;
  usersUids: string[];
  events: EventItem[];
  measurements: MeasurementItem[];
  milestones: MilestoneItem[];
  /** Null until a client that stamps its edits and deletes makes one. */
  lastMutation: MutationStamp | null;
}

type Fields = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function nonEmptyText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function millis(value: unknown): number | null {
  return value instanceof Timestamp ? value.toMillis() : null;
}

function mutationStamp(value: unknown): MutationStamp | null {
  if (!isRecord(value)) {
    return null;
  }
  const byUid = nonEmptyText(value.byUid);
  return byUid && value.at instanceof Timestamp ? { byUid, at: value.at } : null;
}

/** The non-empty strings of a list field, deduplicated; [] when absent. */
export function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const strings = value.filter(
    (entry): entry is string => typeof entry === 'string' && entry.length > 0,
  );
  return [...new Set(strings)];
}

/**
 * Parses each map in a list field. Entries without a uid are dropped: the
 * diff identifies items by uid, so it could not tell them apart.
 *
 * @param whenField The field that dates an item of this list.
 */
function items<T extends BabyItem>(
  value: unknown,
  whenField: 'time' | 'date',
  parse: (fields: Fields, base: ItemBase) => T,
): T[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const parsed: T[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) {
      continue;
    }
    const uid = nonEmptyText(entry.uid);
    if (uid) {
      parsed.push(
        parse(entry, {
          uid,
          createdByUid: nonEmptyText(entry.createdByUid),
          whenMs: millis(entry[whenField]),
        }),
      );
    }
  }
  return parsed;
}

/** Parses a baby document's data; a missing document reads as empty. */
export function parseBaby(data: unknown): BabySnapshot {
  const fields: Fields = isRecord(data) ? data : {};
  return {
    name: text(fields.name).trim(),
    usersUids: stringList(fields.usersUids),
    events: items(fields.eventsData, 'time', (entry, base) => ({
      ...base,
      kind: 'event',
      categoryValue: isRecord(entry.category)
        ? text(entry.category.value).trim()
        : '',
      comment: text(entry.comment).trim(),
    })),
    measurements: items(fields.measurementsData, 'date', (entry, base) => ({
      ...base,
      kind: 'measurement',
      weight: finiteNumber(entry.weight),
      height: finiteNumber(entry.height),
      headMeasure: finiteNumber(entry.headMeasure),
    })),
    milestones: items(fields.milestonesData, 'date', (entry, base) => ({
      ...base,
      kind: 'milestone',
      description: text(entry.description).trim(),
    })),
    lastMutation: mutationStamp(fields.lastMutation),
  };
}
