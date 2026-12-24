import { computed, inject, Injectable } from '@angular/core';
import { BabiesService } from '../../../core/services/babies.service';
import { BabiesStore } from '../../../core/stores/babies/babies.store';
import { SessionStore } from '../../../core/stores/session/session.store';
import { Baby, BabyMeasurement } from '../../../models/baby.model';
import { FireStoreHelperService } from '../../../core/firebase/fire-store-helper.service';
import {
  PendingKind,
  PendingWrites,
} from '../../../core/firebase/pending-writes';

@Injectable({
  providedIn: 'root',
})
export class BabyMeasurementsService {
  private firestoreHelper = inject(FireStoreHelperService);
  private babiesStore = inject(BabiesStore);
  private sessionStore = inject(SessionStore);
  private babiesService = inject(BabiesService);
  private babiesCollection = this.babiesService.babiesCollection;
  private readonly measurementsField = 'measurementsData' as const;
  private readonly babyUid = computed(() => this.babiesStore.baby()?.uid);
  private readonly userUid = computed(() => this.sessionStore.user()?.uid);

  public readonly measurements = computed(() => {
    const measurements = this.babiesStore.baby()?.measurementsData ?? [];

    // Copy before sorting: sort() mutates in place, and the source array
    // belongs to the baby signal.
    return [...measurements].sort(
      // Sort measurements by date in descending order
      (a, b) => b.date.getTime() - a.date.getTime()
    );
  });

  // Declared after `measurements`, which it observes.
  private readonly pending = new PendingWrites(this.measurements);

  /** The in-flight write for a measurement, or null when there is none. */
  public pendingKind(uid: string): PendingKind | null {
    return this.pending.kindOf(uid);
  }

  /**
   * Appends a measurement atomically via arrayUnion, so a concurrent write
   * from another user or tab cannot drop it.
   *
   * The local cache shows the measurement at once, and it stays `syncing`
   * until the server acknowledges it, which lasts until reconnect while
   * offline. Stamped with the signed-in user's uid as its author.
   */
  public async addMeasurement(
    newMeasurement: BabyMeasurement
  ): Promise<void> {
    try {
      const babyUid = this.requireBabyUid();
      const measurement: BabyMeasurement = {
        ...newMeasurement,
        uid: this.firestoreHelper.generateUid(),
        createdByUid: this.requireUserUid(),
      };

      await this.pending.track(measurement.uid, 'syncing', () =>
        this.firestoreHelper.addToArray<Baby>(
          this.babiesCollection,
          babyUid,
          this.measurementsField,
          measurement
        )
      );
      console.log('Measurement added successfully:', measurement);
    } catch (error) {
      console.error('Error adding measurement:', error);
      throw error;
    }
  }

  /**
   * Removes a measurement inside a transaction, so unrelated concurrent
   * changes to the measurements array are preserved.
   *
   * The measurement stays `saving` until it is gone from the list. Stamped with
   * the signed-in user's uid as the one who deleted it.
   */
  public async deleteMeasurement(
    measurement: BabyMeasurement
  ): Promise<void> {
    try {
      const babyUid = this.requireBabyUid();
      const userUid = this.requireUserUid();

      await this.pending.track(
        measurement.uid,
        'saving',
        () =>
          this.firestoreHelper.mutateArray<Baby, BabyMeasurement>(
            this.babiesCollection,
            babyUid,
            this.measurementsField,
            (current) => current.filter((m) => m.uid !== measurement.uid),
            this.babiesService.mutationStamp(userUid)
          ),
        (measurements) => !measurements.some((m) => m.uid === measurement.uid)
      );
      console.log('Measurement deleted successfully:', measurement);
    } catch (error) {
      console.error('Error deleting measurement:', error);
      throw error;
    }
  }

  /**
   * Replaces a measurement in place inside a transaction, so unrelated
   * concurrent changes to the measurements array are preserved.
   *
   * The measurement stays `saving` until the list shows the edit. Stamped with
   * the signed-in user's uid as the one who edited it.
   */
  public async updateMeasurement(
    updatedMeasurement: BabyMeasurement
  ): Promise<void> {
    try {
      const babyUid = this.requireBabyUid();
      const userUid = this.requireUserUid();

      await this.pending.track(
        updatedMeasurement.uid,
        'saving',
        () =>
          this.firestoreHelper.mutateArray<Baby, BabyMeasurement>(
            this.babiesCollection,
            babyUid,
            this.measurementsField,
            (current) => {
              const index = current.findIndex(
                (m) => m.uid === updatedMeasurement.uid
              );
              if (index === -1) {
                throw new Error(
                  `Measurement ${updatedMeasurement.uid} no longer exists and cannot be updated.`
                );
              }

              const next = [...current];
              next[index] = updatedMeasurement;
              return next;
            },
            this.babiesService.mutationStamp(userUid)
          ),
        (measurements) =>
          measurements.some((m) => this.matchesEdit(m, updatedMeasurement))
      );
      console.log('Measurement updated successfully:', updatedMeasurement);
    } catch (error) {
      console.error('Error updating measurement:', error);
      throw error;
    }
  }

  /** Guards against writing to `babies/undefined` when no baby is selected. */
  private requireBabyUid(): string {
    const babyUid = this.babyUid();
    if (!babyUid) {
      throw new Error('No baby is selected, cannot modify baby measurements.');
    }
    return babyUid;
  }

  /** Who makes a change: the author of a new measurement, or whoever edits or deletes one. */
  private requireUserUid(): string {
    const userUid = this.userUid();
    if (!userUid) {
      throw new Error('No user is signed in, cannot modify baby measurements.');
    }
    return userUid;
  }

  /** Whether `measurement` already carries every field an edit can change. */
  private matchesEdit(
    measurement: BabyMeasurement,
    edited: BabyMeasurement
  ): boolean {
    return (
      measurement.uid === edited.uid &&
      measurement.date.getTime() === edited.date.getTime() &&
      measurement.height === edited.height &&
      measurement.weight === edited.weight &&
      measurement.headMeasure === edited.headMeasure
    );
  }
}
