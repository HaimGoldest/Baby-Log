/**
 * Firestore paths of the notification pipeline. The first two mirror the web
 * app's gateways (`UserService.usersCollection`,
 * `BabiesService.babiesCollection`); all three are covered by
 * firestore.rules.
 */
export const USERS_COLLECTION = 'users';
export const BABIES_COLLECTION = 'babies';

/** `users/{uid}/pushRegistrations/{id}`: one document per browser. */
export const PUSH_REGISTRATIONS_COLLECTION = 'pushRegistrations';

/**
 * Where the emulator transport records the messages it would have sent. Only
 * written inside the Functions emulator; clients have no access to it.
 */
export const EMULATOR_PUSH_CAPTURES_COLLECTION = 'emulatorPushCaptures';
