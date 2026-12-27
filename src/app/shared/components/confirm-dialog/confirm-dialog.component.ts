import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import ConfirmDialogStrings from './confirm-dialog.strings';

export interface ConfirmDialogData {
  title: string;
  message: string;
  /**
   * What the action applies to, such as the item being deleted, quoted under
   * the message. May be user-entered text.
   */
  detail?: string;
  confirmLabel: string;
  /** Colours the confirm button as destructive. */
  danger?: boolean;
}

/**
 * Asks the user to confirm an action. Open it through `ConfirmDialogService`,
 * which loads it on first use and reads its result safely.
 *
 * Closes with `true` only when confirmed; Cancel closes with `false`, and Esc
 * or a backdrop click with `undefined`.
 *
 * Cancel comes first, so the dialog's default first-tabbable focus lands on
 * the safe choice.
 */
@Component({
  selector: 'app-confirm-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatButtonModule],
  templateUrl: './confirm-dialog.component.html',
  styleUrl: './confirm-dialog.component.scss',
})
export class ConfirmDialogComponent {
  /**
   * The id of the message and detail, for the dialog's `ariaDescribedBy`:
   * focus starts on Cancel, so a screen reader would otherwise not read them.
   */
  public static readonly BODY_ID = 'app-confirm-dialog-body';

  public readonly bodyId = ConfirmDialogComponent.BODY_ID;
  public readonly data = inject<ConfirmDialogData>(MAT_DIALOG_DATA);
  public readonly strings = ConfirmDialogStrings;
}
