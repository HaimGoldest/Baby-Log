import type { AppThemeId } from '../core/theme/app-themes';
import type { CategoryColorMap } from '../core/theme/category-colors';

export interface User {
  uid: string;
  name: string;
  email: string;
  eventFavorites: BabyEventFavorites[];
  babiesUids: string[];
  /** Absent on documents created before themes existed; ThemeService backfills it. */
  theme?: AppThemeId;
  /**
   * Custom colours per category id. Absent until the user picks one, and
   * never backfilled: a category without an entry follows the theme.
   */
  categoryColors?: CategoryColorMap;
  /**
   * The Google profile photo, copied from the auth identity whenever the user
   * opens the app, so the baby's other users can show it. Absent for an
   * account without a photo, and on documents created before this field
   * existed until their owner next opens the app. `null` once the owner
   * removes a photo they had, until the profile is next saved in full.
   */
  photoUrl?: string | null;
}

/**
 * Everything the preferences page saves, written together in one update.
 * All required: the page always sends the complete set it is showing.
 */
export type UserPreferences = Required<
  Pick<User, 'theme' | 'eventFavorites' | 'categoryColors'>
>;

export interface BabyEventFavorites {
  categoryId: string;
  commonComments: string[];
}
