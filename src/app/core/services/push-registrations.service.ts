import { Injectable, inject } from '@angular/core';
import { PushRegistration } from '../../models/push-registration.model';
import { FireStoreHelperService } from '../firebase/fire-store-helper.service';
import { UserService } from './user.service';

/**
 * CRUD gateway for `users/{uid}/pushRegistrations`, one document per browser
 * that receives the user's push notifications. Holds no state and makes no
 * lifecycle decisions: PushNotificationsService owns both.
 *
 * The rules let only the owner write these documents, with exactly the fields
 * of `PushRegistration` and `updatedAt` set to the server time.
 */
@Injectable({ providedIn: 'root' })
export class PushRegistrationsService {
  private firestoreHelper = inject(FireStoreHelperService);
  private userService = inject(UserService);

  public readonly registrationsCollection = 'pushRegistrations';

  /**
   * Creates the browser's document, or refreshes it, stamping `updatedAt`
   * with the server time.
   * @returns A promise that resolves once the server acknowledges the write.
   *   While offline it stays pending; the SDK sends the write on reconnect.
   */
  public save(
    userUid: string,
    registrationId: string,
    registration: Omit<PushRegistration, 'updatedAt'>,
  ): Promise<void> {
    return this.firestoreHelper.set(this.path(userUid), registrationId, {
      ...registration,
      updatedAt: this.firestoreHelper.serverTimestamp(),
    });
  }

  public delete(userUid: string, registrationId: string): Promise<void> {
    return this.firestoreHelper.delete(this.path(userUid), registrationId);
  }

  private path(userUid: string): string {
    return `${this.userService.usersCollection}/${userUid}/${this.registrationsCollection}`;
  }
}
