# v3.15.0: Unified Quiet Monolith workspace, live advisor chat, and full-auto goals

## Why
- Triaging decisions, monitoring active agents across SDLC stages, managing advisor roles/skills, and inspecting automation health previously required jumping across separate views with no persistent workspace configuration.
- Board cards did not visually separate actively running agents from queued work or show each item's position across the 5 SDLC phases at a glance.
- Advisor discussions needed real local CLI execution with persistent history and per-session context management rather than static placeholders.

## What changed
- **Unified Quiet Monolith workspace** (`todo/workspace/*`, `todo/web.mjs`, `todo/workspace-store.mjs`, `todo/app/server/src/{lib,workspace}.rs`):
  - Made the Quiet Monolith Bone Light workspace the default `/` surface (preserving the original board at `/legacy`), with Decisions (`결정`) first, 4-edge docking, theme/density/menu customization, and clickable ticket popup links (`KEY ↗`) across web and macOS app.
  - Added configurable detail open modes (`sidebar` | `popup` | `new window`) with native Tauri secondary windows (`todo/app/src/{board,bridge,lib}.rs`, `todo/app/build.rs`) and live SSE + `BroadcastChannel` synchronization.
  - Persisted workspace state atomically to `workspace.json` (`0600`) with Hermes profile discovery and display-only local quota snapshots across both Node and Rust servers.
- **Color-coded Board & stage pipeline UX** (`todo/workspace/{app.js,styles.css}`):
  - Defaulted the Tasks (`할 일`) view to Kanban with a List switcher and a Status vs. 5-Stage (`intent` · `plan` · `build` · `evidence` · `deliver`) Kanban toggle.
  - Highlighted live working agents (`todo-working.json` heartbeat, active subtasks, or `#목표` goals) at the top of columns with emerald cards, pulsing status chips, elapsed duration, and 5-segment SDLC stage rails plus an interactive stage filter bar.
- **Real CLI-backed Advisor Chat & `#목표` Full-Auto Mode** (`todo/advisor-chat.mjs`, `todo/autopilot.mjs`, `todo/web.mjs`, `todo/app/server/src/ask.rs`):
  - Connected advisor channels and 1:1 DMs to installed, signed-in `claude` and `codex` CLIs via `/api/advisor-chat` (streaming NDJSON, read-only project sandbox, per-advisor Claude `--resume` sessions, Codex rolling context summary compaction, and persistent per-thread history under `todo-advisor-chat/`).
  - Added `#목표` full-auto orchestration (`todo/autopilot.mjs` + UI tracker) that runs Phase 1 strategy/research and Phase 2 prototype build automatically, enforces a mandatory human `prototype_gate` (revise or approve), and automates Phase 3 implementation, verification, release, and marketing after approval.
  - Fixed inbox AI Ask streaming to load saved card history and parse NDJSON events directly.
- **Tests** (`tests/todo-{workspace,autopilot,advisor-chat}.test.mjs`):
  - Added Node and Rust parity tests covering `/api/workspace`, `autopilot.mjs`, and `/api/advisor-chat` (auth, validation, read-only CLI flags, `--resume` sessions, and rolling compaction).

## Know before changing it
- Updating `VERSION` triggers the stale-app notice in any running desktop app until `todo/app/install-macos.sh` rebuilds and reinstalls it.
- Keep `todo/workspace/*` strictly free of inline `style=` attributes and inline `<script>` blocks to satisfy the CSP enforced by `tests/todo-web.test.mjs`.
