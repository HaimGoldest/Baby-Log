import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {
  CdkVirtualScrollViewport,
  ScrollingModule,
} from '@angular/cdk/scrolling';
import { BabyEventsPanelComponent } from '../components/baby-events-panel/baby-events-panel.component';
import { BabyEvent, BabyEventCategory } from '../../../models/baby.model';
import { BabyEventsService } from '../services/baby-events.service';
import {
  BABY_EVENT_CARD_ITEM_SIZE,
  BabyEventCardComponent,
} from '../components/baby-event-card/baby-event-card.component';
import BabyEventsStrings from './baby-events.strings';
import { AlertMessageComponent } from '../../../shared/components/alert-message/alert-message.component';

@Component({
  selector: 'app-baby-events',
  templateUrl: './baby-events.page.html',
  styleUrl: './baby-events.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [
    ScrollingModule,
    BabyEventsPanelComponent,
    BabyEventCardComponent,
    AlertMessageComponent,
  ],
})
export class BabyEventsComponent {
  private readonly babyEventsService = inject(BabyEventsService);
  private readonly currentFilteredCategory = signal<BabyEventCategory | null>(
    null,
  );

  private readonly viewport = viewChild(CdkVirtualScrollViewport);

  private readonly allEvents = this.babyEventsService.events;
  private readonly filteredEvents = computed(() =>
    this.allEvents().filter(
      (event) => event.category.id === this.currentFilteredCategory().id,
    ),
  );

  public readonly strings = BabyEventsStrings;
  public readonly eventCardItemSize = BABY_EVENT_CARD_ITEM_SIZE;
  public readonly filterMode = computed(
    () => this.currentFilteredCategory() !== null,
  );

  public readonly activeCategoryId = computed(
    () => this.currentFilteredCategory()?.id ?? null,
  );

  public readonly displayedEvents = computed(() =>
    this.filterMode() ? this.filteredEvents() : this.allEvents(),
  );

  constructor() {
    // The viewport re-measures itself only on window resize, but the category
    // panel above it changes its height too, when it expands or collapses. A
    // stale size renders too few cards and leaves a blank band at the bottom.
    effect((onCleanup) => {
      const viewport = this.viewport();
      if (!viewport) return;

      const observer = new ResizeObserver(() => viewport.checkViewportSize());
      observer.observe(viewport.elementRef.nativeElement);
      onCleanup(() => observer.disconnect());
    });
  }

  public trackByUid(_index: number, event: BabyEvent): string {
    return event.uid;
  }

  public onFilter(category: BabyEventCategory): void {
    // By id, not by reference: a card emits the category stored on its event,
    // while the panel emits the catalogue's own object for the same category.
    if (category.id === this.activeCategoryId()) {
      this.onUnfilter();
      return;
    }

    this.currentFilteredCategory.set(category);
  }

  public onUnfilter(): void {
    this.currentFilteredCategory.set(null);
  }
}
