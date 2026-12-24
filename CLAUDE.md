# CLAUDE.md

Baby-Log is a Hebrew, right-to-left PWA in which a family logs a baby's events, growth and milestones together.

Angular 21 (standalone components, zone.js) · Angular Material 3 · `@ngrx/signals` · Firebase through `@angular/fire` (Google sign-in, Firestore with an offline cache, Storage, Hosting) · Angular service worker. TypeScript runs with `strict: false` but `strictTemplates: true`, so guard against null yourself (`?.`, `??`).

## Commands

```powershell
npm start                      # ng serve on :4200; the development environment uses the emulators
npm run start:with-emulators   # Firebase emulators (UI on :4000) and ng serve together
npm run firebase:emulators     # emulators only; imports ./firebase-emulator-data and overwrites it on exit
```

Verify every change with all three of these, and report the results. Each must finish with 0 errors:

```powershell
npx tsc -p tsconfig.app.json --noEmit
npx ng lint
npx ng build
```

When `functions/` or `firestore.rules` changes, also run these. Each must finish with 0 errors and 0 warnings:

```powershell
npm --prefix functions run lint
npm --prefix functions run typecheck
npm --prefix functions run build
npm --prefix functions run test   # unit tests (node:test), no emulators
npm run test:emulators            # rules and trigger tests in throwaway Auth, Firestore and Functions emulators
```

`test:emulators` needs ports 9099, 8080 and 5001 free, so stop other emulators first; it starts empty and never touches `./firebase-emulator-data`.

When `src/babylog-sw.js` changes, also run this. It must finish with 0 failures:

```powershell
npm run test:sw                   # push handling of the real worker in headless Chrome; no build or emulators
```

The web app has no test runner: do not create `*.spec.ts` files, test scaffolding or test configuration for it unless explicitly asked. The one intentional exception is `scripts/babylog-sw.test.mjs` (`test:sw`); keep it. Cloud Functions tests sit next to their code: `functions/src/**/*.test.ts` (unit) and `functions/src/integration/*.itest.ts` (emulator).

## Hard rules

- **Git discipline:** never commit, amend, push, or create branches unless explicitly instructed. Leave all changes in the working tree.
- **Mobile-first:** design and verify every layout at 360px wide first, then add larger-breakpoint enhancements.
- **Fixed-height event cards:** the events feed is a virtual scroll with a fixed item size. Read `src/app/features/baby-events/CLAUDE.md` before changing an event card or the feed.
- **UI stack:** Angular Material components and SCSS only, with no Bootstrap, Tailwind or other UI library. Don't add npm packages without a clear reason.
- **Design tokens:** every visual value comes from a token in `src/styles.scss` (see `.claude/rules/styling.md`).
- **Hebrew:** user-facing text lives only in the feature's `*.strings.ts`. Never add letter-spacing to Hebrew. The document is `dir="rtl"`; rely on it, and use start/end rather than left/right.
- **Comments in English only.** Document classes, methods and non-obvious logic; skip obvious comments.
- **Firebase only through services:** components never touch Firestore, Storage or Auth directly.
- Preserve existing behaviour and each file's existing style unless a change is requested. Don't create files that aren't needed.
- No demo, stub, or placeholder code.

## Architecture (`src/app`)

```
core/      app-wide singletons: firebase/ (FireStoreHelperService, PendingWrites), stores/ (SessionStore,
           BabiesStore), services/ (stateless Firebase gateways, Theme, Notification), guards/, pwa/,
           theme/, default-data/ (category catalogue), user/
features/  baby-events, growth-tracking, milestones (each with pages/, components/, services/);
           baby-info (page files at the root, plus services/); add-baby, login, navbar (flat)
shared/    reusable components, directives, strings, utils
models/    Firestore document types (Baby, User)      enums/  AppRoute, Gender
```

Data flows one way: Firebase SDK → `FireStoreHelperService` → stateless gateway services (`UserService`, `BabiesService`, `AuthService`) → `@ngrx/signals` stores, which own state and lifecycle → feature services (computed slices and mutations) → OnPush components. Keep feature-only logic inside its feature; move what is reused to `shared/` (UI) or `core/` (singletons).

## Where more guidance lives

- `.claude/rules/` files load automatically when you open matching files:
  - `styling.md`: SCSS, templates, themes, RTL, accessibility;
  - `angular.md`: components, naming, strings, routing, mixed-direction text;
  - `firebase-data.md`: data model, writes, auth, emulators;
  - `pwa.md`: service worker, hosting headers, icons;
  - `push-notifications.md`: web push in the browser (registration, the worker's push handlers, the preferences panel).
- `functions/CLAUDE.md` covers the Cloud Functions workspace and the server half of push: the `onBabyUpdated` trigger, the payload contract, testing and the deployment order.
- A `CLAUDE.md` inside a feature folder holds an invariant owned by that feature (currently `src/app/features/baby-events/`).
- Skills:
  - `run-app`: start the app on the emulators and drive it signed in, for UI checks and screenshots;
  - `firebase-firestore-standard`: Firestore SDK, security rules, indexes;
  - `code-review`: a read-only review of the working tree or branch against these rules before merging (run it yourself with `/code-review`; Claude doesn't start it).
- Hooks run on every edit: `check-scss` checks component SCSS against the token and RTL rules, and `lint-file` runs ESLint on `.ts`/`.html`. Fix what they report before moving on.

## Working style

- Prefer Windows PowerShell-compatible commands.
- Explain important changes briefly, and point out risks and assumptions.
