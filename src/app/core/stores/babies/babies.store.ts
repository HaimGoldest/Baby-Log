import { inject } from '@angular/core';
import {
  patchState,
  signalStore,
  withMethods,
  withProps,
  withState,
} from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { of, pipe, switchMap, tap } from 'rxjs';
import { Baby } from '../../../models/baby.model';
import { User } from '../../../models/user.model';
import { BabiesService } from '../../services/babies.service';
import { FireStoreHelperService } from '../../firebase/fire-store-helper.service';
import type { NewBabyData } from './babies.state';
import { initialBabiesState } from './babies.state';

export const BabiesStore = signalStore(
  { providedIn: 'root' },
  withState(initialBabiesState),
  withProps(() => ({
    _babiesService: inject(BabiesService),
    _firestoreHelper: inject(FireStoreHelperService),
  })),
  withMethods((store) => {
    // Counts the changes of selection: each method that sets or clears the
    // baby takes a new number. `open` reads before it selects, and drops its
    // result when another selection, or a sign-out (`clear`), came meanwhile.
    let selection = 0;

    // switchMap drops the previous document stream, so selecting another baby
    // or signing out never leaves a stale listener attached.
    const watchBaby = rxMethod<string | null>(
      pipe(
        switchMap((babyUid: string | null) =>
          babyUid ? store._babiesService.watch(babyUid) : of<Baby | null>(null),
        ),
        tap((baby: Baby | null) => {
          if (baby) patchState(store, { baby });
        }),
      ),
    );

    // Takes the baby's uid rather than reading the selected baby: after an
    // upload, that may no longer be the baby the change is for.
    const saveChanges = async (
      babyUid: string,
      changes: Partial<Baby>,
    ): Promise<void> => {
      // Only the changed fields: writing the whole local copy back would revert
      // whatever another user changed since it was read, such as a new event
      // or a user who just joined.
      await store._babiesService.update(babyUid, changes);

      // Patched onto the baby as it is now, so a snapshot that landed during
      // the write is kept.
      const current = store.baby();
      if (current?.uid === babyUid) {
        patchState(store, { baby: { ...current, ...changes } });
      }
    };

    const updateBaby = async (changes: Partial<Baby>): Promise<void> => {
      const baby = store.baby();
      if (!baby) throw new Error('No baby selected.');

      await saveChanges(baby.uid, changes);
    };

    return {
      /**
       * Selects a baby by its UID, optionally attaching the current user if needed.
       * @param babyUid The UID of the baby to select.
       * @param user The current user, used to attach to the baby if needed.
       * @returns The selected baby, or null if not found.
       */
      async select(
        babyUid: string,
        user: User | null = null,
      ): Promise<Baby | null> {
        selection++;
        watchBaby(null);

        try {
          const existing = await store._babiesService.get(babyUid);

          if (!existing) {
            patchState(store, { baby: null });
            console.error('No baby found with the given UID:', babyUid);
            return null;
          }

          const usersUids = existing.usersUids ?? [];
          if (user && !usersUids.includes(user.uid)) {
            // Added with arrayUnion rather than by writing back the list read
            // above, which would drop a user who joined in the meantime.
            await store._babiesService.addUser(babyUid, user.uid);
            existing.usersUids = [...usersUids, user.uid];
          }

          patchState(store, { baby: existing });
          watchBaby(babyUid);
          return existing;
        } catch (err) {
          console.error('Failed to get the baby from the DB:', err);
          return null;
        }
      },

      /**
       * Selects a baby the user already belongs to. Unlike `select`, it never
       * adds the user to the baby: it writes nothing. The current baby stays
       * when the new one cannot be read, or its document does not list the
       * user. Nothing changes either when another selection, or a sign-out,
       * came while it was reading.
       * @param babyUid The UID of the baby to select.
       * @param userUid The signed-in user, who must be one of its users.
       * @returns The selected baby, or null when it was not selected.
       */
      async open(babyUid: string, userUid: string): Promise<Baby | null> {
        const request = ++selection;
        try {
          const baby = await store._babiesService.get(babyUid);
          if (request !== selection) return null;
          if (!baby?.usersUids?.includes(userUid)) {
            console.warn('Not opening a baby the user does not belong to:', babyUid);
            return null;
          }

          patchState(store, { baby });
          watchBaby(babyUid);
          return baby;
        } catch (err) {
          console.error('Failed to get the baby from the DB:', err);
          return null;
        }
      },

      /**
       * Creates a new baby record and attaches it to the specified user.
       * @param userUid The UID of the user creating the baby.
       * @param babyData The data for the new baby.
       * @returns The newly created baby.
       */
      async createBaby(userUid: string, babyData: NewBabyData): Promise<Baby> {
        const baby: Baby = {
          ...babyData,
          uid: store._firestoreHelper.generateUid(),
          eventsData: [],
          measurementsData: [],
          milestonesData: [],
          usersUids: [userUid],
        };

        await store._babiesService.create(baby);
        selection++;
        patchState(store, { baby });
        watchBaby(baby.uid);
        return baby;
      },

      /**
       * Updates the current baby with the specified changes.
       * @param changes The changes to apply to the current baby.
       * @returns A promise that resolves when the update is complete.
       */
      updateBaby,

      /**
       * Deletes the baby record and its image only when no other user is
       * attached to it; otherwise just detaches the current user.
       */
      async deleteBaby(userUid: string): Promise<void> {
        const baby = store.baby();
        if (!baby) return;

        selection++;
        watchBaby(null);

        try {
          if (baby.usersUids.length > 1) {
            // Removed with arrayRemove rather than by writing back a filtered
            // copy, which would revert users who joined or left meanwhile.
            await store._babiesService.removeUser(baby.uid, userUid);
          } else {
            await store._babiesService.delete(baby.uid);
            try {
              await store._babiesService.deleteImage(baby.uid);
            } catch (err) {
              console.error('Error deleting baby image from storage:', err);
            }
          }

          patchState(store, { baby: null });
        } catch (err) {
          console.error('Error deleting baby:', err);
          throw err;
        }
      },

      /**
       * Stores a baby's photo and saves its URL on that same baby, whichever
       * one is selected by the time the upload ends. Rejects with
       * `OfflineError` when there is no network.
       */
      async uploadImage(babyUid: string, image: File): Promise<void> {
        await store._babiesService.uploadImage(babyUid, image);
        const imageUrl = await store._babiesService.getImageUrl(babyUid);
        if (imageUrl) {
          await saveChanges(babyUid, { imageUrl });
        }
      },

      /**
       * Clears the current baby selection and resets the store to its initial state.
       */
      clear(): void {
        selection++;
        watchBaby(null);
        patchState(store, initialBabiesState);
      },
    };
  }),
);
