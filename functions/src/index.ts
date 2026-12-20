/**
 * Entry point of Baby-Log's Cloud Functions (2nd gen). Firebase deploys and
 * emulates exactly what this module exports; it exports no function yet.
 */
import { initializeApp } from 'firebase-admin/app';
import { setGlobalOptions } from 'firebase-functions/v2';

// Applies to every function defined after this call, so it stays first.
// europe-west1 is one of the regions of the eur3 multi-region that holds the
// Firestore database. The instance cap bounds cost for a family-sized app.
setGlobalOptions({ region: 'europe-west1', maxInstances: 5 });

// Uses the runtime's project and credentials; inside the emulator, the Admin
// SDK reaches the Auth and Firestore emulators through the environment.
initializeApp();
