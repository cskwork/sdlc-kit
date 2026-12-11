# sdlc-kit v3.25.0

## Local automation for the to-do app

- In Tasks, enter a goal and observable acceptance criteria. See which approvals are required before you start. The worker continues when you close the window.
- Choose Essential only, Custom or Paused. Add project-specific checks before starting, reviewing a plan, changing a UI or committing. Project requirements and risky plans still require explicit approval.
- Local changes finish after a Git commit, independent review and verification against the reviewed commit. Investigations can finish without a code change. Repeated submissions reuse the same task, and a lost commit response is checked against the actual Git tree.
- Decisions, Tasks and Automation are the default views. Other tools remain under More. Wiki, Prototypes and FullQA load when opened. Simulated ticks leave live cards unchanged.

## Workspace themes

Choose Light, Obsidian, Cyberpunk or System at the top of Settings. Light now uses clearer contrast and blue selection cues. Cyberpunk pairs a midnight canvas with cyan actions and pink markers. Switching themes keeps keyboard focus and saves your choice without loading extra scripts, fonts or images.

## Connecting a project

Automation starts disconnected. List only authorized project folders and a trusted runner in `todo-agent.json` beside the board. The Codex option lets the provider process project content. Delivery stays local. Existing human gates and connected ticket automation keep their own settings.

See the [setup and recovery guide](https://github.com/cskwork/sdlc-kit/blob/v3.25.0/docs/local-automation.md). Rebuild and restart the desktop app to update its embedded server.

## Optional ticket factory

The board distinguishes supported policy settings from unknown ones. Use `python3 -m factory.judge observe` with redacted JSONL on stdin to evaluate recorded choices without live actions.
