# sdlc-kit v3.30.2

Claude Opus 5.6 replaces Opus 5.5 as the default Claude model.

- The to-do board's card questions, advisor chat, advisor briefs, goal plans and wiki, and the example factory config, now default to `claude-opus-5-6`. Effort levels are unchanged.
- Advisors saved as "Claude Opus 5.5" load as "Claude Opus 5.6", so the model picker and labels keep matching. Engines pinned in `todo-agent.json` and existing `factory.toml` files are not rewritten; edit them yourself.
