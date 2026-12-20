import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import {
  MatSlideToggleChange,
  MatSlideToggleModule,
} from '@angular/material/slide-toggle';
import {
  PushNotificationsService,
  PushStatus,
} from '../../../../core/pwa/push-notifications.service';
import { NotificationService } from '../../../../core/services/notification.service';
import {
  AlertMessageComponent,
  AlertType,
} from '../../../../shared/components/alert-message/alert-message.component';
import PushNotificationsPanelStrings from './push-notifications-panel.strings';

/**
 * Colours the summary pill (`data-tone`): `on` as success, `blocked` as a
 * warning, and `off` and `unavailable` alike in a neutral tone, since both
 * mean nothing is received.
 */
type SummaryTone = 'on' | 'off' | 'blocked' | 'unavailable';

interface PushSummary {
  label: string;
  tone: SummaryTone;
}

interface PushNotice {
  type: AlertType;
  title: string;
  message: string;
}

const SUMMARIES: Record<PushStatus, PushSummary> = {
  on: { label: PushNotificationsPanelStrings.STATUS_ON, tone: 'on' },
  off: { label: PushNotificationsPanelStrings.STATUS_OFF, tone: 'off' },
  denied: {
    label: PushNotificationsPanelStrings.STATUS_DENIED,
    tone: 'blocked',
  },
  unsupported: {
    label: PushNotificationsPanelStrings.STATUS_UNSUPPORTED,
    tone: 'unavailable',
  },
  'ios-install': {
    label: PushNotificationsPanelStrings.STATUS_INSTALL,
    tone: 'unavailable',
  },
  'no-service-worker': {
    label: PushNotificationsPanelStrings.STATUS_UNAVAILABLE,
    tone: 'unavailable',
  },
};

/** Why push cannot be turned on, for every status that has a reason. */
const NOTICES: Partial<Record<PushStatus, PushNotice>> = {
  denied: {
    type: 'warning',
    title: PushNotificationsPanelStrings.DENIED_TITLE,
    message: PushNotificationsPanelStrings.DENIED_MESSAGE,
  },
  'ios-install': {
    type: 'info',
    title: PushNotificationsPanelStrings.INSTALL_TITLE,
    message: PushNotificationsPanelStrings.INSTALL_MESSAGE,
  },
  unsupported: {
    type: 'info',
    title: PushNotificationsPanelStrings.UNSUPPORTED_TITLE,
    message: PushNotificationsPanelStrings.UNSUPPORTED_MESSAGE,
  },
  'no-service-worker': {
    type: 'info',
    title: PushNotificationsPanelStrings.UNAVAILABLE_TITLE,
    message: PushNotificationsPanelStrings.UNAVAILABLE_MESSAGE,
  },
};

/**
 * The preferences page's push notifications panel. Unlike the page's other
 * settings, it is not part of the page's draft: the toggle applies at once,
 * and to this browser only, so it never shows the page's Save bar.
 */
@Component({
  selector: 'app-push-notifications-panel',
  standalone: true,
  imports: [
    AlertMessageComponent,
    MatExpansionModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSlideToggleModule,
  ],
  templateUrl: './push-notifications-panel.component.html',
  styleUrl: './push-notifications-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PushNotificationsPanelComponent {
  private readonly pushNotifications = inject(PushNotificationsService);
  private readonly notificationService = inject(NotificationService);

  public readonly strings = PushNotificationsPanelStrings;
  public readonly status = this.pushNotifications.status;
  public readonly isEnabled = this.pushNotifications.isEnabled;
  public readonly isBusy = this.pushNotifications.isBusy;

  /**
   * The toggle shows wherever push can work, disabled while it is blocked;
   * otherwise the notice explains why push is not available.
   */
  public readonly hasToggle = computed(() =>
    (['on', 'off', 'denied'] as PushStatus[]).includes(this.status()),
  );
  public readonly summary = computed(() => SUMMARIES[this.status()]);
  public readonly notice = computed(() => NOTICES[this.status()] ?? null);

  constructor() {
    // Loads the messaging SDK, which can still rule push out (cookies or
    // IndexedDB blocked), so the panel shows that before any tap.
    void this.pushNotifications.checkSupport();
  }

  public async toggle(change: MatSlideToggleChange): Promise<void> {
    try {
      if (change.checked) {
        await this.pushNotifications.enable();
      } else {
        await this.pushNotifications.disable();
      }
    } catch (err) {
      console.error('Failed to turn on push notifications:', err);
      this.notificationService.error(this.strings.ENABLE_FAILED);
    } finally {
      // The toggle flips itself on tap. Put it back in step with the outcome,
      // which stays off when the prompt is dismissed or turning on fails.
      change.source.checked = this.isEnabled();
    }
  }
}
