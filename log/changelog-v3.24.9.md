# sdlc-kit v3.24.9

## FullQA Operator Ergonomics (Fail → Pass Resolution + 5 General UX Improvements)
- **Fail → Pass Resolution with Undo (`op: 'resolve'`)**: After AI validity verification or manual check, users can mark a failed check as normal (`Mark as Normal` / `Re-check Passed · Mark Normal`), immediately clearing it from the priority error alert and flipping the group status matrix & run summary to passed without altering raw `runs.jsonl` history (`resolutions.json` + 1-click `Reopen as Failed`).
- **Single-Check Live Re-check (`op: 'recheck'`)**: Re-runs only the single failing check in ~5–10s and automatically switches it to normal when it passes.
- **Batch AI Verify & Batch Resolve Transient (`op: 'resolve-batch'`)**: Verify all unverified failed alerts sequentially with live progress and clear all transient/recheck-passed items in one click.
- **1-Click Noise Ignore (`op: 'ignore-add'` / `'ignore-remove'`)**: Add known non-fatal network/console warnings straight from failed request lines to `ignore.yaml` and manage/remove rules inline.
- **Screenshot Modal Copy Image**: Adds 1-click PNG clipboard copy (`ClipboardItem`) alongside zoom and close inside the CSP-safe `blob:` screenshot modal.
- **5-Run Stability Trend Dots (`.fqa-trend-dots`)**: Displays calm 5-run history dots per check to separate brand-new regressions from recurring or intermittent flakes at a glance.
