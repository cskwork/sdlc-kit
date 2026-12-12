<div align="center">

# sdlc-kit

### Stop letting coding agents mark their own homework.

**A portable four-phase SDLC for AI coding agents, in any codebase and any domain.**

Intent → Plan → Build → Evidence. Parallel scouts before code, an adversarial reviewer after it, and a scored, routed proof at the end.

[![Release](https://img.shields.io/github/v/release/cskwork/sdlc-kit?style=flat-square&color=C79A55)](https://github.com/cskwork/sdlc-kit/releases/latest)
[![GitHub Pages](https://img.shields.io/badge/live_site-open-C79A55?style=flat-square)](https://cskwork.github.io/sdlc-kit/)
[![Harness neutral](https://img.shields.io/badge/harness-pi_%C2%B7_Claude_Code_%C2%B7_Codex_%C2%B7_Gemini-24211E?style=flat-square)](#quick-start)

[**See the live site**](https://cskwork.github.io/sdlc-kit/) · [**Quick start**](#quick-start) · [**Read the contract**](SKILL.md) · [**한국어**](README.ko.md)

</div>

---

Coding is fast now. **Being wrong is still expensive.** An agent that starts by
writing code finds the side effects last, and an agent that checks its own work
finds few. sdlc-kit puts understanding first and independent proof last, and
keeps everything in between small.

It is adapted from [Anthropic's AI-Native SDLC playbook](https://claude.com/blog/the-ai-native-sdlc-playbook)
and needs no particular harness: the core loop is Markdown plus one shell script.
The personal to-do is an optional Node 18+ add-on.

> sdlc-kit is an independent project and is not affiliated with Anthropic.

## The loop

```mermaid
flowchart LR
  I["1 Intent"] -->|you approve| P["2 Plan"]
  P -. gap found .-> P
  P -->|plan approved| B["3 Build"]
  B -. FAIL: fix, re-review .-> B
  B -->|review PASS| E["4 Evidence"]
  E -. plan was wrong, or same failure twice .-> P
  E -. code failed .-> B
  E -->|every must passes, 95%+ overall| D(["ship"])
  E -->|no environment to run it| H(["you decide"])
```

| Phase | What happens | Goes back when |
|---|---|---|
| **1 Intent** | What you asked, what the agent understood, and the risks in it, scored for clarity across six areas. Below 90% the agent explores, reproduces the bug, researches the spec or asks the requester on the ticket, issue or pull request. It reads top-down in plain words — **At a glance** (What changes, Not included, Your call), **What was asked**, **Why this came up** (marked `(inferred)` when the agent had to infer it, with its evidence), **What we will do** with its Done when criteria, **Risks**, **Shipping** and **Questions for you** — and keeps the agent's evidence (**Key terms**, **How sure we are**, **Facts**) at the bottom; you approve it by answering "is this what you want?". | — |
| **2 Plan** | Parallel scouts map source of truth, data, logic and user flow into `refs/`; one `PLAN.md` holds AS-IS → TO-BE, side effects and the scenarios QA will run. | the gap check finds holes |
| **3 Build** | The smallest complete change, committed, then a separate adversarial reviewer. | the review FAILs: fix it, review again |
| **4 Evidence** | Real checks, then every scenario as its persona through the real interface. `sdlc.sh score` scores and routes it; the agent does not judge. | the plan was wrong or the same failure came twice → Plan; code failed → Build |

Every way back is capped at three — three review FAILs, three returns to Plan,
three to Build — then the loop stops for you, and only
`sdlc.sh approve plan --human` resumes it. A scenario that could not run counts
as failed, only you can remove a scenario, and every PASS needs its log.

## How it is built

No runtime: Markdown prompts the agent reads, one Bash script that records
and routes, and an optional Node to-do. Full map:
[docs/architecture.md](docs/architecture.md).

```mermaid
flowchart LR
  K["SKILL.md · phases/ · roles/"] --> A["agent (author)"]
  A -->|writes| W[".sdlc/work/slug/<br/>intent.md · PLAN.md · review.md · evidence.md"]
  SUB["scouts · reviewer · QA<br/>(fresh contexts)"] -->|write| W
  W --> S["sdlc.sh<br/>awk parsers + .state"]
  HU["you"] -->|approve --human| S
  S -->|"next: exit 0/10/20/30<br/>status --json"| A
  T["todo/ (Node, optional)"] -->|status slug --json| S
```

Key decisions ([ADRs](docs/adr/)):

- **Approvals bind bytes.** `approve` stores the sha256 of `intent.md` or
  `PLAN.md` (the plan also stores the intent hash it was approved against) and
  who approved; any edit closes the gate (`gate_intent`, `gate_plan` in
  [`sdlc.sh`](sdlc.sh), [ADR 0002](docs/adr/0002-hash-bound-approvals.md)).
- **Reviewed code is shipped code.** A review PASS records every bound repo's
  HEAD; `score` and `close` refuse a different or dirty commit
  (`review_heads`, `validate_commits` in `sdlc.sh`).
- **The script routes, not the agent.** `sdlc.sh score` sends failures to Plan
  or Build, or to you, with fixed caps of three
  ([ADR 0003](docs/adr/0003-script-scores-and-routes-evidence.md)).
- **One script, four phases.** v2 replaced six stages and about 7,000 script
  lines with `sdlc.sh` (about 600 lines today)
  ([ADR 0001](docs/adr/0001-four-phases-one-script.md),
  [v2.0.0 changelog](log/changelog-v2.0.0.md)).
- **Independent eyes by contract.** Scouts, reviewer and QA are separate role
  prompts ([`roles/`](roles/)) run as subagents; this is a rule in
  [`SKILL.md`](SKILL.md), not something the script can enforce.

## Quick start

```bash
# 1. Install once, and link it where your agent finds skills
git clone https://github.com/cskwork/sdlc-kit ~/sdlc-kit
ln -s ~/sdlc-kit ~/.claude/skills/sdlc-kit      # Claude Code; use your harness's skills folder

# 2. Seed a project (or one shipping unit of a monorepo)
cd /path/to/your-project
~/sdlc-kit/sdlc.sh init
$EDITOR .sdlc/config.md                          # build, test, lint, run, e2e, qa
```

Without a skills folder, add `For SDLC work, read ~/sdlc-kit/SKILL.md and
follow it.` to the harness's instruction file (`AGENTS.md`, `CLAUDE.md`,
`GEMINI.md`). Then ask for a change in plain words — "add CSV export",
"fix the login redirect" — and the agent runs the loop. `sdlc.sh next <slug>`
always says what comes next.

## What one feature leaves behind

```
.sdlc/work/<slug>/
  intent.md     what was asked and why, what we will do, risks, and how sure we are
  refs/         scout findings and the intent check: source.md data.md logic.md flow.md learnings.md intent-check.md
  PLAN.md       one page: understanding, AS-IS → TO-BE, side effects, changes, scenarios
  review.md     reviewer rounds, each ending in VERDICT
  evidence.md   checks, one result row per scenario, shipping
  logs/         raw output behind every PASS and FAIL; scripts/ re-runs each scenario
  events.log    one line per state change: UTC time, command, phase after, result, detail (append-only)
```

`sdlc.sh stats [--json] [--since YYYY-MM-DD]` reads those logs across open and
archived slugs: counts by phase and state, median and p90 time per phase,
score rounds, returns to plan or build, the top BLOCKED reasons (Observed of
BLOCKED rows) and closes per week. A slug without `events.log` (one made by an
older kit) counts as legacy, and one whose log does not start with `new` (in
flight when logging began) as partial; both are left out of the timings. A
failed append to `events.log` warns and never undoes the command. `--since` keeps closes,
phase times and archived slugs from that date on.

Closed features move to `.sdlc/archive/`, with reproducible caches under
`logs/` (`gradle-home`, `node_modules`, `build`, … — config.md `prune:`)
removed. Verified facts move to the `memory` folder: what the project taught
us that the code cannot tell cheaply, each fact line ending in its basis and
date (`[verified: <path> @ <sha> | as-of: <date>]`, `[source: <slug or
transcript> | as-of: <date>]` or `[unconfirmed]`). Agents write a page when
they verify such a thing or hit a trap, not only at close. Its `INDEX.md`
starts with a hand-kept `## Core` — the few rules every agent needs, one line
and a link each, at most 25 lines and `memory_core_kb` — above a generated
list of one line per page (`sdlc.sh memory index` rebuilds it; `close`
refreshes it). The index also lints: links to missing files, `MOVED TO`
stubs, pages without a basis tag, pages over `memory_page_kb`, and pages over
8,000 bytes without a `## Current picture`. Agents read the index first, then
only the pages it names, and grep memory when it has no entry.
`close <slug> shipped` needs a `Memory:` line in evidence.md's Shipping: the
pages updated, or `none — <why>`. Its `glossary.md` holds the project's terms:
Intent matches each request's terms against it, and Evidence adds the terms a
feature settled.

`sdlc.sh dream --check` exits 10 once 3 slugs closed (shipped or dropped)
since the last dream, or 14 days passed with at least one close — never with
none — and prints the count, e.g. `due: 3/3 closes since <time>`. Run
`sdlc.sh dream --force` to print a consolidation brief on demand during
low-close weeks.
`sdlc.sh dream` then prints a brief (`roles/dreamer.md`) for a fresh agent,
recording nothing: it verifies memory against the code at HEAD and, for what
happened in a session, against the slug's transcripts and `logs/`; fixes,
supersedes or deletes stale notes; merges duplicates; turns mistakes repeated
across sessions into rules; promotes and demotes `## Core` rules; harvests the
closed slugs and keeps memory within budget. Its last step,
`sdlc.sh dream --done [--through <time>] [--note <text>]`, records the run in
`.dream-state` (the brief names the `--through` time, so slugs closed after
the brief stay due) and adds a `.dream-log.md` line if the dreamer wrote none.
A scheduler that fails to start the dreamer loses nothing.

Transcripts are the session record dreaming checks notes against. Set
`transcripts:` to a shell command, run in the project root with `{slug}` and
`{since}` (the last dream's UTC time) replaced, that prints the paths or
`path:line` hits of that slug's session transcripts or logs, for example
`transcripts: grep -rln {slug} ~/agent-sessions`. The brief lists at most
`transcripts_max` hits per slug, as `path` or `path:line` only — no transcript
text — and the dreamer greps them rather than reading whole files.

Each kind of knowledge has one home: the memory folder holds project
knowledge; other memory stores you run (an assistant's personal memory, a
notes system) keep their own kind, such as preferences or raw history. List
them in `peers:` (space- or comma-separated paths, `~` and globs allowed,
relative to the project root). The brief lists each with its file count and
size, never its content; the dreamer greps them for the facts it touches,
never edits them, and reports each duplicate or contradiction as
`peer: <peer file> duplicates|contradicts <memory page> — propose: keep in
<page>, remove from peer` for a person to act on. Nothing is moved in bulk.

Optional config.md keys, with their defaults: `transcripts:` and `peers:`
(empty: none),
`transcripts_max: 20`, `memory_core_kb: 2`, `memory_page_kb: 16`,
`memory_top_kb: 64` and `memory_total_kb: 256` (index warnings),
`dream_every: 3` and `dream_max_days: 14`, `stages:` (empty: one-step
shipping; see Shipping in stages),
`prune: gradle-home .gradle node_modules build .m2 target` (empty prunes
nothing), `archive_warn_mb: 50`, and `artifacts:` (empty: none): untracked
build outputs that the dirty-tree check of score and check ship, and the
change review --uncommitted binds, leave out. Write globs relative to each
repository's top, as git status lists them (`artifacts: dist-dev/, coverage/`;
an untracked folder is matched as one path). A warning names each path left
out; tracked or modified files always count. Name the build folders
explicitly: a broad glob such as `*` or `*.js` would also hide a new source
file you forgot to commit, and score would pass without it.

## Config

`.sdlc/config.md` is the only project-specific file: the `build`, `test`,
`lint`, `run` and `e2e` commands, the `qa` tool that drives screens or APIs,
an optional `qa_runner` adapter with its `qa_session` sign-in command,
`human_gates` (default `intent`; add `plan` to approve every plan yourself — a
plan with a risk flag always asks), the `memory` folder, and `repos` (the
repositories a review binds — list them when the project root holds many,
or name them per review with `sdlc.sh review <slug> pass --repos "<path> ..." "<note>"`;
empty means every one under it). `.sdlc/` stays
out of git through `.git/info/exclude`; point `memory:` at a tracked folder
to share what the team learns.

`adapters/e2e/` is one such runner: with `qa_runner: e2e`, QA writes each
browser or mobile scenario as an [e2e](https://www.npmjs.com/package/e2e)
test with a deterministic layer (the evidence, no model) and an optional
agent layer that replays without model calls on later rounds. The kit
vendors e2e's agent guide (Apache-2.0, pinned) so it works offline;
`adapters/e2e/update.sh [version]` refreshes it.

`adapters/fullqa/` adds `qa_runner: fullqa` for portable 4-tier automated QA:
free deterministic checks (Tier 1 uptime & page load, Tier 2 login & core
menus) paired with budgeted, isolated OAuth LLM verification (Tier 3 diff-aware
impact checks, Tier 4 scheduled non-prod morning patrol and locator healer).
See [`adapters/fullqa/README.md`](adapters/fullqa/README.md).

## Shipping in stages

A project that ships over days — dev, then staging, then production — lists
its stages in order in config.md: `stages: dev, stg, prd`. On a deliver route,
`next` names the next stage, and each one reached is recorded with

```bash
sdlc.sh ship <slug> <stage> <sha> [repo] --checked "<command>" --output "<deciding line>"
```

which needs a current deliver route, valid evidence and authority for the
target, as `close shipped` does, and a `<sha>` that, beyond `local`, is on a
remote. The `<sha>` either has the verified `Commit:`'s tree (`exact`) or
contains it (`contains`: a `--no-ff` merge that promoted it into a branch
with other changes) and the Commit's own change (against its first parent)
still reverse-applies onto it with no context lines required (`git apply -C0`:
every changed line is still there). When a later change edited one of those
lines (another ticket rewrote a file this one created), the match is
`contains-edited`; it is refused only when a `git revert` in between names the
Commit or the merge that brought it in (a hand-made revert reads as
`contains-edited`); the record, the output and `status --json`
`stages[].match` say which. `close`'s `Shipped:` line still needs the exact
tree. `ship` refuses an unknown stage, a stage already recorded, or one whose
earlier stages are not.
The stage goes into `.state` as a `stage:` line bound to the scored evidence
and its build entry (the one record; `events.log` keeps the command and its
output), so a new score or a re-approved plan starts the ladder again. A
record belongs to the git repository shipped, identified by its git common
dir, which every worktree and the main checkout share: `Commit:` lines for two
folders of one repository share it, and a `Commit:` made in a temporary
worktree ships from the main checkout. `score` stores each `Commit:` line's
repository in `.state`, so once the worktree is removed, `ship`, `next` and
`close` still work; `close` then checks the `Shipped:` line in any folder of
that repository and says so when none is left, and `check ship` verifies the
Commit in the project root's or a `Shipped:` line's checkout of it. A
`Commit:` whose object is missing (its branch deleted and pruned, a shallow
clone) is named as such.
Repository identity uses `git rev-parse --path-format=absolute` (git 2.31+);
an older git falls back to the relative common dir. Stage names are letters, digits, `.`, `_` and `-`, each listed once, separated
by commas or spaces, with no empty item and no `#` comment on the line. `ship`
takes the folder a `Commit:` line names, in that checkout or another of the
same repository, and every `Commit:` line of that repository must match the
`<sha>`. `status` and `next` show `deliver READY · at
stg (2/3)`; `status --json` adds `stage` and `stages`. `close <slug> shipped`
then needs the last stage for every `Commit:` repository, or `close <slug>
shipped --at <stage> "<reason>"` naming a recorded one when the rest is out of
the agent's reach; the reason and stage go into the closed note and the event.
Without `stages:`, nothing changes and `ship` and `--at` are refused.

A plan with a risk flag set to yes also names how to undo it, under Risk
flags: `- Undo: flag <name> | revert <what> | config <key> | none — <why>`.
`approve plan` refuses it without one, and `next` hands the edit to the agent;
a plan with every flag `no` needs none, and a plan approved before this rule
stays approved.
When Undo names a flag, Shipping's `Policy:` line carries its removal
follow-up.
Shipping's optional `Follow-ups:` line lists comma-separated unit slugs or
`none`.

## Rules that never relax

- **Authority is not a gate.** Data loss, migrations, public API changes,
  security-sensitive code, infra changes, push, merge or deploy, and a
  comment posted on a ticket need your prior words at every setting.
- **Independent eyes.** Scouts, reviewer and QA run in fresh contexts, never
  in the one that wrote the work.
- **Proof, not claims.** No environment means BLOCKED, never PASS. A bug fix
  needs a test that failed before the fix; a test for new behavior is seen
  failing once without it.
- **Shipped means what was verified.** Before any push, merge or deploy,
  `sdlc.sh check ship <slug>` prints `GATE OPEN` only on a current deliver
  route, at the commit QA verified, with authority for the target. `close`
  refuses a shipped tree that differs from the verified commit.
  `sdlc.sh check shipping <slug>` runs the close's evidence checks (Shipping
  lines, Shipped trees, Memory) without the stage ladder or any change, so a
  caller whose last stage is recorded later by a script learns now what the
  close would refuse.

Build follows the [ponytail](https://github.com/DietrichGebert/ponytail) approach — the
smallest complete change — with the rules written into the phase file, so no
other skill is needed.

## Drive it from a host

`sdlc.sh status --json` lists every feature with its phase, state, score and
route, plus `ageDays` (since the earlier of its first event and the folder's creation),
`lastEventAt`, `stage` and `stages`. An artifact-only work folder shows
`intent` / `READY` with a `not started` action. `sdlc.sh new <slug>` starts
the feature in that folder and keeps its files.

`sdlc.sh new <slug> --from <parent>` creates a follow-up to a feature in work
or archive. Its intent records `Follows:` and the parent's `Source:` when
present. Status shows the links in text and in JSON as `parent` (slug or
null) and `follow_ups` (array of slugs), including archived follow-ups.

`sdlc.sh close <slug> shipped --no-change "<reason>"` closes a clean or
duplicate ticket explicitly without requiring a synthetic diff.

`sdlc.sh next <slug>` exits `0` ready, `10` needs a human, `20`
blocked, `30` done. The scripts record and report; they never run a model. An
unattended run ships no further than your recorded words allow — a local
commit unless you said more. Windows: run `sdlc.sh` in Git Bash or WSL.

## Personal to-do

**Local automation** runs an owner-authorized local change from a goal and acceptance criteria through independent review and verified closure. Connect a project in Settings and choose Investigate only or Local edits and commits. New goals use isolated worktrees, bounded repair attempts and project-level cost and completion reports. [Connect a runner and set the limits](docs/local-automation.md). The primary views are Decisions, Tasks and Automation. More tools contains the other views.

Keep work across projects in one human-readable `~/.sdlc/todo.md`.
A tray badge, a TUI, a desktop app, and a localhost web workspace show and update the same file live.
Set `SDLC_TODO` to use another file.
This optional add-on requires Node 18+; the core loop still needs only bash.

```bash
cargo build --release --manifest-path ~/sdlc-kit/todo/app/Cargo.toml   # once, for the app (Rust 1.88+)
SDLC_TODO_LANG=ko bash ~/sdlc-kit/todo/app/install-macos.sh            # macOS: also add it to ~/Applications
# Windows: the same cargo command (Visual Studio C++ build tools; WebView2 is part of Windows 11) makes todo\app\target\release\sdlc-todo.exe;
# Linux needs libwebkit2gtk-4.1-dev and libayatana-appindicator3-dev and is not tested
node ~/sdlc-kit/todo/todo.mjs                     # the app: tray badge that opens the workspace (TUI with its web link if the app is not built)
node ~/sdlc-kit/todo/todo.mjs --ui tui,web        # any of tui, web, app
node ~/sdlc-kit/todo/todo.mjs web --open          # web page only (unified workspace at /, classic board at /legacy)
node ~/sdlc-kit/todo/todo.mjs add "Fix login ~/code/web https://acme.atlassian.net/browse/WEB-123" --by jira
node ~/sdlc-kit/todo/todo.mjs next                # first Open item
node ~/sdlc-kit/todo/todo.mjs list --json --no-sync # fast (<100ms) queue read without running sdlc.sh sync
node ~/sdlc-kit/todo/todo.mjs take <id> --json    # one item a worker owns, with its replies
```

As of **v3.26.0**, `/` opens the **Quiet Monolith unified workspace** in **English by default** with a **Language (`English` | `한국어`)** switcher in Settings (Light / Obsidian / Cyberpunk / System themes, 4-edge navigation dock, customizable detail open modes: sidebar, popup, or native Tauri new window, persisted atomically in `workspace.json` (`0600`)). The classic board remains available at `/legacy`.

| Decisions | Tasks (Kanban) | Advisors (Split Desk Reader) |
| :---: | :---: | :---: |
| ![Decisions view](docs/assets/workspace-decisions-en.webp) | ![Tasks Kanban board](docs/assets/workspace-kanban-en.webp) | ![Advisors split desk reader](docs/assets/workspace-advisors-en.webp) |

| Project Wiki (ICM) | FullQA (4-Tier QA) | Automation (24h Timeline) |
| :---: | :---: | :---: |
| ![Project Wiki view](docs/assets/workspace-wiki-en.webp) | ![FullQA dashboard](docs/assets/workspace-fullqa-en.webp) | ![Automation 24-hour timeline](docs/assets/workspace-automation-en.webp) |

- **Decisions** opens first: triages approvals, choices, environment actions, prototype gates, and blocks with a **5-stage progress strip** (`Intent · Plan · Build · Evidence · Deliver`), action-first environment/manual cards (tucking raw automation trace logs into Dev details), an **always-visible Judge "Why you are needed" callout**, clickable **AS-IS/TO-BE evidence screenshot lightbox**, AI recommendations, line-by-line document annotations (Plannotator), clickable ticket popup links (`KEY ↗`), read-only AI Ask streaming, and **Open Terminal** / **Copy command** actions (`X` shortcut).
- **Tasks** defaults to a **status-first, priority-sorted Kanban board** (`By status` default, with one-click **By stage** and **List** switches). Live working agents (`todo-working.json` heartbeats) pin to the top of columns with emerald cards, elapsed time, and 5-segment stage rails. Under **Settings → Parallel agents**, tune live factory concurrency (`1–8` lanes) with real-time host CPU/RAM hardware-aware recommendations.
- **Advisors & Staged Goals (`#goals`)**: opens on the **Proactive Advisors Split Desk Reader** (`todo/advisor-brief.mjs`), running scheduled read-only briefings (`weekday`, `every4h`, `morning`, `manual`) grounded in `.sdlc/memory`, open tickets, active repos, and redacted factory telemetry — surfacing priority-grouped findings with inline code/memory evidence and one-click **Add to to-do** (`Node + Rust /api/advisor-briefs` parity). On-demand `#roundtable` / 1:1 advisor CLI chats (`/api/advisor-chat`, `claude` / `codex`) and `#goals` (`todo/autopilot.mjs tick --simulate`) stay one click away.
- **Prototypes** lets you try a proposed change in an interactive HTML draft before requesting implementation. [Review a prototype](#review-a-prototype-before-implementation)
- **Project Wiki (`Wiki`)**: an ICM (interpretable context memory) reader, optimistic-SHA Markdown editor, and continuous-update desk for `.sdlc/memory/` (supporting verified symlinked `.sdlc` stores) with **Node + Rust `/api/wiki` parity**. Includes an L0/L1/L2/L3 shelf navigator, `## Core` always-load rule pinboard, context budget meters, pure-SVG hub/cluster/orphan link map, walk-test lint scoring, backlinks, and NDJSON-streaming **Update Wiki** / **Ask wiki**.
- **FullQA (`FullQA`)**: a portable 4-tier automated QA dashboard (`todo/fullqa-bridge.mjs` + `fullqa` CLI, **Node + Rust `/api/fullqa` parity**) pairing free deterministic checks (Tier 1 Uptime & Page Load, Tier 2 Login & Core Menus) with subscription-OAuth AI checks (Tier 3 AI Change Check, Tier 4 Morning AI Patrol, default `08:00` with custom time & interval). Includes a top-priority error alert banner, grouped status matrix, 5-run stability trend dots, inline-accordion recent runs, app-agnostic **How to Reproduce** cards, CSP-safe `blob:` screenshot/DOM lightbox with 1-click image copy, 1-click **Verify with AI** validity triage, **Mark as Normal** fail→pass override with undo, single-check re-check, batch verify/resolve, 1-click noise ignore rules, and 1-click promotion to Decisions.
- **Automation, Factory & Skills**: integrates the optional portable Python 3.11+ `factory/` subsystem ([`factory/README.md`](factory/README.md)), **Today's 24-hour execution timeline** (`00:00–24:00` with live `Now` hairline), plain-language Scheduled Jobs status board with a live **6-criterion Daily Quality Baseline tooltip**, native run-history drawer, **Judge** transparency & tunable policy/confidence thresholds, **Discoveries**, feed freshness indicator, display-only local quotas, Hermes profile discovery, and per-advisor common/role skill toggles.

### Review a prototype before implementation

The **Prototypes** menu is available in v3.18.0. This example shows a proposal to add favorites to consultation notes.

| AS-IS · Before | TO-BE · After |
| :---: | :---: |
| ![Consultation notes before the favorites controls were added](docs/assets/workspace-prototype-before-en.webp) | ![Consultation notes with favorites controls in the proposed version](docs/assets/workspace-prototype-after-en.webp) |

For OpenCode draft generation, set `"prototypeEngine": "opencode"` in the board’s `todo-agent.json`. This uses standalone OpenCode with `openai/gpt-6.3-astra#high` and tools disabled. This setting affects only draft generation. The approved implementation worker keeps its separate Codex workspace sandbox.

1. Sign in to the selected CLI (default **Codex CLI** with access to **GPT-6.3 Astra**). Open **Prototypes** in the workspace and choose a source. Write a request in **Direct input**, select a section of a Jira-linked task or paste one under **Jira excerpt**, or choose a message or section under **Advisor record**. You can also import a local `.txt`, `.md`, `.markdown`, or `.json` record and select an excerpt.
2. Optionally enter the local **Project folder**, then select **Generate HTML draft**. The draft is stored locally and can be reopened from **Saved drafts**. If you change the source, generate a new draft before recording your review.
3. Try **AS-IS** and **TO-BE** using the switch inside the draft. Use **Full screen** for a larger preview or **Download HTML** to open the same interactive draft as a standalone file.
4. Select **Mark as reviewed**, then **Request implementation**. The workspace opens one task linked to that draft on the board. If you left the project folder blank, reply on the task with its local path. Sol follows the project's usual SDLC process, including the configured approval gates.
5. If the handoff stops, use **Retry Sol handoff** or **Start or resume Sol** on the saved draft or linked task when available. The handoff uses the same task.

### Classic board

The classic board at `/legacy` opens on the **board**, where you answer and approve without leaving it.
Columns follow the sdlc phase: General (items with no sdlc work, shown only when there are some), Intent, Plan, Build, Evidence, Deliver, then Done for the last 7 days, collapsed; older-format (`legacy`) items sit in a collapsed box below.
Rows say whose turn it is, from the same status as everywhere else: your turn, waiting on others, blocked, agent's turn; a pulsing dot marks a card an agent is working on. A card waiting on others shows on one line whom it waits for: its `others` words up to the first ` — `.
Open items that share one ticket link are one card. Cards with no change for more than 14 days hide behind a toggle, unless they are your turn, blocked or pinned.
The top strip shows the counts, the feed status and alerts, the last update, the language menu, **Add to-do**, and the views Board, Runs and Health, which appear only with a feed.
Below about 900 px wide the page shows the list. A wide window has no list view: the panel has **Move to Done** and **Reopen**, and renaming, reordering, deleting and items done more than 7 days ago are in the list of a narrow window, the TUI and the CLI.

A card opens the decision panel: the question, an **AI pick** badge on the suggested choice, the brief's Background and Why, the choice buttons, a free reply box, Approve intent/plan through the same SHA-bound `/api/approve`, and Fix by agent on a block.
A choice sends the same ordinary reply as in the list, to the card's item whose turn is yours.
"Your turn n/N" pages through your cards with ←/→ or j/k, and Esc closes the panel. An answer or approval waits 8 seconds before it is sent: **Undo** in the toast (or `U`) takes it back, and the next answer or closing the window sends it at once. A written answer is never taken back, because an agent may have read it already. A failure shows its reason in the panel.
A brief's line `- **Evidence:** [before](/abs/before.png) [after](after.png)` shows those pictures side by side under the question (six at most, 10 MB each; png, jpg, webp, gif). An intent or plan gate shows the document to approve instead.
**Open ticket** opens the link in one popup window docked to the left edge of the screen, not a tab, beside the decision panel, which stays on the right, so you read the ticket and decide at once. That window follows you to the next card's ticket as you move on. Ticket sites such as Jira refuse to be framed (X-Frame-Options).
In the reply box, Enter sends and Shift+Enter starts a new line; an Enter that confirms Korean (IME) input never sends. The list's reply box works the same.
Every button shows a tooltip with its action and key on hover or keyboard focus, such as "Open ticket (T)". **Keys** in the top strip, or `?`, opens the table below. Single keys work only outside a text box.

| Key | Does |
|-----|------|
| ←/→, j/k | Previous or next card of yours |
| 1–9 | Send the choice with that number |
| R | Go to the reply box |
| Enter / Shift+Enter | In the reply box: send / new line |
| T | Open ticket |
| F | Fix by agent |
| Q | Ask the AI about this card |
| U | Undo the answer just sent |
| M | More or less |
| A | Go to Approve (approve there with Enter or Space) |
| ? | The key table |
| Esc | Close the tooltip, the key table, then the panel |
| ←/→, Home/End | On the width handle: panel width |

Approval is a human gate, so no single key approves.
A newly opened board asks older board windows to close (BroadcastChannel); a browser closes only windows scripts may close, such as the app's.

An optional **feed** lets another program, such as a ticket factory, add its own status to the board. The server reads `SDLC_TODO_FEED`, else `todo-feed.json` beside the to-do file (`~/.sdlc/todo-feed.json` by default; up to 1 MB), watches it, serves it at `GET /api/feed` behind the token like every `/api` route, and sends it as `feed` (and `feedError` when unreadable) in every payload and event. Without the file the board works the same. Schema version 1; every field is optional and every string is shown as plain text:

```json
{"version": 1, "source": "factory", "generatedAt": "ISO time",
 "status": {"state": "idle|running|held|off", "text": "", "lanes": {"busy": 1, "total": 3}, "nextRunAt": "ISO time"},
 "alerts": [{"level": "bad|warn|info", "text": "", "since": "ISO time"}],
 "items": {"<ticket label or sdlc slug>": {"slug": "", "column": "", "chip": "", "turn": "", "waitingText": "", "service": "", "nextStep": "", "updatedAt": "ISO time"}},
 "runs": [{"key": "", "label": "", "startedAt": "ISO time", "endedAt": "ISO time", "outcome": "ok|fail|unknown"}],
 "health": [{"title": "", "rows": [{"label": "", "value": "", "level": "bad|warn|info"}]}]}
```

A feed item matches a card by its ticket label (`WEB-123`), else by a member's sdlc slug. `column` (a phase or `done`) moves the card; `turn` (`you`, `others`, `blocked` or `agent`) changes its row only while the to-do says agent's or others' turn, so a feed never hides your turn or a block; `chip` is shown on the card. Runs draws `runs` as a day timeline; Health shows `health` and `alerts`. The kit still calls no ticket API: the producer writes the file.

The unified workspace (`/`), `/legacy` board, and TUI all default to English and support Korean. Switch `/` between **English** and **한국어** anytime in Settings (persisted in `workspace.json`). For the TUI and `/legacy`, pass `--lang ko` or set `SDLC_TODO_LANG=ko` (flag wins; press `L` in the TUI or use `/legacy`'s language menu to switch until restart or reload).
Statuses say who acts next: your turn (approve intent, approve plan or answer), working now (an agent marked it with `working` within the last 3 minutes; it shows how long and on what), agent's turn (nobody is on it yet), answered — not picked up yet, not started, blocked — fix needed, or done; the row where agents stop says so.
An item may carry a markdown brief (`brief <id> <absolute path>` or `add --brief PATH`, stored as `  - brief: <path>`); the app and page show it like an sdlc work document (At a glance, Questions for you, full text folded) without approval. Write it from `todo/brief.md`, the one format the app reads (Your call, What changes, AI pick, Phase, Background, Why); leave out a line you cannot fill. Every fenced code block in a brief or work document gets a Copy button that copies its exact text, so a run sheet's SQL or command can be pasted as written.
An item may also name the repositories its change touches (`repos <id> web-api,admin-api`, stored as `  - repos: web-api, admin-api`; no name clears it). The board card, the page row and detail, and the TUI row and detail show them.
A decision can offer one-click answers (`choices <id> "proceed | fix first | hold" [--pick N]`, stored as `  - choices: proceed | fix first | hold` and `  - pick: N`; up to 6 labels, no labels clears them). On an open item the page and the TUI (number keys) show one button per label; a click sends that exact label as an ordinary reply, and the picked one comes first, marked Recommended. Open items that need you and share a ticket link sit together under that ticket in the page. When the document has a numbered Options list whose bold labels match the choices one to one, the board shows each option's words on its button.

An agent can also prefill the answer it recommends (`suggest <id> "answer"`, stored as `  - suggest: answer`; a human reply or no text clears it). The page reply box and the TUI reply line (`r`) start with that text, so sending it as-is takes one press; an edit is never overwritten, and a new suggestion replaces only an unedited one. The panel shows the brief's Your call and AI pick, then Background, What changes and Why, and marks a decision without a recommendation "Yours to decide".

An agent working on an item right now marks it with `todo.mjs working <id> ["step"]` (e.g. `build`, `dev QA`), repeats it at least every 60 s, and clears it with `working <id> --off`. The mark lives in `todo-working.json` beside the to-do file (owner-only), never in `todo.md`, and expires 3 minutes after its last refresh, so the mark of a worker that died disappears by itself. Every view shows it as "Working now · 12 min · build" with a pulsing green dot; an open item no agent has marked reads "Agent's turn". `list --json` and the web API carry it as `working: {what, since, beat}` or `null`.

When the human has to run something (a VPN login that asks for an OTP, say), the agent records it with `run <id> "command"` (`  - run: command`; a reply, `resume`, `done` or no text clears it). The page shows the command with a button. In the app on macOS with zsh it is **Open in Terminal**: Terminal opens with the command typed at the prompt but not run, so you read it and press Enter. Elsewhere it is **Copy command**. The TUI details show the command.
**Run command.** For one command an agent may not run (an `rm -rf` outside its folders, say), it records `exec <id> --json '{"argv":["rm","-rf","/abs/path"],"cwd":"/abs/dir","why":"one sentence"}'` (one `  - exec: JSON` line; `exec <id> --clear`, a reply, `wait`, `resume` or `done` clears it). The terminal `run` above is unchanged, and an item may carry both. An item with `exec` is your turn. The board panel and the list details show it under "Command to run" with its folder, argument count and reason; line breaks, invisible and direction-changing characters are shown as escapes such as `$'…\n…'`, with a warning. **Run command** (key `X`) opens a dialog that shows the program that will actually start, found on your login shell's PATH; if it is not found, nothing can run. A long command must be opened with **Show all** first. Only **Run**, or Enter at least 0.4 s after the dialog opens (a held key's repeats are ignored), makes the server start that program without a shell, for at most 300 s; then the whole process group gets TERM and, 5 s later, KILL. The exit code and the end of the output appear. On exit 0, when no new question arrived meanwhile, `ran: <command> (cwd <folder>) → exit 0 · output: "<last line>"` is saved as your reply and the command is cleared; a failure keeps the wait and the command to retry or answer by hand. Start and end are recorded on the item (`exec started run=…`, `exec finished run=…`) and in `~/.sdlc/todo-runs.log` (owner-only); a run cut off by a server stop is marked "interrupted (server restarted)" at the next start. Each finished run also stores one `  - execResult: {"argv":[…],"cwd":"…","resolved":"/abs/program","exitCode":0,"timedOut":false,"signal":null,"at":"ISO time","run":"id"}` line (the latest run only; `exec --clear`, replies, `wait`, `resume` and `done` keep it), shown as `execResult` in `list`/`next`/`take --json` and `/api/items`; programs read that, not the reply text. On Windows the board does not run commands yet: it shows why, `execPath` is `''`, and `/api/exec` answers 409. A command result is not approval.
A reply shows "answered — no agent has picked it up yet" until an agent reads it with `next` or `take`; after an sdlc wait the item then waits for you again until sdlc.sh moves on. A worker that waits on you outside sdlc (an approval, a ticket answer) records it with `wait` and drops it with `resume`. When someone else must answer first (QA, a planner), `others <id> "who"` marks it "waiting on someone else": it leaves Needs you, `next` passes it by (`take` exits 15), and a reply, `wait` or `resume` clears it.
All surfaces share one server: the first launch writes its port and token to `todo-web.json` beside the to-do file (owner-only), and later launches, the app and `todo.mjs serve` reuse it while it answers.
A pinned item (`todo.mjs pin <id>`), such as a setting switched with its choices, stays at the top of the list and of its board cell and is not counted as needing you. The app (`todo/app`, Tauri 2, macOS and Windows) starts with no window: it sits in the menu bar or tray with a count of items that need you and notifies you when one appears. Launching it or a left click on the icon opens the board: the web page above, in one window of the app drawn by the system webview (WKWebView, WebView2). Its menu has Open board and Quit; starting it again for the same list brings the running one forward. The window keeps its size and place in `todo-app-window.json` beside `todo-app.json`. Closing it frees its webview, unless something is unsent (a draft, a memo not yet saved, a running command); then it only hides. After a server restart it loads the new address without coming forward, and while no server answers a small page says why and opens the board as soon as one does. `--background` or `SDLC_TODO_BACKGROUND=1` starts it in the tray only, for a login item.

A ticket the board opens (its link, **T**) shows, on macOS, in your own Google Chrome, where your Jira login lives, in one window docked at the screen's left edge (45% wide, full height) and reused for the next ticket; the board and its panel stay where they are. macOS asks once to let the app control Chrome. Without Chrome, when that fails, and on Windows, the ticket opens in the default browser and does not follow the selection. Only http(s) and `mailto:` links leave the board; the window never leaves its server's origin. Where the webview cannot start, the board opens in the default browser.

When no server runs, the app serves the list's API in its own process (Rust, no `node` server), and that server ends with the app: a browser tab on it goes offline on Quit. The CLI and TUI stay on Node and write the same list under the same lock; the app itself starts Node only for the few inputs JavaScript alone answers exactly (unusual links or dates, broken status output).

In the app's window the page also has what is yours alone: a memo on an item, the text size (also ⌘/Ctrl with +, − and 0) and the font, under **Text**. They stay in `todo-app.json` beside the session file and never reach the list, the server or an agent. The page asks the app for them through seven commands that only the page it opened may call, and once that page's server is lost it may only hand in what is still unsaved. Quit asks first when something is unsent, and what you were writing stays when the server is replaced.

On macOS, `todo/app/install-macos.sh [DIR]` builds `sdlc To-do.app` (name: `SDLC_TODO_APP_NAME`) in `~/Applications`; its Info.plist records the kit, node, language and `SDLC_TODO`, because Finder starts apps without a shell `PATH`. Run it again after updating the kit or moving node.
**Phones later.** The app's code is laid out as Tauri 2 expects for iOS and Android (a library with the mobile entry point), but no mobile target is built. Open decisions before one can be: the list and its server stay on the computer, so a phone needs (1) remote access to a server that today listens on `127.0.0.1` only, (2) pairing that gives a phone its own revocable token instead of the per-run one, (3) TLS the phone trusts, and Host/Origin rules for that address, and (4) which rights a remote device gets: reading and answering, or also approvals and Run command. Nothing is opened to the network until these are decided.
**Fix by agent** (page button, TUI `f`) on a blocked sdlc item records `fix requested`; the next `next` or `take` hands the block to an agent once (exit `0`, `"fix": true`), then it stops the queue again until cleared.
To start an agent right away, put a command in `todo-agent.json` beside the to-do file, for example `{"fix": ["claude", "-p", "follow {kit}/todo/AGENT.md; take {id} and clear its block"]}`; `{id}`, `{kit}` and `{project}` are filled in and it runs detached in the project.
**Ask about a card** (panel, `Q`): a conversation about one card, apart from the answer box, so a question is never recorded as a decision. Ask in the **Dev details** tab for a technical answer that cites the relevant classes, SQL, tables and lines of code. Your own installed and signed-in CLI answers, Claude Code or Codex, switchable per question; the app has no login and stores no token. It is off until `todo-agent.json` has `ask`:

```json
{ "ask": { "engines": ["claude", { "id": "codex", "effort": "medium", "tier": "fast" }],
           "read": ["/home/me/code/shop"], "deny": ["**/application*.yml"],
           "context": ["/home/me/bin/ticket-context", "{key}"], "notes": "The wiki index is /home/me/code/shop/wiki/INDEX.md." } }
```

`read` names the folders it may read (default: the item's project and its `.sdlc`); `deny` adds file names to those never read (`.env*`, keys, `.git`, …). `context` is an optional command whose output goes with the question, such as the ticket and its comments (`{key}` is the ticket label, also `{id}`, `{slug}`, `{project}`); a first line `code: /folder (branch · commit)`, a folder inside `read`, makes answers read that checkout and name it; an answer that ends with an error is used once, marked as incomplete, and not kept. An engine can only read. Claude Code runs with `--restricted --safe-mode` and its Read, Grep and Glob tools; Codex runs without a shell and reads through `todo/ask-tools.mjs`; one that shows any other tool is stopped. The card, its brief (wherever it lies, unless `deny` names it), files and the context are data to it, but they do go to the engine's provider: name only folders that may. A conversation replies to nothing, approves nothing and changes nothing; it is kept in `todo-ask/` beside the list (0600) until **New conversation**; one of a card without a link also goes 30 days after its item left the list or got another name.
To add a language, copy `todo/locales/en.mjs` to `todo/locales/<code>.mjs`, translate `name` and every message, and add its import to `locales` in `todo/i18n.mjs`.
The flag, the TUI key, the page menu and the served files follow that registry; the parity test fails on a missing key or `{placeholder}`, and a missing key shows in English.

Agents and programs use `todo.mjs add` to attach a project path and ticket link, including Jira links.
The kit makes no Jira API calls.
Every sdlc slug, new or resumed, has a to-do item.
Have a host follow [todo/AGENT.md](todo/AGENT.md) to work proactively.
It includes Claude Code `/loop`, cron/launchd and Paseo recipes; the kit never runs a model.

`next` exits `0` workable, `10` waiting for the human, `20` blocked with error text, or `30` nothing to do; it passes items waiting on someone else, which `take` returns with `15`.
Agents must stop at a waiting or blocked first item and never skip to a lower one.
Gate approvals and intent Questions for you surface through sync; the agent stops without adding an explicit wait.
Use `wait` only for questions sdlc.sh does not track, such as which project or a question outside an sdlc artifact.
Decide in the TUI, web page or chat; replies inform the artifact and never count as approval.
The web page shows intent or plan before approval.

Completed items are checked, struck through and moved to Done, newest first.
Done keeps 30 items; older ones move to `todo-archive.md` beside the to-do file.
History records local time as `YYYY-MM-DD HH:MM`, with the author and action.
You can edit the file directly; saving an old editor buffer can overwrite newer changes.

Web access stays on `127.0.0.1`, with Host/Origin checks and a per-run token held in memory by the server and page.
The kit never writes the token to disk; the browser may keep the opened URL in history. The token dies when the process exits.
Approve binds the bytes shown through `sdlc.sh approve <intent|plan> <slug> --human "<words>" --sha <hex>`; changed bytes are refused.
Same-user programs are outside this boundary, as with `--human`.
The board and the feed change none of this. The feed is untrusted text: the page shows it as plain text, and it can move or label a card but never answer, approve or hide your turn.

## Upgrading from v0.x

v2 is a new contract. Your records stay where they are.

- Features started under v0 show as `legacy` in `sdlc.sh status`. Finish them
  with the old kit (`git -C ~/sdlc-kit checkout v0.27.0`) or close them:
  `sdlc.sh close <slug> dropped "<reason>"`.
- `lazymode` keeps working: 0–1 → `human_gates: intent plan`, 2–3 → `intent`,
  4 → none. Write `human_gates:` to choose explicitly; a word other than
  `intent` or `plan` means both.
- `.sdlc/memory/` is the default memory folder, as in v0; a `knowledge:` line still
  names the folder, and `sdlc.sh` reports a default folder that is not it.
- `init.sh` → `sdlc.sh init`; `gates/status.sh --json` and `tools/auto.sh
  next` → `sdlc.sh status --json` and `sdlc.sh next` (same exit codes).
  spec.md, summary.md, delivery.md, qa-guide.md, map.md, harvest, verification
  receipts, handoff, tripwire, refcheck and the QA-mode switch are gone: their
  jobs live in PLAN.md, evidence.md, `sdlc.sh close` and config `qa:`.

Why: [v2.0.0 changelog](log/changelog-v2.0.0.md).

## Verify the kit

```bash
bash tests/selftest.sh
```

Word budgets for every prompt, the gate and routing rules, and one real
feature driven through all four phases on a small CLI fixture. CI runs it on
Linux, macOS and Windows. When `node` is on `PATH`, the selftest also runs the
to-do suites (`node --test tests/todo*.test.mjs`).

Last observed (2026-12-09, v3.24.14 CI on [PR #149](https://github.com/cskwork/sdlc-kit/pull/149) — all 5 checks passed across Linux, macOS, and Windows: `selftest` + `app` builds and Rust/Node parity suites, [run 48243766272](https://github.com/cskwork/sdlc-kit/actions/runs/48243766272)).
The full selftest takes several minutes because it creates many throwaway git
repositories.

## Limitations

- Independence of the reviewer and QA depends on the harness supporting
  subagents or fresh sessions; the script records verdicts but cannot prove
  who wrote them.
- `--human` is a recorded claim, not authentication: any program running as
  the same user can call it.
- Parsing is awk over Markdown tables, so artifacts must keep the template's
  headings and columns; the script reports a malformed row instead of guessing.
- The selftest is slow (it builds many throwaway git repositories), and there
  is no shellcheck step in CI.

## License

MIT
