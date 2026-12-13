# Baby events: fixed-height feed invariant

The events feed (`pages/baby-events.page.*`) renders event cards in a `cdk-virtual-scroll-viewport` with a fixed item size, so a card's height must never depend on its content.

- `BABY_EVENT_CARD_ITEM_SIZE` (exported from `components/baby-event-card/baby-event-card.component.ts`) is both the viewport's `itemSize` and the card host's height. To change the slot height, change only that constant, and re-check the pixel budget documented on it.
- Never introduce variable-height event cards. Every row in a card stays a single line (`white-space: nowrap; overflow: hidden; text-overflow: ellipsis`) or a fixed-size box, with no conditional rows that add height.
- The one exception is the note, clamped to two lines (`-webkit-line-clamp: 2` with `overflow-wrap: anywhere`) inside a budget that fits the slot. Any other wrapping text needs the same clamp and a re-checked budget.
- The card host keeps `contain: inline-size`, so no text in a card can widen the feed. The viewport's content wrapper sizes itself to its widest item, so one long unbreakable line would scroll the whole feed sideways.
- The card's outline and shape come from the outlined-card tokens (`mat.card-overrides()` in `src/styles.scss`). A token change that alters the outline changes the budget too.
- `baby-events.page.ts` observes the viewport with a `ResizeObserver`. The viewport re-measures itself only on window resize, but the category panel above it changes height when it expands or collapses; without the observer the feed renders too few cards and leaves a blank band. Keep it when restructuring the page.
- Per-event write state (`saving` / `syncing`) lives in `BabyEventsService` (`pendingKind(uid)`), not on the card, because virtual scrolling recycles card instances.
