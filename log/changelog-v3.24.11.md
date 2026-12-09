# sdlc-kit v3.24.11

## FullQA Inline Run Accordion & Schedule Input Polish
- **Inline run expansion**: Clicking any run row in Recent Runs now expands its details directly underneath that row inside its own card (with expand/collapse toggle and chevron indicator) instead of rendering below the entire list.
- **Keep project ignore rules accessible**: Moved the project-level ignore rules manager beneath the runs list so it stays reachable even when all runs are collapsed.
- **Viewport-safe accordion scroll**: Automatically scrolls the newly expanded run into view if collapsing a previous run above it shifts it out of the viewport.
- **Schedule time input alignment**: Raised selector specificity for `.fqa-sched-controls .fqa-time-input` so the daily patrol time picker matches the 32px height of the heartbeat interval selector.
