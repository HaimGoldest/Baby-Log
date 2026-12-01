import AgeStrings from '../strings/age.strings';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** An age in whole calendar units: `months` is under 12 and `days` under a month. */
export interface CalendarAge {
  years: number;
  months: number;
  days: number;
}

/** The Hebrew forms of one age unit: singular, dual and plural. */
export interface AgeUnitWords {
  one: string;
  two: string;
  many: string;
}

export const AGE_UNIT_WORDS: Readonly<
  Record<keyof CalendarAge, AgeUnitWords>
> = {
  years: { one: AgeStrings.YEAR, two: AgeStrings.TWO_YEARS, many: AgeStrings.YEARS },
  months: { one: AgeStrings.MONTH, two: AgeStrings.TWO_MONTHS, many: AgeStrings.MONTHS },
  days: { one: AgeStrings.DAY, two: AgeStrings.TWO_DAYS, many: AgeStrings.DAYS },
};

/**
 * Whole years, months and days from birth to `at`, by calendar date (time of
 * day ignored). A birthday on a day the current month lacks (e.g. the 31st)
 * falls on that month's last day. Null when `at` is before the birth date.
 */
export function calendarAge(birth: Date, at: Date): CalendarAge | null {
  let totalMonths =
    (at.getFullYear() - birth.getFullYear()) * 12 +
    at.getMonth() -
    birth.getMonth();
  if (at.getDate() < birth.getDate()) totalMonths -= 1;
  if (totalMonths < 0) return null;

  const anchorMonth = birth.getMonth() + totalMonths;
  const anchorMonthLength = new Date(
    birth.getFullYear(),
    anchorMonth + 1,
    0,
  ).getDate();
  const anchor = Date.UTC(
    birth.getFullYear(),
    anchorMonth,
    Math.min(birth.getDate(), anchorMonthLength),
  );
  const end = Date.UTC(at.getFullYear(), at.getMonth(), at.getDate());

  return {
    years: Math.floor(totalMonths / 12),
    months: totalMonths % 12,
    days: Math.round((end - anchor) / MS_PER_DAY),
  };
}

/** Hebrew counts: a singular and a dual form, then "<n> <plural>". */
export function countPhrase(count: number, words: AgeUnitWords): string {
  if (count === 1) return words.one;
  if (count === 2) return words.two;
  return `${count} ${words.many}`;
}

/** "ו" attaches straight onto a word, and through a maqaf onto a numeral. */
export function withAnd(phrase: string): string {
  const and = AgeStrings.AND;
  return /^\d/.test(phrase) ? `${and}־${phrase}` : `${and}${phrase}`;
}
