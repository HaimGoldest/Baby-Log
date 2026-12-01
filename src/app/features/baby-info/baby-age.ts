import { Gender } from '../../enums/gender.enum';
import {
  AGE_UNIT_WORDS,
  AgeUnitWords,
  calendarAge,
  countPhrase,
  withAnd,
} from '../../shared/utils/calendar-age';
import BabyInfoStrings from './baby-info.strings';

/**
 * The baby's age as a short Hebrew phrase, such as "בן 4 חודשים ו־5 ימים" or
 * "בת שנה וחודשיים": the two largest calendar units that are not zero, with
 * days dropped from the first birthday on. Returns an empty string for a birth
 * date in the future.
 */
export function formatBabyAge(
  birthDate: Date,
  gender: Gender,
  today: Date = new Date(),
): string {
  const age = calendarAge(birthDate, today);
  if (!age) return '';

  const strings = BabyInfoStrings;
  const isFemale = gender === Gender.Female;
  const { years, months, days } = AGE_UNIT_WORDS;

  let units: [number, AgeUnitWords][];
  if (age.years > 0) {
    units = [[age.years, years], [age.months, months]];
  } else if (age.months > 0) {
    units = [[age.months, months], [age.days, days]];
  } else {
    units = [[age.days, days]];
  }

  const [first, second] = units
    .filter(([count]) => count > 0)
    .map(([count, words]) => countPhrase(count, words));

  if (!first) {
    return isFemale ? strings.BORN_TODAY_FEMALE : strings.BORN_TODAY_MALE;
  }

  const phrase = second ? `${first} ${withAnd(second)}` : first;
  return `${isFemale ? strings.AGE_FEMALE : strings.AGE_MALE} ${phrase}`;
}
