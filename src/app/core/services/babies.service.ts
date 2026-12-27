import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { Baby, BabyMutation } from '../../models/baby.model';
import { FireStoreHelperService } from '../firebase/fire-store-helper.service';
import { FireStorageHelperService } from '../firebase/fire-storage-helper.service';

/**
 * CRUD gateway for the `babies` collection and its images. Holds no state and
 * makes no lifecycle decisions: BabiesStore owns both.
 */
@Injectable({ providedIn: 'root' })
export class BabiesService {
  private imagesRootPath = 'baby_images';
  private readonly usersField = 'usersUids' as const;
  private firestoreHelper = inject(FireStoreHelperService);
  private fireStorageHelper = inject(FireStorageHelperService);

  public readonly babiesCollection = 'babies';

  public get(babyUid: string): Promise<Baby | null> {
    return this.firestoreHelper.get<Baby>(this.babiesCollection, babyUid);
  }

  public create(baby: Baby): Promise<void> {
    return this.firestoreHelper.add<Baby>(
      this.babiesCollection,
      baby,
      baby.uid,
    );
  }

  public update(babyUid: string, changes: Partial<Baby>): Promise<void> {
    return this.firestoreHelper.update<Baby>(
      this.babiesCollection,
      babyUid,
      changes,
    );
  }

  /**
   * Links a user to the baby with `arrayUnion`, so users joining at the same
   * time cannot drop each other from `usersUids`.
   */
  public addUser(babyUid: string, userUid: string): Promise<void> {
    return this.firestoreHelper.addToArray<Baby>(
      this.babiesCollection,
      babyUid,
      this.usersField,
      userUid,
    );
  }

  /**
   * Unlinks a user from the baby in a transaction, so a user joining or
   * leaving at the same time is not reverted, and the change is never queued
   * while offline.
   *
   * A user who is no longer linked counts as removed, and nothing is written:
   * they left from another device, or the transaction ran again after its
   * first commit went through. The rules would deny a write by then. A baby
   * that its last user has deleted meanwhile counts as left too.
   *
   * Rejects for the baby's last user: with nobody linked to it, nobody could
   * open the baby or delete it any more.
   */
  public removeUser(babyUid: string, userUid: string): Promise<void> {
    return this.firestoreHelper.mutateArray<Baby, string>(
      this.babiesCollection,
      babyUid,
      this.usersField,
      (current) => {
        if (!current.includes(userUid)) return current;

        const others = current.filter((uid) => uid !== userUid);
        if (others.length === 0) {
          throw new Error(`The last user of baby ${babyUid} cannot leave it.`);
        }
        return others;
      },
      {},
      { ignoreMissing: true },
    );
  }

  /**
   * The `lastMutation` field that names who edited or deleted an item. Pass it
   * to `mutateArray` with every such change: the push-notification function
   * sends nothing for one it cannot attribute.
   */
  public mutationStamp(userUid: string): {
    lastMutation: Record<keyof BabyMutation, unknown>;
  } {
    return {
      lastMutation: {
        byUid: userUid,
        at: this.firestoreHelper.serverTimestamp(),
      },
    };
  }

  /** Needs the server: rejects while offline rather than being queued. */
  public delete(babyUid: string): Promise<void> {
    return this.firestoreHelper.deleteOnline(this.babiesCollection, babyUid);
  }

  public watch(babyUid: string): Observable<Baby | null> {
    return this.firestoreHelper.watch<Baby>(this.babiesCollection, babyUid);
  }

  public uploadImage(babyUid: string, image: File): Promise<string> {
    return this.fireStorageHelper.uploadFile(this.imagePath(babyUid), image);
  }

  public getImageUrl(babyUid: string): Promise<string | null> {
    return this.fireStorageHelper.getFileUrl(this.imagePath(babyUid));
  }

  public deleteImage(babyUid: string): Promise<void> {
    return this.fireStorageHelper.deleteFile(this.imagePath(babyUid));
  }

  private imagePath(babyUid: string): string {
    return `${this.imagesRootPath}/${babyUid}`;
  }
}
