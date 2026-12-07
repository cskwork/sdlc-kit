# v3.19.1

Status-first priority-sorted Todo Kanban, 1-click allowlisted manual job triggers with schedule tooltips, and plain-language factory-fix card humanization.

## Changes

- **Status-first & priority-sorted Kanban**: placed the `By status | By stage` switch at the leading edge of the board bar with `By status` as the default (persisted in `workspace.json`), and applied deterministic highest-priority-first ordering (`live > blocked > pinned > urgent/production/self-discovered > unread/decision > late stage > newest activity`) across status Kanban columns, stage Kanban, and list view (newest-first in Done).
- **1-click manual runs & job tooltips**: added `prod-scout` (manual-first) to default schedules, merged missing default schedule IDs into existing `workspace.json` without losing saved preferences, added hover/focus descriptive tooltips to every job title, wired 1-click `run-job <id>` triggers (plus an on-demand scan button in Automation → Discoveries), and implemented allowlisted detached job execution plus `feed.jobs` live status export in `factory/`.
- **Plain-language factory-fix cards**: translated cryptic `[Factory fix]` / `[공장 수정]` internal error titles and backgrounds into readable plain sentences across Kanban, List, and Decisions while preserving the verbatim original technical strings in tooltips and Developer details.
