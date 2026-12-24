import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  OnDestroy,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { encodePhoto } from '../../utils/photo-file';
import { AlertMessageComponent } from '../alert-message/alert-message.component';
import CameraCaptureDialogStrings from './camera-capture-dialog.strings';

/** The photo, ready to upload, or `browse` to choose a file instead. */
export type CameraCaptureResult = File | 'browse';

type CameraError = 'denied' | 'unavailable' | 'missing';
type CameraState = 'starting' | 'live' | 'encoding' | 'review' | CameraError;

/** Larger than the stored photo, so scaling down only sharpens it. */
const CAMERA_RESOLUTION: MediaTrackConstraints = {
  width: { ideal: 1280 },
  height: { ideal: 720 },
};

const ERROR_MESSAGES: Record<CameraError, string> = {
  denied: CameraCaptureDialogStrings.CAMERA_DENIED,
  unavailable: CameraCaptureDialogStrings.CAMERA_UNAVAILABLE,
  missing: CameraCaptureDialogStrings.CAMERA_MISSING,
};

/**
 * Takes a photo with the device's camera inside the app, for browsers that
 * ignore `<input capture>` (see PhotoPickerComponent). Closes with a
 * `CameraCaptureResult`, or `undefined` when cancelled.
 *
 * The camera runs only while its picture is on screen: it stops on capture, on
 * an error and when the dialog goes away, however that happens.
 */
@Component({
  selector: 'app-camera-capture-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatDialogModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    AlertMessageComponent,
  ],
  templateUrl: './camera-capture-dialog.component.html',
  styleUrl: './camera-capture-dialog.component.scss',
})
export class CameraCaptureDialogComponent implements OnDestroy {
  public readonly dialogRef =
    inject<MatDialogRef<CameraCaptureDialogComponent, CameraCaptureResult>>(
      MatDialogRef,
    );
  public readonly strings = CameraCaptureDialogStrings;

  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  private readonly primaryAction = viewChild<
    string,
    ElementRef<HTMLButtonElement>
  >('primaryAction', { read: ElementRef });

  public readonly state = signal<CameraState>('starting');
  public readonly stream = signal<MediaStream | null>(null);
  /** An object URL of the captured photo, while it is being reviewed. */
  public readonly photoUrl = signal<string | null>(null);

  public readonly errorMessage = computed<string | null>(
    () => ERROR_MESSAGES[this.state() as CameraError] ?? null,
  );

  /** Known only once the user has allowed the camera. */
  private readonly cameraIds = signal<string[]>([]);
  public readonly canSwitchCamera = computed(
    () => this.cameraIds().length > 1 && this.state() === 'live',
  );

  private cameraId: string | null = null;
  private photo: File | null = null;

  /**
   * Counts the camera starts, and the dialog's end. Permission can take the
   * user any time to give, so whatever arrives for an older number is dropped.
   */
  private session = 0;

  constructor() {
    this.startCamera();

    // Each step replaces the main button, which would drop keyboard focus.
    afterRenderEffect(() => {
      const state = this.state();
      if (state === 'starting' || state === 'encoding') return;
      this.primaryAction()?.nativeElement.focus();
    });
  }

  public ngOnDestroy(): void {
    this.session++;
    this.stopCamera();
    this.clearPhoto();
  }

  /** The first frame is in, so there is something to capture. */
  public onCameraReady(): void {
    if (this.state() === 'starting') this.state.set('live');
  }

  public async capture(): Promise<void> {
    const video = this.video()?.nativeElement;
    if (!video || this.state() !== 'live') return;

    const session = this.session;
    this.state.set('encoding');

    try {
      const encoding = encodePhoto(video, video.videoWidth, video.videoHeight);
      this.stopCamera();
      const photo = await encoding;
      if (session !== this.session) return;

      this.photo = photo;
      this.photoUrl.set(URL.createObjectURL(photo));
      this.state.set('review');
    } catch (error) {
      if (session === this.session) this.fail(error);
    }
  }

  public retake(): void {
    this.clearPhoto();
    this.startCamera(this.cameraId);
  }

  public usePhoto(): void {
    this.dialogRef.close(this.photo);
  }

  public switchCamera(): void {
    const ids = this.cameraIds();
    this.startCamera(ids[(ids.indexOf(this.cameraId) + 1) % ids.length]);
  }

  /** Opens the given camera, or the rear one (else any) when none is given. */
  private async startCamera(cameraId: string | null = null): Promise<void> {
    const session = ++this.session;
    this.stopCamera();
    this.stream.set(null);
    this.state.set('starting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          ...CAMERA_RESOLUTION,
          ...(cameraId
            ? { deviceId: { exact: cameraId } }
            : { facingMode: 'environment' }),
        },
      });
      if (session !== this.session) {
        stopTracks(stream);
        return;
      }

      const [track] = stream.getVideoTracks();
      // Unplugged, or its permission withdrawn. Our own stop() does not fire it.
      track.addEventListener('ended', () => {
        if (session === this.session) this.showError('unavailable');
      });
      this.cameraId = track.getSettings().deviceId ?? null;
      this.stream.set(stream);

      const devices = await navigator.mediaDevices.enumerateDevices();
      this.cameraIds.set(
        devices
          .filter((device) => device.kind === 'videoinput')
          .map((device) => device.deviceId),
      );
    } catch (error) {
      if (session === this.session) this.fail(error);
    }
  }

  private fail(error: unknown): void {
    console.warn('The camera could not take a photo:', error);
    this.showError(cameraErrorOf(error));
  }

  private showError(error: CameraError): void {
    this.stopCamera();
    this.stream.set(null);
    this.state.set(error);
  }

  private stopCamera(): void {
    stopTracks(this.stream());
  }

  private clearPhoto(): void {
    const url = this.photoUrl();
    if (url) URL.revokeObjectURL(url);
    this.photoUrl.set(null);
    this.photo = null;
  }
}

function stopTracks(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/** A dismissed permission prompt is reported like a refused one. */
function cameraErrorOf(error: unknown): CameraError {
  switch ((error as DOMException)?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'denied';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'missing';
    default:
      return 'unavailable';
  }
}
