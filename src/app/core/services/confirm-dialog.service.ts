import { DestroyRef, inject, Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
// Types only: a value import would pull the dialog into the initial bundle.
import type {
  ConfirmDialogComponent,
  ConfirmDialogData,
} from '../../shared/components/confirm-dialog/confirm-dialog.component';
import NotificationStrings from '../../shared/strings/notification.strings';
import { NotificationService } from './notification.service';

/**
 * Asks the user to confirm an action, such as a delete, in a
 * `ConfirmDialogComponent` that is loaded on first use.
 *
 * It fails closed: anything other than a click on the confirm button (Cancel,
 * Esc, the backdrop, Back, a page change, a dialog that did not load) counts
 * as "no".
 */
@Injectable({ providedIn: 'root' })
export class ConfirmDialogService {
  private dialog = inject(MatDialog);
  private notificationService = inject(NotificationService);

  /** From the call until the answer, so a double tap opens one dialog. */
  private isAsking = false;

  /**
   * Shows the dialog and waits for the answer. Read what is about to change
   * before calling, not after: the caller's inputs can change meanwhile.
   * @param data The texts to show.
   * @param destroyRef The caller's. The dialog closes when the caller is
   *   destroyed: Material closes it on Back, but not when the router moves on.
   * @returns Whether the user confirmed. Also false when another confirmation
   *   is already being asked.
   */
  public async confirm(
    data: ConfirmDialogData,
    destroyRef: DestroyRef,
  ): Promise<boolean> {
    if (this.isAsking) return false;

    this.isAsking = true;
    try {
      return await this.ask(data, destroyRef);
    } catch (error) {
      console.error('Failed to show the confirmation dialog:', error);
      this.notificationService.error(NotificationStrings.TRY_AGAIN);
      return false;
    } finally {
      this.isAsking = false;
    }
  }

  private async ask(
    data: ConfirmDialogData,
    destroyRef: DestroyRef,
  ): Promise<boolean> {
    const { ConfirmDialogComponent: Dialog } = await import(
      '../../shared/components/confirm-dialog/confirm-dialog.component'
    );
    if (destroyRef.destroyed) return false;

    const dialogRef = this.dialog.open<
      ConfirmDialogComponent,
      ConfirmDialogData,
      boolean
    >(Dialog, {
      width: '90vw',
      maxWidth: '300px',
      role: 'alertdialog',
      ariaDescribedBy: Dialog.BODY_ID,
      data,
    });
    const stopWatching = destroyRef.onDestroy(() => dialogRef.close());

    // Before, not after, it has closed: the buttons still work while the
    // dialog fades out, and `afterClosed` reports the last click. This reports
    // the first, so a stray tap on confirm cannot override Cancel.
    const confirmed = await firstValueFrom(dialogRef.beforeClosed(), {
      defaultValue: false,
    });
    stopWatching();

    return confirmed === true;
  }
}
