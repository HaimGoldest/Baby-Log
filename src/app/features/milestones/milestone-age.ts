import AgeStrings from '../../shared/strings/age.strings';
import {
  AGE_UNIT_WORDS,
  calendarAge,
  countPhrase,
  withAnd,
} from '../../shared/utils/calendar-age';

/**
 * The baby's age on a milestone's date as a short Hebrew phrase, with no "בן"
 * or "בת" prefix since the table's column header names it: days under a month
 * ("24 ימים"), whole months under a year ("4 חודשים"), then years and months
 * ("שנה ו־4 חודשים"), and "יום הלידה" on the birth date itself.
 *
 * Null when the milestone is dated before the birth date, which happens only
 * if the birth date was moved after the milestone was saved.
 */
export function formatMilestoneAge(birthDate: Date, date: Date): string | null {
  const age = calendarAge(birthDate, date);
  if (!age) return null;

  const { years, months, days } = AGE_UNIT_WORDS;

  if (age.years > 0) {
    const yearPart = countPhrase(age.years, years);
    return age.months > 0
      ? `${yearPart} ${withAnd(countPhrase(age.months, months))}`
      : yearPart;
  }

  if (age.months > 0) return countPhrase(age.months, months);

  return age.days > 0 ? countPhrase(age.days, days) : AgeStrings.BIRTH_DAY;
}
