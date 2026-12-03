# v3.14.0: Action-first Needs-you triage and board UI craft

## Why
- Cards in the Needs-you lane looked identical whether they required a real human decision, carried an optional non-blocking notice, or had already been answered and were waiting for an agent to pick them up.
- Environment-wait items flagged as blocked in the board feed stayed in Needs-you instead of moving to the Blocked lane, crowding out decisions that actually waited on the operator.
- The board and detail panel needed clearer action hierarchy, WCAG AA contrast across light and dark themes, >= 14px typography, and a single-row panel header without wrapping controls.

## What changed
- **Answer priority & lane routing** (`todo/status.mjs`, `tests/todo-board.test.mjs`):
  - Added `answerMeta()` to separate cards requiring a real answer (`approve`, `choose`, `run`, `reply`) from optional/informational notices (`soft`).
  - Stopped feed `turn: "you"` entries from pulling already-answered (`handoff`) cards back into the Needs-you lane.
  - Routed feed-marked environment-wait (`blocked`) cards without choices or approval gates into the Blocked lane.
- **Action-first board & panel UI** (`todo/page/index.html`, `todo/page/board.js`, `todo/page/app.css`, `todo/locales/{ko,en}.mjs`):
  - Added a top-bar `#next-answer` CTA (`Open next answer (N)` / `다음 답변 열기 (N)`) that jumps straight to the next answer-needing card, and sorted `needsAnswer` cards ahead of `soft` cards in each cell and queue.
  - Visually emphasized answer-needing cards (`data-priority="answer"`) with action pills and two-line ask previews while de-emphasizing optional cards (`data-priority="soft"`).
  - Placed `.decision-surface` (question, AI pick, choices/gate/reply) above supporting context in the right detail panel, tightened `.panel-bar` so navigation and mode controls stay on one line, removed decorative side stripes/badge pulse/empty `<img>`, and enforced >= 14px text and WCAG AA contrast in both light and dark themes.

## Decisions
- **Separate priority visually rather than hiding optional notices.** Non-blocking notices remain visible in the Needs-you lane under an Optional pill so nothing silently disappears, while real decisions sort first and drive `#next-answer`.
- **Keep `statusOf(item)` unchanged for server/Rust parity.** Priority and feed-assisted lane adjustments live in `boardCards()` so the Node and Rust servers keep identical `/api/items` payloads.

## Know before changing it
- `tests/todo-page.test.mjs` parses both light and dark `:root` blocks as 6-digit hex tokens and enforces >= 4.5:1 contrast on every paired token.
- Updating `VERSION` triggers the v3.13.0 stale-app notice in any running desktop app until `todo/app/install-macos.sh` rebuilds and reinstalls it.
