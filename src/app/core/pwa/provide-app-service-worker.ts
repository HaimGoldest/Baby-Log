import {
  EnvironmentProviders,
  inject,
  isDevMode,
  makeEnvironmentProviders,
  provideAppInitializer,
} from '@angular/core';
import { provideServiceWorker } from '@angular/service-worker';
import { AppUpdateService } from './app-update.service';

/**
 * The script registered as the app's one service worker.
 *
 * A scope holds a single worker: registering a second script at the same scope
 * replaces the first. So push notifications (FCM) are to share this worker
 * rather than add `firebase-messaging-sw.js` beside it: point this constant at
 * a combined script that runs `importScripts('ngsw-worker.js')` plus the
 * Firebase Messaging handlers, list that script in the build assets, and pass
 * this registration to `getToken(messaging, { serviceWorkerRegistration })`.
 */
export const APP_SERVICE_WORKER_SCRIPT = 'ngsw-worker.js';

/** The whole app: every page loads, and keeps working offline, through the worker. */
export const APP_SERVICE_WORKER_SCOPE = '/';

/**
 * Registers the service worker and starts the update prompt. Production
 * builds only: under `ng serve` the worker would serve stale bundles. The
 * registration waits for the app to settle, so it never competes with the
 * first load, but no longer than 30 seconds.
 */
export function provideAppServiceWorker(): EnvironmentProviders {
  return makeEnvironmentProviders([
    provideServiceWorker(APP_SERVICE_WORKER_SCRIPT, {
      enabled: !isDevMode(),
      scope: APP_SERVICE_WORKER_SCOPE,
      registrationStrategy: 'registerWhenStable:30000',
    }),
    provideAppInitializer(() => {
      inject(AppUpdateService);
    }),
  ]);
}
