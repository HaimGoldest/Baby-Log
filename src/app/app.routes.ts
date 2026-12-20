import { Route, Routes } from '@angular/router';
import { LoginPage } from './features/login/login.page';
import { AppRoute } from './enums/app-route.enum';
import { BabyEventsComponent } from './features/baby-events/pages/baby-events.page';
import { appGuard } from './core/guards/app.guard';
import { babyLinkGuard } from './core/guards/baby-link.guard';
import { loadingGuard } from './core/guards/loading.guard';
import { LoadingSpinnerComponent } from './shared/components/loading-spinner/loading-spinner.component';

/**
 * The baby's pages, which push notifications link to with `?babyId=`. The
 * guards also run when only the query string changes, so a link to the page
 * already open still switches the baby.
 */
const babyPageGuards: Pick<Route, 'canActivate' | 'runGuardsAndResolvers'> = {
  canActivate: [appGuard, babyLinkGuard],
  runGuardsAndResolvers: 'paramsOrQueryParamsChange',
};

export const appRoutes: Routes = [
  { path: '', redirectTo: AppRoute.Loading, pathMatch: 'full' },

  // Eager loading paths
  {
    path: AppRoute.Loading,
    component: LoadingSpinnerComponent,
    canActivate: [loadingGuard],
  },
  { path: AppRoute.Login, component: LoginPage, canActivate: [appGuard] },
  {
    path: AppRoute.BabyEvents,
    component: BabyEventsComponent,
    ...babyPageGuards,
  },

  // Lazy loading paths
  {
    path: AppRoute.BabyEventPreferences,
    loadComponent: () =>
      import('./features/baby-events/pages/baby-event-preferences.page').then(
        (m) => m.BabyEventsPreferencesPage
      ),
    canActivate: [appGuard],
  },

  {
    path: AppRoute.GrowthTracking,
    loadComponent: () =>
      import('./features/growth-tracking/pages/growth-tracking.page').then(
        (m) => m.GrowthTrackingPage
      ),
    ...babyPageGuards,
  },

  {
    path: AppRoute.Milestones,
    loadComponent: () =>
      import('./features/milestones/pages/milestones.page').then(
        (m) => m.MilestonesPage
      ),
    ...babyPageGuards,
  },

  {
    path: AppRoute.AddBaby,
    loadComponent: () =>
      import('./features/add-baby/add-baby.page').then((m) => m.AddBabyPage),
    canActivate: [appGuard],
  },

  {
    path: AppRoute.BabyInfo,
    loadComponent: () =>
      import('./features/baby-info/baby-info.page').then((m) => m.BabyInfoPage),
    canActivate: [appGuard],
  },
];
