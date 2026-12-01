import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDatepickerModule } from '@angular/material/datepicker';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { BabyMilestone } from '../../../../models/baby.model';
import MilestoneFormStrings from './milestone-form.strings';

/**
 * Hard cap on a milestone description. Layout-driven: table rows grow with
 * their description, and at 80 characters a row on a 360px phone stays within
 * about four lines. Counted in UTF-16 code units, like the native `maxlength`.
 */
export const MILESTONE_DESCRIPTION_MAX_LENGTH = 80;

export interface MilestoneFormData {
  /** The milestone to edit, or null to add a new one. */
  milestone: BabyMilestone | null;
  /** The earliest date the picker allows. */
  birthDate: Date;
}

export type MilestoneFormResult = Pick<BabyMilestone, 'date' | 'description'>;

/** Add / edit dialog for a milestone; closes with a `MilestoneFormResult`. */
@Component({
  selector: 'app-milestone-form',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
    MatDatepickerModule,
  ],
  templateUrl: './milestone-form.component.html',
  styleUrl: './milestone-form.component.scss',
})
export class MilestoneFormComponent {
  private fb = inject(FormBuilder);

  public readonly dialogRef =
    inject<MatDialogRef<MilestoneFormComponent, MilestoneFormResult>>(
      MatDialogRef
    );
  public readonly data = inject<MilestoneFormData>(MAT_DIALOG_DATA);
  public readonly strings = MilestoneFormStrings;
  public readonly maxDescriptionLength = MILESTONE_DESCRIPTION_MAX_LENGTH;

  // The datepicker compares calendar dates only, so the time of day in either
  // bound does not matter.
  public readonly minDate = this.data.birthDate;
  public readonly maxDate = new Date();

  // No maxLength validator here: the template's [maxlength] binding both caps
  // the field natively and attaches Angular's validator. The pattern rejects a
  // description that is only whitespace.
  public readonly milestoneForm = this.fb.nonNullable.group({
    date: [this.data.milestone?.date ?? new Date(), Validators.required],
    description: [
      this.data.milestone?.description ?? '',
      [Validators.required, Validators.pattern(/\S/)],
    ],
  });

  constructor() {
    // A milestone saved before the birth date was moved past it opens with an
    // out-of-range date. Marking the field touched shows why Save is disabled,
    // instead of waiting for the user to visit the field.
    if (this.data.milestone) {
      this.milestoneForm.controls.date.markAsTouched();
    }
  }

  public onSubmit(): void {
    if (this.milestoneForm.invalid) return;

    const { date, description } = this.milestoneForm.getRawValue();
    this.dialogRef.close({
      date: new Date(date),
      description: description.trim(),
    });
  }
}
