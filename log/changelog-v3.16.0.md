# v3.16.0: English default & Korean switcher, topic-routed roundtable, advisor cost tuning, and terminal/copy actions

## Why
- The unified `/` workspace launched in v3.15.0 rendered in Korean only, while English is the default across the rest of sdlc-kit (`TUI` and `/legacy`).
- `@rnd` (GPT-6.2 Astra xhigh) and `@proto` (GPT-6.2 Astra high) defaulted to unnecessarily heavy models for routine research and prototyping, and `#roundtable` included only 5 of the 11 specialist advisors.
- Human-wait items carrying `- run:` / `- exec:` commands (or commands mentioned inside waiting notes) needed consistent Open Terminal and Copy command buttons in both Decisions and the Task Detail drawer.

## What changed
- **English default & Settings language switcher** (`todo/workspace/{i18n.js,app.js,boot.js,defaults.js,index.html}`, `todo/web.mjs`, `todo/app/server/src/lib.rs`):
  - Defaulted the `/` unified workspace to English (`DEFAULT_PREFS.lang = 'en'`) and added a top Settings switcher (`English` | `한국어`) persisted in `workspace.json` (`0600`).
  - Localized all five workspace tabs, drawers, modals, toasts, and recommendations, and forwarded the active `lang` to `/api/ask` and `/api/advisor-chat`.
  - Served `/workspace/i18n.js` from both Node (`todo/web.mjs`) and Rust (`todo/app/server/src/lib.rs`) servers.
- **Advisor model efficiency & multi-advisor `#roundtable`** (`todo/workspace/{defaults.js,app.js}`, `todo/autopilot.mjs`, `todo/advisor-chat.mjs`):
  - Tuned `@rnd` and `@proto` defaults to `Claude Opus 5.5 medium` (`$90` / `$85`) across workspace defaults and `autopilot.mjs`.
  - Expanded `#roundtable` membership to all 11 advisors (automatically migrating unmodified legacy 5-member rosters in `mergeWorkspace()`), and updated `selectSpeakers()` so unmentioned roundtable questions convene 2–3 topic-relevant specialists across matched `TOPIC_ROUTES` (explicit `@mentions` still route strictly to mentioned advisors).
- **Terminal open & command copy actions** (`todo/workspace/app.js`):
  - Added `Open Terminal` (pre-typed command on macOS app) + `Copy command` buttons (`renderRunBox`, `renderExecBox`) in both Decisions and Task Detail drawers, plus the `X` shortcut outside text inputs.
  - Added a read-only `Copy command` chip (`renderEmbeddedCmdBox`) for explicit backticked commands inside `waiting` notes without bypassing `bridge.rs`'s `shown_command` invariant.
- **Tests & Docs** (`tests/todo-advisor-chat.test.mjs`, `docs/{index.html,app.js,assets/*}`, `README.md`, `README.ko.md`):
  - Added unit coverage for English default prefs, `@rnd`/`@proto` Opus 5.5 medium defaults, 11-member `#roundtable`, and single-topic/cross-topic/general/`@mention` routing.
  - Added a dedicated Workspace & Desktop App showcase section with real English and Korean screenshots to the GitHub Pages landing page (`docs/index.html`, `docs/app.js`, `docs/assets/`) and READMEs.

## Know before changing it
- Updating `VERSION` triggers the stale-app notice in any running desktop app until `todo/app/install-macos.sh` rebuilds and reinstalls it.
- Keep `todo/workspace/*` and `docs/index.html` strictly free of inline `<script>` blocks and keep `todo/workspace/*` free of inline `style=` attributes to satisfy CSP enforcement.
