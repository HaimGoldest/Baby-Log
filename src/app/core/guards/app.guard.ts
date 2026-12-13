import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { SessionStore } from '../stores/session/session.store';
import { PendingRouteService } from '../services/pending-route.service';
import { AppRoute, HOME_ROUTE } from '../../enums/app-route.enum';

export const appGuard: CanActivateFn = (route, state) => {
  const router = inject(Router);
  const sessionStore = inject(SessionStore);
  const pendingRoute = inject(PendingRouteService);

  const url = state.url.replace(/^\/+/, ''); // remove leading slash
  // The page is identified by its route's path rather than by the URL, so a
  // query string or fragment cannot slip past the rules below.
  const path = route.routeConfig?.path ?? '';
  const isLoggedIn = sessionStore.isLoggedIn();
  const isLoginPage = path === AppRoute.Login;
  const isAddBabyPage = path === AppRoute.AddBaby;
  const isBabyEventsPage = path === AppRoute.BabyEvents;
  const userHaveBabies = sessionStore.userHaveBabies();
  const userHaveFavorites = sessionStore.eventFavorites().length > 0;

  console.log('AppGuard: Trying navigate to', url);

  // Not logged in and not on the login page: remember the requested URL so
  // the shell can resume it once the session is ready. While the session is
  // still starting (a cold start) wait on Loading, which the shell leaves when
  // Firebase Auth settles. Once it is known to be signed out (e.g. Back from
  // Login) the status will not change again, so go straight to Login.
  if (!isLoggedIn && !isLoginPage) {
    pendingRoute.remember(state.url);
    const waitRoute =
      sessionStore.status() === 'signed-out' ? AppRoute.Login : AppRoute.Loading;
    console.log('AppGuard: Navigating to', waitRoute);
    return router.createUrlTree(['/', waitRoute]);
  }

  // Logged in but not have baby and not in add baby page, Redirect to add baby page
  if (isLoggedIn && !userHaveBabies && !isAddBabyPage) {
    console.log('AppGuard: Navigating to', AppRoute.AddBaby);
    return router.createUrlTree(['/', AppRoute.AddBaby]);
  }

  // Favorites are never seeded, so a user who has chosen none has an empty
  // events panel and no way to create an event. Preferences is the only
  // useful destination; redirecting from the guard keeps the empty page from
  // rendering at all.
  if (isLoggedIn && userHaveBabies && isBabyEventsPage && !userHaveFavorites) {
    console.log('AppGuard: Navigating to', AppRoute.BabyEventPreferences);
    return router.createUrlTree(['/', AppRoute.BabyEventPreferences]);
  }

  // Redirect to home if logged in and trying to access login page
  if (isLoggedIn && isLoginPage) {
    console.log('AppGuard: Navigating to', HOME_ROUTE);
    return router.createUrlTree(['/', HOME_ROUTE]);
  }

  // Redirect to home if logged in, habe a baby and trying to access add-baby page
  if (isLoggedIn && userHaveBabies && isAddBabyPage) {
    console.log('AppGuard: Navigating to', HOME_ROUTE);
    return router.createUrlTree(['/', HOME_ROUTE]);
  }

  // Allow access if logged in and not trying to access login page or if not logged in and accessing login page
  if ((isLoggedIn && !isLoginPage) || (!isLoggedIn && isLoginPage)) {
    console.log('AppGuard: Navigating to', url);
    return true;
  }

  // Default case, deny access
  console.log('AppGuard: Access denied to', url);
  return false;
};
