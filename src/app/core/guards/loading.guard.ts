import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { SessionStore } from '../stores/session/session.store';
import { PendingRouteService } from '../services/pending-route.service';
import { AppRoute } from '../../enums/app-route.enum';

/**
 * Keeps the loading page from becoming a dead end. The shell leaves it only
 * when the session status changes, so a user who returns to it once the
 * status has settled (e.g. with Back) would wait forever. A signed-out user is
 * sent on to the login page, and a signed-in one to the page they asked for,
 * or the home page when there is none.
 */
export const loadingGuard: CanActivateFn = () => {
  const status = inject(SessionStore).status();

  if (status === 'signed-out') {
    return inject(Router).createUrlTree(['/', AppRoute.Login]);
  }

  if (status === 'ready') {
    return inject(PendingRouteService).consume();
  }

  return true;
};
