import { computed, inject, Injectable } from '@angular/core';
import { BabiesService } from '../../../core/services/babies.service';
import { BabiesStore } from '../../../core/stores/babies/babies.store';
import { SessionStore } from '../../../core/stores/session/session.store';
import { Baby, BabyMilestone } from '../../../models/baby.model';
import { FireStoreHelperService } from '../../../core/firebase/fire-store-helper.service';
import {
  PendingKind,
  PendingWrites,
} from '../../../core/firebase/pending-writes';

@Injectable({
  providedIn: 'root',
})
export class MilestonesService {
  private firestoreHelper = inject(FireStoreHelperService);
  private babiesStore = inject(BabiesStore);
  private sessionStore = inject(SessionStore);
  private babiesService = inject(BabiesService);
  private babiesCollection = this.babiesService.babiesCollection;
  private readonly milestonesField = 'milestonesData' as const;
  private readonly babyUid = computed(() => this.babiesStore.baby()?.uid);
  private readonly userUid = computed(() => this.sessionStore.user()?.uid);

  /** The selected baby's birth date, or null while no baby is loaded. */
  public readonly birthDate = computed(
    () => this.babiesStore.baby()?.birthDate ?? null
  );

  /**
   * Newest first. The copy is reversed before the stable sort, so of two
   * milestones on the same date the one added later is listed first.
   */
  public readonly milestones = computed(() => {
    const milestones = this.babiesStore.baby()?.milestonesData ?? [];

    // Copy before reversing and sorting: both mutate in place, and the source
    // array belongs to the baby signal.
    return [...milestones]
      .reverse()
      .sort((a, b) => b.date.getTime() - a.date.getTime());
  });

  // Declared after `milestones`, which it observes.
  private readonly pending = new PendingWrites(this.milestones);

  /** The in-flight write for a milestone, or null when there is none. */
  public pendingKind(uid: string): PendingKind | null {
    return this.pending.kindOf(uid);
  }

  /**
   * Appends a milestone atomically via arrayUnion, so a concurrent write from
   * another user or tab cannot drop it.
   *
   * The local cache shows the milestone at once, and it stays `syncing` until
   * the server acknowledges it, which lasts until reconnect while offline.
   * Stamped with the signed-in user's uid as its author.
   */
  public async addMilestone(newMilestone: BabyMilestone): Promise<void> {
    try {
      const babyUid = this.requireBabyUid();
      const milestone: BabyMilestone = {
        ...newMilestone,
        uid: this.firestoreHelper.generateUid(),
        createdByUid: this.requireUserUid(),
      };

      await this.pending.track(milestone.uid, 'syncing', () =>
        this.firestoreHelper.addToArray<Baby>(
          this.babiesCollection,
          babyUid,
          this.milestonesField,
          milestone
        )
      );
      console.log('Milestone added successfully:', milestone);
    } catch (error) {
      console.error('Error adding milestone:', error);
      throw error;
    }
  }

  /**
   * Removes a milestone inside a transaction, so unrelated concurrent changes
   * to the milestones array are preserved.
   *
   * The milestone stays `saving` until it is gone from the list. Stamped with
   * the signed-in user's uid as the one who deleted it.
   */
  public async deleteMilestone(milestone: BabyMilestone): Promise<void> {
    try {
      const babyUid = this.requireBabyUid();
      const userUid = this.requireUserUid();

      await this.pending.track(
        milestone.uid,
        'saving',
        () =>
          this.firestoreHelper.mutateArray<Baby, BabyMilestone>(
            this.babiesCollection,
            babyUid,
            this.milestonesField,
            (current) => current.filter((m) => m.uid !== milestone.uid),
            this.babiesService.mutationStamp(userUid)
          ),
        (milestones) => !milestones.some((m) => m.uid === milestone.uid)
      );
      console.log('Milestone deleted successfully:', milestone);
    } catch (error) {
      console.error('Error deleting milestone:', error);
      throw error;
    }
  }

  /**
   * Replaces a milestone in place inside a transaction, so unrelated
   * concurrent changes to the milestones array are preserved.
   *
   * The milestone stays `saving` until the list shows the edit. Stamped with
   * the signed-in user's uid as the one who edited it.
   */
  public async updateMilestone(updatedMilestone: BabyMilestone): Promise<void> {
    try {
      const babyUid = this.requireBabyUid();
      const userUid = this.requireUserUid();

      await this.pending.track(
        updatedMilestone.uid,
        'saving',
        () =>
          this.firestoreHelper.mutateArray<Baby, BabyMilestone>(
            this.babiesCollection,
            babyUid,
            this.milestonesField,
            (current) => {
              const index = current.findIndex(
                (m) => m.uid === updatedMilestone.uid
              );
              if (index === -1) {
                throw new Error(
                  `Milestone ${updatedMilestone.uid} no longer exists and cannot be updated.`
                );
              }

              const next = [...current];
              next[index] = updatedMilestone;
              return next;
            },
            this.babiesService.mutationStamp(userUid)
          ),
        (milestones) =>
          milestones.some((m) => this.matchesEdit(m, updatedMilestone))
      );
      console.log('Milestone updated successfully:', updatedMilestone);
    } catch (error) {
      console.error('Error updating milestone:', error);
      throw error;
    }
  }

  /** Guards against writing to `babies/undefined` when no baby is selected. */
  private requireBabyUid(): string {
    const babyUid = this.babyUid();
    if (!babyUid) {
      throw new Error('No baby is selected, cannot modify baby milestones.');
    }
    return babyUid;
  }

  /** Who makes a change: the author of a new milestone, or whoever edits or deletes one. */
  private requireUserUid(): string {
    const userUid = this.userUid();
    if (!userUid) {
      throw new Error('No user is signed in, cannot modify baby milestones.');
    }
    return userUid;
  }

  /** Whether `milestone` already carries every field an edit can change. */
  private matchesEdit(
    milestone: BabyMilestone,
    edited: BabyMilestone
  ): boolean {
    return (
      milestone.uid === edited.uid &&
      milestone.date.getTime() === edited.date.getTime() &&
      milestone.description === edited.description
    );
  }
}
