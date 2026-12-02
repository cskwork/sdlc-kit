# v3.12.1: Card footers stay inside the card; Ask opens under the card's buttons

## Why
A card with a chip such as `result-posted` and "answer sent" pushed its footer past the card's right edge, in WebKit and Chromium alike: the status dot on a 193-pixel card, and the age, "answer sent" and the dot on a 121-pixel one (panel open at 1440 wide). Ask about a card sat folded below the answer box, so it was easy to miss, while its free-text field took space even when the three ready questions were enough.

## What changed
- **Card footer** (`todo/page/board.js`, `app.css`): the age, "answer sent" and the dot form one group that moves to a second line together when the chip leaves no room; a chip longer than the whole card ends with an ellipsis. Cards that fit keep their single line.
- **Ask about a card** (`index.html`, `todo/page/ask.js`): it sits under **Open ticket** and **Move to Done** (More still opens directly under its button), and is open until the person closes it, remembered as `sdlc-todo.askClosed`. The old `sdlc-todo.askOpen` value is not read, so a section that was only closed by the old default opens.
- **Own words folded:** the question field stays folded behind **Ask in your own words** until it is pressed or `Q` is used; a question given back after an error or Stop, or words already typed, keep it open.

## Know before changing it
- An open section reads the card's conversation (`GET /api/ask`, one `ask.mjs show` per card per window) when a card is selected, where before it read only after the person opened it.
- `ask.js` is loaded as a Node module by the page tests, where `localStorage` does not exist; the remembered open state is checked in a browser, not in `tests/todo-page.test.mjs`.
