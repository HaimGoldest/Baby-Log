/**
 * Between two facts: a dot, with two invisible characters before it.
 *
 * - U+200F, a right-to-left mark. Without it, numbers that follow Latin text
 *   join its left-to-right run, and a name ending in English would swap places
 *   with the time and date after it.
 * - U+00A0, a space that does not break, so on a narrow screen the line wraps
 *   after a dot and never starts with one.
 */
const SEPARATOR = '\u200F\u00A0· ';

/**
 * Joins short facts about an item, such as its category and time, onto one
 * line. Missing parts are skipped, so they leave no stray separator.
 */
export function joinDetails(
  parts: readonly (string | null | undefined)[],
): string {
  return parts.filter((part) => !!part?.trim()).join(SEPARATOR);
}
