# sdlc-kit v3.30.0

Asking the AI about a card is now on by default. Before, it stayed off until `todo-agent.json` had an `ask` setting, so a fresh install (or a second computer) showed "AI is off on this computer" until someone wrote one.

- Without `todo-agent.json`, or with one that has no `ask`, the defaults hold: Claude Code answers (Codex when Claude Code is not installed, and either can be picked per question), reading the item's project and its `.sdlc`, never the files on the deny list. The AI still runs only when someone asks or clicks Get an AI suggestion.
- `"ask": false` turns asking about cards off; the card then says so ("Asking the AI about cards is turned off on this computer … "ask": false"). The advisors keep their own defaults, as they did without `ask` before. An `ask` object still sets the engines, folders, context and notes as before.
- Upgrading: a computer without `ask` now has asking on. Write `"ask": false` in `todo-agent.json` to keep it off.

Tests: `todo-ask` covers no file (on, Claude first, a question answered), `"ask": false` (off, a question refused) and the invalid settings as before; `ask.mjs show` checked by hand with no file, a file without `ask`, and `"ask": false`.
