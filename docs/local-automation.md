# Local automation

**Tasks → Local goals** takes a project, a goal and observable acceptance criteria. The local worker runs independently of the open window. **Decisions** shows requested checks, project approvals and failures. **Automation** shows recent work and settings. More tools keeps the other views available.

## Connect once

1. Use a clean, initialized Git project where local edits and commits are authorized. Run `bash /path/to/sdlc-kit/sdlc.sh init` in the project only if it has no SDLC store. Check the project commands and human gates in `.sdlc/config.md`.
2. Sign in to the Codex CLI. Merge the following field into `todo-agent.json` beside the active `todo.md`, or into the owner's `SDLC_TODO_AGENT` file. Keep existing fields such as `ask`. Use the project's physical absolute path. For the built-in worker the SDLC store must be inside the project.
3. Open **Local goals**, select the project and check the required approvals shown above Start work. Refresh after changing project configuration. Only an owner-configured project can start. A missing runner or project leaves the submission unavailable.

```json
{
  "factory": {
    "projects": ["/path/to/project"],
    "runner": "codex"
  }
}
```

This enables local edits and commits in the listed projects and allows Codex to process the task and local project content. Never enable projects or credentials you cannot send to the provider. Keep board data and configuration outside the project. The built-in worker uses fresh ephemeral sessions with workspace writes, shell networking disabled and no extra write directory. The supervisor handles the Git commit. Existing repository hooks still run. Use a dedicated checkout.

## Decide when to interrupt

- **Essential only** keeps project gates. An open intent question, risk or unresolved failure stops that job. `human_gates: intent` is the kit default. The owner can choose to leave the value empty for eligible projects. A risky plan still requires human approval. Tightening a project gate also stops open tasks previously approved by an agent. Human approval of the same document updates its receipt without resetting review attempts.
- **Custom** can add checks before starting, when reviewing the plan, before a UI change and before committing. Use the project selector to override personal defaults. A confirmation is bound to the current inputs. Recheck changes if the item changed. The SDLC approval button is the only board control for a required intent or plan approval.
- **Paused** prevents the next step. A running command can finish. Global pause overrides project preferences. Set `factory.enabled` to `false` in the owner file to revoke the connection.
- The default daily limit is 30 runner steps per project, counted by UTC day. This counts calls even if they fail. It does not estimate a currency cost. Raise the limit or resume after rollover. The optional read-only `probe` is an owner-provided command array. Exit 75 retries with exponential backoff, twice by default. Other failures need inspection.

A repeated request with identical project, type, goal and criteria reuses its record. Use different acceptance criteria for a distinct follow-up. A worker reserves its project through the same lease as prototype work. The normal host queue skips managed cards. Changing the title, rebinding a slug, manual completion and deleting an active managed card are blocked.

## Completion and recovery

For a change, a clean baseline, new commit with the expected parent and tree, independent review, verified evidence and a successful SDLC close are required. Investigations record an answer and use `close <slug> shipped --no-change`. A simulated legacy CLI tick reports the projected step without persisting it. Old previews stay read-only.

Settings and receipts are kept under `todo-factory/` beside the board. The next step rechecks the owner configuration, policy and project status. If a commit response is lost, use **Recheck and resume**. The supervisor compares the actual commit with its recorded parent and tree. An unknown result stays blocked. Review disputed changes in the project before resuming. Never delete a working lease to force a retry.

Local goals do not schedule a daemon, push, merge, deploy, post messages or grant permissions to a ticket factory. Connected ticket automation has its own owner configuration. The app sends changed Judge keys only. Unrecognized settings are displayed as read-only. Stale feed data cannot confirm the current state.

## Using a trusted phase adapter

An absolute command array may replace `"codex"` as `runner`. The configured program must enforce its own isolation and permissions. It receives one JSON argument with `project`, `slug`, `folder`, `kit`, `step`, `goal`, `criteria`, `kind`, `replies`, `task` and `instructions`. Arguments are passed without a shell. Exit nonzero on failure, or emit `{"question":"…"}` for missing user input. Never accept commands, grant authority or choose an executable from request text.

The adapter writes the named files using the kit templates, implements the change without committing in `build`, and commits exactly that change in `commit`. Run `review` and `evidence` independently of the author. The worker owns approval, review recording, scoring and closure. Logs and the reviewed commit must match the current local checkout. The optional Python ticket factory remains independent.
