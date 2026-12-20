import {
  EnvironmentProviders,
  inject,
  isDevMode,
  makeEnvironmentProviders,
  provideAppInitializer,
} from '@angular/core';
import { provideServiceWorker } from '@angular/service-worker';
import { AppUpdateService } from './app-update.service';
import { PushNavigationService } from './push-navigation.service';

/**
 * The script registered as the app's one service worker: `src/babylog-sw.js`,
 * which runs Angular's `ngsw-worker.js` and adds the push notification
 * handlers.
 *
 * A scope holds a single worker, and registering a second script at the same
 * scope replaces the first. So push shares this worker rather than adding
 * `firebase-messaging-sw.js` beside it, and `PushNotificationsService` hands
 * this same registration to Firebase Messaging.
 */
export const APP_SERVICE_WORKER_SCRIPT = 'babylog-sw.js';

/** The whole app: every page loads, and keeps working offline, through the worker. */
export const APP_SERVICE_WORKER_SCOPE = '/';

/**
 * Registers the service worker, starts the update prompt, and lets a tapped
 * push notification navigate an open window. Production builds only: under
 * `ng serve` the worker would serve stale bundles. The registration waits for
 * the app to settle, so it never competes with the first load, but no longer
 * than 30 seconds. Turning push on registers it at once instead
 * (`PushNotificationsService`).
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
      inject(PushNavigationService);
    }),
  ]);
}
