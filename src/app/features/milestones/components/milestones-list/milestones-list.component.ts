import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatCardModule } from '@angular/material/card';
import { AlertMessageComponent } from '../../../../shared/components/alert-message/alert-message.component';
import { MilestonesService } from '../../services/milestones.service';
import { MilestonesListItemComponent } from './milestones-list-item/milestones-list-item.component';
import MilestonesListStrings from './milestones-list.strings';

/**
 * The milestones as one table: a single header row names the columns, and
 * each `MilestonesListItemComponent` is a row beneath it. Both lay their cells
 * out on the `--milestone-*` grid defined here, so they stay aligned.
 */
@Component({
  selector: 'app-milestones-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [AlertMessageComponent, MilestonesListItemComponent, MatCardModule],
  templateUrl: './milestones-list.component.html',
  styleUrl: './milestones-list.component.scss',
})
export class MilestonesListComponent {
  private readonly milestonesService = inject(MilestonesService);

  public readonly milestones = this.milestonesService.milestones;
  public readonly birthDate = this.milestonesService.birthDate;
  public readonly strings = MilestonesListStrings;
}
