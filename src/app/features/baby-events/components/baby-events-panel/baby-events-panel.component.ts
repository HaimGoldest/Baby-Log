import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { BabyEventsPanelItemComponent } from './baby-events-panel-item/baby-events-panel-item.component';
import { BabyEventCategory } from '../../../../models/baby.model';
import { SessionStore } from '../../../../core/stores/session/session.store';
import BABY_EVENT_CATEGORIES_DATA from '../../../../core/default-data/baby-event-categories-data';
import { BabyEventCategoryView } from '../../pages/baby-events.vm';
import BabyEventsPanelStrings from './baby-events-panel.strings';

/**
 * The quick-add tiles above the events feed.
 *
 * At most two rows are shown, so a long favorites list does not crowd the feed
 * off a phone screen; the rest sit behind a toggle that collapses again once a
 * category is used. How many tiles a row holds is decided by the stylesheet
 * alone and read back from the rendered grid.
 */
@Component({
  selector: 'app-baby-events-panel',
  templateUrl: './baby-events-panel.component.html',
  styleUrl: './baby-events-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [BabyEventsPanelItemComponent, MatButtonModule, MatIconModule],
})
export class BabyEventsPanelComponent {
  private static readonly COLLAPSED_ROWS = 2;

  /**
   * Long enough for the second tap of an accidental double tap to land on the
   * same tile, where the tile's own guard swallows it, rather than on whatever
   * the collapse moves under the finger; also lets a closing menu finish.
   */
  private static readonly AUTO_COLLAPSE_DELAY_MS = 400;

  private readonly sessionStore = inject(SessionStore);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  private readonly grid = viewChild.required<ElementRef<HTMLElement>>('grid');
  private readonly toggleButton = viewChild<unknown, ElementRef<HTMLElement>>(
    'toggle',
    { read: ElementRef },
  );

  /** Columns the grid is laid out with; 0 until measured, which shows all. */
  private readonly columns = signal(0);

  private readonly collapsedCapacity = computed(() => {
    const columns = this.columns();
    return columns > 0
      ? columns * BabyEventsPanelComponent.COLLAPSED_ROWS
      : Infinity;
  });

  private collapseTimer: ReturnType<typeof setTimeout> | null = null;

  public readonly strings = BabyEventsPanelStrings;

  /**
   * Sparse join driven by the favorites list: a category is listed only if the
   * user has a favorite for it, and the order is the user's own saved order
   * rather than the order of the static catalogue.
   *
   * Built here rather than in SessionStore so the category catalogue stays a
   * feature concern and core does not import from a feature.
   */
  public readonly activeBabyEventCategories = computed<BabyEventCategoryView[]>(() =>
    this.sessionStore
      .eventFavorites()
      .map((favorite) => ({
        category: BABY_EVENT_CATEGORIES_DATA.find(
          (c) => c.id === favorite.categoryId,
        ),
        favorite,
      }))
      .filter((item) => !!item.category),
  );

  /** Id of the category the list is currently filtered by, if any. */
  public readonly activeCategoryId = input<string | null>(null);

  public filter = output<BabyEventCategory>();

  /** Categories beyond the first two rows. */
  public readonly hiddenCount = computed(() =>
    Math.max(
      0,
      this.activeBabyEventCategories().length - this.collapsedCapacity(),
    ),
  );

  public readonly hasOverflow = computed(() => this.hiddenCount() > 0);

  /**
   * Back to collapsed whenever the overflow comes or goes, such as on rotation
   * or after the favorites change.
   */
  public readonly expanded = linkedSignal({
    source: this.hasOverflow,
    computation: (): boolean => false,
  });

  public readonly visibleCategories = computed<BabyEventCategoryView[]>(() => {
    const categories = this.activeBabyEventCategories();
    return this.hasOverflow() && !this.expanded()
      ? categories.slice(0, this.collapsedCapacity())
      : categories;
  });

  public readonly toggleLabel = computed(() =>
    this.expanded()
      ? this.strings.SHOW_LESS
      : `${this.strings.SHOW_MORE} (${this.hiddenCount()})`,
  );

  public readonly toggleIcon = computed(() =>
    this.expanded() ? 'expand_less' : 'expand_more',
  );

  constructor() {
    afterNextRender(() => this.observeColumns());
    this.destroyRef.onDestroy(() => this.cancelScheduledCollapse());
  }

  public onFilter(category: BabyEventCategory): void {
    this.filter.emit(category);
    this.scheduleCollapse();
  }

  public onLogged(): void {
    this.scheduleCollapse();
  }

  public toggleExpanded(): void {
    this.cancelScheduledCollapse();
    this.expanded.update((expanded) => !expanded);
  }

  /**
   * Measures once before the first paint, so a long list never flashes all its
   * rows, then again whenever the grid's width changes.
   */
  private observeColumns(): void {
    const grid = this.grid().nativeElement;
    const measure = (): void => this.columns.set(this.countColumns(grid));

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    this.destroyRef.onDestroy(() => observer.disconnect());
  }

  /**
   * The resolved track list names every column the browser laid out, one by
   * one, including those `auto-fit` collapsed to 0px, so its length is the
   * number of tiles a row holds.
   */
  private countColumns(grid: HTMLElement): number {
    const tracks = getComputedStyle(grid).gridTemplateColumns.trim();
    return tracks === '' || tracks === 'none' ? 0 : tracks.split(/\s+/).length;
  }

  private scheduleCollapse(): void {
    if (!this.expanded()) return;

    this.cancelScheduledCollapse();
    this.collapseTimer = setTimeout(() => {
      this.collapseTimer = null;
      this.collapse();
    }, BabyEventsPanelComponent.AUTO_COLLAPSE_DELAY_MS);
  }

  private cancelScheduledCollapse(): void {
    if (this.collapseTimer !== null) {
      clearTimeout(this.collapseTimer);
      this.collapseTimer = null;
    }
  }

  /**
   * A keyboard user who used a tile in the hidden rows would otherwise be left
   * focused on nothing once that tile is removed, so focus moves to the toggle.
   */
  private collapse(): void {
    const host = this.host.nativeElement;
    const focused = this.document.activeElement;
    const keyboardFocusInside =
      focused instanceof HTMLElement &&
      host.contains(focused) &&
      focused.matches(':focus-visible');

    this.expanded.set(false);
    if (!keyboardFocusInside) return;

    afterNextRender(
      () => {
        if (!host.contains(this.document.activeElement)) {
          this.toggleButton()?.nativeElement.focus();
        }
      },
      { injector: this.injector },
    );
  }
}
