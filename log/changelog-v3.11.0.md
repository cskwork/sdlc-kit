# v3.11.0: Ask about a card, take back an answer, and evidence pictures on the board

## Why
A person who did not understand a card had only the answer box to ask in, and an agent took the question for the answer: in one list, 16 of 587 replies were questions, and one became the recorded decision on a security plan. Answers were also final the moment they were pressed, and seeing what a change looked like meant opening the ticket.

## What changed
- **Ask about a card** (`todo/ask.mjs`, `todo/ask-tools.mjs`, `todo/page/ask.js`, panel, `Q`): a conversation apart from the answer box. The person's own installed and signed-in CLI answers, Claude Code or Codex, switchable per question and per card. `todo-agent.json` turns it on with `ask` (README). `GET/POST /api/ask` on both servers start one Node process per question and stream its lines; nothing stays in memory afterwards.
- **A question typed as an answer** is offered to Ask first (`looksLikeQuestion` in `status.mjs`); sending it as typed stays one click.
- **Undo:** an answer, choice or approval waits 8 seconds in the page before it is sent.
- **Evidence:** `todo/brief.md` gains an optional `Evidence` line of picture links; `GET /api/evidence` serves only pictures the item's own brief names, judged by their bytes. CSP gains `img-src 'self' blob:`.
- **List:** gone from wide windows and the tray menu; the board adds **Add to-do**, **Move to Done** and **Reopen**. Narrow windows keep the list, with renaming, reordering, deleting and older done items.

## Decisions
- **No login in the app.** Anthropic does not let third-party apps offer a Claude.ai login or hold its tokens, so the app starts the unmodified CLI the person signed in to. Codex is started the same way, so both work alike.
- **Reading tools only, checked from outside.** Claude Code runs with `--restricted --safe-mode`, named tools and named folders. `--restricted` alone still loads plugin MCP tools; `--bare` does not read a subscription login and is to become the default of `claude -p`. Codex gets no shell: inside its sandbox, even with a read-only permission profile that denies program folders, `launchctl` and `security` still reached system services. It reads through a small MCP server of the kit. An engine that reports any other tool is stopped and its answer dropped.
- **Rejected:** a retract event for sent answers (a receiver may already have acted on it), one engine only, the Agent SDK (a dependency and a second login path), keeping an engine process alive between questions (about 140 MB).

## Know before changing it
- A plain checkout can be on another branch than the ticket: without a `context` command that names the right folder, an answer may describe code from before the fix.
- Claude Code keeps its sessions under the conversation's own folder (`todo-ask/cwd`), not the project's, so tools that search project transcripts do not find them.
- `--strict-config` makes a Codex version that renames a feature fail with a visible error instead of running with more than it should.
