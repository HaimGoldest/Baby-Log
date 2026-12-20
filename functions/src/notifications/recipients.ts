/** One `users/{userUid}/pushRegistrations/{docId}` document. */
export interface PushRegistration {
  userUid: string;
  docId: string;
  /** The Firebase Installation ID the browser receives messages on. */
  fid: string;
  /** When the user last registered this browser (server time); 0 when unknown. */
  updatedAtMs: number;
}

/** What recipient selection reads from, and prunes in, Firestore. */
export interface RecipientDirectory {
  /**
   * Each user's `babiesUids`, for the users whose profile exists. Users
   * without a profile are left out of the map.
   */
  babiesOf(userUids: readonly string[]): Promise<Map<string, string[]>>;
  /** Every push registration of these users. */
  registrationsOf(userUids: readonly string[]): Promise<PushRegistration[]>;
  deleteRegistrations(registrations: readonly PushRegistration[]): Promise<void>;
}

/** The baby's members, minus the authors of the update. */
export function candidateRecipients(
  usersUids: readonly string[],
  authors: ReadonlySet<string>,
): string[] {
  return [...new Set(usersUids)].filter((uid) => !authors.has(uid));
}

/**
 * Keeps the candidates who still list the baby on their profile. A user who
 * left it, or whose leaving was only half written, gets nothing.
 */
export function confirmMembership(
  candidates: readonly string[],
  babiesByUser: ReadonlyMap<string, readonly string[]>,
  babyId: string,
): string[] {
  return candidates.filter(
    (uid) => babiesByUser.get(uid)?.includes(babyId) ?? false,
  );
}

/**
 * One registration per browser to send to. Several users can register the
 * same browser (a shared device, or a sign-out whose cleanup failed); the
 * one who registered it last is the user signed in there now, so only that
 * user's copy counts:
 * - when a recipient holds the latest copy, the browser gets the message;
 * - when an author holds it (or ties with a recipient), the browser is
 *   skipped, so nobody is notified on the device they just wrote from.
 *
 * Only recipients' and authors' registrations are passed in, so a browser
 * now used by a third user, who is neither, is still sent to its recipient.
 */
export function selectTargets(
  recipientRegistrations: readonly PushRegistration[],
  authorRegistrations: readonly PushRegistration[],
): PushRegistration[] {
  const latest = new Map<string, { registration: PushRegistration; byAuthor: boolean }>();
  const consider = (registration: PushRegistration, byAuthor: boolean): void => {
    const current = latest.get(registration.fid);
    const newer =
      !current ||
      registration.updatedAtMs > current.registration.updatedAtMs ||
      (registration.updatedAtMs === current.registration.updatedAtMs && byAuthor);
    if (newer) {
      latest.set(registration.fid, { registration, byAuthor });
    }
  };

  recipientRegistrations.forEach((registration) => { consider(registration, false); });
  authorRegistrations.forEach((registration) => { consider(registration, true); });

  return [...latest.values()]
    .filter((entry) => !entry.byAuthor)
    .map((entry) => entry.registration);
}
