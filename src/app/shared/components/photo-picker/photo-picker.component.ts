import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { fromEvent, Observable, of, startWith, switchMap } from 'rxjs';
import { NotificationService } from '../../../core/services/notification.service';
import NotificationStrings from '../../strings/notification.strings';
import { preparePhoto } from '../../utils/photo-file';
import type { CameraCaptureResult } from '../camera-capture-dialog/camera-capture-dialog.component';
import PhotoPickerStrings from './photo-picker.strings';

/**
 * A button for choosing one photo, which it emits ready to upload (see
 * `preparePhoto`). While it prepares the photo, the button is disabled and
 * says so. A file that is not an image is reported here and never emitted.
 *
 * With a camera on the device the button opens a menu: take a photo, or choose
 * one from the device. Without one, or when that is uncertain, it goes straight
 * to the file picker. Phones and tablets take the photo in their own camera
 * app; desktop browsers, which cannot open one, get the in-app camera dialog.
 */
@Component({
  selector: 'app-photo-picker',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatButtonModule,
    MatIconModule,
    MatMenuModule,
    MatProgressSpinnerModule,
  ],
  templateUrl: './photo-picker.component.html',
  styleUrl: './photo-picker.component.scss',
  host: { '[class.preparing]': 'isPreparing()' },
})
export class PhotoPickerComponent {
  public readonly label = input.required<string>();
  public readonly icon = input('photo_camera');
  public readonly disabled = input(false);
  /**
   * For a page that uploads at once: while offline it reports so instead of
   * letting the user take a photo that cannot be saved.
   */
  public readonly requiresConnection = input(false);

  public readonly picked = output<File>();

  private dialog = inject(MatDialog);
  private notificationService = inject(NotificationService);
  private destroyRef = inject(DestroyRef);

  private readonly fileInput =
    viewChild.required<ElementRef<HTMLInputElement>>('fileInput');
  private readonly cameraInput =
    viewChild.required<ElementRef<HTMLInputElement>>('cameraInput');

  public readonly strings = PhotoPickerStrings;

  /**
   * Followed from the start rather than checked on click: a browser opens a
   * file picker only straight from the user's click, not after a wait.
   */
  public readonly hasCamera = toSignal(watchForCamera(), {
    initialValue: false,
  });

  private readonly _isPreparing = signal(false);
  /**
   * Whether a chosen photo is still on its way to `picked`. A form that holds
   * the picker reads this to wait for the photo before it submits.
   */
  public readonly isPreparing = this._isPreparing.asReadonly();

  public readonly isDisabled = computed(
    () => this.disabled() || this.isPreparing(),
  );
  public readonly buttonLabel = computed(() =>
    this.isPreparing() ? this.strings.PREPARING : this.label(),
  );

  public openFilePicker(): void {
    if (this.canPick()) this.fileInput().nativeElement.click();
  }

  public openCamera(): void {
    if (!this.canPick()) return;

    if (opensCameraApp()) {
      this.cameraInput().nativeElement.click();
    } else {
      this.openCameraDialog();
    }
  }

  public async onFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    // An input that keeps its value stays silent when the same file is chosen
    // again, which is what a user does after a failure.
    input.value = '';
    if (!file) return;

    this._isPreparing.set(true);
    try {
      const photo = await preparePhoto(file);
      // An output must not emit once its component is gone.
      if (!this.destroyRef.destroyed) this.picked.emit(photo);
    } catch (error) {
      console.warn('The chosen file could not be read as an image:', error);
      this.notificationService.error(this.strings.INVALID_FILE);
    } finally {
      this._isPreparing.set(false);
    }
  }

  private canPick(): boolean {
    if (!this.requiresConnection() || navigator.onLine) return true;

    this.notificationService.error(
      NotificationStrings.PHOTO_CONNECTION_REQUIRED,
    );
    return false;
  }

  private async openCameraDialog(): Promise<void> {
    const { CameraCaptureDialogComponent } = await import(
      '../camera-capture-dialog/camera-capture-dialog.component'
    );
    if (this.destroyRef.destroyed) return;

    const dialogRef = this.dialog.open<
      InstanceType<typeof CameraCaptureDialogComponent>,
      void,
      CameraCaptureResult
    >(CameraCaptureDialogComponent, {
      width: '90vw',
      maxWidth: '480px',
      // The dialog focuses its main button once there is something to do. The
      // default, the first button, could come later and move focus to Cancel.
      autoFocus: 'dialog',
    });

    // Material closes a dialog on Back, but not when the router moves on by
    // itself, which would leave the camera running over another page.
    const stopWatching = this.destroyRef.onDestroy(() => dialogRef.close());

    // Before, not after, it has closed: the page can be clicked again while the
    // dialog fades out, and a form must not be submitted without the photo.
    dialogRef
      .beforeClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result) => {
        stopWatching();
        if (result === 'browse') {
          this.openFilePicker();
        } else if (result) {
          this.picked.emit(result);
        }
      });
  }
}

/**
 * Whether the device has a camera, now and whenever one is plugged in or
 * removed. Never asks for permission: before it is given, browsers still list
 * one nameless entry per kind of device. False where cameras are out of reach,
 * such as on a page not served over HTTPS.
 */
function watchForCamera(): Observable<boolean> {
  const mediaDevices = navigator.mediaDevices;
  if (!mediaDevices?.enumerateDevices) return of(false);

  return fromEvent(mediaDevices, 'devicechange').pipe(
    startWith(null),
    switchMap(() =>
      mediaDevices.enumerateDevices().then(
        (devices) => devices.some((device) => device.kind === 'videoinput'),
        () => false,
      ),
    ),
  );
}

/**
 * Whether `<input capture>` opens the device's camera app. Browsers that ignore
 * the attribute, which is every desktop one today, do not define the property.
 */
function opensCameraApp(): boolean {
  return 'capture' in HTMLInputElement.prototype;
}
