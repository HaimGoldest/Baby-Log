import { Injectable, inject } from '@angular/core';
import { Router, UrlTree } from '@angular/router';
import { AppRoute, HOME_ROUTE } from '../../enums/app-route.enum';
import { RouteTrackerService } from './route-tracker.service';

/**
 * Remembers the in-app URL that `appGuard` turned away because no user was
 * signed in yet, so the shell can resume it once the session is ready instead
 * of always landing on the home page.
 *
 * Held in memory only: sign-in is a popup, so the page is not reloaded between
 * the redirect and the session becoming ready.
 */
@Injectable({ providedIn: 'root' })
export class PendingRouteService {
  /** The pages that wait for the session; resuming one would loop. */
  private static readonly WAITING_ROUTES: readonly AppRoute[] = [
    AppRoute.Loading,
    AppRoute.Login,
  ];

  private router = inject(Router);
  private routeTracker = inject(RouteTrackerService);
  private pendingUrl: string | null = null;

  /**
   * Stores the URL to resume, replacing any earlier one: the latest request is
   * the user's current intent.
   * @param url The requested URL as the router serialized it, with its query
   *   string and fragment.
   */
  public remember(url: string): void {
    this.pendingUrl = url;
  }

  /**
   * Hands out the remembered URL once and forgets it.
   * @returns The remembered URL when it is a safe in-app destination,
   *   otherwise the home route.
   */
  public consume(): UrlTree {
    const url = this.pendingUrl;
    this.pendingUrl = null;

    return this.isResumable(url)
      ? this.router.parseUrl(url)
      : this.router.createUrlTree(['/', HOME_ROUTE]);
  }

  /**
   * True for a root-relative URL whose path is a single app route other than
   * the waiting pages. A protocol-relative URL (`//host`, `/\host`) or an
   * absolute one never qualifies.
   */
  private isResumable(url: string | null): url is string {
    if (!url || !/^\/(?![/\\])/.test(url)) {
      return false;
    }

    const route = this.routeTracker.appRouteOf(url);
    return (
      route !== null && !PendingRouteService.WAITING_ROUTES.includes(route)
    );
  }
}
