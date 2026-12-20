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
  /**
   * Every registration of these browsers, whichever user holds it: in
   * Firestore, a collection-group query on `fid`.
   */
  registrationsOfFids(fids: readonly string[]): Promise<PushRegistration[]>;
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
 * same browser: a shared device, or one whose sign-out cleanup has not
 * landed yet (offline, the delete stays queued, and the next user gets the
 * same FID). The one who registered it last is the user signed in there now,
 * so only that copy counts:
 * - when a recipient holds the latest copy, the browser gets the message;
 * - when anyone else holds it, the browser is skipped: an author, so nobody
 *   is notified on the device they just wrote from, or a user outside the
 *   family, who must never see its updates;
 * - a tie with anyone but a recipient skips the browser too.
 *
 * @param copies Every user's registration of the candidate browsers
 *   (`registrationsOfFids`). A copy left out could hand a browser to the
 *   wrong user.
 * @param recipients The users to notify.
 */
export function selectTargets(
  copies: readonly PushRegistration[],
  recipients: ReadonlySet<string>,
): PushRegistration[] {
  const latest = new Map<string, { registration: PushRegistration; eligible: boolean }>();
  for (const registration of copies) {
    const eligible = recipients.has(registration.userUid);
    const current = latest.get(registration.fid);
    const newer =
      !current ||
      registration.updatedAtMs > current.registration.updatedAtMs ||
      (registration.updatedAtMs === current.registration.updatedAtMs && !eligible);
    if (newer) {
      latest.set(registration.fid, { registration, eligible });
    }
  }

  return [...latest.values()]
    .filter((entry) => entry.eligible)
    .map((entry) => entry.registration);
}
