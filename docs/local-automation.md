# Local automation

## Connect a project in Settings

1. Sign in to Codex CLI. In **Settings → Local automation**, enter the physical absolute path of a Git repository with at least one commit. Keep the board and its settings outside the repository.
2. Choose **Investigate only** or **Local edits and commits**, then **Check project**. The preview shows the repository, current commit, runner and whether the app needs to initialize `.sdlc`.
3. Use **Confirm connection** and approve the request on the computer running the worker. Cancel leaves the settings unchanged. If the configuration or commit changed, inspect the project again. The built-in option lets Codex process the project and goal. Only connect projects you may share with that provider.
4. Open **Tasks → Local goals** and enter a goal and observable acceptance criteria. The form shows required approvals and extra checks. Choose **Automation** to see results, costs and worktrees.

The owner prompt uses the system dialog on macOS or Windows and Zenity on Linux. A headless server without a dialog cannot increase access through a web request. The existing owner file still works for unattended provisioning. The UI preserves the other settings in `todo-agent.json` beside the board or in `SDLC_TODO_AGENT`. It never accepts a custom command from the browser.

**Change permission** repeats the confirmation. **Disconnect** revokes the project for future steps and leaves the worktrees and history available for inspection. A running command can finish. A disconnected project cannot start or resume another step. To turn off the worker for the whole board, the owner can set `factory.enabled` to `false`.

## Isolation and approval

Each new goal starts from the submitted Git HEAD on its own local `sdlc/…` branch under `todo-factory/worktrees/` beside the board. The original checkout can have uncommitted work. The new checkout receives committed files and its own copy of the project’s approval rules. It does not inherit untracked files, credentials or installed dependencies from the working folder. Use an untracked, ignored `.sdlc` directory and a single Git root. Project hooks still apply.

The card points to the isolated checkout for documents, approvals and evidence. Expand **Isolated worktree** for the branch and path. Duplicate submissions reuse the same record. A missing worktree, foreign commit, changed rules or changed permissions stops the affected job. Inspect the source and worktree before resuming. The app keeps the checkout and branch after completion so the commit and archived evidence remain available. It never automatically merges, pushes, publishes or deploys a local goal.

- **Investigate only** allows the investigation task type. Built-in Codex uses a read-only sandbox and returns the report to the supervisor. An investigation closes with `--no-change`.
- **Essential only** preserves mandatory project gates. The kit default `human_gates: intent` requires an intent decision. High-risk plans still require a human.
- **Custom** adds checkpoints at start, plan, UI change or pre-commit. Confirmations depend on the current artifacts. A normal reply never substitutes for approval.
- **Paused** prevents new steps. A global pause takes precedence over project settings. After a pause, recheck the pending change before committing.
- The daily limit defaults to 30 runner steps per source project and resets by UTC date. It covers retries and failed calls across all its isolated worktrees.

## Recovery and completion

A temporary failure can retry with exponential backoff when the project and approval inputs have not changed. The default recovery limit is two. Choose zero to turn automatic recovery off. A failed test can trigger a repair in an isolated checkout, followed by another check. The worker passes only extracted source locations and error categories from test output to the repair step. An ambiguous result, exhausted limit or missing approval keeps the goal open. A lost commit response is reconciled against the expected parent and tree before continuing. The worker never blindly repeats the commit.

For code changes, the worker verifies the actual commit, independent review, evidence and SDLC close. A simulated legacy tick never advances a real card. The worker runs without keeping the board open. No new scheduler is installed.

## Cost and performance

**Automation → Cost and performance** shows all recorded goals or a selected project. The denominator includes unfinished and blocked goals. Only completed work with no intervention counts as unattended. Rework counts goals that needed another build or a repair. Temporary retries alone do not count as rework. Median completion time includes waits. The recent section lists the latest 20 recorded goals. Older records without measurements are excluded and counted separately.

Reported USD and estimated USD are separate. The app reads Codex token use from CLI events. Enter input, cached input and output prices in USD per million tokens in Settings to estimate later calls. Cached input is counted once. Changing prices does not rewrite prior costs. A missing price or receipt remains unknown. The daily call limit is independent of pricing.

## Owner-managed adapters

On a headless host, merge the following field into the board owner file. Existing manual project entries allow local changes by default.

```json
{"factory":{"runner":"codex","projects":["/path/to/project"]}}
```

A trusted command array may replace `"codex"`. It must enforce its own isolation and permissions. The executable receives a single JSON argument containing `project` (the checkout), `slug`, `folder`, `kit`, `step`, `goal`, `criteria`, `kind`, `replies`, `task`, `instructions` and optional `diagnostic`. Do not interpret goal text as commands. The UI cannot edit the runner, `probe` or `verify` command arrays.

Use the kit templates for intent, plan, review and evidence. In `build` and `repair`, edit the working files without committing. In `commit`, commit exactly the pending tree. Return `{"question":"…"}` when user input is necessary. Use exit 75 for a transient failure with no changes. For a failing test during build, repair or recheck, return `{"failure":"test","diagnostic":"example.test.js:12"}` or exit 65. An independent `recheck` must return `{"verified":true}` for success. The optional owner `verify` command runs before committing and after a repair. Exit 0 passes, 1 or 65 indicates test failure and 75 requests a temporary retry. A read-only `probe` can check prerequisites.

Adapters may return `usage` with `inputTokens`, `cachedTokens`, `outputTokens`, `tokens` or `costUsd`. The built-in worker ignores costs suggested by model text. Legacy adapters that require a dedicated original checkout may use `factory.isolation` set to `in-place` in the owner file. This disables automatic repairs in that checkout. A GUI connection always uses a worktree. An old job cannot switch isolation modes on resume.

## One real setup: which AI does which job

You can give each job to a different AI. This is how the author's own computer was set up on 2026-12-22. The kit does not require any of these models. The word after each model is how much effort it may spend thinking.

### Tickets from Jira

| Job | Model and effort | Rule |
|---|---|---|
| File a production issue | Claude Opus 5.6 · medium | The scout checks user impact and counterevidence. Filing requires at least 85% confidence, duplicate and prior-fix checks, and policy approval. Existing tickets skip this step. |
| Sort incoming work | Claude Haiku 5.5 · low → Claude Opus 5.6 · medium | Scripts filter events. Haiku screens comments only, before coordinators dispatch work to Opus. Backlog tickets go straight to Opus for intake. Below 90% intent clarity, pause coding. Try to reproduce observable gaps first. Ask if reproduction fails or only policy or intent remains unclear. |
| Assign and track | Claude Opus 5.6 · high | A coordinator dispatches work and reports progress. A separate coordinator per ticket reads its history, reserves resources and selects the next step. |
| Reproduce, fix and verify | Claude Opus 5.6 · medium | A worker fixes the code in the affected repository. A separate reviewer checks the diff. Evidence checks gate development deployment and the results go on the ticket. |
| Judge staging readiness | Claude Opus 5.6 · medium | An independent read-only judge weighs QA comments or eligible self-reported evidence. Model decisions require at least 80% confidence and policy checks. Missing proof goes to QA or a person. |

When can staging proceed without a model? With promotion enabled, another person marking development QA complete after the results comment can satisfy the rule. A self-transition needs human review. Approval allows the next step. Deployment and production release need separate evidence.

### Personal tasks in OpenCode

| Job | Model and effort | Rule |
|---|---|---|
| Pick up an eligible item | GPT-6.3 Astra · high | Lead takes one available item. It skips tickets owned by the factory, duplicates and work awaiting a reply. |
| Set the scope | GPT-6.3 Astra · high | Lead sets acceptance checks and can ask the adviser for a diagnosis. Small tasks stay with Lead. A prototype draft needs approval before implementation. |
| Implement and verify | GPT-6.3 Astra · medium | Two native OpenCode roles split the work. The implementer changes backend code, CLI tools or data. The verifier independently checks results and records evidence. |
| Design the interface and review changes | Claude Opus 5.6 · medium | Lead calls Claude Code for UI work and formal review. On request, Gemini 4 Neon XHigh via AGY gives a second opinion. Lead checks the live result before closing. |
| Only for planning or persistent failures | GPT-6.3 Astra · max | Lead can request a plan before implementation, or a diagnosis after two different fixes fail. Routine work stays at high or medium. |
