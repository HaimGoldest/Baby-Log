---
paths:
  - "src/app/core/firebase/**"
  - "src/app/core/stores/**"
  - "src/app/core/services/**"
  - "src/app/core/guards/**"
  - "src/app/core/user/**"
  - "src/app/core/default-data/**"
  - "src/app/models/**"
  - "src/app/features/**/services/**"
  - "src/app/app.config.ts"
  - "src/environments/**"
  - "firebase.json"
  - "firestore.rules"
  - "storage.rules"
  - "functions/src/**"
---

# Firebase data layer

Use the modular SDK through `@angular/fire`. Initialisation (Firebase app, Auth, Firestore, Storage, emulator connections) lives only in `src/app/app.config.ts`. Messaging is the exception: `PushMessagingService` loads the SDK on first use, and creates its instance only after `isSupported()`, because creating it in a browser without push throws.

## Data model

- There are two collections. `users/{uid}` holds a `User` (profile, `babiesUids`, `eventFavorites`, `theme`, `categoryColors`, `photoUrl`), and `babies/{babyUid}` holds a `Baby`. Baby images are in Storage at `baby_images/{babyUid}`.
- **A baby is one document**, and its lists are arrays on it: `eventsData`, `measurementsData` and `milestonesData`. Fields added after launch are optional (`milestonesData?`, `theme?`, `categoryColors?`, `photoUrl?`), so read them with `?? []` or a default.
- Several users can share a baby through `Baby.usersUids`. Change that list only with `BabiesService.addUser` (`arrayUnion`) / `removeUser` (a transaction), and update a baby with only the fields that changed (`saveChanges` in `BabiesStore`, as `uploadImage` does): writing back a local copy reverts other users' concurrent changes. `BabiesStore.deleteBaby` deletes the baby only when nobody but the signed-in user is linked to it, and otherwise only removes them from it; `BabiesStore.hasOtherUsers(userUid)` says which of the two will happen. Use it rather than the length of `usersUids`: after the user left from another device, the one uid still listed is someone else's. Leaving a baby the user already left, or one that no longer exists, succeeds without writing.
- **Deleting or leaving a baby needs the server**, like an item delete: both run in a transaction (`FireStoreHelperService.deleteOnline`, `mutateArray`), so they throw `OfflineError` while offline and are never queued. Don't use the plain `delete` for this: it is queued and would go out on a later reconnect. Only what follows a successful removal is not awaited: taking the baby off `users/{uid}.babiesUids`, and deleting its photo.
- The baby-info page lists the baby's users by watching each one's `users/{uid}` document (`BabyMembersService`). `User.photoUrl` is copied from the Google identity on every app start (`user-reconciler.ts`) so other users can show it.
- `users/{uid}/pushRegistrations/{id}` holds one document per browser that receives push notifications: `{ fid, updatedAt, userAgent?, origin? }`, with the hex SHA-256 of the FID as its id and `updatedAt` always `serverTimestamp()`. The app writes it (`push-notifications.md`), and the Cloud Function `onBabyUpdated` reads and prunes it (`functions/CLAUDE.md`), across users through a collection-group query on `fid`, whose index is in `firestore.indexes.json`.
- Items in the three lists carry `createdByUid`, the uid of the user who added them; the function uses it to skip the author. Items added before it existed have none.
- `Baby.lastMutation` (`{ byUid, at }`) names who last edited or deleted an item, for the same function: a deleted item cannot carry it, and an edited one names only its author. The rules accept only the writer's own uid at the server's time. Nothing in the app reads it.
- `firestore.rules` lists the fields each document may hold. **A new field on `User`, `Baby` or a push registration needs a matching rules change**, or its writes are denied.
- Collection names are constants on the gateway services (`UserService.usersCollection`, `BabiesService.babiesCollection`). Reuse them; never retype the string.
- The event category catalogue is `core/default-data/baby-event-categories-data.ts`, and per-category limits are in `baby-event-limits.ts`.

## Layers

| Layer | Files | Responsibility |
|---|---|---|
| SDK wrappers | `core/firebase/fire-store-helper.service.ts`, `fire-storage-helper.service.ts` | The only code that calls Firestore or Storage functions. One-off operations return a `Promise` that surfaces failures; only `watch()` returns an `Observable`. Timestamps come back as `Date`. |
| Gateways | `core/services/user.service.ts`, `babies.service.ts`, `auth.service.ts` | Stateless CRUD over one collection or API. No state and no lifecycle decisions. |
| Stores | `core/stores/session/`, `core/stores/babies/` (`@ngrx/signals`) | Own app state and lifecycle: auth → user → selected baby, with live listeners through `rxMethod` + `switchMap` so a stale listener never stays attached. |
| Feature services | `features/*/services/*.service.ts` | Expose the selected baby's lists as `computed` signals, and perform the list writes below. |
| Components | | Call feature services and stores. Never import from `@angular/fire` or `firebase/*`. |

## Writing to a baby's lists

`BabyEventsService`, `BabyMeasurementsService` and `MilestonesService` all follow one recipe. Copy it for a new list.

- Declare `private readonly xField = 'xData' as const;` and expose a `computed` list sorted newest first (copy the array before `sort()`).
- New item ids come from `FireStoreHelperService.generateUid()`, and the add method stamps `createdByUid` with the signed-in user's uid (`requireUserUid()`). Edits spread the original item, so they keep it.
- **Add** with `addToArray` (`arrayUnion`): it shows in the local cache at once, is queued while offline, and never overwrites a concurrent writer. Track it as `syncing`.
- **Edit or delete** with `mutateArray`, a transaction, passing `BabiesService.mutationStamp(userUid)` as its `stamp`: without it the change sends no push notification. It needs the server and is never queued; when the browser is offline it throws `OfflineError` up front. Track it as `saving`, with a `landed` predicate so the mark holds until the listener delivers the result. The calling component catches the error and shows `NotificationStrings.CONNECTION_REQUIRED` for `OfflineError`, or the specific failure text otherwise, through `NotificationService`.
- Track every write with `PendingWrites`, declared as a service field after the list it observes and keyed by item `uid`. Never keep that state on the component: virtual-scroll rows are recycled. Components read `pendingKind(uid)`.
- Never read an array, change it on the client and write it back whole: concurrent writers would lose updates.

## Auth and session

- Sign-in is Google popup only (`AuthService.signInWithGoogle`). `AuthService` is stateless; `SessionStore` is the single source of truth for the signed-in user (`user`, `isLoggedIn`, `status`).
- `SessionStore.connectAuth` serialises auth changes with `concatMap`. On sign-in it reconciles the profile (`core/user/user-reconciler.ts`), writes it if needed, starts the user listener, selects the first baby, and only then sets `status: 'ready'`, which is what the shell navigates on.
- The reconciler's writes never delay `status: 'ready'`. `needSaving` starts a full `save()`; a changed Google photo alone (`photoChanged`) starts a partial `{ photoUrl }` update. Neither is awaited, because a write's promise does not settle while offline, so awaiting it would hold an offline cold start on `/loading`. Both are issued before the listener attaches, so the local cache serves the reconciled profile at once and the SDK syncs it on reconnect. Failures are only logged.
- Never assume a user is available synchronously. Read `store.user()` and throw or return when it is null, as the store methods do.
- The preferences page saves theme, favourites and category colours in one write, `SessionStore.updatePreferences()`.
- Handle missing documents explicitly (a gateway `get` resolves `null`) and surface permission or network failures to the user through `NotificationService`.

## Environments and emulators

- `ng serve` uses `environment.development.ts` (`useFirebaseEmulators: true`): Auth on :9099, Firestore on :8080, Storage on :9199, and the emulator UI on :4000. Production builds use the live project `baby-log-management`.
- Firestore uses a persistent IndexedDB cache with multi-tab support, so writes queued offline survive a reload.
- `npm run firebase:emulators` imports `./firebase-emulator-data` and **exports on exit, overwriting it**. For throwaway test writes, start the emulators without `--export-on-exit` (see the `run-app` skill).
- The Firebase web config in `src/environments/` is public by design. Never add real secrets there.

## Security rules and hosting

- Security rules are handled separately: **do not edit `firestore.rules` or `storage.rules` unless explicitly asked.** When asked, use the `firebase-firestore-standard` skill, and run `npm run test:emulators`, whose `functions/src/integration/rules.itest.ts` walks every flow the app uses.
- What `firestore.rules` allows: any signed-in user may `get` a profile or a baby by id (co-member profiles, joining by share code), and nobody may list either collection. Profiles and push registrations are written only by their owner. A baby is created with its creator as its only member; members may change it, but may change the member list only by leaving; a non-member may only add themselves; only the last member may delete it. Everything else is denied. The Admin SDK in Cloud Functions bypasses the rules.
- `firebase.json` serves `dist/baby-log/browser` with an SPA rewrite to `/index.html`; its cache headers are described in `pwa.md`. Explain the effect of any hosting change before making it.
