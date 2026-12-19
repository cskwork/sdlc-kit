# sdlc-kit v3.29.2

The board now says whether an AI can answer on this computer. A computer without `ask` in `todo-agent.json` showed "Get an AI suggestion" like any other; a click sent the question to `claude` anyway and came back with `claude is not set up here`.

- Each card's AI suggestion box, and the Ask AI tab of a card without one, shows one line: "Connected AI: Claude · Codex", or why none can answer: `todo-agent.json` has no `ask`, neither Claude Code nor Codex was found, the `ask` setting cannot be read, or the check failed. A Check again button asks the server again, so a setting added later shows up without a reload. The words carry the state; the dot beside them only repeats it.
- While no AI can answer, the suggestion box says so and points to Reply; the Get and Ask again buttons are gone, the Ask button is off and a typed question stays in its box. A question asked while the check still runs waits for it. The page no longer falls back to `claude` when the server named no engine.
- Server answers are unchanged: both servers already report `off` (`config`, `missing`, `invalid`) from `todo/ask.mjs show`.

Tests: `aiLink` unit test (checking, ready, each off reason, every string in English and Korean) and the wiring in `workspace/app.js`. Checked on a scratch board in a browser: off with Check again, then ready after `ask` was added; a question typed while the check ran waited for it and stayed in its box when the answer was off; a failed recheck showed its own reason.
