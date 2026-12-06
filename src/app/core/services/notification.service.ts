import { Injectable, signal } from '@angular/core';
import NotificationStrings from '../../shared/strings/notification.strings';

export type NotificationType = 'success' | 'error' | 'info';

/** A button on a notification, such as "reload". */
export interface NotificationAction {
  label: string;
  run: () => void;
}

export interface AppNotification {
  id: number;
  type: NotificationType;
  title: string;
  message: string;
  /** Set on prompts only: shown as a button, and keeps the notification up. */
  action: NotificationAction | null;
}

/** What `prompt` takes: a notification that carries an action. */
export type NotificationPrompt = Omit<AppNotification, 'id' | 'action'> & {
  action: NotificationAction;
};

/**
 * Single sink for user-facing feedback.
 *
 * Components and services push messages here instead of deciding how to render
 * them; `NotificationHostComponent` is the only consumer and renders the
 * current stack once, globally.
 */
@Injectable({ providedIn: 'root' })
export class NotificationService {
  /** How long a notification stays on screen before auto-dismissing. */
  private static readonly DEFAULT_DURATION_MS = 6000;

  /** Oldest notifications are dropped once this many are on screen. */
  private static readonly MAX_VISIBLE = 3;

  private nextId = 0;
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();

  private readonly _notifications = signal<AppNotification[]>([]);
  public readonly notifications = this._notifications.asReadonly();

  public error(
    message: string,
    title: string = NotificationStrings.ERROR_TITLE
  ): number {
    return this.push({ type: 'error', title, message, action: null });
  }

  public success(
    message: string,
    title: string = NotificationStrings.SUCCESS_TITLE
  ): number {
    return this.push({ type: 'success', title, message, action: null });
  }

  public info(
    message: string,
    title: string = NotificationStrings.INFO_TITLE
  ): number {
    return this.push({ type: 'info', title, message, action: null });
  }

  /**
   * Shows a notification with an action button. Unlike the others it neither
   * times out nor gets pushed off the stack: it stays until the user acts on
   * it or dismisses it.
   */
  public prompt(prompt: NotificationPrompt): number {
    return this.push(prompt);
  }

  /** Removes a prompt and runs its action. */
  public runAction(id: number): void {
    const notification = this._notifications().find((n) => n.id === id);
    this.dismiss(id);
    notification?.action?.run();
  }

  public dismiss(id: number): void {
    this.clearTimer(id);
    this._notifications.update((current) => current.filter((n) => n.id !== id));
  }

  public clear(): void {
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers.clear();
    this._notifications.set([]);
  }

  private push(notification: Omit<AppNotification, 'id'>): number {
    const id = this.nextId++;
    const next = [...this._notifications(), { ...notification, id }];
    const dropped = this.overflow(next);

    dropped.forEach((n) => this.clearTimer(n.id));
    this._notifications.set(next.filter((n) => !dropped.includes(n)));
    if (!notification.action) this.scheduleDismiss(id);

    return id;
  }

  /** The oldest notifications beyond MAX_VISIBLE. Prompts are never dropped. */
  private overflow(list: AppNotification[]): AppNotification[] {
    const excess = list.length - NotificationService.MAX_VISIBLE;
    return excess > 0 ? list.filter((n) => !n.action).slice(0, excess) : [];
  }

  private scheduleDismiss(id: number): void {
    this.timers.set(
      id,
      setTimeout(
        () => this.dismiss(id),
        NotificationService.DEFAULT_DURATION_MS
      )
    );
  }

  private clearTimer(id: number): void {
    const timer = this.timers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.timers.delete(id);
    }
  }
}
