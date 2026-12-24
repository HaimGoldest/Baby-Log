import { createHash } from 'node:crypto';
import type { ChangeAction, ItemChange, NonEmpty } from './diff';
import type {
  BabyItem,
  EventItem,
  ItemKind,
  MeasurementItem,
  MilestoneItem,
} from './model';
import { PushStrings } from './push.strings';

/** `mixed` when one update changed items of more than one kind. */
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
  /**
   * Notifications with the same tag replace each other, without a second
   * alert. It names the item and not the action, so an edit or a delete takes
   * the place of an unread notification about the same item.
   */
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

type PushText = Pick<PushData, 'title' | 'body'>;

function eventPush(babyName: string, action: ChangeAction, event: EventItem): PushText {
  const strings = PushStrings.ACTIONS[action];
  const category = event.categoryValue;
  let body: string;
  if (!category) {
    body = strings.EVENT_WITHOUT_CATEGORY;
  } else if (event.comment) {
    body = strings.eventWithComment(category, isolate(event.comment, NOTE_MAX));
  } else {
    body = strings.event(category);
  }
  return { title: title(babyName, category), body };
}

function measurementPush(
  babyName: string,
  action: ChangeAction,
  measurement: MeasurementItem,
): PushText {
  const strings = PushStrings.ACTIONS[action];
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
      ? strings.measurement(values.join(PushStrings.MEASUREMENT_VALUE_SEPARATOR))
      : strings.MEASUREMENT_WITHOUT_VALUES,
  };
}

function milestonePush(
  babyName: string,
  action: ChangeAction,
  milestone: MilestoneItem,
): PushText {
  const strings = PushStrings.ACTIONS[action];
  return {
    title: title(babyName, strings.MILESTONE_TOPIC),
    body: milestone.description
      ? strings.milestone(isolate(milestone.description, NOTE_MAX))
      : strings.MILESTONE_WITHOUT_DESCRIPTION,
  };
}

function singlePush(babyName: string, { action, item }: ItemChange): PushText {
  switch (item.kind) {
    case 'event':
      return eventPush(babyName, action, item);
    case 'measurement':
      return measurementPush(babyName, action, item);
    case 'milestone':
      return milestonePush(babyName, action, item);
  }
}

/** The one value every entry shares, or null when they differ. */
function shared<T>(values: readonly T[]): T | null {
  const [first] = values;
  return first !== undefined && values.every((value) => value === first) ? first : null;
}

/** Each kind's summary phrase; `mixed` counts items of several kinds. */
const SUMMARY_PHRASES = {
  event: 'events',
  measurement: 'measurements',
  milestone: 'milestones',
  mixed: 'items',
} as const satisfies Record<PushType, string>;

function summary(changes: readonly ItemChange[], type: PushType): string {
  const count = numberFormat.format(changes.length);
  const action = shared(changes.map((change) => change.action));
  return action
    ? PushStrings.ACTIONS[action][SUMMARY_PHRASES[type]](count)
    : PushStrings.changesMade(count);
}

/**
 * The same items always give the same tag, whatever their order, so a
 * repeated delivery never adds a second notification.
 */
function batchTag(items: readonly BabyItem[]): string {
  const keys = items.map((item) => `${item.kind}:${item.uid}`).sort();
  const digest = createHash('sha256').update(keys.join('\n')).digest('hex');
  return `batch-${digest.slice(0, 32)}`;
}

/**
 * Builds the notification for the items one update added, edited or deleted:
 * the item itself when there is one, otherwise one summary with the count.
 */
export function formatPush(
  babyId: string,
  babyName: string,
  changes: NonEmpty<ItemChange>,
): PushData {
  if (changes.length === 1) {
    const [change] = changes;
    const { item } = change;
    return {
      ...singlePush(babyName, change),
      route: route(item.kind, babyId),
      babyId,
      tag: `${item.kind}-${item.uid}`,
      type: item.kind,
    };
  }

  const items = changes.map((change) => change.item);
  const type: PushType = shared(items.map((item) => item.kind)) ?? 'mixed';
  return {
    title: title(babyName, ''),
    body: summary(changes, type),
    route: route(type, babyId),
    babyId,
    tag: batchTag(items),
    type,
  };
}

/**
 * The FCM `data` map: string values only, one per `PushData` field, plus the
 * time the service worker orders messages with the same tag by.
 *
 * @param updatedAtMs When the update was committed, in epoch milliseconds.
 */
export function toFcmData(push: PushData, updatedAtMs: string): Record<string, string> {
  return {
    title: push.title,
    body: push.body,
    route: push.route,
    babyId: push.babyId,
    tag: push.tag,
    type: push.type,
    updatedAtMs,
  };
}
