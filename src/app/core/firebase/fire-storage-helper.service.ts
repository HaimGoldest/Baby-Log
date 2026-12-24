import {
  Injectable,
  inject,
  EnvironmentInjector,
  runInInjectionContext,
} from '@angular/core';
import {
  Storage,
  ref,
  uploadBytes,
  getDownloadURL,
  deleteObject,
  StorageError,
} from '@angular/fire/storage';
import { OfflineError } from './fire-store-helper.service';

@Injectable({ providedIn: 'root' })
export class FireStorageHelperService {
  private storage = inject(Storage);
  private env = inject(EnvironmentInjector);

  /**
   * Upload a file, return its download URL. Uploads are not queued while
   * offline: this rejects with `OfflineError` straight away when the browser
   * reports no network.
   */
  public async uploadFile(path: string, file: File): Promise<string> {
    return runInInjectionContext(this.env, async () => {
      if (!navigator.onLine) {
        throw new OfflineError(`Offline, cannot upload ${path}.`);
      }

      const r = ref(this.storage, path);
      await uploadBytes(r, file, { contentType: file.type });
      console.log('File uploaded successfully:', path);
      return await getDownloadURL(r);
    });
  }

  /** Get download URL or null if missing. */
  public async getFileUrl(path: string): Promise<string | null> {
    return runInInjectionContext(this.env, async () => {
      const r = ref(this.storage, path);
      try {
        return await getDownloadURL(r);
      } catch (e: unknown) {
        if (e instanceof StorageError && e.code === 'storage/object-not-found') {
          console.warn('File not found:', path);
          return null;
        }
        console.error('Error retrieving file URL:', e);
        throw e;
      }
    });
  }

  /** Delete a file by path. */
  public async deleteFile(path: string): Promise<void> {
    return runInInjectionContext(this.env, async () => {
      const r = ref(this.storage, path);
      try {
        await deleteObject(r);
        console.log('File deleted successfully:', path);
      } catch (e: unknown) {
        if (e instanceof StorageError && e.code === 'storage/object-not-found') {
          console.warn('File not found for deletion:', path);
          return;
        }
        console.error('Error deleting file:', e);
        throw e;
      }
    });
  }
}
