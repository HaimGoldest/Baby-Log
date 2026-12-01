import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import ConfirmDialogStrings from './confirm-dialog.strings';

export interface ConfirmDialogData {
  title: string;
  message: string;
  /** User-entered text quoted under the message, such as what is being deleted. */
  detail?: string;
  confirmLabel: string;
  /** Colours the confirm button as destructive. */
  danger?: boolean;
}

/**
 * Asks the user to confirm an action. Closes with `true` only when confirmed;
 * Cancel closes with `false`, and Esc or a backdrop click with `undefined`, so
 * callers should act on `result === true`.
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
  public readonly data = inject<ConfirmDialogData>(MAT_DIALOG_DATA);
  public readonly strings = ConfirmDialogStrings;
}
