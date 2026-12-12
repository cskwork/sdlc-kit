# sdlc-kit architecture

The sdlc-kit core uses Markdown prompts and one Bash script (`sdlc.sh`) with
zero Python dependencies. The agent or host loop calls the script for approvals
and next steps. The Node.js to-do workspace (with optional Tauri 2 Rust desktop
app) and the Python ticket factory are optional.

## Components

| Component | Path | Role |
|---|---|---|
| Skill contract | `SKILL.md` | Entry point an agent loads. Routes a request to a phase, and lists the rules every phase follows (gates, authority, independent eyes, proof, caps). |
| Phase files | `phases/1-intent.md` … `phases/4-evidence.md` | What the agent does in each phase and which artifact it writes. |
| Role files | `roles/scout.md`, `roles/reviewer.md`, `roles/qa.md` | Prompts for subagents that run in a fresh context: read-only scouts (Plan), the adversarial reviewer (Build), and persona QA (Evidence). |
| Templates | `templates/config.md`, `intent.md`, `PLAN.md`, `evidence.md`, `ref.md` | Skeletons the script copies and later parses. |
| State machine | `sdlc.sh` | `init`, `new`, `status [--json]`, `next`, `check`, `approve`, `review`, `score`, `close [--no-change]`, `ship`, `stats`, `memory index`, `dream [--check\|--force]`. The lock, memory index, close-time memory check and log pruning, and dream live in `lib/store.sh`; the event log, `stats` and the stage ladder (`ship`, close's stage check) in `lib/ladder.sh`. `sdlc.sh` sources both. Every command that changes `.state` appends one tab-separated line to `events.log` in the feature folder (time, command, phase after, result, detail), which moves with it into the archive; a failed append only warns. Commands that write `.state` hold `.state.lock` (a noclobber-created file holding the holder's token) from read to write. Parses the Markdown artifacts with awk, keeps per-feature state in `.sdlc/work/<slug>/.state`, and derives phase, state and next action. |
| QA adapters (optional) | `adapters/e2e/`, `adapters/fullqa/` | `adapters/e2e/` provides templates and a vendored agent guide when `qa_runner: e2e`. `adapters/fullqa/` documents `qa_runner: fullqa` for portable 4-tier QA (Tiers 1–2 deterministic + Tiers 3–4 isolated OAuth LLM). |
| Personal to-do & workspace (optional) | `todo/todo.mjs`, `todo/core.mjs`, `todo/tui.mjs`, `todo/web.mjs`, `todo/workspace/`, `todo/locales/`, `todo/app/` | One Markdown to-do file (`~/.sdlc/todo.md`) shown in a tray app, a TUI, and a localhost unified workspace that share one server; syncs each item's sdlc status via batched `sdlc.sh status --json`. The app (Tauri 2) embeds its own Rust server (`todo/app/server`) when no Node server runs. |
| Local automation | `todo/factory.mjs`, `todo/factory-projects.mjs`, `todo/factory-metrics.mjs` | Both servers share a supervisor. Desktop consent binds a repository and permission. Each goal uses a worktree. Project limits cover repair and verification. The on-demand dashboard reads measurement records beside the board. See [local automation](local-automation.md). |
| Proactive advisors (optional) | `todo/advisor-brief.mjs`, `todo/advisor-chat.mjs` | Scheduled read-only advisor briefings stored in `todo-advisors/briefs.json` (Split Desk Reader with inline evidence and 1-click Add to to-do) plus on-demand `#roundtable` / 1:1 CLI chat and `#goals` (`todo/autopilot.mjs`), with Node + Rust `/api/advisor-briefs` parity. |
| Project Wiki (optional) | `todo/wiki.mjs`, `todo/workspace/wiki.js`, `todo/app/server/src/wiki.rs` | ICM (interpretable context memory) reader, optimistic-SHA Markdown editor, `## Core` pinboard, context budget meters, pure-SVG link map, walk-test lint, and NDJSON-streaming `Update Wiki` / `Ask wiki` over `.sdlc/memory/` (including verified symlinked `.sdlc` stores), with Node + Rust `/api/wiki` parity. |
| FullQA dashboard (optional) | `todo/fullqa-bridge.mjs`, `todo/workspace/fullqa.js`, `todo/app/server/src/fullqa.rs` | 4-tier automated QA workspace menu backed by the standalone `fullqa` CLI: priority error alerts, grouped status matrix, 5-run stability dots, app-agnostic Repro Guide cards, CSP-safe `blob:` screenshot/DOM modal, AI validity triage, fail→pass resolution with undo, single-check re-check, and 1-click ignore rules, with Node + Rust `/api/fullqa` parity. |
| Ticket factory (optional) | `factory/` | Optional Python 3.11+ ticket factory running project-supplied adapters, Judge automation policy, self-discovery scans, and exporting additive `todo-feed.json` v1 (`jobs`, `runs`, `health`, `judge`, `discoveries`). |
| Prototype workflow (optional) | `todo/workspace/prototypes.js`, `todo/prototype-service.mjs`, `todo/prototype-html.mjs`, `todo/prototype-worker.mjs` | The workspace uses the same local prototype service through its web and desktop servers. It stores drafts beside the active board file in `todo-prototypes/` and renders each draft in a sandboxed iframe. Review binds the saved revision, and implementation requests and retries reuse the linked board task. The Sol worker continues through the selected project's SDLC gates. |
| Tests | `tests/selftest.sh`, `tests/todo*.test.mjs`, `tests/fixture/` | Bash selftest of the script and prompt budgets, plus `node --test` suites for the to-do. |
| Site | `docs/index.html` | The GitHub Pages landing page (published from `main:/docs`). |

## Data flow

```mermaid
flowchart TB
  subgraph Agent["Agent harness (Claude Code, Codex CLI, pi, Gemini CLI, ...)"]
    A["Author context"]
    S["Scouts (fresh context)"]
    R["Reviewer (fresh context)"]
    Q["QA (fresh context)"]
  end
  K["SKILL.md + phases/ + roles/"] --> A
  A -->|writes| I["intent.md"]
  S -->|write| RF["refs/"]
  A -->|writes| P["PLAN.md"]
  R -->|appends VERDICT| RV["review.md"]
  Q -->|writes| E["evidence.md + logs/"]
  I & P & RV & E --> SH["sdlc.sh (awk parsers)"]
  SH <-->|read / write| ST[".state (hashes, counters, route)"]
  SH -->|exit 0 / 10 / 20 / 30, status --json| A
  H["Human"] -->|approve --human| SH
  SH -->|close| AR[".sdlc/archive/slug"]
  T["todo/ (optional)"] -->|status slug --json| SH
```

One feature lives in `.sdlc/work/<slug>/`. `sdlc.sh` initializes the folder,
validates the artifacts the agent writes, and records changes in `.state`
and `events.log`.

1. **Intent.** `sdlc.sh new <slug>` copies `templates/intent.md` and keeps
   existing artifacts in a work folder without kit files. `status` reports
   such a folder as `intent` / `READY` with a `not started` action. Folders
   with legacy feature documents but no state still show `legacy` / `BLOCKED`.
   `sdlc.sh new <slug> --from <parent>` records `Follows:` and copies the
   parent's `Source:` when present. The parent can be in work or archive.
   Status scans intents in both locations for links. JSON exposes `parent`
   (slug or null) and `follow_ups` (array of slugs).
   The parser scores the "How sure we are" table (six areas, `clear` = 2, `assumed` = 1)
   and refuses approval below 90% or while "Questions for you" are open.
   `approve intent` stores `sha256(intent.md)`, who approved (`human` or
   `agent`), a sequence number, a timestamp and the note.
2. **Plan.** `approve plan` stores `sha256(PLAN.md)` together with the
   `intent.md` hash it was approved against. The parser requires a `Risk
   flags:` line, at least one scenario, a must scenario for every `O<n>`
   outcome, and at most 150 lines. A risk flag forces `--human` and needs an
   `Undo:` line (`flag`, `revert`, `config`, or `none — <why>`); a plan
   approved before that rule keeps its approval.
3. **Build.** `review <slug> pass|fail` accepts only a new `VERDICT:` round in
   `review.md` that matches the argument. A PASS records the HEAD of every bound
   git repository (or HEAD + tree with `--uncommitted`). Three FAILs stop the
   loop.
4. **Evidence.** `score` checks that every planned and previously scored
   scenario has a row, every PASS/FAIL has a non-empty log inside the feature
   folder, and the `Commit:` lines equal the reviewed HEADs with a clean tree.
   It then routes: plan-caused failure or a repeated code failure → Plan;
   every must PASS and ≥ 95% overall → deliver; a blocked must or only blocked
   rows → human; otherwise → Build.
5. **Close.** `close <slug> shipped` re-checks every gate, requires a deliver
   route on the current evidence, refuses a `Shipped:` tree that differs from
   the verified `Commit:`, and for `pr`/`deploy` requires `Authorized: yes` and
   a commit present on a remote, and needs a `Memory:` decision in evidence.md.
   The optional `Follow-ups:` line in Shipping records linked unit slugs.
   With config.md `stages:`, `ship <slug> <stage> <sha> [repo]` runs the same
   delivery checks per stage, refuses unknown, repeated and out-of-order stages,
   and records a `stage:` line in `.state` keyed by the shipped repository's git
   common dir (shared by its worktrees; `score` stores each `Commit:` line's in
   `repo:` lines) and bound to the scored evidence id and build entry; a stage
   sha matches when its tree is the Commit's (`exact`) or it contains it
   (`contains`);
   `close shipped` then needs the last stage per `Commit:` repository, or
   `--at <stage>` naming a recorded one, whose reason goes into the closed note.
   Reproducible caches under `logs/` are pruned, the folder moves to
   `.sdlc/archive/`, and the memory `INDEX.md` is rebuilt.

`status --json` and `next` share one function, `derive`, which walks these
checks in order and returns the first thing that is missing as the next action.

## External dependencies

- **Core loop:** Bash, awk, git (2.31+ preferred: `ship` reads a repository's identity with `rev-parse
  --path-format=absolute`; older git falls back to the relative common dir), and one of `sha256sum`, `shasum` or `openssl`
  (`sha()` in `sdlc.sh` tries them in that order). On Windows, Git Bash or WSL.
- **To-do add-on:** Node.js 18+, standard library only (no `package.json`). The optional tray app needs Rust 1.88+ to build (`todo/app/Cargo.toml`).
- **Factory add-on:** Python 3.11+, Bash and Git. To-do decisions and shadow discovery cards use Node.js 18+. See [factory/README.md](../factory/README.md).
- **QA adapters:** the `e2e` npm package (pinned by `adapters/e2e/VERSION`) when `qa_runner: e2e`, or the standalone `fullqa` CLI (`adapters/fullqa/README.md`) when `qa_runner: fullqa`, only when a project opts in.
- **Agent harness:** any that can read a skill folder or an instruction file
  (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`) and spawn subagents.

## Failure handling

- **Fail closed.** An unknown `human_gates` word means both gates need a human;
  a missing artifact, unfilled template placeholder, malformed table row or
  wrong cell count is reported by name and blocks the step.
- **Stale approvals.** Editing `intent.md` closes the intent gate and every gate
  after it; editing `PLAN.md` closes the plan gate. `approve --sha <hex>` refuses
  bytes other than the ones the human was shown (used by the to-do web page).
- **Caps.** Three review FAILs, three returns to Plan, or three returns to
  Build route to the human; only `approve plan --human` resumes.
- **Atomic writes.** `.state` is written to a temp file and renamed
  (`save_state`); the to-do serializes writes through a lock file (`mutate` in
  `todo/core.mjs`) and refuses a change against an outdated item version.
- **Exit codes.** `next` exits `0` ready, `10` needs a human, `20` blocked,
  `30` done; usage errors exit `2`. Hosts branch on these instead of parsing
  text.
- **To-do web boundary.** Binds `127.0.0.1` only, checks `Host`/`Origin`, and
  requires a per-run token (`todo/web.mjs`). The token is also written to an
  owner-only `todo-web.json` beside the to-do file so the app and later
  launches can reach the server; agents never read it.

## Decisions

The reasoning behind the main design choices is in the ADRs: [0001 four phases, one script](adr/0001-four-phases-one-script.md),
[0002 hash-bound approvals](adr/0002-hash-bound-approvals.md) and
[0003 the script scores and routes evidence](adr/0003-script-scores-and-routes-evidence.md).
