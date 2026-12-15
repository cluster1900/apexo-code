# Help Dialog V2 Scrolling

## BUG-20261215-007 — Help dialog body clips tutorial topics and cannot scroll

- **Affected scope**: `packages/ui/src/v2/components/dialog-v2.css`, `packages/app/src/components/dialog-help-v2.tsx`, `packages/app/src/components/dialog-help-v2.test.tsx`, `packages/app/e2e/help-dialog.test.ts`
- **Status**: Fixed and verified
- **Verified occurrences**: 1
- **Linked constraints**: None

### Observed vs. expected behavior

- **Observed**: Opening the **Help** dialog (`DialogHelpV2`) rendered the header, the **How-to guides and docs** grid, the first tutorial topic (**1. Your first prompt**), and the clipped top edge of **2. Attaching context** above the **Check for Updates...** footer, with no ability to scroll down to the remaining tutorial items (topics 2–8).
- **Expected**: The **Help** dialog fits up to its viewport-bounded max-height with header and footer pinned, and its body scrolls vertically so users can reach all eight tutorial topics via mouse wheel, trackpad, or scrollbar without affecting non-scrolling `DialogV2` dialogs.

### Reproduction steps

1. Open Apexo Desktop or the web app (`packages/app`).
2. Click **Help** in the left sidebar to open `DialogHelpV2`.
3. Hover over the Tutorial list and scroll down with the mouse wheel or trackpad.
4. Observe that the body stays clipped at the top of topic 2 and `scrollTop` remains `0`.

### Root cause

1. `packages/ui/src/v2/components/dialog-v2.css` is imported directly into `dialog-v2.tsx` outside `@layer components`, and declared unlayered `overflow: hidden` on `[data-slot="dialog-body"]`. Under CSS Cascade Layers, unlayered declarations unconditionally override `@layer utilities`, so Tailwind's `overflow-y-auto` on `DialogBody` in `DialogHelpV2` (as well as other scrollable `DialogV2` bodies such as `DialogEditProjectV2` and `DialogSelectModelUnpaidV2`) was defeated by `overflow: hidden`.
2. In `dialog-v2.css`, `&[data-size="large"] [data-slot="dialog-container"]` (`height: 480px`) appeared after `&[data-fit] [data-slot="dialog-container"]` (`height: auto`) with identical `(0, 3, 0)` specificity, locking `<Dialog size="large" fit>` to a rigid 480px height and leaving `[data-fit]` without a viewport `max-height` bound.

### Fix

1. In `packages/ui/src/v2/components/dialog-v2.css`:
   - Declared `@layer theme, base, components, utilities;` and moved the default `[data-component="dialog-v2"] [data-slot="dialog-body"] { overflow: hidden; }` into `@layer components` so dialogs default to clipping while utility classes like `overflow-y-auto` in `@layer utilities` can opt in to vertical scrolling.
   - Added `min-height: 0;` to `[data-slot="dialog-body"]` so flex shrinking works reliably inside `[data-slot="dialog-content"]`.
   - Moved `&[data-fit]` after `&[data-size="large"]` and `&[data-size="x-large"]`, added `max-height: calc(100vh - 32px);` on `[data-fit] [data-slot="dialog-container"]`, and constrained `[data-size="large"]` width to `min(calc(100vw - 32px), 640px)`.
2. In `packages/app/src/components/dialog-help-v2.tsx`:
   - Added `min-h-0` and `overscroll-contain` to `DialogBody` and `shrink-0` to the two inner content sections so neither section collapses inside the scroll container.
3. Render the real `DialogHelpV2` in the unit test. The previous hand-written dialog could keep passing if the scroll class moved to a different element in the application.
4. Exercise the sidebar Help action in Playwright at 960×640. The responsive home page has two Help buttons, so the test selects the one in the projects sidebar. Check that a wheel event advances the body, brings the last topic fully into view, and leaves the title and update button in place.

### Verification

- `cd packages/app && bun test --conditions=browser --preload ./happydom.ts ./src/components/dialog-help-v2.test.tsx` — 2/2 pass (15 assertions).
- `cd packages/app && bun run test:unit` — 145/145 pass across 31 files (1284 assertions).
- `cd packages/app && bun run typecheck:e2e` and `bun run test:e2e:local --repeat-each=2 --workers=2` with a local backend — typecheck passed and both Playwright tests passed twice in Chromium (4/4).
- `cd packages/ui && bun run typecheck`, `cd packages/app && bun run typecheck`, and `cd packages/desktop && bun run typecheck` — all pass with 0 errors.
- `cd packages/app && bun run build` — production Vite build passes.
- Real Chrome verification (Playwright) against both the production Vite CSS bundle (at 960×640, 1280×900, and 520×420 viewports) and the live `vite dev` SolidJS + Kobalte modal app (clicking the sidebar **Help** button): confirmed `DialogBody` computes `overflow-x: hidden; overflow-y: auto` (while a plain `DialogBody` without `overflow-y-auto` still computes `overflow: hidden`), mouse wheel scrolling advances `scrollTop` from `0` to `538` (`maxScrollTop: 538`) reaching tutorial topic 8 (**8. Switching from another tool**) completely inside the scroll viewport while header and footer stay pinned.
