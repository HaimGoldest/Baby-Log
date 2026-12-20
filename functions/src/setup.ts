/**
 * Runtime set-up shared by every function. index.ts imports it before any
 * function module, because a function reads the global options when it is
 * defined, at import time.
 */
import { initializeApp } from 'firebase-admin/app';
import { setGlobalOptions } from 'firebase-functions/v2';

// europe-west1 is one of the regions of the eur3 multi-region that holds the
// Firestore database. The instance cap bounds cost for a family-sized app.
setGlobalOptions({ region: 'europe-west1', maxInstances: 5 });

// Uses the runtime's project and credentials; inside the emulator, the Admin
// SDK reaches the Auth and Firestore emulators through the environment.
initializeApp();
