import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { BabyEventCategory, BabyEvent } from '../../../../../models/baby.model';
import { BabyEventsService } from '../../../services/baby-events.service';
import { SessionStore } from '../../../../../core/stores/session/session.store';
import { NotificationService } from '../../../../../core/services/notification.service';
import NotificationStrings from '../../../../../shared/strings/notification.strings';
import { LongPressDirective } from '../../../../../shared/directives/long-press.directive';
import { hapticTap } from '../../../../../shared/utils/haptics';
import { CategoryIconComponent } from '../../../../../shared/components/category-icon/category-icon.component';
import { BabyEventCategoryView } from '../../../pages/baby-events.vm';
import BabyEventsPanelItemStrings from './baby-events-panel-item.strings';

@Component({
  selector: 'app-baby-events-panel-item',
  templateUrl: './baby-events-panel-item.component.html',
  styleUrl: './baby-events-panel-item.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [
    CategoryIconComponent,
    LongPressDirective,
    MatDividerModule,
    MatIconModule,
    MatMenuModule,
  ],
})
export class BabyEventsPanelItemComponent implements OnDestroy {
  private babyEventsService = inject(BabyEventsService);
  private sessionStore = inject(SessionStore);
  private notificationService = inject(NotificationService);

  /**
   * Guards a rapid double tap from writing the same event twice. Time-based
   * rather than held until the write resolves: offline, the write only
   * resolves on reconnect, which silently swallowed every later tap.
   */
  private static readonly DOUBLE_TAP_WINDOW_MS = 800;
  private lastAddAt = 0;

  private readonly menuTrigger = viewChild.required(MatMenuTrigger);

  /**
   * Bound on `document` in the capture phase only while the menu is open. The
   * open menu lays a full-screen CDK backdrop over the page, and a right-click
   * lands on that backdrop rather than on this component, so suppressing the
   * browser menu on the host alone leaves it appearing over our own.
   */
  private readonly suppressContextMenu = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
  };

  public readonly babyEventCategory = input.required<BabyEventCategoryView>();
  public readonly activeCategoryId = input<string | null>(null);
  public filter = output<BabyEventCategory>();

  /**
   * Emitted once per event this tile creates, as soon as the write is issued
   * rather than when it resolves: offline, it only resolves on reconnect.
   */
  public readonly logged = output<void>();

  public readonly strings = BabyEventsPanelItemStrings;

  public readonly comments = computed(
    () => this.babyEventCategory().favorite.commonComments ?? [],
  );

  public readonly isFiltered = computed(
    () => this.activeCategoryId() === this.babyEventCategory().category.id,
  );

  // Resolved here rather than branched in the template: a control-flow block
  // around the icon would stop MatMenuItem projecting it into its icon slot.
  public readonly filterIcon = computed(() =>
    this.isFiltered() ? 'filter_none' : 'filter',
  );

  public readonly filterLabel = computed(() =>
    this.isFiltered() ? this.strings.UNFILTER : this.strings.FILTER,
  );

  /** A plain tap saves with no comment; the menu passes the chosen one. */
  public async addBabyEvent(comment: string): Promise<void> {
    const now = Date.now();
    if (
      now - this.lastAddAt <
      BabyEventsPanelItemComponent.DOUBLE_TAP_WINDOW_MS
    ) {
      return;
    }
    this.lastAddAt = now;
    hapticTap();

    const newEvent: BabyEvent = {
      uid: 'new',
      category: this.babyEventCategory().category,
      comment,
      time: new Date(),
      createdBy: this.sessionStore.user().name,
      lastEditedBy: null,
    };

    this.logged.emit();

    try {
      await this.babyEventsService.addEvent(newEvent);
    } catch {
      this.notificationService.error(NotificationStrings.ADD_EVENT_FAILED);
    }
  }

  public openMenu(): void {
    const trigger = this.menuTrigger();
    if (!trigger.menuOpen) trigger.openMenu();
  }

  public onMenuOpened(): void {
    document.addEventListener('contextmenu', this.suppressContextMenu, true);
  }

  public onMenuClosed(): void {
    document.removeEventListener('contextmenu', this.suppressContextMenu, true);
  }

  public ngOnDestroy(): void {
    this.onMenuClosed();
  }

  public filterEvent(): void {
    this.filter.emit(this.babyEventCategory().category);
  }
}
