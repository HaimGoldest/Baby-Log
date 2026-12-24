---
paths:
  - "src/**/*.scss"
  - "src/app/**/*.html"
  - "src/app/core/theme/**"
  - "src/app/core/services/theme.service.ts"
  - "src/app/shared/components/theme-picker/**"
  - "src/app/shared/components/category-icon/**"
---

# Styling, design system and RTL

Styling is global-first: one design system in `src/styles.scss`, built on Angular Material 3 (`mat.theme()`) and CSS custom properties. Its header comment maps its 7 sections; read it before adding a token.

## Tokens

- Take every visual value from a design token:
  - `--app-*` for app semantics: surfaces, borders, shadows, text, brand, font (`--app-font-family`), status pairs (`--app-success`, `--app-info`, `--app-warning`, `--app-danger`, each with a `-bg`), and the derived `--app-surface-overlay`, `--app-state-hover` and `--app-shadow-bar`.
  - `--mat-sys-*` for Material system roles: type (`font: var(--mat-sys-title-medium)`) and shape (`var(--mat-sys-corner-large)`).
- Never put colour literals (`#hex`, `rgb()`/`rgba()`, named colours) in component SCSS. If no token fits, add one to `src/styles.scss` rather than hardcoding a value. Derive tints with `color-mix()` over tokens.
- Theme values live only in the `:root[data-theme='…']` blocks and the `$_theme-key-colors` and `$_category-color-palette` maps in `src/styles.scss`.
- **Add a theme:** add an `{ id, label }` entry to `APP_THEMES` in `src/app/core/theme/app-themes.ts` (label in `app-themes.strings.ts`), add its background and primary to `$_theme-key-colors`, and give it a matching `:root[data-theme='<id>']` block. The theme picker and its swatch pick it up automatically.
- Restyle Material components with token overrides (`mat.<component>-overrides()` in `src/styles.scss`), never by targeting their internal classes. App-wide card, toolbar and FAB looks are already defined there. The outlined-card tokens are part of the event card's fixed-height budget: see `src/app/features/baby-events/CLAUDE.md` before changing them.
  - Intentional exception: section 6 of `src/styles.scss` corrects by class two places where Material's own CSS is wrong in RTL and no token covers it. They are `.mat-mdc-menu-item` (`text-align`), and the label of a slide toggle with `labelPosition="before"` (`.mat-mdc-slide-toggle .mdc-form-field--align-end > .mdc-label`), which would otherwise touch the switch. The second gives every such toggle its 12px gap, so don't add spacing locally.
- No `!important` and no `::ng-deep`. To let a parent adjust a child component, give the child a CSS custom property hook (as `AlertMessageComponent` does with `--alert-elevation`).

## Established patterns: reuse them rather than restyling locally

- **Cards:** content cards are `<mat-card appearance="outlined">` (surface, hairline border, soft shadow); the default elevated card is for tonal surfaces such as alerts.
- **Buttons:** the primary action is `mat-flat-button`; secondary actions are `mat-button` or `mat-stroked-button`. Add `app-danger-action` or `app-success-action` to any Material button, icon button or menu item to colour it by meaning.
- **Do not use the M2 `color="primary|accent|warn"` attribute:** it has no effect in this theme.
- **Event categories:** show a category's icon with `<app-category-icon [category]>` (size it with `--category-icon-size`). By default every category takes the active theme's container pair (`--app-primary-container` / `--app-on-primary-container`), so a new category needs no styling. Users can give a category one of the 20 `CATEGORY_COLOR_PALETTE` colours (`src/app/core/theme/category-colors.ts`, labels in `category-colors.strings.ts`) from the "בחר צבע קטגוריה" menu on each favorite card in the preferences page; the choices are saved sparsely in `User.categoryColors`, with no entry for a category on the default. `<app-category-icon>` applies them by itself (pass `[colorOverride]` to preview an unsaved choice); anything else resolves the colour id with `resolveCategoryColor(sessionStore.categoryColors(), categoryId)` and binds it to `data-category-color` (as the event card's pill does).
- **Category colour tokens:** each palette colour has `--app-cat-palette-<id>-bg` / `-fg` tokens (light values on `:root`, glare-free values in the `dark` block, every pair ≥ 5:1), and `default` maps to the theme's container pair. An element with `data-category-color="<id>"` exposes the chosen pair as `--app-cat-bg` / `--app-cat-fg`, plus `--app-cat-accent` for preview swatches; read them with a fallback, e.g. `var(--app-cat-bg, var(--app-primary-container))`. **Add a colour:** add an `{ id, label }` entry to `CATEGORY_COLOR_PALETTE` and a row to `$_category-color-palette`. Ids are stored in user profiles, so never rename or remove one; retune its values in `styles.scss` instead.
- **Themes:** never write `data-theme` or the theme cache directly. `ThemeService.preview()` shows a theme on screen only, and `cancelPreview()` returns to the saved one (the preferences page calls it on cancel and in `ngOnDestroy`). A theme is saved with the rest of the preferences in one `SessionStore.updatePreferences()` write, followed by `ThemeService.confirmSaved()`, which caches it. To preview a theme that is not active, put `data-theme-swatch="<id>"` on an element and read `--app-swatch-bg` / `--app-swatch-primary` (as `ThemePickerComponent` does).
- **Pages** scroll themselves (`:host { flex: 1; min-height: 0; overflow-y: auto; }`), because the app shell's `main` hides overflow.
- **Settings sections:** the preferences page groups settings in `mat-expansion-panel`s that start collapsed. Top-level panels (`.app-preferences-panel` inside a plain `.app-preferences-panels` container, not a `mat-accordion`, which would square their corners) look like outlined cards; sub-panels go in `<mat-accordion multi displayMode="flat" class="app-preferences-subpanels">` with `.app-preferences-subpanel`. Their looks live in section 7 of `src/styles.scss`, as do the header's content classes (`.panel-title`, `.panel-title-text`, `.panel-icon`, `.panel-summary`, `.summary-pill`), so a panel that is a component of its own (`PushNotificationsPanelComponent`) looks the same. A new settings area is one more top-level panel.

## Component SCSS

- Layout only: display, flex/grid, gap, sizing, positioning, and responsive breakpoints. Clear class names, simple selectors, shallow nesting.
- Mobile-first: base styles target a 360px-wide screen; add `min-width` breakpoints for larger ones.
- Keep it small: the production build warns at 6 kB and fails at 10 kB per component stylesheet (`anyComponentStyle` budget in `angular.json`).
- No inline styles unless there is a clear reason.
- The `check-scss` hook flags colour literals, `!important`, `::ng-deep`, `letter-spacing` and physical left/right properties. A deliberate, direction-neutral exception gets `/* scss-ok: <reason> */` on the same line.

## RTL and Hebrew text

- The document is `dir="rtl"` (`src/index.html`); rely on it and never set direction per component. Flex and grid already flow right to left: never add `row-reverse` to "make it RTL", which flips it back to left-to-right order.
- Use logical properties: `margin-inline-start/end`, `padding-inline`, `inset-inline-start/end`, `border-inline-start`, `border-block-end`, `text-align: start/end`, `float: inline-start/end`.
- Icons that carry a direction (back, forward, chevrons, "next") must point along the reading direction: in RTL, "forward" points left.
- Progress indicators, sliders and carousels run from right to left.
- Never add letter-spacing to Hebrew; M3's tracking values assume Latin, and `styles.scss` already resets them. Fonts come from `--app-font-family` (Heebo, Rubik or Assistant per theme); don't set `font-family` locally.
- Text whose direction differs from the page needs isolation in the template; see `angular.md` ("Mixed Hebrew and English text").

## Accessibility and UX

- Prefer accessible Angular Material components over custom HTML, and semantic HTML (headings, lists, `<button>` for actions) over `div`s.
- Everything works by keyboard, with visible focus states.
- Form controls use the `mat-form-field` pattern consistently, with a `mat-label`, plus `mat-hint` / `mat-error` where useful. Icon-only buttons get an `aria-label` from the strings file.
- Text contrast meets WCAG AA (4.5:1 for text, 3:1 for UI boundaries) in every theme, including `dark`.
- Include loading, empty, error and disabled states where relevant.
- Hover and active feedback uses colour, opacity or shadow, never a transform that shifts layout. Keep motion minimal, and respect `prefers-reduced-motion` in any new animation.
- Icons are `<mat-icon>` (Material Icons font), never emoji.
- Prefer calm, clean, practical UI with consistent spacing and a clear hierarchy. Use dialogs and tooltips only when they genuinely help.
