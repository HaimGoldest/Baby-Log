import type { ChangeAction } from './diff';

/** The phrases for one kind of change. */
interface ActionStrings {
  event: (category: string) => string;
  eventWithComment: (category: string, comment: string) => string;
  EVENT_WITHOUT_CATEGORY: string;

  measurement: (values: string) => string;
  MEASUREMENT_WITHOUT_VALUES: string;

  MILESTONE_TOPIC: string;
  milestone: (description: string) => string;
  MILESTONE_WITHOUT_DESCRIPTION: string;

  /** Summaries of several items: of one kind, or `items` for mixed kinds. */
  events: (count: string) => string;
  measurements: (count: string) => string;
  milestones: (count: string) => string;
  items: (count: string) => string;
}

const ADDED: ActionStrings = {
  event: (category) => `נוסף אירוע: ${category}`,
  eventWithComment: (category, comment) => `נוסף אירוע: ${category} (${comment})`,
  EVENT_WITHOUT_CATEGORY: 'נוסף אירוע חדש',

  measurement: (values) => `נוספה מדידה חדשה: ${values}`,
  MEASUREMENT_WITHOUT_VALUES: 'נוספה מדידה חדשה',

  // The title already says it is new, so the body is the milestone itself.
  MILESTONE_TOPIC: 'אבן דרך חדשה',
  milestone: (description) => description,
  MILESTONE_WITHOUT_DESCRIPTION: 'נוספה אבן דרך חדשה',

  events: (count) => `נוספו ${count} אירועים חדשים`,
  measurements: (count) => `נוספו ${count} מדידות חדשות`,
  milestones: (count) => `נוספו ${count} אבני דרך חדשות`,
  items: (count) => `נוספו ${count} עדכונים חדשים`,
};

const EDITED: ActionStrings = {
  event: (category) => `עודכן אירוע: ${category}`,
  eventWithComment: (category, comment) => `עודכן אירוע: ${category} (${comment})`,
  EVENT_WITHOUT_CATEGORY: 'עודכן אירוע',

  measurement: (values) => `עודכנה מדידה: ${values}`,
  MEASUREMENT_WITHOUT_VALUES: 'עודכנה מדידה',

  MILESTONE_TOPIC: 'אבן דרך',
  milestone: (description) => `עודכנה אבן דרך: ${description}`,
  MILESTONE_WITHOUT_DESCRIPTION: 'עודכנה אבן דרך',

  events: (count) => `עודכנו ${count} אירועים`,
  measurements: (count) => `עודכנו ${count} מדידות`,
  milestones: (count) => `עודכנו ${count} אבני דרך`,
  items: (count) => `עודכנו ${count} פריטים`,
};

const DELETED: ActionStrings = {
  event: (category) => `נמחק אירוע: ${category}`,
  eventWithComment: (category, comment) => `נמחק אירוע: ${category} (${comment})`,
  EVENT_WITHOUT_CATEGORY: 'נמחק אירוע',

  measurement: (values) => `נמחקה מדידה: ${values}`,
  MEASUREMENT_WITHOUT_VALUES: 'נמחקה מדידה',

  MILESTONE_TOPIC: 'אבן דרך',
  milestone: (description) => `נמחקה אבן דרך: ${description}`,
  MILESTONE_WITHOUT_DESCRIPTION: 'נמחקה אבן דרך',

  events: (count) => `נמחקו ${count} אירועים`,
  measurements: (count) => `נמחקו ${count} מדידות`,
  milestones: (count) => `נמחקו ${count} אבני דרך`,
  items: (count) => `נמחקו ${count} פריטים`,
};

const ACTIONS: Readonly<Record<ChangeAction, ActionStrings>> = {
  added: ADDED,
  edited: EDITED,
  deleted: DELETED,
};

/**
 * The Hebrew text of push notifications. Phrases are kept whole: one that
 * takes a value is a function, so word order and agreement are decided here
 * and never by joining words. Counts arrive already formatted.
 */
export const PushStrings = {
  /** The title when the baby has no name, as the installed app is called. */
  APP_NAME: 'BabyLog',
  title: (babyName: string, topic: string): string => `${babyName} • ${topic}`,

  /** What happened to the item or items, by kind of change. */
  ACTIONS,
  /** The summary of one update that made changes of several kinds. */
  changesMade: (count: string): string => `בוצעו ${count} שינויים`,

  GROWTH_TOPIC: 'מעקב גדילה',
  MEASUREMENT_VALUE_SEPARATOR: ', ',
  weight: (kilograms: string): string => `משקל ${kilograms} ק"ג`,
  height: (centimetres: string): string => `גובה ${centimetres} ס"מ`,
  headMeasure: (centimetres: string): string => `היקף ראש ${centimetres} ס"מ`,
} as const;
