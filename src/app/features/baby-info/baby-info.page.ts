import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { Clipboard } from '@angular/cdk/clipboard';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { BabiesStore } from '../../core/stores/babies/babies.store';
import { SessionStore } from '../../core/stores/session/session.store';
import { AppRoute, HOME_ROUTE } from '../../enums/app-route.enum';
import { Gender } from '../../enums/gender.enum';
import { Baby, BabyMeasurement } from '../../models/baby.model';
import { AppService } from '../../core/services/app.service';
import { OfflineError } from '../../core/firebase/fire-store-helper.service';
import BabyInfoStrings from './baby-info.strings';
import { ConfirmDialogService } from '../../core/services/confirm-dialog.service';
import { NotificationService } from '../../core/services/notification.service';
import NotificationStrings from '../../shared/strings/notification.strings';
import { PhotoPickerComponent } from '../../shared/components/photo-picker/photo-picker.component';
import { formatBabyAge } from './baby-age';
import { BabyMembersService } from './services/baby-members.service';

type MeasurementKey = 'weight' | 'height' | 'headMeasure';

/** One column of the profile card's latest-measurements strip. */
export interface MeasurementSummary {
  label: string;
  unit: string;
  value: number | null;
  date: Date | null;
}

@Component({
  standalone: true,
  imports: [
    DatePipe,
    MatIconModule,
    MatButtonModule,
    MatCardModule,
    PhotoPickerComponent,
  ],
  selector: 'app-baby-info',
  templateUrl: './baby-info.page.html',
  styleUrls: ['./baby-info.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Scoped to the page, so the members' profile listeners close with it.
  providers: [BabyMembersService],
})
export class BabyInfoPage {
  private appService = inject(AppService);
  private babiesStore = inject(BabiesStore);
  private sessionStore = inject(SessionStore);
  private membersService = inject(BabyMembersService);
  private router = inject(Router);
  private clipboard = inject(Clipboard);
  private confirmDialog = inject(ConfirmDialogService);
  private notificationService = inject(NotificationService);
  private destroyRef = inject(DestroyRef);

  private readonly photoPicker = viewChild(PhotoPickerComponent);

  /** The last image URL that failed to load; the avatar then shows an icon. */
  private readonly brokenImageUrl = signal<string | null>(null);

  /** Member photo URLs that failed to load; those avatars show the initial. */
  private readonly brokenMemberPhotos = signal<ReadonlySet<string>>(new Set());

  public strings = BabyInfoStrings;

  public baby = this.babiesStore.baby;

  /**
   * Whether the baby is being deleted or left. Kept here rather than read from
   * `AppService.isLoading`, which the session store also switches off.
   */
  private readonly isDeleting = signal(false);

  /**
   * Locks everything on the page that changes the baby while one such change,
   * a photo upload or the delete, is under way.
   */
  public readonly isBusy = computed(
    () => this.appService.isLoading() || this.isDeleting(),
  );

  /**
   * Also waits for a chosen photo that is still being prepared: its upload
   * would otherwise start in the middle of the delete.
   */
  public readonly isDeleteDisabled = computed(
    () => this.isBusy() || (this.photoPicker()?.isPreparing() ?? false),
  );

  /**
   * Whether removing the baby only ends this user's access, because other
   * users are linked to it, rather than deleting it for good.
   */
  private readonly isLeaving = computed(() =>
    this.babiesStore.hasOtherUsers(this.sessionStore.user()?.uid),
  );

  /** "Remove" when the user would only leave the baby, "delete" otherwise. */
  public readonly deleteLabel = computed(() =>
    this.isLeaving()
      ? this.strings.LEAVE_BABY
      : this.strings.DELETE_BABY,
  );

  public readonly imageUrl = computed(() => {
    const url = this.baby()?.imageUrl;
    return url && url !== this.brokenImageUrl() ? url : null;
  });

  public readonly age = computed(() => {
    const baby = this.baby();
    return baby ? formatBabyAge(baby.birthDate, baby.gender) : '';
  });

  public readonly genderLabel = computed(() =>
    this.baby()?.gender === Gender.Female
      ? this.strings.FEMALE
      : this.strings.MALE,
  );

  /**
   * The most recent value of each measurement, each with its own date, since a
   * record can hold only some of the three. Null when nothing was measured.
   */
  public readonly measurementSummary = computed<MeasurementSummary[] | null>(
    () => {
      const measurements = this.baby()?.measurementsData ?? [];
      if (measurements.length === 0) return null;

      return [
        {
          label: this.strings.WEIGHT,
          unit: this.strings.KG,
          ...latestOf(measurements, 'weight'),
        },
        {
          label: this.strings.HEIGHT,
          unit: this.strings.CM,
          ...latestOf(measurements, 'height'),
        },
        {
          label: this.strings.HEAD,
          unit: this.strings.CM,
          ...latestOf(measurements, 'headMeasure'),
        },
      ];
    },
  );

  /** The users linked to the baby, without photos that failed to load. */
  public readonly members = computed(() => {
    const broken = this.brokenMemberPhotos();
    return this.membersService
      .members()
      .map((member) =>
        member.photoUrl && broken.has(member.photoUrl)
          ? { ...member, photoUrl: null }
          : member,
      );
  });

  public onImageError(url: string): void {
    this.brokenImageUrl.set(url);
  }

  public onMemberPhotoError(url: string): void {
    this.brokenMemberPhotos.update((urls) => new Set(urls).add(url));
  }

  public async onPhotoPicked(photo: File): Promise<void> {
    const babyUid = this.baby()?.uid;
    if (!babyUid || this.isBusy()) return;

    this.appService.isLoading.set(true);
    try {
      await this.babiesStore.uploadImage(babyUid, photo);
      this.notificationService.success(this.strings.IMAGE_UPDATED);
    } catch (error) {
      this.notificationService.error(
        error instanceof OfflineError
          ? NotificationStrings.PHOTO_CONNECTION_REQUIRED
          : this.strings.IMAGE_UPDATE_FAILED,
      );
      console.error('Error uploading baby image:', error);
    } finally {
      this.appService.isLoading.set(false);
    }
  }

  /**
   * Asks, then deletes the baby, or only leaves it while other users share it.
   */
  public async deleteBaby(): Promise<void> {
    const baby = this.baby();
    if (!baby || this.isDeleteDisabled()) return;

    const isLeaving = this.isLeaving();
    if (!(await this.confirmDeletion(baby, isLeaving))) return;

    // Another baby was opened, or a change started, while the dialog was up.
    if (this.baby()?.uid !== baby.uid || this.isDeleteDisabled()) return;

    // Another user joined or left while the dialog was up, so going on would
    // do something other than what was confirmed. Ask again.
    if (this.isLeaving() !== isLeaving) return this.deleteBaby();

    this.isDeleting.set(true);
    this.appService.isLoading.set(true);
    try {
      if (await this.removeBaby(baby, isLeaving)) {
        await this.navigateAfterBabyDeletion();
      }
    } finally {
      this.appService.isLoading.set(false);
      this.isDeleting.set(false);
    }
  }

  public copyUIDToClipboard(): void {
    this.clipboard.copy(this.baby().uid);
    this.notificationService.success(this.strings.UID_COPIED);
  }

  private confirmDeletion(baby: Baby, isLeaving: boolean): Promise<boolean> {
    const texts = isLeaving
      ? {
          title: this.strings.LEAVE_TITLE,
          message: this.strings.LEAVE_MESSAGE,
          confirmLabel: this.strings.LEAVE_CONFIRM,
        }
      : {
          title: this.strings.DELETE_BABY,
          message: this.strings.DELETE_MESSAGE,
          confirmLabel: this.strings.DELETE_CONFIRM,
        };

    return this.confirmDialog.confirm(
      { ...texts, detail: baby.name, danger: true },
      this.destroyRef,
    );
  }

  /** Returns whether the baby was removed; a failure is reported here. */
  private async removeBaby(baby: Baby, isLeaving: boolean): Promise<boolean> {
    try {
      await this.sessionStore.removeBaby(baby);
      return true;
    } catch (error) {
      const failure = isLeaving
        ? NotificationStrings.LEAVE_BABY_FAILED
        : NotificationStrings.DELETE_BABY_FAILED;
      this.notificationService.error(
        error instanceof OfflineError
          ? NotificationStrings.CONNECTION_REQUIRED
          : failure,
      );
      return false;
    }
  }

  /** The store has already selected another of the user's babies, if any. */
  private navigateAfterBabyDeletion(): Promise<boolean> {
    return this.router.navigate([
      '/',
      this.baby() ? HOME_ROUTE : AppRoute.AddBaby,
    ]);
  }
}

function latestOf(
  measurements: BabyMeasurement[],
  key: MeasurementKey,
): Pick<MeasurementSummary, 'value' | 'date'> {
  let latest: BabyMeasurement | null = null;

  for (const measurement of measurements) {
    if (measurement[key] === null || measurement[key] === undefined) continue;
    if (!latest || measurement.date.getTime() > latest.date.getTime()) {
      latest = measurement;
    }
  }

  return { value: latest?.[key] ?? null, date: latest?.date ?? null };
}
