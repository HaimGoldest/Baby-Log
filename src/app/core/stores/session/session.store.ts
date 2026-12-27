import { computed, inject } from '@angular/core';
import {
  patchState,
  signalStore,
  withComputed,
  withHooks,
  withMethods,
  withProps,
  withState,
} from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { concatMap, from, of, pipe, switchMap, tap } from 'rxjs';
import { User as FirebaseUser } from 'firebase/auth';
import { User, UserPreferences } from '../../../models/user.model';
import { Baby } from '../../../models/baby.model';
import { AppThemeId } from '../../theme/app-themes';
import { CategoryColorMap } from '../../theme/category-colors';
import { reconcileUser } from '../../user/user-reconciler';
import { AppService } from '../../services/app.service';
import { AuthService } from '../../services/auth.service';
import { UserService } from '../../services/user.service';
import { PushNotificationsService } from '../../pwa/push-notifications.service';
import { BabiesStore } from '../babies/babies.store';
import { initialSessionState } from './session.state';
import { NewBabyData } from '../babies/babies.state';

export const SessionStore = signalStore(
  { providedIn: 'root' },
  withState(initialSessionState),
  withProps(() => ({
    _authService: inject(AuthService),
    _userService: inject(UserService),
    _babiesStore: inject(BabiesStore),
    _appService: inject(AppService),
    _pushNotifications: inject(PushNotificationsService),
  })),
  withComputed(({ user }) => ({
    isLoggedIn: computed(() => !!user()),
    userHaveBabies: computed(() => (user()?.babiesUids.length ?? 0) > 0),
    eventFavorites: computed(() => user()?.eventFavorites ?? []),
    /** Sparse: read a category's colour with `resolveCategoryColor`. */
    categoryColors: computed<CategoryColorMap>(
      () => user()?.categoryColors ?? {},
    ),
  })),
  withMethods((store) => {
    const watchUser = rxMethod<string | null>(
      pipe(
        switchMap((uid: string | null) =>
          uid ? store._userService.watch(uid) : of<User | null>(null),
        ),
        tap((user: User | null) => {
          if (user) patchState(store, { user });
        }),
      ),
    );

    const attachBabyToUser = (user: User, babyUid: string): Promise<void> =>
      store._userService.update(user.uid, {
        babiesUids: [...(user.babiesUids ?? []), babyUid],
      });

    /**
     * Overwrites the stored profile with the reconciled one: creates it for a
     * new user, and drops obsolete fields and favourites of removed
     * categories. Only a full `save()` drops fields the model no longer
     * defines.
     */
    const persistProfile = (user: User): void => {
      store._userService
        .save(user)
        .catch((err: unknown) =>
          console.error('Failed to save the reconciled profile:', err),
        );
    };

    /**
     * Copies the Google photo to the stored profile, where the baby's other
     * users read it. A partial update rather than `save()`, so a write queued
     * offline cannot revert what another device changes on the profile
     * meanwhile. `null` clears a photo the user removed from their Google
     * account.
     */
    const refreshPhotoUrl = (user: User): void => {
      store._userService
        .update(user.uid, { photoUrl: user.photoUrl ?? null })
        .catch((err: unknown) =>
          console.error('Failed to refresh the profile photo:', err),
        );
    };

    /**
     * Takes a baby that was just deleted or left off the user's profile. The
     * write is not awaited: the baby is already gone, so it must go through
     * however long the connection takes, and the SDK keeps it queued. The
     * state is patched at once, because the guards read it on the navigation
     * that follows.
     */
    const unlinkBaby = (userUid: string, babyUid: string): void => {
      store._userService
        .removeBaby(userUid, babyUid)
        .catch((err: unknown) =>
          console.error('Failed to take the baby off the profile:', err),
        );

      const current = store.user();
      if (current?.uid === userUid) {
        const babiesUids = current.babiesUids.filter((uid) => uid !== babyUid);
        patchState(store, { user: { ...current, babiesUids } });
      }
    };

    /** Selects the first of the user's babies that opens, if none is selected. */
    const openRemainingBaby = async (userUid: string): Promise<void> => {
      for (const babyUid of store.user()?.babiesUids ?? []) {
        // Checked every time: the user may sign out, or a link may open
        // another baby, while one is being read.
        if (store.user()?.uid !== userUid || store._babiesStore.baby()) return;
        await store._babiesStore.open(babyUid, userUid);
      }
    };

    const handleSignedIn = async (
      firebaseUser: FirebaseUser,
    ): Promise<void> => {
      const existing = await store._userService.get(firebaseUser.uid);
      const { user, needSaving, photoChanged } = reconcileUser(
        existing,
        firebaseUser,
      );

      // Neither write is awaited: its promise settles only when the server
      // acknowledges it, so waiting would hold an offline start on /loading.
      // Both are issued before the watcher attaches, so the local cache
      // already holds the reconciled user and the first snapshot cannot bring
      // back the stale document. The SDK sends them once the connection
      // returns.
      if (needSaving) {
        persistProfile(user);
      } else if (photoChanged) {
        refreshPhotoUrl(user);
      }

      patchState(store, {
        user,
        userimageUrl: firebaseUser.photoURL ?? null,
        loginError: null,
      });
      watchUser(user.uid);
      // Not awaited: it refreshes this browser's push registration in the
      // background, and must not hold the start.
      store._pushNotifications.attach(user.uid);

      if (user.babiesUids.length > 0) {
        await store._babiesStore.select(user.babiesUids[0], user);
      }

      // Flipped last, deliberately: `status` is what the app shell navigates
      // on, so it must not read 'ready' until the user and their baby are both
      // loaded. Patching it earlier would route to the events page before the
      // baby arrived, rendering an empty list for a frame.
      patchState(store, { status: 'ready' });
    };

    const handleSignedOut = (): void => {
      watchUser(null);
      store._pushNotifications.attach(null);
      store._babiesStore.clear();
      patchState(store, { ...initialSessionState, status: 'signed-out' });
    };

    const handleAuthChange = async (
      firebaseUser: FirebaseUser | null,
    ): Promise<void> => {
      store._appService.isLoading.set(false);
      console.log('Auth state changed, Firebase User:', firebaseUser);

      if (firebaseUser) {
        await handleSignedIn(firebaseUser);
      } else {
        handleSignedOut();
      }
    };

    return {
      // concatMap, not switchMap: an in-flight sign-in cannot be cancelled, so
      // transitions are serialized to guarantee the last emission wins.
      connectAuth: rxMethod<FirebaseUser | null>(
        pipe(concatMap((firebaseUser) => from(handleAuthChange(firebaseUser)))),
      ),

      /**
       * Initiates the sign-in process using Google authentication.
       * Resets any previous login errors and sets the loading state.
       * Handles errors that may occur during the sign-in process.
       */
      async signIn(): Promise<void> {
        patchState(store, { loginError: null });
        store._appService.isLoading.set(true);

        try {
          await store._authService.signInWithGoogle();
        } catch (err: unknown) {
          store._appService.isLoading.set(false);
          patchState(store, {
            loginError: err instanceof Error ? err.message : 'Login failed',
          });
          console.error('Google sign-in error:', err);
        }
      },

      /**
       * Signs the user out of the application.
       *
       * It first stops push notifications to this browser for the user, while
       * their credentials still allow deleting its registration document.
       * That step waits 2.5 seconds at most (offline, for one), with the
       * loading spinner up meanwhile.
       */
      async signOut(): Promise<void> {
        if (store._pushNotifications.isEnabled()) {
          store._appService.isLoading.set(true);
        }
        await store._pushNotifications.releaseDevice();

        try {
          await store._authService.signOut();
        } catch (err) {
          store._appService.isLoading.set(false);
          console.error('Error manually signing out:', err);
        }
      },

      /**
       * Switches to one of the signed-in user's own babies, which is what a
       * link from a push notification asks for (`?babyId=`). It never joins a
       * baby: an id the user's profile does not list is ignored, as is a baby
       * whose document no longer lists the user. Either way the current baby
       * stays.
       * @param babyUid The baby to switch to.
       * @returns Whether that baby is now the selected one.
       */
      async switchBaby(babyUid: string): Promise<boolean> {
        const user = store.user();
        if (!user?.babiesUids.includes(babyUid)) return false;
        if (store._babiesStore.baby()?.uid === babyUid) return true;

        return (await store._babiesStore.open(babyUid, user.uid)) !== null;
      },

      /**
       * Saves the preferences page for the currently signed-in user: theme,
       * favorite categories (with their notes) and custom category colours,
       * in one Firestore update, so they are stored together or not at all.
       *
       * Theme caching is ThemeService's: the caller confirms the theme there
       * once this resolves.
       * @param preferences The complete set to store. `categoryColors`
       *   replaces the stored map, so a category left out returns to the
       *   default.
       * @returns A promise that resolves when the update is complete.
       */
      async updatePreferences(preferences: UserPreferences): Promise<void> {
        const user = store.user();
        if (!user) {
          throw new Error('No user is signed in, cannot save preferences.');
        }

        await store._userService.update(user.uid, preferences);

        // Patched locally after the write, not before: the watcher only
        // re-emits on a server round trip, so the panel would otherwise keep
        // rendering the previous order and colours, while a failed write must
        // not leave the local state claiming a success that never happened.
        // Built from the user as it is now, so a change that landed during
        // the write is not reverted.
        const current = store.user();
        if (current) {
          patchState(store, { user: { ...current, ...preferences } });
        }
      },

      /**
       * Saves just the theme to the signed-in user's profile. ThemeService
       * uses it to backfill a profile that has none; the preferences page
       * saves the theme through `updatePreferences` instead.
       *
       * State is not patched afterwards: the watcher delivers the change
       * locally as soon as it is written. A patch made when this resolves
       * would be built from the user as it was when the call started, so a
       * change made while the write was in flight (offline, it resolves only
       * on reconnect) would briefly be reverted.
       * @param theme The theme to store on the user's profile.
       */
      async updateTheme(theme: AppThemeId): Promise<void> {
        const user = store.user();
        if (!user) {
          throw new Error('No user is signed in, cannot save the theme.');
        }

        await store._userService.update(user.uid, { theme });
      },

      /**
       * Adds a new baby for the currently signed-in user.
       *
       * A data operation only: it resolves once the baby exists and is linked,
       * and rejects otherwise. The caller decides where to navigate.
       * @param babyData The data for the new baby to be added.
       */
      async addNewBaby(babyData: NewBabyData): Promise<void> {
        const user = store.user();
        if (!user) {
          throw new Error('No user is signed in, cannot add a baby.');
        }

        try {
          const baby = await store._babiesStore.createBaby(user.uid, babyData);
          await attachBabyToUser(user, baby.uid);
        } catch (error) {
          console.error('Failed to add new baby to user:', error);
          throw error;
        }
      },

      /**
       * Adds an existing baby to the currently signed-in user.
       *
       * Rejects when no baby carries that uid, so a mistyped key surfaces to
       * the caller instead of resolving as a silent no-op.
       * @param babyUid The UID of the existing baby to be added.
       */
      async addExistingBaby(babyUid: string): Promise<void> {
        const user = store.user();
        if (!user) {
          throw new Error('No user is signed in, cannot add a baby.');
        }

        try {
          const baby = await store._babiesStore.select(babyUid, user);
          if (!baby) {
            throw new Error(`No baby exists with the uid ${babyUid}.`);
          }

          await attachBabyToUser(user, babyUid);
        } catch (error) {
          console.error('Failed to add existing baby:', error);
          throw error;
        }
      },

      /**
       * Removes the selected baby from the currently signed-in user: deletes
       * it when they are its last user, and otherwise only leaves it. Then
       * selects another of the user's babies, if they have one.
       *
       * Rejects only when the baby was not removed, with `OfflineError` when
       * there is no network. The caller decides where to navigate.
       * @param baby The baby to be removed.
       * @returns A promise that resolves when the baby is successfully removed.
       */
      async removeBaby(baby: Baby): Promise<void> {
        const user = store.user();
        if (!user) {
          throw new Error('No user is signed in, cannot remove a baby.');
        }

        try {
          await store._babiesStore.deleteBaby(baby.uid, user.uid);
        } catch (error) {
          console.error('Failed to delete baby from user:', error);
          throw error;
        }

        unlinkBaby(user.uid, baby.uid);
        await openRemainingBaby(user.uid);
      },
    };
  }),
  withHooks({
    onInit(store) {
      store.connectAuth(store._authService.authState$);
    },
  }),
);
