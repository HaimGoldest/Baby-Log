import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
} from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { NavbarComponent } from './features/navbar/navbar.component';
import { LoadingSpinnerComponent } from './shared/components/loading-spinner/loading-spinner.component';
import { NotificationHostComponent } from './shared/components/notification-host/notification-host.component';
import { RouteTrackerService } from './core/services/route-tracker.service';
import { AppService } from './core/services/app.service';
import { PendingRouteService } from './core/services/pending-route.service';
import { SessionStore } from './core/stores/session/session.store';
import { AppRoute } from './enums/app-route.enum';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    RouterOutlet,
    NavbarComponent,
    LoadingSpinnerComponent,
    NotificationHostComponent,
  ],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent {
  private routeTrackerService = inject(RouteTrackerService);
  private appService = inject(AppService);
  private pendingRoute = inject(PendingRouteService);
  private router = inject(Router);

  // Injected for its side effect: creating the store starts the auth listener.
  private sessionStore = inject(SessionStore);

  /** Show loading spinner while user not logged in and route is not yet resolved or if AppService is in isLoading state.  */
  public readonly showLoadingSpinner = computed(
    () =>
      this.routeTrackerService.currentRoute() === '' ||
      this.appService.isLoading(),
  );

  constructor() {
    // Navigation on session transitions lives at the shell rather than in the
    // store: the store owns data, and `appGuard` owns the routing rules.
    // On 'ready' the shell resumes the page the guard turned away (a deep
    // link), or the home page when there is none. Either way the guard
    // redirects on from there when the user has no baby or no favorites, so
    // the destination is expressed in exactly one place.
    // Both navigations replace the current history entry: it is a waiting
    // page (loading on a cold start, login after a sign-in) or the page the
    // user just signed out of, so Back leaves the app instead of returning
    // to a page that only waits or bounces.
    effect(() => {
      const status = this.sessionStore.status();

      if (status === 'ready') {
        this.router.navigateByUrl(this.pendingRoute.consume(), {
          replaceUrl: true,
        });
      } else if (status === 'signed-out') {
        this.router.navigate(['/', AppRoute.Login], { replaceUrl: true });
      }
    });
  }
}
