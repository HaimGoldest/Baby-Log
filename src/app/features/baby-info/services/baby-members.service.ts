import { computed, inject, Injectable, Signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import {
  catchError,
  combineLatest,
  map,
  Observable,
  of,
  ReplaySubject,
  share,
  startWith,
  switchMap,
  timer,
} from 'rxjs';
import { UserService } from '../../../core/services/user.service';
import { BabiesStore } from '../../../core/stores/babies/babies.store';
import { SessionStore } from '../../../core/stores/session/session.store';
import { User } from '../../../models/user.model';

/**
 * `loading` until a user's profile first arrives. `unavailable` when it
 * cannot be read: the document is missing or denied, or it was never cached
 * and the app is offline.
 */
export type BabyMemberStatus = 'loading' | 'ready' | 'unavailable';

/** One user linked to the selected baby, as the members card shows them. */
export interface BabyMember {
  uid: string;
  status: BabyMemberStatus;
  /** Name, email and initial are empty unless the status is `ready`. */
  name: string;
  email: string;
  /** The name's first letter, shown in the avatar when there is no photo. */
  initial: string;
  photoUrl: string | null;
  isMe: boolean;
}

/**
 * The users linked to the selected baby, kept live. The baby's `usersUids`
 * says who they are, and one listener per other user supplies the profile;
 * the signed-in user's own row comes from SessionStore, so it needs no read
 * and works offline.
 *
 * Provided by BabyInfoPage rather than in root, so the listeners exist only
 * while that page is open.
 */
@Injectable()
export class BabyMembersService {
  private babiesStore = inject(BabiesStore);
  private sessionStore = inject(SessionStore);
  private userService = inject(UserService);

  private readonly myUid = computed(
    () => this.sessionStore.user()?.uid ?? null,
  );

  /**
   * The baby's users without duplicates, in the order they joined. Compared
   * by content: every baby snapshot, such as one for a new event, carries a
   * new array, which would otherwise re-attach every listener below.
   */
  private readonly memberUids = computed(
    () => [...new Set(this.babiesStore.baby()?.usersUids ?? [])],
    { equal: sameUids },
  );

  private readonly otherUids = computed(
    () => this.memberUids().filter((uid) => uid !== this.myUid()),
    { equal: sameUids },
  );

  /** One shared stream per user, kept for the page's lifetime. */
  private readonly memberStreams = new Map<string, Observable<BabyMember>>();

  /** The other users' rows as their listeners deliver them. */
  private readonly otherMembers = toSignal(
    toObservable(this.otherUids).pipe(
      // switchMap detaches the listeners of users who are no longer linked.
      switchMap((uids) =>
        uids.length > 0
          ? combineLatest(uids.map((uid) => this.memberStream(uid)))
          : of<BabyMember[]>([]),
      ),
    ),
    { initialValue: [] },
  );

  /** The signed-in user's row, or null when the baby does not list them. */
  private readonly me = computed<BabyMember | null>(() => {
    const user = this.sessionStore.user();
    if (!user || !this.memberUids().includes(user.uid)) return null;

    const photoUrl = this.sessionStore.userimageUrl() ?? user.photoUrl ?? null;
    return toMember(user.uid, user, true, photoUrl);
  });

  /** The signed-in user first, then the others in the order they joined. */
  public readonly members: Signal<BabyMember[]> = computed(() => {
    const delivered = new Map(
      this.otherMembers().map((member) => [member.uid, member]),
    );

    // Rows follow the baby's current list at once, so a user who left
    // disappears straight away and one who joined shows as loading until
    // their listener delivers.
    const others = this.otherUids().map(
      (uid) => delivered.get(uid) ?? pendingMember(uid, 'loading'),
    );

    const me = this.me();
    return me ? [me, ...others] : others;
  });

  /**
   * A user's row stream, shared, with its reset delayed by a tick. When the
   * list changes, switchMap drops the old subscription and makes the new one
   * in the same tick, so a user who is still linked keeps their listener and
   * their last row instead of flashing back to loading; a user who left is
   * detached once the tick passes.
   */
  private memberStream(uid: string): Observable<BabyMember> {
    let stream = this.memberStreams.get(uid);
    if (!stream) {
      stream = this.watchMember(uid).pipe(
        share({
          connector: () => new ReplaySubject<BabyMember>(1),
          resetOnRefCountZero: () => timer(0),
        }),
      );
      this.memberStreams.set(uid, stream);
    }
    return stream;
  }

  private watchMember(uid: string): Observable<BabyMember> {
    return this.userService.watch(uid).pipe(
      map((user) =>
        user
          ? toMember(uid, user, false, user.photoUrl ?? null)
          : pendingMember(uid, 'unavailable'),
      ),
      // Contained per user: an error reaching combineLatest would end the
      // stream and take every other row with it. FireStoreHelperService has
      // already logged it.
      catchError(() => of(pendingMember(uid, 'unavailable'))),
      startWith(pendingMember(uid, 'loading')),
    );
  }
}

function toMember(
  uid: string,
  user: User,
  isMe: boolean,
  photoUrl: string | null,
): BabyMember {
  const email = user.email?.trim() ?? '';
  // A blank name falls back to the part of the email before the @.
  const name = user.name?.trim() || email.split('@')[0];

  return {
    uid,
    status: 'ready',
    name,
    email,
    initial: firstLetter(name),
    photoUrl: photoUrl || null,
    isMe,
  };
}

function pendingMember(
  uid: string,
  status: Exclude<BabyMemberStatus, 'ready'>,
): BabyMember {
  return {
    uid,
    status,
    name: '',
    email: '',
    initial: '',
    photoUrl: null,
    isMe: false,
  };
}

/**
 * `Array.from` splits by code point, so a letter outside the BMP is not cut
 * in half. Upper-cased for Latin names; Hebrew has no case.
 */
function firstLetter(name: string): string {
  return (Array.from(name)[0] ?? '').toLocaleUpperCase();
}

function sameUids(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((uid, i) => uid === b[i]);
}
