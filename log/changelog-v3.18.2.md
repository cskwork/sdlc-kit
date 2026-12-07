# v3.18.2 — Recent runs ordering, desktop shell bridge, and reliability fixes

Fixes unified workspace regressions and operational edge cases found during retrospective testing.

- **Recent runs show the latest entries first.** Both Automation → Recent runs and per-card run history now sort feed runs newest-first instead of slicing the oldest chronological entries.
- **Upgrade and critical alert visibility.** The unified workspace now restores the B-17 running-vs-disk kit version banner and surfaces `level: "bad"` feed alerts across all tabs (with a badge on Automation and a one-click jump/dismiss control).
- **Desktop quit & unsent draft protection.** `todoPage.busy`, `carry`, `askQuit`, and `window.todoApp.unsent` are wired in the unified workspace, covering reply, ask, advisor chat, board add, and prototype generation/drafts.
- **Honest Automation controls.** The Judge switch binds directly to a pinned board setting card when present (falling back to workspace preference otherwise), schedule entries clearly state they are workspace notes rather than system cron/launchd triggers, and `#goals` describes its state-tracker behavior accurately.
- **Scoped exec logs and cleaner sidecars.** `todo-runs.log` is now written beside `todo.md` in both the Node and Rust servers (preventing test runs or alternate boards from polluting `~/.sdlc/todo-runs.log`), `working` heartbeats clean stale `.todo-working.json.*.tmp` orphans older than 1 hour, and the macOS app redirects `/dev/null` stderr launches to a private rotating `todo-app.log`.
- **Faster prototype generation and portable tests.** Prototype generation defaults to Codex `service_tier="fast"` (respecting `todo-agent.json` overrides), and `tests/todo-autopilot.test.mjs` resolves its script path independently of the working directory.

The macOS app embeds its own server and shell. Rebuild with `bash todo/app/install-macos.sh` when upgrading an existing desktop installation.
