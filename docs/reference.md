# Commands and settings

The agent runs these commands for you. You can run them too, from any folder inside the project. The examples write `sdlc.sh` for `~/sdlc-kit/sdlc.sh`.

## Commands

### Start and follow a feature

| Command | What it does |
|---|---|
| `sdlc.sh init [--memory <folder>]` | Creates `.sdlc/` in the current folder and keeps it out of git. `--memory` keeps the project memory elsewhere. |
| `sdlc.sh new <slug> [--from <parent>]` | Starts a feature. `--from` links it to an earlier one as a follow-up. |
| `sdlc.sh status [<slug>] [--json]` | Lists every open feature, or one, with its phase, state, next step and score. |
| `sdlc.sh next <slug>` | Names the next step and why. Its [exit code](#exit-codes) tells a program what to do. |
| `sdlc.sh stats [--json] [--since YYYY-MM-DD]` | Summarises open and closed features: time per phase, returns, and why scenarios could not run. |

A slug names the feature: lowercase letters, digits, `.`, `_` and `-`, up to 80 characters.

### Approve, review and score

| Command | What it does |
|---|---|
| `sdlc.sh check intent\|plan <slug>` | Prints `GATE OPEN`, or `GATE CLOSED` and the reason. |
| `sdlc.sh approve intent\|plan <slug> --human "<words>"` | Records your approval in your words. |
| `sdlc.sh approve intent\|plan <slug> --agent "<note>"` | Records an approval by the agent, where the settings allow it. |
| `sdlc.sh review <slug> pass\|fail "<note>"` | Records a reviewer's verdict, which must match the last round in `review.md`. |
| `sdlc.sh review-scope <slug> [--final]` | Tells the next reviewer how much to read again. |
| `sdlc.sh score <slug>` | Counts the results in `evidence.md` and decides where the work goes next. |

Add `--sha <hash>` to `approve` to refuse the approval if the file is no longer the one you were shown. Add `--uncommitted` to a passing review when your project allows a commit only after review. `--repos "<path> ..."` names the repositories that a review covers. `--full` records that a pass came from reading the whole change again, which some reviews require.

### Deliver and close

| Command | What it does |
|---|---|
| `sdlc.sh check ship <slug>` | Opens only when the scored commit is checked out and the target is allowed. |
| `sdlc.sh check shipping <slug>` | Tells you now what `close` would refuse. |
| `sdlc.sh ship <slug> <stage> <sha> [repo] --checked "<command>" --output "<line>"` | Records one stage of a delivery in several stages. |
| `sdlc.sh close <slug> shipped "<reason>"` | Closes a delivered feature and moves it to the archive. |
| `sdlc.sh close <slug> shipped --no-change "<reason>"` | Closes a request that needed no change, such as a question or a duplicate. |
| `sdlc.sh close <slug> dropped "<reason>"` | Stops the work and keeps the record. |

### Keep the memory useful

| Command | What it does |
|---|---|
| `sdlc.sh memory index` | Rebuilds the list of memory pages and reports broken links and pages that are too long. |
| `sdlc.sh dream [--check\|--force]` | Prints instructions for an agent that checks the memory against the code. `--check` only says whether it is due. |
| `sdlc.sh dream --done` | Records that the check was carried out. |

`sdlc.sh help` prints the full syntax and `sdlc.sh --version` the version.

## How a score decides

`score` reads the results from top to bottom and takes the first rule that applies. These are the rules with default settings.

| Results | The work goes to |
|---|---|
| A failure caused by the plan, or a code failure that already failed in the last round | Plan |
| Every required scenario passed, and at least 95% of all scenarios passed | Deliver |
| Every required scenario passed, nothing failed, and only optional scenarios could not run | Deliver, listing them as not verified |
| A required scenario could not run, or an optional one that failed earlier could not run | You |
| Any other failure | Build |

Each kind of return happens at most three times. After that the work stops until you run `sdlc.sh approve plan <slug> --human "<words>"`. You can [try the rules on the front page](https://cskwork.github.io/sdlc-kit/#lab).

## Exit codes

| Code | From `sdlc.sh next` |
|---|---|
| 0 | Ready. The agent can go on. |
| 10 | A person has to answer. |
| 20 | Blocked, for example a feature from version 0 of the kit. |
| 30 | Done and closed. |

Every command exits 2 for a usage error, and `check` exits 1 while the gate is closed. `sdlc.sh dream --check` exits 10 when the memory check is due.

## Settings in config.md

`.sdlc/config.md` is the only file with values for your project, one `key: value` per line. Text after `#` is a comment.

### Commands of your project

| Key | Meaning |
|---|---|
| `kit` | Where the kit is on this computer. `init` fills it in. |
| `build`, `test`, `lint` | The commands that check a change. |
| `run` | Starts the app for the scenarios. |
| `e2e` | Runs the project's own end-to-end tests. |
| `qa` | How the tester drives the interface, such as a browser driver or an HTTP client. |
| `qa_runner`, `qa_session` | An optional runner from the `adapters/` folder, and the command that signs in for it. |

### Approval and scope

| Key | Default | Meaning |
|---|---|---|
| `human_gates` | `intent` | What you approve yourself: `intent`, `plan` or both. A plan with a risk flag always needs you. |
| `memory` | `.sdlc/memory` | Where verified facts are kept. Point it at a folder in git to share them with your team. |
| `repos` | empty | The repositories a review covers. Empty means every repository under the project folder. |
| `stages` | empty | The delivery stages in order, such as `dev, stg, prd`. |
| `artifacts` | empty | Untracked build output that the clean-tree check ignores, such as `dist-dev/`. Name exact folders: a broad pattern could hide a source file you forgot to commit. |

### Memory and storage

| Key | Default | Meaning |
|---|---|---|
| `memory_core_kb`, `memory_page_kb` | 2, 16 | Size at which the core rules or one page trigger a warning. |
| `memory_top_kb`, `memory_total_kb` | 64, 256 | Size at which the top level or the whole memory triggers a warning. |
| `dream_every`, `dream_max_days` | 3, 14 | The memory check is due after this many closed features, or this many days. |
| `transcripts`, `transcripts_max` | empty, 20 | A command that lists session logs, and how many to show per feature. |
| `peers` | empty | Other note folders to compare with. They are read, never changed. |
| `prune` | `gradle-home .gradle node_modules build .m2 target` | Cache folders deleted from the logs when a feature closes. |
| `archive_warn_mb` | 50 | Size at which an archived feature triggers a warning. |

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `SDLC_LOCAL_REPAIRS` | off | `1` or `2` allows that many extra rounds for a plan without risk flags that stays on this computer. The options `review --local-cause` and `score --attempt` belong to it, and `next` prints them when they apply. |
| `SDLC_LOCK_WAIT` | 30 | Seconds to wait while another command changes the same feature. |

## Files a feature leaves behind

```text
.sdlc/work/<slug>/
  intent.md     the request, what will be done, risks, and how sure the agent is
  refs/         what the scouts found
  PLAN.md       one page: before and after, side effects, changes, scenarios
  review.md     review rounds, each with a verdict
  evidence.md   checks, one row per scenario, delivery
  logs/         the raw output behind every result
  events.log    one line per change of state
```

A closed feature moves to `.sdlc/archive/<slug>/`. The folder stays on your computer and is not part of the project's git history, so back it up if you need the record.

## Deliver in stages

For a project that ships over several days, list the stages in `config.md`:

```text
stages: dev, stg, prd
```

Record each stage once it is reached:

```bash
sdlc.sh ship sales-csv dev 3f2a91c --checked "curl -s https://dev.example.com/version" --output "3f2a91c"
```

- The commit must be the verified one or contain it. A commit that reverted the change is refused.
- Stages are recorded in order, once each.
- `close` needs the last stage. When it is out of the agent's reach, use `close <slug> shipped --at <stage> "<reason>"`.
- A new score or a newly approved plan starts again at the first stage.

A plan with a risk flag also says how to undo the change, on an `Undo:` line: a flag, a revert, a setting, or `none` with the reason.

## Use it from a program

`sdlc.sh status --json` prints one object with a `features` list. Each entry has these fields:

| Field | Content |
|---|---|
| `slug`, `phase`, `state`, `action` | Which feature, where it is, whose turn it is and the next step |
| `score`, `route` | The last score and where it sent the work |
| `returns_plan`, `returns_build`, `review_fails` | How often the work went back |
| `ageDays`, `lastEventAt` | Age in days and the time of the last change |
| `stage`, `stages` | The last recorded stage and all records |
| `parent`, `follow_ups` | Linked features |

`state` is `READY`, `NEEDS-HUMAN`, `BLOCKED` or `DONE`. The script never starts an AI model. A program that does may deliver only as far as your recorded words allow, which is a local commit unless you said more.
