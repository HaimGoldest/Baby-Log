import {
  DOCUMENT,
  DestroyRef,
  Injectable,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SwUpdate, VersionEvent } from '@angular/service-worker';
import { filter, fromEvent, throttleTime } from 'rxjs';
import {
  NotificationService,
  NotificationType,
} from '../services/notification.service';
import NotificationStrings from '../../shared/strings/notification.strings';

/**
 * Tells the user when a new version of the app is ready, and reloads into it
 * on their tap.
 *
 * The service worker downloads a new version in the background while the page
 * keeps running the old one. Reloading is left to the user, since it could
 * interrupt a form; it never loses data, because Firestore keeps pending
 * writes in IndexedDB and sends them after the reload.
 *
 * The worker checks for updates on every launch, but an installed app is
 * resumed far more often than launched, so this also checks whenever the app
 * returns to the foreground, at most once per `RESUME_CHECK_INTERVAL_MS`.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdateService {
  private static readonly RESUME_CHECK_INTERVAL_MS = 30 * 60 * 1000;

  private readonly swUpdate = inject(SwUpdate);
  private readonly notificationService = inject(NotificationService);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  /** The reload prompt last shown, so that only one is ever on screen. */
  private readonly promptId = signal<number | null>(null);
  private readonly isPromptShown = computed(() =>
    this.notificationService
      .notifications()
      .some((notification) => notification.id === this.promptId()),
  );

  constructor() {
    if (!this.swUpdate.isEnabled) return;

    this.watchVersionUpdates();
    this.watchUnrecoverableState();
    this.checkOnResume();
  }

  private watchVersionUpdates(): void {
    this.swUpdate.versionUpdates
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => this.onVersionEvent(event));
  }

  private onVersionEvent(event: VersionEvent): void {
    if (event.type === 'VERSION_READY') {
      this.promptReload(
        'info',
        NotificationStrings.UPDATE_READY_TITLE,
        NotificationStrings.UPDATE_READY,
      );
    } else if (event.type === 'VERSION_INSTALLATION_FAILED') {
      console.error('Failed to install a new app version:', event.error);
    }
  }

  /**
   * The worker can no longer serve this version (its cached files were
   * evicted, for one), and only a reload recovers.
   */
  private watchUnrecoverableState(): void {
    this.swUpdate.unrecoverable
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() =>
        this.promptReload(
          'error',
          NotificationStrings.RELOAD_REQUIRED_TITLE,
          NotificationStrings.RELOAD_REQUIRED,
        ),
      );
  }

  private checkOnResume(): void {
    fromEvent(this.document, 'visibilitychange')
      .pipe(
        filter(() => this.document.visibilityState === 'visible'),
        throttleTime(AppUpdateService.RESUME_CHECK_INTERVAL_MS),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.checkForUpdate());
  }

  private checkForUpdate(): void {
    this.swUpdate.checkForUpdate().catch(() => {
      // Offline or unreachable: the next resume or launch checks again.
    });
  }

  private promptReload(
    type: NotificationType,
    title: string,
    message: string,
  ): void {
    if (this.isPromptShown()) return;

    const id = this.notificationService.prompt({
      type,
      title,
      message,
      action: { label: NotificationStrings.RELOAD, run: () => this.reload() },
    });
    this.promptId.set(id);
  }

  private reload(): void {
    this.document.location.reload();
  }
}
