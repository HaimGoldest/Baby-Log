import { createHash } from 'node:crypto';
import type { NonEmpty } from './diff';
import type {
  BabyItem,
  EventItem,
  ItemKind,
  MeasurementItem,
  MilestoneItem,
} from './model';
import { PushStrings } from './push.strings';

/** `mixed` when one update added items of more than one kind. */
export type PushType = ItemKind | 'mixed';

/**
 * Everything the service worker needs to show and open a notification. Sent
 * as FCM `data` (all strings) with no `notification` block, so the browser
 * never shows a notification of its own and the app's worker decides.
 */
export interface PushData {
  title: string;
  body: string;
  /** In-app path with `?babyId=`, relative to the app's origin. */
  route: string;
  babyId: string;
  /** Notifications with the same tag replace each other. */
  tag: string;
  type: PushType;
}

/** In-app paths, matching the web app's `AppRoute`. */
const ROUTES: Readonly<Record<PushType, string>> = {
  event: '/baby-events',
  measurement: '/growth-tracking',
  milestone: '/milestones',
  // The home page, which every member can open.
  mixed: '/baby-events',
};

/**
 * Bounds for user-entered text, in user-perceived characters. The app caps
 * notes and milestone descriptions at 80 and leaves baby names open; the cut
 * keeps a notification readable and the payload far below FCM's 4 KB.
 */
const BABY_NAME_MAX = 50;
const NOTE_MAX = 120;

const FIRST_STRONG_ISOLATE = '⁨';
const POP_DIRECTIONAL_ISOLATE = '⁩';

const numberFormat = new Intl.NumberFormat('he-IL', {
  maximumFractionDigits: 2,
});

// Cuts between graphemes, so a letter never loses its niqqud and an emoji is
// never split.
const graphemes = new Intl.Segmenter('he', { granularity: 'grapheme' });

function truncate(text: string, max: number): string {
  const parts = Array.from(graphemes.segment(text), (part) => part.segment);
  return parts.length <= max ? text : `${parts.slice(0, max - 1).join('')}…`;
}

/**
 * Wraps user-entered text in a Unicode isolate, the plain-text form of the
 * app's `<bdi>`: an English or numeric name or note cannot then reorder the
 * Hebrew around it.
 */
function isolate(text: string, max: number): string {
  return `${FIRST_STRONG_ISOLATE}${truncate(text, max)}${POP_DIRECTIONAL_ISOLATE}`;
}

function title(babyName: string, topic: string): string {
  const name = babyName ? isolate(babyName, BABY_NAME_MAX) : '';
  if (name && topic) {
    return PushStrings.title(name, topic);
  }
  return name || topic || PushStrings.APP_NAME;
}

function route(type: PushType, babyId: string): string {
  return `${ROUTES[type]}?babyId=${encodeURIComponent(babyId)}`;
}

function eventPush(babyName: string, event: EventItem): Pick<PushData, 'title' | 'body'> {
  const category = event.categoryValue;
  let body: string;
  if (!category) {
    body = PushStrings.EVENT_ADDED_WITHOUT_CATEGORY;
  } else if (event.comment) {
    body = PushStrings.eventAddedWithComment(category, isolate(event.comment, NOTE_MAX));
  } else {
    body = PushStrings.eventAdded(category);
  }
  return { title: title(babyName, category), body };
}

function measurementPush(
  babyName: string,
  measurement: MeasurementItem,
): Pick<PushData, 'title' | 'body'> {
  const values: string[] = [];
  if (measurement.weight !== null) {
    values.push(PushStrings.weight(numberFormat.format(measurement.weight)));
  }
  if (measurement.height !== null) {
    values.push(PushStrings.height(numberFormat.format(measurement.height)));
  }
  if (measurement.headMeasure !== null) {
    values.push(PushStrings.headMeasure(numberFormat.format(measurement.headMeasure)));
  }
  return {
    title: title(babyName, PushStrings.GROWTH_TOPIC),
    body: values.length
      ? PushStrings.measurementAdded(values.join(PushStrings.MEASUREMENT_VALUE_SEPARATOR))
      : PushStrings.MEASUREMENT_ADDED_WITHOUT_VALUES,
  };
}

function milestonePush(
  babyName: string,
  milestone: MilestoneItem,
): Pick<PushData, 'title' | 'body'> {
  return {
    title: title(babyName, PushStrings.MILESTONE_TOPIC),
    body: milestone.description
      ? isolate(milestone.description, NOTE_MAX)
      : PushStrings.MILESTONE_ADDED_WITHOUT_DESCRIPTION,
  };
}

function singlePush(babyName: string, item: BabyItem): Pick<PushData, 'title' | 'body'> {
  switch (item.kind) {
    case 'event':
      return eventPush(babyName, item);
    case 'measurement':
      return measurementPush(babyName, item);
    case 'milestone':
      return milestonePush(babyName, item);
  }
}

const BATCH_SUMMARIES: Readonly<Record<PushType, (count: string) => string>> = {
  event: PushStrings.eventsAdded,
  measurement: PushStrings.measurementsAdded,
  milestone: PushStrings.milestonesAdded,
  mixed: PushStrings.updatesAdded,
};

/**
 * The same items always give the same tag, whatever their order, so a
 * retried delivery replaces its notification instead of adding another.
 */
function batchTag(items: readonly BabyItem[]): string {
  const keys = items.map((item) => `${item.kind}:${item.uid}`).sort();
  const digest = createHash('sha256').update(keys.join('\n')).digest('hex');
  return `batch-${digest.slice(0, 32)}`;
}

/**
 * Builds the notification for the items one update added: the item itself
 * when there is one, otherwise one summary with the count.
 */
export function formatPush(
  babyId: string,
  babyName: string,
  items: NonEmpty<BabyItem>,
): PushData {
  if (items.length === 1) {
    const [item] = items;
    return {
      ...singlePush(babyName, item),
      route: route(item.kind, babyId),
      babyId,
      tag: `${item.kind}-${item.uid}`,
      type: item.kind,
    };
  }

  const kinds = new Set(items.map((item) => item.kind));
  const [onlyKind] = kinds;
  const type: PushType = kinds.size === 1 && onlyKind ? onlyKind : 'mixed';
  return {
    title: title(babyName, ''),
    body: BATCH_SUMMARIES[type](numberFormat.format(items.length)),
    route: route(type, babyId),
    babyId,
    tag: batchTag(items),
    type,
  };
}

/** The FCM `data` map: string values only, one per `PushData` field. */
export function toFcmData(push: PushData): Record<string, string> {
  return {
    title: push.title,
    body: push.body,
    route: push.route,
    babyId: push.babyId,
    tag: push.tag,
    type: push.type,
  };
}
