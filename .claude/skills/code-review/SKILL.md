---
name: code-review
description: Perform a thorough, read-only PR code review of branch or working-tree changes against Baby-Log's architecture, data-layer invariants, Angular/TypeScript rules, RTL/styling rules, and security hygiene.
context: fork
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(git diff *), Bash(git log *), Bash(git status *), Bash(git show *), PowerShell(git diff *), PowerShell(git log *), PowerShell(git status *), PowerShell(git show *)
disallowed-tools: Edit, Write, NotebookEdit
---

# Review a Baby-Log change before merge

You are reviewing a solo developer's change before they merge it to `main`. Nobody else will review it, and merges to `main` deploy straight to Firebase Hosting. Find the real problems: bugs, broken invariants, and rule violations that would ship. Leave out praise, restated rules and matters of taste.

**This review is read-only.** Don't edit, create, stage or commit anything, and don't run the app, the build or the linter. Run git through the Bash or PowerShell tool, one plain command per call (no pipes, `&&`, `;` or redirects), so each call matches the pre-approved `git diff`, `git log`, `git status` and `git show` patterns.

## 1. Find the scope

If this skill ends with an `ARGUMENTS:` line naming a base branch, commit range or paths, review that. Otherwise:

1. Run `git status --short`.
2. **If it lists changes,** review the working tree. `git diff HEAD --stat` and `git diff HEAD` cover staged and unstaged edits to tracked files. Untracked files (`??`) appear in neither, so read each one in full. If the branch also has commits ahead of `main`, they are not part of this review; say so in the scope line.
3. **If the tree is clean,** review the branch with `git log --oneline main..HEAD` and `git diff main...HEAD`. If `git log --oneline main..origin/main` lists commits, local `main` is stale, so use `origin/main` in both commands instead.
4. If there is nothing to review (a clean tree on `main`, or no commits ahead), say so and stop.

Then read every touched file in full, or at least the whole function or template around each hunk in a large file, before judging it. Most real bugs sit where the changed lines meet the code around them. Follow calls into services and stores when a finding depends on them.

## 2. Load the rules

- Read the root `CLAUDE.md`.
- Read each `.claude/rules/*.md` whose `paths:` frontmatter matches a touched file: `angular.md` for TypeScript and templates under `src/app/`, `styling.md` for SCSS and templates, `firebase-data.md` for the data layer, `firebase.json` and the security rules, and `pwa.md` for the service worker, hosting, manifest and icons.
- Read the `CLAUDE.md` in any feature folder the change touches (currently `src/app/features/baby-events/CLAUDE.md`).

ESLint and the `check-scss` hook already enforce the mechanical rules: the list at the top of `angular.md` and the hook's checks under "Component SCSS" in `styling.md`. Assume they ran and passed, and don't re-report what they catch. Spend the review on what they can't see.

## 3. Checklist

Judge only what the change adds or alters. Problems in untouched lines are out of scope unless the change depends on them or makes them worse; then report them as pre-existing. For example, `FireStoreHelperService` and the feature services already have many `console.log` calls, and they are not this change's findings.

### Logic and edge cases

- **Races:** a value read after an `await` that may have changed meanwhile, such as the selected baby or the signed-in user. Double submits while a write is in flight: item actions should return early while `pendingKind(uid)` is set. Listeners that stack up instead of switching: stores use `rxMethod` with `switchMap`, and auth changes go through `concatMap`.
- **Nullability:** `strict` is off, so the compiler accepts `this.baby().uid` when `baby()` can be null. Check every dereference of store signals (`SessionStore.user()`, `BabiesStore.baby()`), of gateway `get` results (they resolve `null` for a missing document), and of optional inputs. Templates use `strictTemplates`, so look hardest at TypeScript.
- **Optional arrays:** read `eventsData`, `measurementsData` and `milestonesData` with `?? []`. `milestonesData` is optional, and older documents lack it. Read other optional fields (`theme`, `categoryColors`) with a default.
- Copy an array before `sort()`. Check empty, single-item and boundary cases of any new computation, including dates (they arrive as `Date` through the helper).

### Architecture and the Firebase data layer

- Components never import from `@angular/fire` or `firebase/*`. Only `FireStoreHelperService` and `FireStorageHelperService` call the SDK. Gateways stay stateless. Stores own state and never navigate (`AppComponent` does).
- **Adds** use `addToArray`, which is offline-safe (`arrayUnion`), and are tracked as `syncing`.
- **Edits and deletes** use `mutateArray`, an online-only transaction that throws `OfflineError` up front when the browser is offline. They are tracked as `saving` with a `landed` predicate.
- The component that calls an edit or delete catches the error and, through `NotificationService`, shows `NotificationStrings.CONNECTION_REQUIRED` for `OfflineError` or the specific failure text otherwise. Swapping `addToArray` and `mutateArray`, or missing that catch, is a Blocker.
- Every list write goes through `PendingWrites.track()`, keyed by item `uid`, on a `PendingWrites` held as a service field and never on a component: virtual-scroll rows are recycled.
- Never read a whole array, change it on the client and write it back: concurrent writers lose updates.
- New ids come from `generateUid()`, and collection names from the gateway constants.
- State updates are immutable: new arrays and objects go into `set`, `update` and `patchState`, and a signal's current value is never mutated in place.

### TypeScript and Angular conventions

- Every function and method parameter has an explicit type. With `strict` off, an untyped parameter silently becomes `any`, and ESLint doesn't flag it: it checks return types and explicit `any` only.
- Functions stay small and single-purpose. When one grows, extract private helpers, as `SessionStore` does with `handleSignedIn` and `handleSignedOut`.
- A new action that deletes stored data asks first through `ConfirmDialogService.confirm()`, and the item it acts on is captured before that call, not read again after it: a recycled feed card can show another item by then. A missing confirmation is a Warning; acting on an item read after the dialog is a Blocker.
- No manual `subscribe()` without cleanup: prefer `toSignal`, `rxMethod` inside stores, or `takeUntilDestroyed(destroyRef)`. `effect()` is for side effects only and cleans up with `onCleanup`. Look for timers, listeners and observers that outlive their component.
- Reuse the building blocks in the "Reuse before you build" table in `angular.md`: `NotificationService` (never `MatSnackBar`), `ConfirmDialogService` for destructive actions, `BusyOverlayComponent`, `AppService.isLoading`, `SyncPendingIconComponent`, `LongPressDirective`, `calendar-age.ts`. A hand-rolled duplicate is a Warning.
- `@for` tracks a stable key (`uid` for domain items), members the template reads are `public readonly`, and a new page follows the "To add a page" steps in `angular.md`.

### RTL, UI and feature invariants

- **Hebrew only in `*.strings.ts`:** Grep the touched files other than `*.strings.ts` for `\p{Hebrew}`. Hebrew in a template, in TypeScript or in a comment is a finding, since comments are English only.
- **Mixed direction:** user-entered text (names, notes, descriptions) renders inside `<bdi>`. Fixed left-to-right content (share codes, ids, emails, URLs) sits in an element with `dir="ltr"`. There's no per-component `dir` or `direction`, no `row-reverse` added to "make it RTL", and icons that carry a direction point along the reading direction.
- **360px first:** base styles fit a 360px-wide screen, and wider layouts come from `min-width` queries. A `max-width` query or a fixed width over 360px is suspect. Check that new rows can't overflow at 360px with long Hebrew text.
- **Tokens:** the hook catches colour literals only. Also flag hard-coded shadows, radii or font sizes where a `--app-*` or `--mat-sys-*` token exists, a local `font-family`, and Material internals restyled by class instead of through `mat.<component>-overrides()` in `src/styles.scss`.
- **Events feed (`src/app/features/baby-events/`):** a card's height is `BABY_EVENT_CARD_ITEM_SIZE` and never depends on its content. Each of these is a Blocker, because it breaks the virtual scroll:
  - a new or conditional row in `baby-event-card`;
  - wrapping text without the two-line clamp;
  - an outlined-card token change without a re-checked pixel budget;
  - removing `contain: inline-size` or the page's `ResizeObserver`.
- Icon-only buttons get an `aria-label` from the strings file, and new UI covers its loading, empty, error and disabled states where relevant.

### Hygiene and security

- **Debug logging:** flag every `console.log`, `console.debug` or `console.info` the change adds, and any added `console.*` that logs a Firestore document, a list item or a user object. These are Warnings. Logging an auth token or other credentials is a Blocker. `console.error` and `console.warn` belong only on a failure path, with a short context message.
- **Security rules:** a change to `firestore.rules` or `storage.rules` is a Blocker unless the change is explicitly about them. If the commit messages don't make that clear, say so.
- **Secrets:** nothing beyond the public Firebase web config in `src/environments/`. No keys, tokens or credentials anywhere, and `.claude/settings.local.json` and `CLAUDE.local.md` stay out of git.
- **Project rules in `CLAUDE.md`:**
  - no new npm package without a clear reason (check `package.json`);
  - no `*.spec.ts` files or test scaffolding;
  - no demo, stub or placeholder code;
  - no commented-out code.
- **Hosting:** in `firebase.json` and `ngsw-config.json`, keep the `/__/auth/**` navigation exclusion and the cache headers described in `pwa.md`.

## 4. Report

Before reporting a finding, check it against the full file, and drop anything you can't point to in the code. Give `file:line` in the new version of the file, and cite a rule by its file name (`CLAUDE.md`, `angular.md`, and so on).

Severity:

- **Blocker:** wrong behaviour, data loss, a broken invariant or a security problem. It must be fixed before merging.
- **Warning:** a rule violation, or a likely bug on a rare path. Fix it before merging, or defer it knowingly.
- **Nit:** clarity or consistency, safe to skip.

Your final message is the report, in this format. Write "None." under a severity with no findings.

```markdown
## Code review: <scope, e.g. "branch feature-x vs main, 3 commits, 12 files" or "working tree, 4 files">

### Blocker
- `src/app/path/file.ts:42`: <what is wrong>. **Why:** <the consequence>. **Fix:** <the concrete change>.

### Warning
- ...

### Nit
- ...

### Merge verdict: Approve | Request Changes
<One or two sentences: the findings that decided it, or why it is safe to merge.>
```

The verdict is **Request Changes** if there is any Blocker; otherwise **Approve**, naming any Warnings worth fixing first.
