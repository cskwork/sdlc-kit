# v3.12.0: Ask in the Dev details tab for a technical answer

## Why
A card's panel has a Plain tab and a Dev details tab, but Ask about a card answered the same plain way in both. A developer who opened Dev details still got eight plain lines without class, SQL or table names.

## What changed
- **Ask follows the tab** (`todo/page/board.js`, `todo/page/ask.js`): a question sends `detail: "dev"` when the panel shows Dev details, and `"plain"` otherwise. The narrow window's list has no tab and always sends `"plain"`.
- **Both servers** (`todo/web.mjs`, `todo/app/server/src/ask.rs`) pass `detail` on to `ask.mjs`; any other value is `"plain"`.
- **One line of the engine's instructions** (`instructions()` in `todo/ask.mjs`): for `"dev"` it asks for up to fifteen short lines naming the classes, methods, SQL ids, tables and columns, config keys, commits and branches, with a few short code lines. For `"plain"` the instructions are byte for byte those of v3.11.0.

## Decisions
- **The tab is read when the question is sent**, so switching tabs mid-conversation changes the next answer only. The Claude session goes on: the instructions are given with every question and are not part of what decides whether a session is resumed.
- **Not stored:** the conversation file does not record which tab a question came from.
