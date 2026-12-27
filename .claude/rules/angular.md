---
paths:
  - "src/app/**/*.ts"
  - "src/app/**/*.html"
---

# Angular conventions

ESLint already enforces explicit return types, explicit `public`/`private`/`protected` modifiers, no `any`, `inject()` over constructor parameters, standalone components, `input()`/`output()` over decorators, OnPush, and `@if`/`@for`/`@switch` over structural directives. The `lint-file` hook reports violations on every edit.

## Files and naming

| File | Holds | Example |
|---|---|---|
| `x.page.ts` / `.html` / `.scss` | a routed page; class `XPage` | `growth-tracking.page.ts` → `GrowthTrackingPage` |
| `x.component.*` | a non-routed component; class `XComponent` | `baby-event-card.component.ts` |
| `x.strings.ts` | the Hebrew text for one page or component | see below |
| `x.vm.ts` | view-model interfaces used only by that page | `baby-event-preferences.vm.ts` |
| `x.state.ts` / `x.store.ts` | a signal store's state and initial value / the store | `core/stores/session/` |
| `features/<area>/services/x.service.ts` | the feature's data service | `milestones.service.ts` |

A strings file is a default-export class of `public static readonly` UPPER_SNAKE constants. The component exposes it as `public readonly strings = XStrings;`, and the template reads `strings.ADD_MEASUREMENT`. Texts shared across the app live in `src/app/shared/strings/` (`notification.strings.ts`, `age.strings.ts`).

```ts
export default class GrowthTrackingStrings {
  public static readonly ADD_MEASUREMENT = 'הוספת מדידה';
}
```

## Components

- Write `standalone: true` explicitly (house style) and set `changeDetection: ChangeDetectionStrategy.OnPush`.
- Use the signal APIs: `input()` / `input.required()`, `output()`, `model()`, `viewChild()`. Derive state with `computed()`. Use `effect()` only for side effects such as DOM APIs, and clean up with its `onCleanup`.
- Members the template reads are `public readonly`; everything else is `private` (or `protected`).
- Keep components small and presentational: data and mutations come from feature services and stores, and the component handles UI state and user interaction. Move logic that is reused to a service, utility, directive, pipe or shared component.
- `@for` always tracks a stable key: `uid` for domain items.

## Signals and RxJS

- Use signals for state: local `signal()`, and shared state in stores or services.
- Use RxJS for streams: Firebase listeners, `rxMethod` inside stores, and `toSignal` / `toObservable` at the boundary.
- Never subscribe manually without cleanup. Prefer `toSignal`, the `async` pipe, or `takeUntilDestroyed(destroyRef)`.
- Update immutably: spread new arrays and objects into `set` / `update` / `patchState`, and copy an array before calling `sort()`.

## TypeScript

- Model data with `interface` or `type`. Prefer string literal unions to enums unless a runtime object is needed (the existing enums are `AppRoute` and `Gender`).
- Reuse the types in `src/app/models/` and derive variants with `Pick` / `Omit` / `Required` (as `UserPreferences` does) instead of duplicating them.
- `strict` is off in `tsconfig.json`, so the compiler won't catch a missing null check or an untyped parameter. Type every method and function parameter explicitly (otherwise it silently becomes `any`), guard with `?.` / `??`, and read optional fields with a default.
- Keep functions and methods small and single-purpose. When one grows, extract focused private helpers, as `SessionStore` does with `handleSignedIn` / `handleSignedOut`.
- Don't introduce an abstraction unless it clearly removes duplication.

## Reuse before you build

| Need | Use |
|---|---|
| A success, error or info message | `NotificationService` (`success`, `error`, `info`; `prompt` for one with an action button), rendered once by `NotificationHostComponent`. Never `MatSnackBar`. |
| Confirm a destructive action | `ConfirmDialogService.confirm(data, destroyRef)`, which resolves `true` only when the user confirmed. Capture the item before calling it, as `baby-event-card.component.ts` does. Never open or import `ConfirmDialogComponent` directly: a value import pulls the dialog into the initial bundle |
| Name an item on one line, such as in that dialog's `detail` | `joinDetails` in `src/app/shared/utils/detail-line.ts` |
| Lock a card while its write is in flight | `BusyOverlayComponent` |
| An inline status message | `AlertMessageComponent` (`type`, `title`, `message`) |
| Whole-app loading | `AppService.isLoading` (shows `LoadingSpinnerComponent` in the shell) |
| An item still waiting for the server | `SyncPendingIconComponent` plus the feature service's `pendingKind(uid)` |
| A category's icon | `CategoryIconComponent` |
| Long-press menus on touch | `LongPressDirective` |
| Hebrew age phrases | `src/app/shared/utils/calendar-age.ts` |
| Haptic feedback | `src/app/shared/utils/haptics.ts` |

## Routing and pages

- Routes live in `app.routes.ts`, keyed by the `AppRoute` enum, and every route except `loading` has `canActivate: [appGuard]`; `loading` has `loadingGuard`, which moves a settled session on (a signed-out user to `login`, a signed-in one to the pending URL or `baby-events`), so Back never strands anyone there. Login, loading and the home page (`baby-events`) load eagerly; every other page is lazy with `loadComponent`.
- `appGuard` sends a user who is not signed in to `loading` while the session starts, or straight to `login` once it is `signed-out`, a user without a baby to `add-baby`, and a user without favourites from `baby-events` to `preferences`. It matches pages by `route.routeConfig.path`, so query strings don't affect the rules.
- A deep link survives sign-in: `appGuard` hands the turned-away URL to `PendingRouteService`, and `AppComponent` resumes it when the session is ready, or opens `baby-events` when it is missing or not a valid in-app route (`loading` and `login` never are). Both of the shell's session navigations (to that page on `ready`, to `login` on `signed-out`) use `replaceUrl`, so waiting pages don't stay in the history.
- `AppComponent` navigates when `SessionStore.status` changes. Stores never navigate.
- `baby-events`, `growth-tracking` and `milestones` accept `?babyId=`, which push notifications link with. `babyLinkGuard` switches to that baby before the page shows, then redirects to the URL without it. The guards re-run on query-only changes (`runGuardsAndResolvers: 'paramsOrQueryParamsChange'`). **Never apply a baby id from a URL with `BabiesStore.select()`**, which adds the user to the baby. Use `SessionStore.switchBaby`, which opens only a baby listed in `user.babiesUids` and writes nothing.
- **To add a page:**
  1. Add an `AppRoute` member.
  2. Add a lazy `loadComponent` route with `canActivate: [appGuard]`.
  3. Add its link to `features/navbar/` (the route field in `navbar.component.ts`, the link in its `.html`, the label in `navbar.strings.ts`).
  4. Give the page's SCSS the self-scrolling `:host` rule (see `styling.md`).
  5. Put its text in `x.strings.ts`.

## Mixed Hebrew and English text

- Never hard-code Hebrew in a template or in TypeScript: it comes from a strings file. Keep it natural and concise.
- Show user-entered text (names, notes, descriptions) in `<bdi>`, so a mostly-English or numeric entry can't reorder the surrounding Hebrew (as `milestones-list-item` and `confirm-dialog` do).
- Wrap fixed left-to-right content (share codes, ids, emails, URLs, phone numbers) in an element with `dir="ltr"` (as `baby-info.page.html` does for the baby's share code).
- Format dates and numbers with Angular pipes. The app's locale is `he-IL` (`LOCALE_ID` and `MAT_DATE_LOCALE` in `app.config.ts`).
- Hebrew wording changes with gender and number, including the dual forms `שנתיים` and `חודשיים`. Build such phrases the way `calendar-age.ts` does with `age.strings.ts`, never by joining words.
