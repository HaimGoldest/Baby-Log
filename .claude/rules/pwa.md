---
paths:
  - "ngsw-config.json"
  - "src/babylog-sw.js"
  - "src/app/core/pwa/**"
  - "src/manifest.webmanifest"
  - "src/index.html"
  - "firebase.json"
  - "scripts/**"
  - "assets-source/**"
---

# PWA, service worker and hosting

- `src/app/core/pwa/provide-app-service-worker.ts` registers the service worker only in production builds (`!isDevMode()`, `registerWhenStable:30000`). `ng serve` never runs it, so check PWA behaviour on a production build served by the hosting emulator.
- The worker is one script, `src/babylog-sw.js` (copied by `angular.json` assets): it runs `importScripts('./ngsw-worker.js')`, so Angular's caching and updates work unchanged, and adds the push handlers. A scope holds a single worker, so never register a second one (such as `firebase-messaging-sw.js`). Push messages are data-only (`title`, `body`, `route`, `babyId`, `tag`, `type`):
  - `push` shows an RTL Hebrew notification, unless an app window is visible;
  - `notificationclick` focuses an open window and posts `{ type: 'PUSH_NAVIGATE', route }`, which `PushNavigationService` turns into a router navigation; with no window open, it opens one on the route.

  Both sides accept only `/baby-events`, `/growth-tracking` and `/milestones`. Keep that list in step with the routes the Cloud Function sends (`functions/src/notifications/formatter.ts`). The `?babyId=` on them is applied by `babyLinkGuard` (see `angular.md`).
- `PushNotificationsService` (`core/pwa/push-notifications.service.ts`) owns push in this browser: it handles the preferences panel's toggle, re-registers at each session start, and removes the registration on sign-out (see `firebase-data.md`). Turning push on registers the worker at once if the app has not yet.
- `AppUpdateService` (`core/pwa/app-update.service.ts`) watches version events, checks again when the app resumes, and asks for a reload through `NotificationService.prompt`. It also prompts when the worker reports an unrecoverable state.
- In `ngsw-config.json`, the app shell and bundles prefetch (except `babylog-sw.js`, which the browser updates itself), `/assets/images/**` prefetch, and Google Fonts load lazily. `navigationUrls` excludes `/__/auth/**`, Firebase's auth handler; keep that exclusion.
- Cache headers in `firebase.json`:
  - `no-cache` for SPA routes, `index.html`, `manifest.webmanifest`, `robots.txt`, `favicon.ico`, `ngsw.json` and the worker scripts (`babylog-sw.js`, `ngsw-worker.js`, `safety-worker.js`, `worker-basic.min.js`);
  - `public, max-age=31536000, immutable` for the hashed `main|polyfills|chunk|styles-*.js/css` bundles.

  Header rules match the request path **before** rewrites, which is why SPA routes need their own `^/([^.]*|…)$` pattern. A new unhashed file served from the root needs its own `no-cache` entry.
- `src/index.html` has an inline script that applies the cached theme before the first paint. It reads the localStorage key `baby-log.theme`, which must equal `ThemeService.STORAGE_KEY`, so change both together.
- Production builds inline the Google Fonts CSS into `index.html`; at runtime only `fonts.gstatic.com` files load.
- Icons and brand images are generated, never edited by hand. Run these from PowerShell:
  - `npm run icons:generate` builds the icons in `src/assets/icons/` and `src/favicon.ico` from `assets-source/logo.jpeg`. The other icons use the whole image, but the favicon is a circle cut around the baby's head (`-FaviconCrop x,y,side` in source pixels) so the face still reads at 16px; a new logo needs a new crop. When the favicon changes, bump the `?v=` on its link in `src/index.html`, since browsers keep tab icons in a store of their own, keyed by URL;
  - `npm run images:generate` builds the login logo and link-preview image from `assets-source/logo-with-text.jpeg`.
- `src/manifest.webmanifest` holds the installed app's name, colours and icons.
