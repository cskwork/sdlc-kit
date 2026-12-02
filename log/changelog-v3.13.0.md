# v3.13.0: Stale-app notice, not-started folders, follow-up units

## Why
- After the installed kit was pulled to a new version, the app kept running its old built-in server with new pages, and nothing told the person to reinstall it (backlog B-17; three such cases needed a manual kill in November).
- An automation that wrote Jira drafts into `work/<slug>/jira/` before any kit unit existed made `status` call the folder "legacy v0" and BLOCKED (five such folders on 2026-12-02), and `new` refused it (B-08).
- Follow-up work was written as free text and its units were created by hand (B-14).

## What changed
- **Stale app or serve** (`todo/web.mjs`, `todo/app/server`, page): every items payload and stream frame carries `kit: { running, disk, server }`. When the version the server was built from differs from the kit folder's `VERSION`, the board's status line and the narrow list's header say "앱을 다시 설치해 주세요 — 앱 X, 키트 Y" for the app, or "할 일 서버를 다시 시작해 주세요 …" for `todo.mjs serve`.
- **Not started** (`sdlc.sh`, `lib/store.sh`): a work folder without `.state` is legacy v0 only when it holds kit v0 documents; otherwise `status` shows `intent READY — not started: sdlc.sh new <slug>` and `new` adopts the folder, keeping its files.
- **Follow-ups**: `sdlc.sh new <slug> --from <parent>` records `- Follows: <parent>` (and the parent's `Source:`); `status` and `status --json` show `parent` and `follow_ups`; evidence Shipping gains an optional `Follow-ups:` line.

## Decisions
- **Notice, not self-replacement.** The app cannot rebuild itself (it needs cargo and a minute), and a server replacing itself mid-request is riskier than a sentence that names the fix.
- **`status --json` keeps every field's meaning**; only the not-started case changes from `legacy/BLOCKED` to `intent/READY`. The automation that reads it treats `legacy` only as a phase name.

## Know before changing it
- The Node/Rust parity test compares answers text for text; `kit.server` is the one intended difference and is checked per side before it is blanked.
- `SKILL.md` sits at 2,493 of the 2,500-word plan-phase budget.
