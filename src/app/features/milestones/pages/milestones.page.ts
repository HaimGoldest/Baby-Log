import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { NotificationService } from '../../../core/services/notification.service';
import NotificationStrings from '../../../shared/strings/notification.strings';
import type {
  MilestoneFormData,
  MilestoneFormResult,
} from '../components/milestone-form/milestone-form.component';
import { MilestonesListComponent } from '../components/milestones-list/milestones-list.component';
import { MilestonesService } from '../services/milestones.service';
import MilestonesStrings from './milestones.strings';

@Component({
  selector: 'app-milestones',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [MatButtonModule, MatIconModule, MilestonesListComponent],
  templateUrl: './milestones.page.html',
  styleUrl: './milestones.page.scss',
})
export class MilestonesPage {
  private milestonesService = inject(MilestonesService);
  private dialog = inject(MatDialog);
  private notificationService = inject(NotificationService);
  private destroyRef = inject(DestroyRef);

  public readonly strings = MilestonesStrings;
  /** The form needs it as the earliest allowed date; null until the baby loads. */
  public readonly birthDate = this.milestonesService.birthDate;

  public async openAddMilestoneForm(): Promise<void> {
    const birthDate = this.birthDate();
    if (!birthDate) return;

    const { MilestoneFormComponent } = await import(
      '../components/milestone-form/milestone-form.component'
    );

    const dialogRef = this.dialog.open<
      InstanceType<typeof MilestoneFormComponent>,
      MilestoneFormData,
      MilestoneFormResult
    >(MilestoneFormComponent, {
      width: '90vw',
      maxWidth: '300px',
      data: { milestone: null, birthDate },
    });

    dialogRef
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result) => {
        if (result) {
          this.addMilestone(result);
        }
      });
  }

  private async addMilestone(result: MilestoneFormResult): Promise<void> {
    try {
      // The service replaces the placeholder uid with a generated one.
      await this.milestonesService.addMilestone({ uid: 'new', ...result });
    } catch {
      this.notificationService.error(NotificationStrings.ADD_MILESTONE_FAILED);
    }
  }
}
