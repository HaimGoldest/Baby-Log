/**
 * The Hebrew text of push notifications. Phrases are kept whole: one that
 * takes a value is a function, so word order and agreement are decided here
 * and never by joining words. Counts arrive already formatted.
 */
export const PushStrings = {
  /** The title when the baby has no name, as the installed app is called. */
  APP_NAME: 'BabyLog',
  title: (babyName: string, topic: string): string => `${babyName} • ${topic}`,

  eventAdded: (category: string): string => `נוסף אירוע: ${category}`,
  eventAddedWithComment: (category: string, comment: string): string =>
    `נוסף אירוע: ${category} (${comment})`,
  EVENT_ADDED_WITHOUT_CATEGORY: 'נוסף אירוע חדש',

  GROWTH_TOPIC: 'מעקב גדילה',
  measurementAdded: (values: string): string => `נוספה מדידה חדשה: ${values}`,
  MEASUREMENT_ADDED_WITHOUT_VALUES: 'נוספה מדידה חדשה',
  MEASUREMENT_VALUE_SEPARATOR: ', ',
  weight: (kilograms: string): string => `משקל ${kilograms} ק"ג`,
  height: (centimetres: string): string => `גובה ${centimetres} ס"מ`,
  headMeasure: (centimetres: string): string => `היקף ראש ${centimetres} ס"מ`,

  MILESTONE_TOPIC: 'אבן דרך חדשה',
  MILESTONE_ADDED_WITHOUT_DESCRIPTION: 'נוספה אבן דרך חדשה',

  eventsAdded: (count: string): string => `נוספו ${count} אירועים חדשים`,
  measurementsAdded: (count: string): string => `נוספו ${count} מדידות חדשות`,
  milestonesAdded: (count: string): string => `נוספו ${count} אבני דרך חדשות`,
  updatesAdded: (count: string): string => `נוספו ${count} עדכונים חדשים`,
} as const;
