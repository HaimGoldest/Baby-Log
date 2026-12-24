/*
 * BabyLog's one service worker, registered at scope `/` by
 * src/app/core/pwa/provide-app-service-worker.ts.
 *
 * A scope holds a single worker, so this script runs Angular's worker
 * (offline caching and update checks, unchanged) and adds push notifications
 * beside it. Messages are data-only and are shown here: the Firebase Messaging
 * SDK registers the browser from the page and needs nothing in the worker.
 *
 * Angular's worker listens to `push` and `notificationclick` too. For these
 * messages it only relays them to open pages (for SwPush, which the app does
 * not use): it shows nothing without a `notification` block and opens nothing
 * without `onActionClick`.
 *
 * Plain JavaScript, copied to the build as is (angular.json assets). It is
 * left out of ngsw-config.json's prefetch list, because the browser updates a
 * worker script itself, and served with `no-cache` (firebase.json).
 */
importScripts('./ngsw-worker.js');

/**
 * The pages a notification may open. Keep in step with the routes the Cloud
 * Function sends (functions/src/notifications/formatter.ts).
 */
const NOTIFICATION_ROUTES = ['/baby-events', '/growth-tracking', '/milestones'];
const DEFAULT_ROUTE = '/baby-events';
const NOTIFICATION_ICON = '/assets/icons/icon-192.png';

/**
 * Asks an open page to navigate in place. PushNavigationService
 * (src/app/core/pwa/push-navigation.service.ts) listens for it.
 */
const NAVIGATE_MESSAGE = 'PUSH_NAVIGATE';

/** Settles once every push received so far is handled. */
let handledPushes = Promise.resolve();

self.addEventListener('push', (event) => {
  const push = readPush(event);
  if (push) {
    event.waitUntil(notifyInTurn(push));
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openApp(safeRoute(event.notification.data?.route)));
});

/**
 * Reads the FCM message's data payload, `{ title, body, route, babyId, tag,
 * type, updatedAtMs }`. Returns null for a push that is not one of the app's.
 */
function readPush(event) {
  let message;
  try {
    message = event.data?.json();
  } catch {
    return null;
  }

  const data = message?.data;
  if (typeof data?.title !== 'string' || !data.title) {
    return null;
  }

  return {
    title: data.title,
    body: textOf(data.body),
    tag: textOf(data.tag) || undefined,
    route: safeRoute(data.route),
    babyId: textOf(data.babyId),
    type: textOf(data.type),
    updatedAtMs: millisOf(data.updatedAtMs),
  };
}

/**
 * Handles pushes one at a time. Several can arrive together, and each has to
 * see what the one before it displayed: otherwise none would find a newer
 * notification, and the last to finish would win.
 */
function notifyInTurn(push) {
  const handled = handledPushes.then(() => notifyUnlessVisible(push));
  // A failure is reported by its own event, and doesn't stop the next push.
  handledPushes = handled.catch(() => undefined);
  return handled;
}

/**
 * Shows the notification unless the app is on screen, or something at least as
 * recent is displayed in its place. An open page already shows the change as
 * it syncs, so a notification over it would only repeat it.
 */
async function notifyUnlessVisible(push) {
  const windows = await appWindows();
  if (windows.some((client) => client.visibilityState === 'visible')) {
    return;
  }
  if (await isOutdated(push)) {
    return;
  }

  await self.registration.showNotification(push.title, {
    body: push.body,
    tag: push.tag,
    dir: 'rtl',
    lang: 'he',
    icon: NOTIFICATION_ICON,
    badge: NOTIFICATION_ICON,
    data: {
      route: push.route,
      babyId: push.babyId,
      type: push.type,
      updatedAtMs: push.updatedAtMs,
    },
  });
}

/**
 * Whether a displayed notification with the push's tag is about the same
 * update or a later one: pushes can arrive out of order, or twice, and showing
 * this one would put old content over new. Without a time on both (a payload
 * or a notification from before `updatedAtMs`), the push counts as current.
 */
async function isOutdated({ tag, updatedAtMs }) {
  if (!tag || !Number.isFinite(updatedAtMs)) {
    return false;
  }
  const displayed = await self.registration.getNotifications({ tag });
  return displayed.some(({ data }) => {
    const displayedAtMs = data?.updatedAtMs;
    return Number.isFinite(displayedAtMs) && displayedAtMs >= updatedAtMs;
  });
}

/**
 * Brings the app to the route. An open window is focused and navigates in
 * place through the app's router, so the page is not reloaded; with none open,
 * a new window opens on the route.
 */
async function openApp(route) {
  const windows = await appWindows();
  const client =
    windows.find((candidate) => candidate.focused) ??
    windows.find((candidate) => candidate.visibilityState === 'visible') ??
    windows[0];

  if (!client) {
    await self.clients.openWindow(route);
    return;
  }

  try {
    await client.focus();
  } catch (error) {
    // Navigate anyway: the page shows the route when the user returns to it.
    console.warn('Could not focus the app window:', error);
  }
  client.postMessage({ type: NAVIGATE_MESSAGE, route });
}

/** The app's windows, including one that loaded before this worker took over. */
function appWindows() {
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true });
}

/**
 * The route as a root-relative URL on one of the notification pages, query
 * string (`?babyId=`) included. Anything else falls back to the events page,
 * so another origin is never opened: an absolute, protocol-relative (`//host`)
 * or backslashed (`/\host`) URL is refused.
 */
function safeRoute(route) {
  if (typeof route !== 'string' || !/^\/(?![/\\])/.test(route)) {
    return DEFAULT_ROUTE;
  }

  let url;
  try {
    url = new URL(route, self.location.origin);
  } catch {
    return DEFAULT_ROUTE;
  }

  const isAppPage =
    url.origin === self.location.origin &&
    NOTIFICATION_ROUTES.includes(url.pathname);
  return isAppPage ? url.pathname + url.search : DEFAULT_ROUTE;
}

function textOf(value) {
  return typeof value === 'string' ? value : '';
}

/** A time sent as a string of digits; NaN when missing or malformed. */
function millisOf(value) {
  return /^\d+$/.test(textOf(value)) ? Number(value) : NaN;
}
