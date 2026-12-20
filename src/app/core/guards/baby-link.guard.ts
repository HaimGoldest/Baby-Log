import { inject } from '@angular/core';
import { CanActivateFn, Router, UrlTree } from '@angular/router';
import { SessionStore } from '../stores/session/session.store';

/** The query parameter that names the baby a link is about. */
export const BABY_ID_QUERY_PARAM = 'babyId';

/**
 * Applies `?babyId=` on the baby's pages, as push notifications link to
 * them: it switches to that baby before the page shows, then redirects to the
 * same URL without the parameter. That works both for a window opened on the
 * link and for one the router takes there. The redirect replaces the history
 * entry exactly when the original navigation would have, so neither the id
 * nor an extra entry stays behind, and Back leaves the page as usual.
 *
 * It only ever switches to a baby that the signed-in user's profile already
 * lists, through `SessionStore.switchBaby`, which writes nothing. It never
 * goes through `BabiesStore.select`, which would add the user to the baby
 * (that is how a share code joins one). An unknown id is ignored, and the
 * current baby stays.
 *
 * Signed out, the URL is left whole: `appGuard` keeps it for after sign-in,
 * and this guard applies it when the shell resumes it.
 */
export const babyLinkGuard: CanActivateFn = async (
  route,
  state,
): Promise<boolean | UrlTree> => {
  const sessionStore = inject(SessionStore);
  const router = inject(Router);

  const babyUid = route.queryParamMap.get(BABY_ID_QUERY_PARAM);
  if (babyUid === null || !sessionStore.isLoggedIn()) return true;

  await sessionStore.switchBaby(babyUid);

  const url = router.parseUrl(state.url);
  const queryParams = { ...url.queryParams };
  delete queryParams[BABY_ID_QUERY_PARAM];
  return new UrlTree(url.root, queryParams, url.fragment);
};
