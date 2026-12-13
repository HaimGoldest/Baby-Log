import { Injectable, Signal, signal, computed, inject } from '@angular/core';
import { Router, NavigationEnd, PRIMARY_OUTLET } from '@angular/router';
import { filter } from 'rxjs';
import { AppRoute } from '../../enums/app-route.enum';

@Injectable({ providedIn: 'root' })
export class RouteTrackerService {
  private readonly _currentRoute = signal<AppRoute | ''>('');
  public readonly currentRoute = this._currentRoute.asReadonly();
  private router = inject(Router);

  constructor() {
    this.router.events
      .pipe(filter((event) => event instanceof NavigationEnd))
      .subscribe((event: NavigationEnd) => {
        this._currentRoute.set(this.appRouteOf(event.urlAfterRedirects) ?? '');
      });
  }

  /**
   * Returns a signal<boolean> if the current route equals the given AppRoute
   */
  public isCurrentRoute(route: AppRoute): Signal<boolean> {
    return computed(() => this.currentRoute() === route);
  }

  /**
   * Resolves the app route a URL points at. The query string and fragment are
   * ignored, so `/milestones?tab=1` still resolves to `AppRoute.Milestones`.
   * @param url A serialized in-app URL. A malformed one parses as `/`.
   * @returns The route, or null when the path is not a single-segment app route.
   */
  public appRouteOf(url: string): AppRoute | null {
    const segments =
      this.router.parseUrl(url).root.children[PRIMARY_OUTLET]?.segments ?? [];
    const path = segments.length === 1 ? segments[0].path : '';
    return this.isAppRoute(path) ? path : null;
  }

  /**
   * Type guard: check if value is in AppRoute enum
   */
  private isAppRoute(value: string): value is AppRoute {
    return Object.values(AppRoute).includes(value as AppRoute);
  }
}
