# v3.19.2

Parallel agent concurrency visibility, live max-lanes tuning (1–8), and real-time host CPU/memory telemetry with hardware-aware optimal concurrency recommendations.

## Changes

- **Live host CPU & memory telemetry (`GET /api/workspace`)**: added a fast, zero-dependency `host` payload in both Node (`todo/web.mjs`) and Rust (`todo/app/server/src/workspace.rs`) reporting CPU model, core counts (including hybrid performance/efficiency cores on macOS), live CPU busy % and load averages, memory utilization, and dynamic hardware-aware lane recommendations (`recommendedLanes`, `comfortableLanes`, `maxSafeLanes`).
- **Live max-lanes control (`lanes <1-8>`)**: extended the pinned factory control card handler in `factory/decision_inbox.py` to accept `lanes <N>` (`1..8`), atomically updating `<state_dir>/lanes` and refreshing `board_feed` without interrupting active workers or changing Judge mode, and enriched `status.lanes` with `configured`, `activeKeys`, and range bounds.
- **Settings → Parallel agents UI**: added a dedicated **Parallel agents** section in Settings displaying current active slots (`busy / total`), running ticket chips, a `1–8` concurrency picker synced live to the factory, live CPU/memory meters, and a 1-click "Apply recommended" button, plus a clickable lanes shortcut on the Automation status bar.
