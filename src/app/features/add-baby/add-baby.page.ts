import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { Router } from '@angular/router';

import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatNativeDateModule } from '@angular/material/core'; // required by MatDatepicker
import { MatRadioModule } from '@angular/material/radio';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';

import { OfflineError } from '../../core/firebase/fire-store-helper.service';
import { AppService } from '../../core/services/app.service';
import { NotificationService } from '../../core/services/notification.service';
import { BabiesStore } from '../../core/stores/babies/babies.store';
import { SessionStore } from '../../core/stores/session/session.store';
import { AppRoute } from '../../enums/app-route.enum';
import { Gender } from '../../enums/gender.enum';
import { PhotoPickerComponent } from '../../shared/components/photo-picker/photo-picker.component';
import AddBabyStrings from './add-baby.strings';

@Component({
  standalone: true,
  imports: [
    FormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatDatepickerModule,
    MatNativeDateModule,
    MatRadioModule,
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    PhotoPickerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-add-baby',
  templateUrl: './add-baby.page.html',
  styleUrls: ['./add-baby.page.scss'],
})
export class AddBabyPage {
  private appService = inject(AppService);
  private sessionStore = inject(SessionStore);
  private babiesStore = inject(BabiesStore);
  private router = inject(Router);
  private notificationService = inject(NotificationService);

  private readonly photoPicker = viewChild(PhotoPickerComponent);

  public readonly isNewBabyMode = signal(true);

  /**
   * Submitting has to wait for a chosen photo, which would otherwise be left
   * out, or an earlier one uploaded in its place. Read from the picker instead
   * of from an output: switching modes removes the picker, and it could then
   * no longer report that it is done.
   */
  public readonly isPreparingPhoto = computed(
    () => this.photoPicker()?.isPreparing() ?? false,
  );

  /**
   * Whether a submission is under way. Each one creates a baby, so a second
   * click must not start another. Kept here rather than read from
   * `AppService.isLoading`, which the session store also switches off.
   */
  public readonly isSubmitting = signal(false);

  /**
   * A signal, not a plain field: it is set from a rejected promise, long after
   * the submit event that marked this OnPush view dirty. A plain field written
   * there is never picked up, so the message only surfaced on the next
   * interaction. A signal marks the view itself, whatever the context.
   */
  public readonly errorMessage = signal<string | null>(null);
  public selectedImage: File | null = null;
  public readonly imagePreview = signal<string | null>(null);
  public strings = AddBabyStrings;

  public onSwitchMode(): void {
    this.isNewBabyMode.update((isNew) => !isNew);
    this.clearErrorMessage();
  }

  /** Bound to the form's `input` event, so editing any field dismisses it. */
  public clearErrorMessage(): void {
    this.errorMessage.set(null);
  }

  /**
   * Only previewed here: it is uploaded on submit, once the baby exists. The
   * preview has no loading state, since the picker already made the photo small
   * and it reads in milliseconds.
   */
  public onPhotoPicked(photo: File): void {
    this.selectedImage = photo;

    const reader = new FileReader();
    reader.onload = () => {
      // Reads can finish out of order: a slow read of an earlier pick must
      // not replace the preview of the file that is actually selected.
      if (this.selectedImage === photo) {
        this.imagePreview.set(reader.result as string);
      }
    };
    reader.readAsDataURL(photo);
  }

  public async onSubmit(form: NgForm): Promise<void> {
    // Checked here too: a second click can come before the button is disabled.
    if (this.isSubmitting()) return;
    if (!form.valid || this.isPreparingPhoto()) return;

    // Offline, Firestore would queue a new baby and settle only on reconnect:
    // the page would hang, and after a reload the baby would be saved but
    // missing from the user's list.
    if (!navigator.onLine) {
      this.showErrorMessage(this.strings.CONNECTION_REQUIRED);
      return;
    }

    this.isSubmitting.set(true);
    this.clearErrorMessage();
    this.appService.isLoading.set(true);

    try {
      const added = this.isNewBabyMode()
        ? await this.addNewBaby(form)
        : await this.addExistingBaby(form);

      // Navigation moved out of SessionStore: the store performs the data
      // operation and this page decides where to go once it succeeded. Doing
      // it here also means the image upload finishes before we leave, which
      // the store-side navigation used to cut short.
      if (added) {
        await this.router.navigate(['/', AppRoute.BabyEventPreferences]);
      }
    } catch {
      this.showErrorMessage(this.strings.ADD_BABY_FAILED);
    } finally {
      this.appService.isLoading.set(false);
      this.isSubmitting.set(false);
    }
  }

  /** Resolves to whether the baby was actually added, which gates navigation. */
  private async addNewBaby(form: NgForm): Promise<boolean> {
    const name = form.value.name;
    const birthDate = form.value.birthDate;
    const gender = form.value.gender as Gender;

    try {
      await this.sessionStore.addNewBaby({
        name: name,
        birthDate: birthDate,
        gender: gender,
        imageUrl: null,
      });

      if (this.selectedImage && this.babiesStore.baby()) {
        await this.uploadBabyImage();
      }

      return true;
    } catch {
      this.showErrorMessage(this.strings.ADD_BABY_FAILED);
      return false;
    }
  }

  private async addExistingBaby(form: NgForm): Promise<boolean> {
    const uid = form.value.uid;
    try {
      await this.sessionStore.addExistingBaby(uid);
      return true;
    } catch {
      this.showErrorMessage(this.strings.ADD_EXISTING_BABY_FAILED);
      return false;
    }
  }

  /**
   * A failure here is a notification, not an inline message: the baby is saved
   * by now, so the page is left either way and its own message with it.
   */
  private async uploadBabyImage(): Promise<void> {
    const baby = this.babiesStore.baby();
    try {
      await this.babiesStore.uploadImage(baby.uid, this.selectedImage);
    } catch (error) {
      this.notificationService.error(
        error instanceof OfflineError
          ? this.strings.UPLOAD_IMAGE_OFFLINE
          : this.strings.UPLOAD_IMAGE_FAILED,
      );
      console.error('Error uploading baby image:', error);
    }
  }

  private showErrorMessage(message: string): void {
    // todo - use generic error dialog component
    //
    // No auto-dismiss timer: overlapping timers from repeated attempts used to
    // clear a newer message on an older one's schedule. It stays until the
    // user edits the form or submits again.
    this.errorMessage.set(message);
  }
}
