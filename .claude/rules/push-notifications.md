---
paths:
  - "src/babylog-sw.js"
  - "src/app/core/pwa/push-*.ts"
  - "src/app/core/services/push-*.ts"
  - "src/app/core/guards/baby-link.guard.ts"
  - "src/app/core/stores/session/session.store.ts"
  - "src/app/models/push-registration.model.ts"
  - "src/app/features/baby-events/components/push-notifications-panel/**"
---

# Web push notifications: the client

This file covers the browser half of push notifications. The server half is in `functions/CLAUDE.md`: the `onBabyUpdated` trigger, who gets notified, the payload contract the service worker reads, and the deployment order.

## Pieces

| File | Role |
|---|---|
| `src/babylog-sw.js` | The app's only service worker: `importScripts('./ngsw-worker.js')` plus the `push` and `notificationclick` handlers. |
| `core/pwa/push-notifications.service.ts` | `PushNotificationsService`: the state (`status`, `isEnabled`, `isBusy`) and every lifecycle step below. |
| `core/services/push-messaging.service.ts` | Gateway over `@angular/fire/messaging`: `isSupported`, `register`, `unregister`, `onRegistered`, `onUnregistered`. The SDK is loaded on first use. |
| `core/services/push-registrations.service.ts` | Gateway over `users/{uid}/pushRegistrations`. |
| `core/pwa/push-navigation.service.ts` | Turns the worker's `PUSH_NAVIGATE` message into a router navigation. |
| `core/guards/baby-link.guard.ts` | Applies a link's `?babyId=` through `SessionStore.switchBaby`. It never uses `BabiesStore.select()`, which would add the user to that baby. The full rule is in "Routing and pages" in `angular.md`. |
| `features/baby-events/components/push-notifications-panel/` | The preferences page's panel, "התראות". |

## Registration lifecycle

Push is set per browser and per user. FCM knows a browser by its Firebase Installation ID (FID), and the Cloud Function finds the FID through the registration document. `PushNotificationsService` keeps the two in step, and remembers the result in localStorage under `baby-log.push-device` (`{ userUid, registrationId }`).

- **Turning on** (the panel's toggle):
  1. `Notification.requestPermission()`, first and inside the tap;
  2. the SDK's `isSupported()`;
  3. the app's worker, registered at once if Angular's `registerWhenStable` hasn't done it yet;
  4. `register(messaging, { vapidKey, serviceWorkerRegistration })`, which delivers the FID through `onRegistered`;
  5. the document `{ fid, userAgent, origin, updatedAt: serverTimestamp() }`, whose id is the hex SHA-256 of the FID. The device is stored in localStorage before the write is issued, and the toggle then waits up to 10 s for it.

  A failure shows a `NotificationService` toast and leaves the toggle off. A rejected write also clears the stored device again.
- **Every session start.** `SessionStore` calls `attach(uid)`, which registers again and rewrites the document, refreshing `updatedAt`:
  - registering again makes no request unless the FID changed or 7 days have passed;
  - if the browser lost its push subscription, it unregisters first so the SDK subscribes anew;
  - if permission was revoked, it releases the registration instead.
- **FID rotation.** The SDK registers the new FID by itself and reports it through `onRegistered`, and the service moves the document to the new id. `onUnregistered` for the current FID removes it.
- **Turning off.** Delete the document, `unregister()`, and clear the local state.
- **Signing out.** `SessionStore.signOut()` awaits `releaseDevice()` before `AuthService.signOut()`, because the rules let only the owner delete the document; it waits 2.5 s at most.
  - Offline, the delete stays queued in Firestore's cache for that user, and is sent when they next sign in here.
  - The FCM unregister is retried on the `online` event or the next start (`baby-log.push-unregister-pending`).
  - **Signing out while push is being turned on.** The device is stored before the write is awaited, so `releaseDevice()` finds it and removes both halves, and turning on then ends quietly. If the session ends earlier, while registering with FCM, nothing was saved, and `enable()` unregisters from FCM itself.
- **A browser shared by users.** When a different user signs in, the previous user's stored device is cleared and unregistered. That cleanup can lag (offline), and `unregister()` keeps the Firebase installation, so the next user to turn push on gets the same FID. The function therefore reads every user's registration of a FID and sends only when a recipient registered it last. A browser someone else signed in on since then, even a user outside the family, gets nothing (Targets in `functions/CLAUDE.md`).
- Other tabs follow through the `storage` event, and a permission change in the browser settings through `navigator.permissions`. Every operation counts towards `isBusy`, and one that outlives its session drops its result.

## Service worker

- A scope holds one worker. Never register `firebase-messaging-sw.js` or a second script. `register()` needs nothing inside the worker, because the page passes the registration in.
- **`push`.** It reads the data-only payload (the payload contract in `functions/CLAUDE.md`).
  - If any app window is visible (`clients.matchAll({ type: 'window', includeUncontrolled: true })`), it shows nothing: the open page already shows the change through its listeners.
  - Otherwise it calls `showNotification` with `dir: 'rtl'`, `lang: 'he'`, `icon-192.png` as both icon and badge, and `data: { route, babyId, type, updatedAtMs }`, with `updatedAtMs` parsed to a number (`NaN` when missing or malformed).
  - Notifications about the same item share a `tag`, so an edit or a delete takes the place of an unread one. There is no `renotify` on purpose: the replacement is silent.
  - Messages can arrive out of order or twice. One whose `updatedAtMs` is not later than that of a displayed notification with the same `tag` is dropped (`isOutdated`). When either side has no valid time, as in a message from before the field existed, it is shown as usual. Only displayed notifications are compared, so an old message that arrives after the newer notification was dismissed is still shown.
  - Pushes are handled one at a time (`notifyInTurn`), so each check sees what the push before it displayed. Keep new asynchronous steps inside that turn.
- **`notificationclick`.** It closes the notification and checks the route: it must be same-origin, start with a single `/`, and its path must be `/baby-events`, `/growth-tracking` or `/milestones`, otherwise `/baby-events` is used. Then it focuses an app window and posts `{ type: 'PUSH_NAVIGATE', route }` to it, or opens a window on the route. `PushNavigationService` checks the route again before navigating.
- Angular's worker listens to `push` and `notificationclick` too. Without a `notification` block or `onActionClick` it only relays them to pages, so the two coexist.
- Hosting and caching of the worker: see `pwa.md`.

## The panel

- It is a top-level panel outside the page's draft: the toggle applies at once, to this device only, and never shows the Save bar.
- Its pill shows the status:
  - פעיל;
  - כבוי;
  - חסום: permission denied, so the toggle is disabled and an explanation is shown;
  - דורש התקנה: iOS outside the installed app, so there is an instruction and no toggle;
  - לא נתמך;
  - לא זמין: no service worker, as under `ng serve`.

## Platforms

- **iOS and iPadOS.** Web push works only from 16.4, and only in the app added to the home screen; elsewhere the panel shows the instruction. Safari may revoke a subscription when pushes arrive without showing a notification, which happens in two cases:
  - the app is visible (`visibilityState === 'visible'`). If iOS users lose notifications, show them on iOS even then;
  - rarely, an outdated or duplicate push is dropped, because a notification with the same `tag` that is as new or newer is already displayed.
- **Android.** The badge is drawn as a one-colour mask of `icon-192.png`, so it appears as a filled shape. A monochrome badge icon would fix it.

## Testing

- `ng serve` has no service worker, so the panel shows "לא זמין". To test push, serve a production build pointed at the emulators (see `pwa.md` and the `run-app` skill).
- `npm run test:sw` (`scripts/babylog-sw.test.mjs`) runs the real worker in headless Chrome and checks which of several pushes about an item stays displayed: a newer one, an older one, a duplicate, several at once, and one without a time. It takes a few seconds and needs only Chrome: no build, no emulators, no network. The notification display is an in-memory stand-in. Run it after every change to `src/babylog-sw.js`.
- Never let a test reach production FCM. For headless checks:
  - fake `firebaseinstallations.googleapis.com` and `fcmregistrations.googleapis.com` with CDP `Fetch`, on the page and on the service-worker target, because Angular's worker forwards cross-origin calls itself;
  - make the fake Installations API echo the client's `fid`, since `register()` fails when the FIDs differ;
  - stub `PushManager.prototype.subscribe` and `getSubscription`;
  - deliver messages with `ServiceWorker.deliverPushMessage`.
