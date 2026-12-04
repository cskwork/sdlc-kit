# v3.17.0: Decisions inbox clarity, stepped terminal actions, and message draft delegation

## Why
- Human-wait and fix decision cards in the unified `/` workspace previously surfaced raw internal prefixes (such as `env-human:` or decision IDs) as headlines, duplicated terminal boxes when both `- run:` and `- exec:` were present, and displayed fabricated recommendation percentages on manual checklists with no `pick`.
- Outbound message tasks buried recipient, body, and links in prose or asked the user to message people manually instead of reviewing an agent-prepared draft.
- The Decisions evidence pane opened on an often-empty `Metrics` tab instead of a plain-language summary of what the item is about and what the user needs to do.

## What changed
- **Structured decision view model** (`todo/workspace/decision-view.mjs`, `todo/web.mjs`, `todo/app/server/src/lib.rs`):
  - Added `buildDecisionModel()` and helpers to clean machine prefixes and repetitive boilerplate from decision titles and waiting notes, extract concise overview facts from linked markdown briefs, and detect both structured message drafts and legacy manual message handoffs.
  - Removed fabricated recommendation confidence percentages and kept `pick == null` checklists neutral instead of falsely highlighting the first choice.
  - Served `/workspace/decision-view.mjs` from both the Node server (`todo/web.mjs`) and the embedded Rust app server (`todo/app/server/src/lib.rs`).
- **Stepped terminal flow, draft preview, and Overview tab** (`todo/workspace/{app.js,i18n.js,styles.css}`):
  - Unified `- exec:` and `- run:` handling into a single primary-first terminal card (`renderTerminalCard`) that separates Step 1 (run/open in Terminal or copy command) from Step 2 (reply/confirm), avoiding duplicate terminal boxes and hiding desktop-only Terminal buttons in web mode when `exec` is available.
  - Added outbound message draft preview cards (`renderMessageDraftCard`) with one-click copy (`copy-draft`) and one-click delegation back to the agent (`delegate-message`) for legacy manual message tasks.
  - Defaulted the Decisions evidence pane to an `Overview` (`요약 · 배경`) tab showing the plain-language ask and brief context, renamed the local snooze button to `Later` / `나중에 보기` so it does not collide with choice labels, and added container-query stacking and Forced-Colors-safe tab indicators.
- **Tests** (`tests/todo-workspace.test.mjs`):
  - Added regression coverage for `/workspace/decision-view.mjs` static serving and all four decision card flows (terminal wait, message draft preview, legacy manual message delegation, and brief overview extraction).

## Know before changing it
- Updating `VERSION` triggers the stale-app notice in any running desktop app until `todo/app/install-macos.sh` rebuilds and reinstalls it.
- Keep `todo/workspace/*` strictly free of inline `<script>` blocks and inline `style=` attributes to satisfy CSP enforcement.
