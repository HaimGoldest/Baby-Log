/**
 * `users/{uid}/pushRegistrations/{id}`: one browser that receives the user's
 * push notifications. The id is the hex SHA-256 of `fid`, so the installation
 * ID never appears in a document path.
 *
 * Written by `PushNotificationsService`. The Cloud Function `onBabyUpdated`
 * (`functions/src/notifications/`) reads these documents to notify a baby's
 * other members, and deletes the ones FCM reports gone. `firestore.rules`
 * allows exactly these fields.
 */
export interface PushRegistration {
  /** The Firebase Installation ID FCM delivers this browser's messages to. */
  fid: string;
  /**
   * The server time of the last write; the rules accept no other value. When
   * several users register one browser, the function follows the latest.
   */
  updatedAt: Date;
  /** The browser, to tell a user's devices apart; at most 512 characters. */
  userAgent?: string;
  /** The site that registered; at most 256 characters. */
  origin?: string;
}
