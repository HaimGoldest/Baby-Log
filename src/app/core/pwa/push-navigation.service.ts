import { DestroyRef, Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { fromEvent } from 'rxjs';
import { AppRoute } from '../../enums/app-route.enum';
import { RouteTrackerService } from '../services/route-tracker.service';

/**
 * What the service worker posts when a notification is tapped while a window
 * is open (`src/babylog-sw.js`, `NAVIGATE_MESSAGE`).
 */
interface PushNavigateMessage {
  type: 'PUSH_NAVIGATE';
  route: string;
}

/**
 * Takes an open window to the page a tapped push notification is about. The
 * service worker focuses the window and posts the route to it; the router
 * navigates there in place, so the app is not reloaded. With no window open,
 * the worker opens one on the route itself, which then loads as a deep link.
 *
 * Either way the route carries `?babyId=`, which `babyLinkGuard` applies.
 */
@Injectable({ providedIn: 'root' })
export class PushNavigationService {
  /** The pages a notification links to; anything else is ignored. */
  private static readonly ROUTES: readonly AppRoute[] = [
    AppRoute.BabyEvents,
    AppRoute.GrowthTracking,
    AppRoute.Milestones,
  ];

  private readonly router = inject(Router);
  private readonly routeTracker = inject(RouteTrackerService);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    if (!('serviceWorker' in navigator)) return;

    fromEvent<MessageEvent>(navigator.serviceWorker, 'message')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => this.onMessage(event.data));
  }

  private onMessage(data: unknown): void {
    if (!this.isPushNavigate(data)) return;

    const url = this.destination(data.route);
    if (url) {
      this.router.navigateByUrl(url);
    } else {
      console.warn('Ignored a notification route outside the app:', data.route);
    }
  }

  /**
   * The route when it is a root-relative URL of a notification page. A
   * protocol-relative (`//host`, `/\host`) or absolute URL never qualifies.
   */
  private destination(route: string): string | null {
    if (!/^\/(?![/\\])/.test(route)) return null;

    const appRoute = this.routeTracker.appRouteOf(route);
    return appRoute && PushNavigationService.ROUTES.includes(appRoute)
      ? route
      : null;
  }

  private isPushNavigate(data: unknown): data is PushNavigateMessage {
    const message = data as Partial<PushNavigateMessage> | null;
    return (
      message?.type === 'PUSH_NAVIGATE' && typeof message.route === 'string'
    );
  }
}
