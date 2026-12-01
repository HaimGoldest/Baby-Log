import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { MatDialog } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { BabyMilestone } from '../../../../../models/baby.model';
import { NotificationService } from '../../../../../core/services/notification.service';
import { OfflineError } from '../../../../../core/firebase/fire-store-helper.service';
import NotificationStrings from '../../../../../shared/strings/notification.strings';
import { BusyOverlayComponent } from '../../../../../shared/components/busy-overlay/busy-overlay.component';
import { SyncPendingIconComponent } from '../../../../../shared/components/sync-pending-icon/sync-pending-icon.component';
import type { ConfirmDialogData } from '../../../../../shared/components/confirm-dialog/confirm-dialog.component';
import type {
  MilestoneFormData,
  MilestoneFormResult,
} from '../../milestone-form/milestone-form.component';
import { MilestonesService } from '../../../services/milestones.service';
import { formatMilestoneAge } from '../../../milestone-age';
import MilestonesListItemStrings from './milestones-list-item.strings';

/** One row of the milestones table rendered by MilestonesListComponent. */
@Component({
  selector: 'app-milestones-list-item',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  host: {
    role: 'row',
    '[attr.aria-busy]': "pendingKind() === 'saving'",
  },
  imports: [
    DatePipe,
    MatIconModule,
    MatMenuModule,
    MatButtonModule,
    BusyOverlayComponent,
    SyncPendingIconComponent,
  ],
  templateUrl: './milestones-list-item.component.html',
  styleUrl: './milestones-list-item.component.scss',
})
export class MilestonesListItemComponent {
  public readonly milestone = input.required<BabyMilestone>();
  /** Null only while no baby is loaded. */
  public readonly birthDate = input<Date | null>(null);

  private milestonesService = inject(MilestonesService);
  private dialog = inject(MatDialog);
  private notificationService = inject(NotificationService);
  private destroyRef = inject(DestroyRef);

  public readonly strings = MilestonesListItemStrings;

  /**
   * Read from the service by uid rather than kept here, so the state is not
   * lost when the list re-creates this component mid-write.
   */
  public readonly pendingKind = computed(() =>
    this.milestonesService.pendingKind(this.milestone().uid),
  );

  /** Null when the birth date is unknown or later than the milestone. */
  public readonly age = computed(() => {
    const birthDate = this.birthDate();
    return birthDate
      ? formatMilestoneAge(birthDate, this.milestone().date)
      : null;
  });

  public async openEditMilestoneForm(): Promise<void> {
    if (this.pendingKind()) return;

    // Captured before anything async, so the edit lands on the milestone the
    // dialog was opened for even if this component is rebound meanwhile.
    const milestone = this.milestone();
    const birthDate = this.birthDate();
    if (!birthDate) return;

    const { MilestoneFormComponent } = await import(
      '../../milestone-form/milestone-form.component'
    );

    const dialogRef = this.dialog.open<
      InstanceType<typeof MilestoneFormComponent>,
      MilestoneFormData,
      MilestoneFormResult
    >(MilestoneFormComponent, {
      width: '90vw',
      maxWidth: '300px',
      data: { milestone, birthDate },
    });

    dialogRef
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result) => {
        if (result) {
          this.updateMilestone(milestone, result);
        }
      });
  }

  public async onDelete(): Promise<void> {
    if (this.pendingKind()) return;

    // Captured before anything async, like the edit above.
    const milestone = this.milestone();

    const { ConfirmDialogComponent } = await import(
      '../../../../../shared/components/confirm-dialog/confirm-dialog.component'
    );

    const dialogRef = this.dialog.open<
      InstanceType<typeof ConfirmDialogComponent>,
      ConfirmDialogData,
      boolean
    >(ConfirmDialogComponent, {
      width: '90vw',
      maxWidth: '300px',
      data: {
        title: this.strings.DELETE_TITLE,
        message: this.strings.DELETE_MESSAGE,
        detail: milestone.description,
        confirmLabel: this.strings.DELETE,
        danger: true,
      },
    });

    dialogRef
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((confirmed) => {
        if (confirmed === true) {
          this.deleteMilestone(milestone);
        }
      });
  }

  private async updateMilestone(
    milestone: BabyMilestone,
    result: MilestoneFormResult,
  ): Promise<void> {
    try {
      await this.milestonesService.updateMilestone({ ...milestone, ...result });
    } catch (error) {
      this.notificationService.error(
        error instanceof OfflineError
          ? NotificationStrings.CONNECTION_REQUIRED
          : NotificationStrings.UPDATE_MILESTONE_FAILED,
      );
    }
  }

  private async deleteMilestone(milestone: BabyMilestone): Promise<void> {
    try {
      await this.milestonesService.deleteMilestone(milestone);
    } catch (error) {
      this.notificationService.error(
        error instanceof OfflineError
          ? NotificationStrings.CONNECTION_REQUIRED
          : NotificationStrings.DELETE_MILESTONE_FAILED,
      );
    }
  }
}
