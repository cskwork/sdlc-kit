# v3.14.1: Clickable top ticket labels and visible Dev details mode

## Why
- Opening a ticket required scrolling down to the bottom action bar even though the ticket label was already displayed directly beneath the panel title.
- Switching between `Plain` and `Dev details` produced no visible change on most cards because `At a glance` summaries were already written in plain words while `## Developer details` remained hidden inside the collapsed `More` section.

## What changed
- **Clickable top ticket labels** (`todo/page/index.html`, `todo/page/board.js`, `todo/page/app.css`, `tests/todo-page.test.mjs`):
  - Moved `#panel-ticket` and secondary `#panel-tickets` chips into the top tag bar (`<KEY> ↗`) beside status tags and removed the duplicate bottom `Open ticket` button.
  - Kept non-HTTP `[tag]` title labels static and preserved the `T` keyboard shortcut and tooltips.
- **Inline Dev details surface & tab indicator** (`todo/page/index.html`, `todo/page/board.js`, `todo/page/app.css`, `todo/locales/{ko,en}.mjs`, `tests/todo-page.test.mjs`):
  - Added `#panel-dev` below context so switching to `Dev details` immediately displays technical metadata (repositories, work slug/phase/state, project path, or latest event) and any `## Developer details` / `## 개발자 상세` section without expanding `More`.
  - Added a subtle accent dot and tooltip on `#panel-mode-dev` when a card has a developer details section, and a calm empty-state notice when it does not.
- **AI ask mode visibility** (`todo/page/ask.js`, `todo/page/index.html`, `todo/locales/{ko,en}.mjs`, `tests/todo-page.test.mjs`):
  - Added `#ask-mode-hint` in `Dev details` mode and appended a developer preset question (`Where is this in the code?` / `코드·원인 위치 알려줘`).

## Know before changing it
- Updating `VERSION` triggers the stale-app notice in any running desktop app until `todo/app/install-macos.sh` rebuilds and reinstalls it.
