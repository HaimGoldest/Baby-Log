import {
  EnvironmentInjector,
  Injectable,
  inject,
  runInInjectionContext,
} from '@angular/core';
import { FirebaseApp } from '@angular/fire/app';
import type { Messaging } from 'firebase/messaging';
import { Observable, Subject } from 'rxjs';

type MessagingSdk = typeof import('@angular/fire/messaging');

/**
 * Gateway to Firebase Cloud Messaging: registers this browser by its Firebase
 * Installation ID (FID), the ID the notification function sends to. Holds no
 * app state and makes no lifecycle decisions: PushNotificationsService owns
 * both.
 *
 * The SDK is loaded on first use rather than with the app, since most sessions
 * never need it. Check `isSupported()` before anything else: creating the SDK's
 * instance in a browser without push throws.
 *
 * `register`, `unregister`, `onRegistered` and `onUnregistered` reach the app
 * through `@angular/fire/messaging`, which re-exports all of
 * `firebase/messaging`; only the functions it wraps need an injection context.
 */
@Injectable({ providedIn: 'root' })
export class PushMessagingService {
  private readonly app = inject(FirebaseApp);
  private readonly env = inject(EnvironmentInjector);

  private sdk: Promise<MessagingSdk> | null = null;
  private messaging: Promise<Messaging> | null = null;

  /** The last registration call, which the next one waits for. */
  private queue: Promise<unknown> = Promise.resolve();

  /** The FID `onRegistered` reported last; `register()` resolves after it is set. */
  private latestFid: string | null = null;

  private readonly registeredFids = new Subject<string>();
  private readonly unregisteredFids = new Subject<string>();

  /**
   * Every FID the SDK reports registered: after `register()`, and when the
   * SDK re-registers by itself because the browser's FID changed.
   */
  public readonly registered$: Observable<string> =
    this.registeredFids.asObservable();

  /** Every FID the SDK reports unregistered, after `unregister()`. */
  public readonly unregistered$: Observable<string> =
    this.unregisteredFids.asObservable();

  /**
   * Whether the browser has all that FCM web push needs: IndexedDB, cookies,
   * service workers, the Push API and notifications.
   */
  public async isSupported(): Promise<boolean> {
    try {
      const sdk = await this.loadSdk();
      return await runInInjectionContext(this.env, () => sdk.isSupported());
    } catch (err) {
      console.error('Failed to check push notification support:', err);
      return false;
    }
  }

  /**
   * Subscribes this browser to push through the given service worker and
   * registers it with FCM. Asks for notification permission when it is still
   * undecided, and fails when it is not granted. The SDK calls the FCM backend
   * only the first time, when the FID changed, or once a week; otherwise it
   * just reports the current FID.
   * @returns The browser's FID.
   */
  public register(
    serviceWorkerRegistration: ServiceWorkerRegistration,
    vapidKey: string,
  ): Promise<string> {
    return this.serialize(async () => {
      const sdk = await this.loadSdk();
      const messaging = await this.instance();

      this.latestFid = null;
      // Resolves only after onRegistered has reported the FID.
      await sdk.register(messaging, { serviceWorkerRegistration, vapidKey });

      if (!this.latestFid) {
        throw new Error(
          'Firebase Messaging registered without reporting an FID.',
        );
      }
      return this.latestFid;
    });
  }

  /**
   * Deletes this browser's FCM registration, so nothing more is delivered to
   * its FID. Needs the network.
   */
  public unregister(): Promise<void> {
    return this.serialize(async () => {
      const sdk = await this.loadSdk();
      await sdk.unregister(await this.instance());
    });
  }

  /**
   * Runs registration calls one at a time, so an unregister still in flight
   * (turning push off) cannot undo a register that follows it.
   */
  private serialize<T>(call: () => Promise<T>): Promise<T> {
    const result = this.queue.then(call, call);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private loadSdk(): Promise<MessagingSdk> {
    this.sdk ??= import('@angular/fire/messaging');
    return this.sdk;
  }

  /** The SDK's instance, created once with both callbacks attached. */
  private instance(): Promise<Messaging> {
    this.messaging ??= this.loadSdk().then((sdk) => {
      const messaging = runInInjectionContext(this.env, () =>
        sdk.getMessaging(this.app),
      );
      sdk.onRegistered(messaging, (fid) => {
        this.latestFid = fid;
        this.registeredFids.next(fid);
      });
      sdk.onUnregistered(messaging, (fid) => this.unregisteredFids.next(fid));
      return messaging;
    });
    return this.messaging;
  }
}
