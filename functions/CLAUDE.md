# Cloud Functions

Baby-Log's Cloud Functions (2nd gen). Today there is one, `onBabyUpdated`, the server half of web push notifications. The browser half (service worker, registration, the preferences panel, `?babyId=` links) is described in `.claude/rules/push-notifications.md`. Read both before changing the feature.

TypeScript in `strict` mode, Node 22, `firebase-functions` v7 and `firebase-admin` v14 (modular imports such as `firebase-admin/firestore`). This workspace has its own `tsconfig.json` and ESLint config, separate from the web app's. Unlike the web app, it has tests: write one next to every change.

## Layout

| Path | Holds |
|---|---|
| `src/index.ts` | What Firebase deploys and emulates. Export every function from here, after `import './setup'`. |
| `src/setup.ts` | `setGlobalOptions({ region: 'europe-west1', maxInstances: 5 })` and `initializeApp()`. europe-west1 is in the database's eur3 multi-region, and the cap bounds cost. A function reads the global options when it is defined, so this import stays first. |
| `src/notifications/` | The push pipeline, one step per file (below), each with a `*.test.ts` beside it. |
| `src/testing/fakes.ts` | In-memory `RecipientDirectory` and `PushTransport` for unit tests. |
| `src/integration/` | Emulator tests: `rules.itest.ts` walks every Firestore flow the app uses against `firestore.rules`; `trigger.itest.ts` runs `onBabyUpdated` end to end. |
| `lib/`, `lib-test/` | Build output, git-ignored. The emulator runs `lib/`, so rebuild after every change. |

## The push pipeline

End to end:

1. A browser turns push on. The web app registers its Firebase Installation ID (FID) with FCM and writes `users/{uid}/pushRegistrations/{sha256(fid)}`.
2. A member adds, edits or deletes an item of a baby: one update of `babies/{babyId}`. A new item is stamped `createdByUid`; an edit or a delete stamps `lastMutation` on the baby, in the same transaction.
3. `onBabyUpdated` (`on-baby-updated.ts`) runs `handleBabyUpdate` (`handle-baby-update.ts`) through the steps below. It logs counts only, never names, notes or FIDs.
4. FCM delivers a data-only message to each target browser. The app's service worker shows it, unless the app is open and visible there.

`handleBabyUpdate` goes through these steps:

- **Diff** (`diff.ts`, `model.ts`). Both versions of the document are parsed defensively, because clients of several app versions write them. Items are matched by `uid` in each of the three lists, so each change is an add, an edit or a delete. A member joining or any other field change sends nothing, and items without a `uid` are ignored.
  - An edit counts only when it changes what the family sees (`contentOf`): an event's category, note or time, a measurement's date or values, a milestone's date or description. `lastEditedBy` is left out, and times are compared by the minute, because the event form drops the seconds: without that, saving an untouched event would notify everyone.
- **Actor** (`mutationActor`). An edit or a delete is attributed to `lastMutation.byUid`, and only when this very update renewed the stamp (its `at` changed). The stamp stays on the baby, and app versions from before it write around it, so an old one names whoever made some earlier change. Edits and deletes without a fresh stamp are dropped (`unattributed` in the logs), because notifying everyone would include whoever made them.
  - `onDocumentUpdatedWithAuthContext` is not used: its `authId` is undocumented for signed-in users, and the emulator always reports a fake one, so attribution could not be tested.
- **Recipients** (`recipients.ts`). These are the baby's `usersUids` minus the authors of the added items (`createdByUid`) and the user who made the edits and deletes, each confirmed against that user's own `babiesUids`. Both lists must agree, so a user who left the baby, or whose leaving was only half written, gets nothing. Items added before `createdByUid` existed have no author, so nobody is excluded for them. The author of an item someone else edits or deletes is notified like anyone else.
- **Targets** (`selectTargets`). The function reads the recipients' registrations, then every registration of those FIDs, whichever user holds it (`registrationsOfFids`: a collection-group query on `fid`, 30 FIDs per query).
  - A browser shared by several users has a registration per user. So does one whose sign-out cleanup has not landed yet: offline, the delete stays queued, and the next user to turn push on there gets the same FID.
  - The copy with the latest `updatedAt` is taken to be whoever is signed in there now, so only that copy counts, and the browser is sent to only when a recipient holds it.
  - An author holding it means nobody is notified on the device they just wrote from. A user outside the family holding it means they never see the family's updates. A tie with anyone but a recipient skips the browser too.
  - This is why `updatedAt` must be the server's time, and why the query covers every user: reading only the family's copies would hand a browser back to a member who left it.
- **Format** (`formatter.ts`, `push.strings.ts`). One notification per update: the item itself, or a count when the update changed several. A deleted item is described as it was. The app changes one item per write today, so the summaries are a safety net. See the payload contract below.
- **Send** (`sender.ts`). `sendEachForMulticast({ fids, data, webpush: { headers: { Urgency: 'high' } } })`, in batches of 500 FIDs. The message has no `notification` block, so the browser never shows anything by itself.
- **Prune**. Every registration of a FID that failed with `messaging/installation-id-not-registered` (or `registration-token-not-registered`) is deleted, whichever user holds it. Any other error keeps the registration.

The trigger is not retried: a lost notification is better than a late duplicate. Updates can still reach a browser out of order or twice: Firestore triggers guarantee neither order nor a single delivery. So each message carries the commit time of its update (`updatedAtMs`, from `change.after.updateTime`), and the service worker drops one that is no newer than the notification it displays under the same tag.

### Payload contract

The message is FCM `data`, string values only (`toFcmData`):

| Key | Value |
|---|---|
| `title` | `<baby name> • <topic>`, where the topic is the event's category, "מעקב גדילה", or "אבן דרך חדשה" ("אבן דרך" for an edit or a delete). A summary has the baby's name alone. |
| `body` | One Hebrew sentence. User-entered text (baby name, note, milestone) is wrapped in U+2068 … U+2069, the plain-text form of `<bdi>`, and cut at a grapheme boundary (50 or 120 characters). |
| `route` | `/baby-events`, `/growth-tracking` or `/milestones`, by the item's kind (a mixed summary uses `/baby-events`), followed by `?babyId=<id>`. |
| `babyId` | The baby's id. |
| `tag` | `<kind>-<uid>` for one item, or `batch-<hash of the items>`. The same items always give the same tag, whatever happened to them, so an edit or a delete replaces an unread notification about its item, silently (no `renotify`). |
| `updatedAtMs` | When the update was committed: the document's `updateTime` in epoch milliseconds, as a string of digits. The worker orders messages with the same `tag` by it. It is not part of `PushData`: `handleBabyUpdate` takes it from the trigger and passes it to `toFcmData`. |
| `type` | `event`, `measurement`, `milestone` or `mixed`. |

The service worker reads exactly these keys, and opens only those three routes. To add or change a route, change all three places together: `ROUTES` in `formatter.ts`, `NOTIFICATION_ROUTES` in `src/babylog-sw.js`, and `ROUTES` in `src/app/core/pwa/push-navigation.service.ts`. Hebrew text lives only in `push.strings.ts`. A phrase that takes a value is a function, so words are never joined.

## Data and security

- `users/{uid}/pushRegistrations/{id}` is `{ fid, updatedAt, userAgent?, origin? }`, with the hex SHA-256 of the FID as the id. The client chooses the id; the rules don't check it.
- `isValidPushRegistration` in `firestore.rules` enforces:
  - only the owner may read, write or delete the document;
  - only those four fields;
  - `fid` of 1 to 256 base64url characters;
  - `updatedAt == request.time`, so only `serverTimestamp()` passes;
  - `userAgent` of at most 512 characters, `origin` of at most 256.
- `babies/{babyId}.lastMutation` is `{ byUid, at }`. `isOwnMutationStamp` requires `byUid` to be the writer and `at == request.time`, so nobody can blame a change on someone else. It is optional: app versions from before it leave it alone.
- The function uses the Admin SDK, which bypasses the rules. It reads with field masks: `babiesUids` of profiles, and `fid` and `updatedAt` of registrations.
- `firestore.indexes.json` holds the collection-group index on `pushRegistrations.fid` that `registrationsOfFids` needs, since single-field indexes cover one collection by default. An override replaces the automatic indexes of its field, so it lists the three collection-scope ones as well. Without the index the query fails, the trigger throws, and nothing is sent. The emulator needs no index, so only production shows that failure.
- `emulatorPushCaptures` exists only in the emulator, and the rules give clients no access to it.
- A change to `firestore.rules` keeps `rules.itest.ts` passing, and a new write path in the app gets a test there.

## Testing

```powershell
npm --prefix functions run lint
npm --prefix functions run typecheck
npm --prefix functions run build
npm --prefix functions run test   # unit tests (node:test), no emulators
npm run test:emulators            # from the repo root: rules and trigger in throwaway Auth, Firestore and Functions emulators
```

- `test:emulators` needs ports 9099, 8080 and 5001 free, and never touches `./firebase-emulator-data`.
- Unit tests run the pipeline against the fakes in `src/testing/`. Integration tests reach the emulators over REST (`emulator-client.ts`).
- Inside the Functions emulator, the transport doesn't call FCM (`transports.ts`). It records each message in `emulatorPushCaptures` and reports success, except for FIDs that start with `emulator-unregistered-`, which fail as unregistered so pruning can be tested. To drive the whole flow from the app, follow "To include Cloud Functions" in the `run-app` skill.
- `PUSH_TRANSPORT=fcm` in `functions/.env.local` (git-ignored, never deployed) makes the emulator send through real FCM with your own credentials. It is for a deliberate end-to-end test on a real device only; remove it afterwards.

## Deploying

The GitHub Action on `main` deploys Hosting only. PR previews are Hosting channels of the same project, so they use the production database and functions. Deploy the backend by hand, before merging:

1. `firebase deploy --only "firestore,functions"`. PowerShell needs the quotes around a list. The predeploy step runs lint and build first. Then the CLI deploys the rules and `firestore.indexes.json` before it creates or updates the function.
   - The rules must be live before the client that needs them: a client that writes a field they don't list, such as `lastMutation`, has every edit and delete denied. This holds for PR previews too. To roll back, revert Hosting first.
   - The rules also accept older clients, which write the same documents without `createdByUid` or `lastMutation`.
   - The `fid` index builds in the background for a few minutes. Until it shows as enabled (Firebase console, Firestore, Indexes, Single field), the trigger sends nothing.
   - If the CLI lists indexes or field overrides that exist only in the project and asks to delete them, answer no unless you know they are unused.
   - Functions need the Blaze plan. If the first deploy of a 2nd-gen Firestore trigger fails on Eventarc service-agent permissions, wait a few minutes and deploy again.
2. Merge, which deploys the new client to Hosting.

Before the first test in production:
- In the Firebase console (Cloud Messaging, Web Push certificates), confirm that the key pair is the one whose public key is `vapidKey` in `src/environments/`.
- If the browser API key has API restrictions in Google Cloud, confirm it may call `firebaseinstallations.googleapis.com` and `fcmregistrations.googleapis.com`.

## Extending

- **A new function.** Give it its own module under `src/<area>/`, export it from `index.ts`, and keep its logic in a plain function that takes its dependencies, as `handleBabyUpdate` does, so it can be unit-tested without emulators.
- **Toggles per category or per kind.**
  - A choice for the whole account goes on the user's profile: a new `User` field, so `isValidUser` in the rules and a test too. Read it in `FirestoreDirectory.babiesOf` by widening the field mask.
  - A choice for one device goes on the registration document instead (`isValidPushRegistration`).
  - Filter between recipients and targets: group the recipients by the items they want, then format and send once per group.
- **Quiet hours.** Put each user's time zone and window on the profile, and apply them after the targets are chosen. Either drop the message, or defer it through a Cloud Tasks queue (`onTaskDispatched`) behind an interface like `PushTransport`, so the tests stay in memory.
- **Reminders.** Write a scheduled function (`onSchedule` from `firebase-functions/v2/scheduler`) in its own module. Reuse `registrationsOf`, `registrationsOfFids`, `selectTargets`, `deliver` and the transports, and keep the payload contract. Never send to a user's registrations without the cross-user check in `selectTargets`. A new route needs the three places listed under the payload contract; a new `type` needs no client change.
