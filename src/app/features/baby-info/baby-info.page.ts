import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { Clipboard } from '@angular/cdk/clipboard';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { BabiesStore } from '../../core/stores/babies/babies.store';
import { SessionStore } from '../../core/stores/session/session.store';
import { AppRoute } from '../../enums/app-route.enum';
import { Gender } from '../../enums/gender.enum';
import { BabyMeasurement } from '../../models/baby.model';
import { AppService } from '../../core/services/app.service';
import { OfflineError } from '../../core/firebase/fire-store-helper.service';
import BabyInfoStrings from './baby-info.strings';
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
  private notificationService = inject(NotificationService);

  /** The last image URL that failed to load; the avatar then shows an icon. */
  private readonly brokenImageUrl = signal<string | null>(null);

  /** Member photo URLs that failed to load; those avatars show the initial. */
  private readonly brokenMemberPhotos = signal<ReadonlySet<string>>(new Set());

  public strings = BabyInfoStrings;

  public baby = this.babiesStore.baby;

  /** While the shell shows its spinner, such as during a photo upload. */
  public readonly isLoading = this.appService.isLoading.asReadonly();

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
    if (!babyUid) return;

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

  public async deleteBaby(): Promise<void> {
    try {
      await this.sessionStore.removeBaby(this.baby());
      this.navigateAfterBabyDeletion();
    } catch {
      this.notificationService.error(NotificationStrings.DELETE_BABY_FAILED);
    }
  }

  public copyUIDToClipboard(): void {
    this.clipboard.copy(this.baby().uid);
    this.notificationService.success(this.strings.UID_COPIED);
  }

  private navigateAfterBabyDeletion(): void {
    this.router.navigate(['/', AppRoute.AddBaby]);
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
