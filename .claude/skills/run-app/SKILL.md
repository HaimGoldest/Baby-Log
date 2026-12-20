---
name: run-app
description: Start Baby-Log against the Firebase emulators and drive it in headless Chrome as a signed-in seed user, at 360px first. Use it to see a UI change working in the real app, check a page visually, or take screenshots.
---

# Run and drive Baby-Log locally

## 1. Check for a stale dev server

`ng serve` reads `angular.json` only when it starts. If one is already running on port 4200, confirm it serves the current global styles before trusting what you see; if `angular.json` changed after it started, restart it.

```powershell
curl.exe -s http://localhost:4200/styles.css | Select-Object -First 3
```

## 2. Start the emulators and the dev server

Run each as a background task and stop them when you're done.

```powershell
firebase emulators:start --only auth,firestore,storage --import ./firebase-emulator-data
npx ng serve
```

Use exactly this emulator command, **not** `npm run firebase:emulators`: that one exports on exit and would overwrite the saved emulator data with your test writes. Everything is ready when `http://127.0.0.1:9099` and `http://localhost:4200` both respond.

**To include Cloud Functions,** build them first and add `functions` to `--only`:

```powershell
npm --prefix functions run build
firebase emulators:start --only auth,firestore,storage,functions --import ./firebase-emulator-data
```

The Functions emulator (port 5001) runs the compiled `functions/lib`, so a stale build runs stale code. A missing build logs `Failed to load function definition` while the other emulators keep running. To reload on edits, run `npm --prefix functions run build:watch` as another background task. After a fresh clone, run `npm --prefix functions install` once. Functions also starts the Eventarc (9299) and Cloud Tasks (9499) emulators.

Push notifications never reach FCM from the emulator: `onBabyUpdated` writes each message it would send to the `emulatorPushCaptures` collection (read it in the emulator UI, or over REST with `Authorization: Bearer owner`). A message goes only to members with a `users/{uid}/pushRegistrations` document, and a registration whose `fid` starts with `emulator-unregistered-` fails as unregistered and is deleted.

## 3. Sign in, open a page, take a screenshot

```powershell
node .claude/skills/run-app/scripts/emulator-sign-in.mjs --path /preferences --shot <scratchpad>/preferences-360.png
```

The script:
- launches headless Chrome at 360×780 with mobile and touch emulation;
- signs in to the auth emulator as `test1@test.com`;
- opens `/` and waits for the session to settle (normally on `/baby-events`), then navigates inside the app to `--path`;
- saves the screenshot and prints the final path and any console errors or warnings as JSON;
- closes Chrome.

Options: `--email`, `--width`, `--height`, `--path`, `--shot`, `--port` (DevTools port, default 9333). View the PNG to check the result. Run the script from PowerShell: Git Bash rewrites `/preferences` into a Windows path. From Git Bash, pass the route without its leading slash (`--path preferences`).

`test1@test.com` has all 15 favourites (Medication has saved notes) and a baby with events, which makes it good for checking the events panel, the feed and the preferences page. Any other email gets a new, empty account, which the guard sends to `add-baby`.

For a longer check (clicks, several pages, several viewports), import the module from a scratch script:

```js
import { openSignedIn } from 'file:///C:/Workspace/Baby-Log/.claude/skills/run-app/scripts/emulator-sign-in.mjs';

const app = await openSignedIn({ width: 360, height: 780 });
try {
  await app.goto('/milestones');
  await app.waitFor(`!!document.querySelector('app-milestones-list')`);
  await app.screenshot('<scratchpad>/milestones-360.png');
  await app.setViewport(1024, 768);
  await app.screenshot('<scratchpad>/milestones-1024.png');
  console.log(app.problems);
} finally {
  await app.close();
}
```

The helpers are `goto`, `click`, `rightClick`, `eval`, `waitFor`, `setViewport`, `screenshot`, `send` (raw DevTools Protocol), `problems` and `close`.

## Gotchas

- **Deep links wait on `/loading`.** `appGuard` holds a deep link on `/loading` until the session is ready, and the app then resumes it. The script opens `/` once and reaches later pages with `goto` (`history.pushState` plus a `popstate` event), which skips that wait.
- **Long-press menus.** Emulated touch fires a synthetic `click` right after a long-press `touchEnd`. It lands on the `mat-menu` backdrop and closes the menu; real devices don't do this. Open those menus with `rightClick` (a `contextmenu` event, which `LongPressDirective` also handles).
- **How sign-in works,** in case you need to adapt it. The app signs in with `signInWithPopup`, which can't run headless, and `signInWithCredential` is tree-shaken out of the dev bundle. So the script:
  1. posts a fake Google id_token to the emulator's REST `accounts:signInWithIdp`;
  2. writes the SDK's persisted user into IndexedDB (`firebaseLocalStorageDb` / `firebaseLocalStorage`, key `firebase:authUser:<apiKey>:[DEFAULT]`) on the app's origin before the app boots.

  It finds existing accounts with a GET to `accounts:batchGet` using `Authorization: Bearer owner`.
- **PWA behaviour.** The service worker runs only in production builds, so `ng serve` can't show it (see `.claude/rules/pwa.md`). Under `ng serve` the preferences page's notifications panel therefore shows "לא זמין". Turning push on needs a production build, and the real FCM and Installations backends, which the emulators don't cover.
- **Viewports.** Check 360px first, then wider (`setViewport`).

## Clean up

Stop the background tasks you started. On Windows, stopping the shell task can leave `node` or `java` child processes listening on 4200, 9099, 8080, 9199, 4000, 4400, 4500 or 9150, and also 5001, 9299 or 9499 when Functions ran. Find them, then stop only those PIDs:

```powershell
Get-NetTCPConnection -State Listen -LocalPort 4200,9099,8080,9199,4000,4400,4500,9150,5001,9299,9499 -ErrorAction SilentlyContinue |
  Select-Object LocalPort, OwningProcess
```
