# sdlc-kit v3.24.15

## Organic Advisor ↔ To-do Sync, Brief Handoff, and Factory Queue UX
- **Grounded advisor briefs on to-do creation**: `adviceToTodo` writes full advisor context (`tldr`, `whyNow`, `recommendations`, `beforeAfter`, `evidence`, `followUps`) to `todo-briefs/<advice-id>.md`, attaches it as `brief`, and places the new task at the top of open items (after pinned items).
- **Bidirectional reverse sync & navigation**: Completing, reopening, or deleting an advice-linked task via CLI (`todo.mjs done`), Node (`web.mjs`), or Rust (`sdlc-todo`) automatically syncs the linked advice card in `briefs.json`. Task detail shows an origin link back to the advice card and an inline brief reader; advisor cards show live linked task status and one-click recovery if a task was removed.
- **Project picker & honest factory queue UX**: Board composer and task detail support project selection (`POST /api/items` with `project`/`top`, `POST /api/item edit` with `project`) and show live `todo-worker` queue position, next check time, and one-click manual run instead of synthetic mock subtasks.
- **CLI & factory telemetry polish**: `todo.mjs list --json` exposes `adviceId` for downstream worker/factory isolation, and the advisor desk now displays and toggles `factory` telemetry sources and evidence cleanly.
