import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SwUpdate } from '@angular/service-worker';
import { filter, fromEvent } from 'rxjs';
import { environment } from '../../../environments/environment';
import { PushMessagingService } from '../services/push-messaging.service';
import { PushRegistrationsService } from '../services/push-registrations.service';
import {
  APP_SERVICE_WORKER_SCOPE,
  APP_SERVICE_WORKER_SCRIPT,
} from './provide-app-service-worker';

/** What this browser offers for push, before the user chooses anything. */
type PushCapability =
  | 'supported'
  | 'unsupported'
  | 'ios-install'
  | 'no-service-worker';

/**
 * Push notifications in this browser for the signed-in user:
 * - `on`: registered; the user's babies' updates are pushed here.
 * - `off`: not registered, and can be turned on.
 * - `denied`: notifications are blocked in the browser or device settings.
 * - `unsupported`: the browser has no web push.
 * - `ios-install`: iOS outside an app added to the home screen, the only place
 *   iOS offers web push.
 * - `no-service-worker`: a build without the service worker (`ng serve`).
 */
export type PushStatus = 'on' | 'off' | 'denied' | Exclude<PushCapability, 'supported'>;

/** This browser's registration, kept in localStorage. */
interface DeviceRegistration {
  /** The user it receives notifications for. */
  userUid: string;
  /** The id of its `users/{uid}/pushRegistrations` document. */
  registrationId: string;
}

/**
 * Owns push notifications in this browser: whether they are on, and the
 * registration behind them, which has two halves:
 * - FCM's registration of the browser's Firebase Installation ID (FID), made
 *   through the app's service worker (`PushMessagingService`);
 * - the `users/{uid}/pushRegistrations/{id}` document that tells the Cloud
 *   Function to send to that FID (`PushRegistrationsService`).
 *
 * The choice is per browser and per user. It is remembered in localStorage, so
 * the preferences panel shows it at once, other tabs follow it, and signing out
 * knows which document to delete. SessionStore reports the session through
 * `attach`, and calls `releaseDevice` before it signs the user out.
 */
@Injectable({ providedIn: 'root' })
export class PushNotificationsService {
  private static readonly DEVICE_KEY = 'baby-log.push-device';
  private static readonly UNREGISTER_PENDING_KEY =
    'baby-log.push-unregister-pending';

  private static readonly SERVICE_WORKER_TIMEOUT_MS = 10_000;
  private static readonly REGISTER_TIMEOUT_MS = 20_000;
  private static readonly SAVE_TIMEOUT_MS = 10_000;
  /** How long turning push off, or signing out, waits for the cleanup. */
  private static readonly RELEASE_TIMEOUT_MS = 2_500;

  /** What the rules accept (`firestore.rules`, `isValidPushRegistration`). */
  private static readonly USER_AGENT_MAX = 512;
  private static readonly ORIGIN_MAX = 256;

  private readonly messaging = inject(PushMessagingService);
  private readonly registrations = inject(PushRegistrationsService);
  private readonly swUpdate = inject(SwUpdate);
  private readonly destroyRef = inject(DestroyRef);

  private readonly capability = signal<PushCapability>(
    this.detectCapability(),
  );
  private readonly permission = signal<NotificationPermission>(
    currentPermission(),
  );
  private readonly device = signal<DeviceRegistration | null>(
    this.readDevice(),
  );
  private readonly userUid = signal<string | null>(null);
  private readonly operations = signal(0);

  /**
   * Counts session changes. An operation that started in an earlier session
   * drops its result rather than register the browser for a user who left.
   */
  private session = 0;
  private sdkSupport: Promise<boolean> | null = null;

  public readonly status = computed<PushStatus>(() => {
    const capability = this.capability();
    if (capability !== 'supported') return capability;
    if (this.permission() === 'denied') return 'denied';

    return this.currentDevice() && this.permission() === 'granted'
      ? 'on'
      : 'off';
  });

  public readonly isEnabled = computed(() => this.status() === 'on');

  /** True while push is being turned on or off, or refreshed at start. */
  public readonly isBusy = computed(() => this.operations() > 0);

  constructor() {
    this.watchPermission();
    this.watchOtherTabs();
    this.watchSdkEvents();

    fromEvent(window, 'online')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => void this.retryUnregister());
    void this.retryUnregister();
  }

  /**
   * Follows the session. SessionStore calls it with the signed-in user's uid,
   * and with null once signed out. For a user, it brings this browser's
   * registration up to date in the background.
   */
  public attach(userUid: string | null): void {
    this.session++;
    this.userUid.set(userUid);

    if (userUid) {
      void this.reconcile(userUid);
    }
  }

  /**
   * Confirms with the Firebase SDK that the browser supports push. Up-front
   * checks cover the APIs; the SDK also needs IndexedDB and cookies. Loads
   * the SDK, so the preferences panel calls it only as it opens.
   * @returns Whether push is supported. When it is not, `status` becomes
   *   `unsupported`.
   */
  public checkSupport(): Promise<boolean> {
    if (this.capability() !== 'supported') return Promise.resolve(false);

    this.sdkSupport ??= this.messaging.isSupported().then((supported) => {
      if (!supported) this.capability.set('unsupported');
      return supported;
    });
    return this.sdkSupport;
  }

  /**
   * Turns push on for this browser. It asks for permission, registers the
   * browser with FCM through the app's service worker, and saves the
   * registration document. Call it straight from the user's tap, which the
   * permission prompt needs.
   * @returns A promise that resolves when push is on, or without turning it
   *   on when the user dismisses or blocks the prompt (`status` tells which).
   *   It rejects when registering or saving fails.
   */
  public enable(): Promise<void> {
    const userUid = this.userUid();
    if (!userUid) {
      return Promise.reject(
        new Error('No user is signed in, cannot turn on push notifications.'),
      );
    }
    if (this.isBusy() || this.status() !== 'off') return Promise.resolve();

    const session = this.session;
    return this.track(async () => {
      // Asked before anything else is awaited: Safari and Firefox show the
      // prompt only while the tap that asked for it is still being handled.
      const permission = await Notification.requestPermission();
      this.permission.set(permission);
      if (permission !== 'granted' || !(await this.checkSupport())) return;

      const fid = await this.registerBrowser(false);
      const registrationId = await registrationIdOf(fid);
      if (session !== this.session) {
        // Signed out meanwhile. Nothing was saved for the user, so only FCM's
        // registration is left to undo.
        await settleWithin(
          this.unregisterFromFcm(),
          PushNotificationsService.RELEASE_TIMEOUT_MS,
        );
        return;
      }
      // The browser is registered again, so an unregister left over from an
      // earlier sign-out must not undo it.
      this.setUnregisterPending(false);

      await this.adopt({ userUid, registrationId }, fid, true);
    });
  }

  /**
   * Turns push off for this browser. See `release`: the status is off at
   * once, and the cleanup is waited for briefly. Never rejects.
   */
  public async disable(): Promise<void> {
    const device = this.currentDevice();
    if (!device || this.isBusy()) return;

    await this.track(() => this.release(device));
  }

  /**
   * Removes this browser's registration for the user who is signing out.
   * SessionStore calls it first, while the user's credentials still allow
   * deleting the document. That includes a registration still being saved
   * by `enable`, which `adopt` remembers before it waits for the write.
   * Waits `RELEASE_TIMEOUT_MS` at most, so signing out offline never hangs.
   * Never rejects.
   */
  public async releaseDevice(): Promise<void> {
    const device = this.currentDevice();
    this.session++;

    if (device) {
      await this.track(() => this.release(device));
    }
  }

  /**
   * Forgets the registration at once, then deletes its document and
   * unregisters the browser from FCM, waiting `RELEASE_TIMEOUT_MS` at most.
   * What is still running after that carries on. Offline, the delete stays
   * queued for this user (Firestore sends it when they are next signed in
   * here), and the unregister is tried again at the next start or reconnect.
   * Until one of them lands, FCM can still deliver to this browser.
   */
  private async release(device: DeviceRegistration): Promise<void> {
    this.storeDevice(null);

    const deleted = this.registrations
      .delete(device.userUid, device.registrationId)
      .catch((err: unknown) =>
        console.error('Failed to delete the push registration:', err),
      );

    await settleWithin(
      Promise.all([deleted, this.unregisterFromFcm()]),
      PushNotificationsService.RELEASE_TIMEOUT_MS,
    );
  }

  /**
   * Unregisters this browser from FCM. It is marked pending first, so if it
   * cannot finish (offline), the next start or reconnect tries again. Never
   * rejects.
   */
  private unregisterFromFcm(): Promise<void> {
    this.setUnregisterPending(true);
    return this.messaging.unregister().then(
      () => this.setUnregisterPending(false),
      (err: unknown) =>
        console.warn('Failed to unregister from FCM; will retry online:', err),
    );
  }

  /**
   * Brings this browser's registration up to date as a session starts. If push
   * is on, it re-registers with FCM, which follows a changed FID and renews
   * the registration weekly, and refreshes the document. If notifications are
   * no longer allowed, it removes the registration. Runs in the background;
   * failures are only logged.
   */
  private async reconcile(userUid: string): Promise<void> {
    if (this.capability() !== 'supported') return;
    this.permission.set(currentPermission());

    const device = this.device();
    if (device && device.userUid !== userUid) {
      // Left by a user whose session ended without signing out here. Their
      // document cannot be deleted from this account, but unregistering stops
      // FCM from delivering their notifications to this browser.
      this.storeDevice(null);
      this.setUnregisterPending(true);
    }
    if (device?.userUid !== userUid) {
      await this.retryUnregister();
      return;
    }

    if (this.permission() !== 'granted') {
      await this.track(() => this.release(device));
      return;
    }

    const session = this.session;
    await this.track(async () => {
      try {
        if (!(await this.checkSupport())) return;

        const fid = await this.registerBrowser(true);
        const registrationId = await registrationIdOf(fid);
        if (session === this.session) {
          await this.adopt({ userUid, registrationId }, fid, false);
        }
      } catch (err) {
        console.error('Failed to refresh the push registration:', err);
      }
    });
  }

  /**
   * Registers this browser with FCM through the app's service worker.
   * @param renew Start over when the browser has lost its push subscription,
   *   as Chrome does when notifications are blocked and then allowed again.
   *   The SDK would otherwise keep its stale registration for up to a week.
   * @returns The browser's FID.
   */
  private async registerBrowser(renew: boolean): Promise<string> {
    const registration = await this.serviceWorker();

    if (renew && !(await registration.pushManager.getSubscription())) {
      await this.messaging.unregister().catch((err: unknown) =>
        console.warn('Failed to drop the stale FCM registration:', err),
      );
    }

    return withTimeout(
      this.messaging.register(registration, environment.vapidKey),
      PushNotificationsService.REGISTER_TIMEOUT_MS,
      'Registering with FCM',
    );
  }

  /**
   * The app's service worker registration, once it has an active worker. It
   * is registered here if the app has not done it yet. The app waits for the
   * page to settle first, up to 30 seconds after start, but turning push on
   * should not wait.
   */
  private async serviceWorker(): Promise<ServiceWorkerRegistration> {
    const container = navigator.serviceWorker;
    const existing = await container.getRegistration(APP_SERVICE_WORKER_SCOPE);

    if (!this.runsAppWorker(existing)) {
      await container.register(APP_SERVICE_WORKER_SCRIPT, {
        scope: APP_SERVICE_WORKER_SCOPE,
      });
    }

    return withTimeout(
      container.ready,
      PushNotificationsService.SERVICE_WORKER_TIMEOUT_MS,
      'Starting the service worker',
    );
  }

  /**
   * Whether the registration runs, or is installing, the app's current script
   * rather than an earlier one such as plain `ngsw-worker.js`.
   */
  private runsAppWorker(
    registration: ServiceWorkerRegistration | undefined,
  ): boolean {
    const worker =
      registration?.installing ?? registration?.waiting ?? registration?.active;
    const appScript = new URL(APP_SERVICE_WORKER_SCRIPT, document.baseURI);
    return !!worker && new URL(worker.scriptURL).pathname === appScript.pathname;
  }

  /**
   * Records `fid` as this browser's registration for the user. It remembers
   * the registration locally, then saves the document. When the FID has
   * changed, it deletes the old document, since FCM no longer delivers to
   * that FID. Callers check that their session is still current just before,
   * with no await in between.
   *
   * The registration is remembered before the write is awaited, so that a
   * sign-out meanwhile (`releaseDevice`) finds it and removes both halves,
   * while the user may still delete the document. Its result is then
   * dropped.
   * @param confirm Wait for the server to accept the write, so that a
   *   rejected write forgets the registration again and fails the caller. A
   *   write that is only slow (offline) counts as done after
   *   `SAVE_TIMEOUT_MS`: the SDK keeps it queued.
   */
  private async adopt(
    device: DeviceRegistration,
    fid: string,
    confirm: boolean,
  ): Promise<void> {
    const previous = this.device();
    this.storeDevice(device);
    const saved = this.registrations.save(
      device.userUid,
      device.registrationId,
      {
        fid,
        userAgent: navigator.userAgent.slice(
          0,
          PushNotificationsService.USER_AGENT_MAX,
        ),
        origin: location.origin.slice(0, PushNotificationsService.ORIGIN_MAX),
      },
    );

    if (confirm) {
      try {
        await settleWithin(saved, PushNotificationsService.SAVE_TIMEOUT_MS);
      } catch (err) {
        // Released meanwhile, so there is nothing to undo or report.
        if (!this.isCurrent(device)) return;
        this.storeDevice(previous);
        throw err;
      }
      if (!this.isCurrent(device)) return;
    } else {
      saved.catch((err: unknown) =>
        console.error('Failed to save the push registration:', err),
      );
    }

    if (
      previous?.userUid === device.userUid &&
      previous.registrationId !== device.registrationId
    ) {
      this.registrations
        .delete(device.userUid, previous.registrationId)
        .catch((err: unknown) =>
          console.error('Failed to delete the old push registration:', err),
        );
    }
  }

  /**
   * Makes one more attempt at an FCM unregister that a release could not
   * finish (offline). It waits until the browser is online and registered for
   * no one. The flag is cleared after the attempt whatever the outcome, since
   * a registration that is already gone fails the same way and would be
   * retried forever.
   */
  private async retryUnregister(): Promise<void> {
    if (
      !this.isUnregisterPending() ||
      this.device() ||
      this.isBusy() ||
      !navigator.onLine ||
      !(await this.checkSupport())
    ) {
      return;
    }

    try {
      await this.messaging.unregister();
    } catch (err) {
      console.warn('Failed to unregister from FCM again:', err);
    } finally {
      this.setUnregisterPending(false);
    }
  }

  /**
   * Reacts to what the SDK reports on its own. Registrations and
   * unregistrations made by this service are handled where they are made,
   * while `isBusy` is set.
   */
  private watchSdkEvents(): void {
    this.messaging.registered$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((fid) => void this.onRegistered(fid));
    this.messaging.unregistered$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((fid) => void this.onUnregistered(fid));
  }

  /**
   * The SDK registered the browser again because its FID changed: moves the
   * document to the new FID.
   */
  private async onRegistered(fid: string): Promise<void> {
    const device = this.currentDevice();
    if (this.isBusy() || !device) return;

    const session = this.session;
    const registrationId = await registrationIdOf(fid);
    if (session !== this.session || !this.isCurrent(device)) return;

    if (registrationId !== device.registrationId) {
      await this.adopt({ userUid: device.userUid, registrationId }, fid, false);
    }
  }

  /**
   * The browser was unregistered from FCM: deletes the document that pointed
   * the function at it.
   */
  private async onUnregistered(fid: string): Promise<void> {
    const device = this.currentDevice();
    if (this.isBusy() || !device) return;
    if ((await registrationIdOf(fid)) !== device.registrationId) return;

    this.storeDevice(null);
    this.registrations
      .delete(device.userUid, device.registrationId)
      .catch((err: unknown) =>
        console.error('Failed to delete the push registration:', err),
      );
  }

  /**
   * Follows the notification permission, which the user can change in the
   * browser or device settings at any time. Once it is no longer granted, the
   * registration is removed, since nothing could be shown.
   */
  private watchPermission(): void {
    if (this.capability() !== 'supported' || !navigator.permissions) return;

    navigator.permissions
      .query({ name: 'notifications' })
      .then((permissionStatus) =>
        fromEvent(permissionStatus, 'change')
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe(() => this.onPermissionChange()),
      )
      .catch(() => {
        // Not queryable here (older Safari): the permission is read again
        // whenever a session starts or push is turned on.
      });
  }

  private onPermissionChange(): void {
    this.permission.set(currentPermission());

    const userUid = this.userUid();
    if (userUid) {
      void this.reconcile(userUid);
    }
  }

  /** Another tab turned push on or off, or signed out: shows it here too. */
  private watchOtherTabs(): void {
    fromEvent<StorageEvent>(window, 'storage')
      .pipe(
        filter(
          (event) =>
            event.key === PushNotificationsService.DEVICE_KEY ||
            event.key === null,
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.device.set(this.readDevice()));
  }

  /** The registration, when it is the signed-in user's. */
  private currentDevice(): DeviceRegistration | null {
    const device = this.device();
    return device && device.userUid === this.userUid() ? device : null;
  }

  /**
   * Whether `device` is still this browser's registration: no release, other
   * tab or newer registration has replaced it.
   */
  private isCurrent(device: DeviceRegistration): boolean {
    const current = this.device();
    return (
      current?.userUid === device.userUid &&
      current.registrationId === device.registrationId
    );
  }

  private detectCapability(): PushCapability {
    if (isIosOutsideInstalledApp()) return 'ios-install';

    const hasPushApis =
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window;
    if (!hasPushApis) return 'unsupported';

    return this.swUpdate.isEnabled ? 'supported' : 'no-service-worker';
  }

  private async track<T>(operation: () => Promise<T>): Promise<T> {
    this.operations.update((count) => count + 1);
    try {
      return await operation();
    } finally {
      this.operations.update((count) => count - 1);
    }
  }

  private readDevice(): DeviceRegistration | null {
    try {
      const stored = JSON.parse(
        localStorage.getItem(PushNotificationsService.DEVICE_KEY) ?? 'null',
      ) as Partial<DeviceRegistration> | null;
      return typeof stored?.userUid === 'string' &&
        typeof stored.registrationId === 'string'
        ? { userUid: stored.userUid, registrationId: stored.registrationId }
        : null;
    } catch {
      return null;
    }
  }

  private storeDevice(device: DeviceRegistration | null): void {
    this.device.set(device);
    try {
      if (device) {
        localStorage.setItem(
          PushNotificationsService.DEVICE_KEY,
          JSON.stringify(device),
        );
      } else {
        localStorage.removeItem(PushNotificationsService.DEVICE_KEY);
      }
    } catch (err) {
      console.warn('Failed to remember the push registration:', err);
    }
  }

  private isUnregisterPending(): boolean {
    try {
      return (
        localStorage.getItem(PushNotificationsService.UNREGISTER_PENDING_KEY) !==
        null
      );
    } catch {
      return false;
    }
  }

  private setUnregisterPending(pending: boolean): void {
    try {
      if (pending) {
        localStorage.setItem(PushNotificationsService.UNREGISTER_PENDING_KEY, '1');
      } else {
        localStorage.removeItem(PushNotificationsService.UNREGISTER_PENDING_KEY);
      }
    } catch (err) {
      console.warn('Failed to remember the pending FCM unregister:', err);
    }
  }
}

/**
 * iOS or iPadOS (whose Safari reports a Mac, but one with touch) outside an
 * app added to the home screen. iOS offers web push only in such an app.
 */
function isIosOutsideInstalledApp(): boolean {
  const userAgent = navigator.userAgent;
  const isIos =
    /iPad|iPhone|iPod/.test(userAgent) ||
    (/Macintosh/.test(userAgent) && navigator.maxTouchPoints > 1);
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return isIos && !isStandalone;
}

function currentPermission(): NotificationPermission {
  return 'Notification' in window ? Notification.permission : 'default';
}

/** The registration document's id for an FID: its SHA-256, in hex. */
async function registrationIdOf(fid: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(fid),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

/** Settles like `promise`, or rejects once `ms` pass first. */
function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  task: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${task} took longer than ${ms} ms.`)),
      ms,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Waits for `promise`, `ms` at most: resolves when it does or when the time
 * runs out, and rejects only if it rejects first.
 */
async function settleWithin(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const elapsed = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([promise, elapsed]);
  } finally {
    clearTimeout(timer);
  }
}
