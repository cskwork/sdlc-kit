# sdlc-kit architecture

The sdlc-kit core uses Markdown prompts and one Bash script (`sdlc.sh`) with
zero Python dependencies. The agent or host loop calls the script for approvals
and next steps. The Node.js to-do workspace (with optional Tauri 2 Rust desktop
app) and the Python ticket factory are optional.

## Components

### Core

| Component | Path | Role |
|---|---|---|
| Skill contract | `SKILL.md` | Entry point an agent loads. Routes a request to a phase, and lists the rules every phase follows (gates, authority, independent eyes, proof, caps). |
| Phase files | `phases/1-intent.md` … `phases/4-evidence.md` | What the agent does in each phase and which artifact it writes. |
| Role files | `roles/scout.md`, `roles/reviewer.md`, `roles/qa.md` | Prompts for subagents that run in a fresh context: read-only scouts (Plan), the adversarial reviewer (Build), and persona QA (Evidence). |
| Templates | `templates/config.md`, `intent.md`, `PLAN.md`, `evidence.md`, `ref.md` | Skeletons the script copies and later parses. |
| State machine | `sdlc.sh` | Every command. Parses the Markdown artifacts with awk and derives phase, state and next action. [All commands](reference.md#commands). |
| Store | `lib/store.sh` | Lock, memory index, the memory check and log pruning at close, and `dream`. |
| Ladder | `lib/ladder.sh` | Event log, `stats` and the delivery stages (`ship`, and the stage check of `close`). |
| Example run | `examples/first-feature.sh` | One feature through all four phases in a temporary folder, with prepared answers in place of the agents. |

`sdlc.sh` sources both files in `lib/`. It keeps the state of a feature in
`.sdlc/work/<slug>/.state`. A command that writes `.state` holds `.state.lock`
from read to write: a file created with `noclobber` that contains the holder's
token. Each change also appends one tab-separated line to `events.log` (time,
command, phase after, result, detail), which moves into the archive with the
feature. A failed append only warns.

### Optional parts

| Component | Path | Role |
|---|---|---|
| To-do and workspace | `todo/todo.mjs`, `core.mjs`, `tui.mjs`, `web.mjs`, `workspace/`, `locales/` | One Markdown to-do file (`~/.sdlc/todo.md`) shown in a browser workspace and a terminal view. Reads the status of each linked feature with batched `sdlc.sh status --json`. |
| Desktop app | `todo/app/` | Tray app for macOS and Windows (Tauri 2). Embeds its own Rust server (`todo/app/server`) when no Node server runs; both servers offer the same API. |
| Local automation | `todo/factory.mjs`, `factory-projects.mjs`, `factory-metrics.mjs` | One supervisor shared by both servers. Consent on the desktop binds a repository and a permission, each goal gets its own worktree, and project limits cover repair and verification. See [local automation](local-automation.md). |
| Advisors | `todo/advisor-brief.mjs`, `advisor-chat.mjs`, `autopilot.mjs` | Scheduled read-only briefings in `todo-advisors/briefs.json`, chat on demand, and goals. |
| Wiki | `todo/wiki.mjs`, `workspace/wiki.js` | Reads and edits `.sdlc/memory/`, including a linked store. An edit names the hash it started from, so it cannot overwrite a newer page. |
| Prototypes | `todo/prototype-service.mjs`, `prototype-html.mjs`, `prototype-worker.mjs` | Drafts in `todo-prototypes/` beside the to-do file, shown in a sandboxed frame. Review binds the saved revision; the implementation still goes through the project's gates. |
| FullQA dashboard | `todo/fullqa-bridge.mjs`, `workspace/fullqa.js` | Results of the standalone `fullqa` CLI: alerts, stability, steps to reproduce, screenshots and ignore rules. |
| QA adapters | `adapters/e2e/`, `adapters/fullqa/` | Templates and an agent guide for `qa_runner: e2e`, and the notes for `qa_runner: fullqa` with its four tiers of checks. |
| Ticket factory | `factory/` | Python runner that works through tickets with adapters a project supplies, and exports `todo-feed.json` for the to-do. |

### Tests and site

| Component | Path | Role |
|---|---|---|
| Script tests | `tests/selftest.sh`, `tests/fixture/` | Behaviour of the script and size limits of the prompts. Runs the Node suites when Node is present. |
| Node tests | `tests/todo*.test.mjs`, `tests/site*.test.mjs` | The to-do, and the site: its pages, links, both languages and the score demo against `sdlc.sh`. |
| Site | `docs/`, `site/` | GitHub Pages, published from `main:/docs`. `site/build.mjs` turns the Markdown in `docs/` into the committed HTML pages. |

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
   every must PASS and ≥ 95% overall, or no FAIL and only optional planned rows
   BLOCKED → deliver, naming the BLOCKED rows as not verified; a blocked must,
   or a blocked row that QA added or that failed before → human; otherwise →
   Build.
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
