# v3.19.3

Clickable AS-IS/TO-BE evidence screenshot lightbox popup, single-scroller layout removing double scrollbars, and preserved scroll positions across tab switches and re-renders.

## Changes

- **Clickable evidence screenshot lightbox**: displays deduplicated AS-IS/TO-BE/stage-badged thumbnails near the top of Decision Detail (below context facts) and inside Task Detail (including sibling decision captures for the same ticket), removes the duplicate non-clickable `- **Evidence:**` text line from `## At a glance`, and opens a full-size `<dialog>` lightbox popup with 100% zoom toggle, keyboard/button navigation (`←`/`→`, `Z`/`+`/`0`, `Esc`), and clean stacking above drawers without closing them.
- **Single-scroller layout (no double scrollbars)**: locks outer document scroll in app-shell mode (`:root:not([data-window]) body`), restricts `.main` to vertical-only scroll (`overflow-y: auto; overflow-x: clip`), fits Advisors cleanly within the viewport so only `.stream` scrolls on desktop, and bounds long decision lists cleanly.
- **Preserved scroll across tabs & re-renders**: `preserve()` captures and restores scroll positions (plus clicked tab anchor offset) across DOM updates so sub-tabs and background SSE refreshes never snap back to top, while `setTab()` remembers each main tab's scroll position.
