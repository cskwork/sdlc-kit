# v3.22.0

Faster status and board sync, explicit no-change shipping and forced dream consolidation, real autopilot runner execution, factory RSI telemetry in advisor briefings, and neutral feed-driven schedule defaults.

## Changes

- **Fast `sdlc.sh` status, `--no-sync` listing, batched sync, and smart `compact`**: removes per-character/subshell overhead in `sdlc.sh` and `lib/store.sh` (`json`, `follow_links`), adds `todo.mjs list --json --no-sync` for sub-100ms queue reads, batches per-project `sdlc.sh status --json` calls in both Node (`todo/core.mjs`) and Rust (`todo/app/server/src/sync.rs`), and compacts superseded pinned setting cycles safely while preserving active waits and replies.
- **No-change closes & forced `dream` consolidation**: adds `sdlc.sh close <slug> shipped --no-change "<reason>"` so clean/duplicate tickets close without a synthetic diff, and adds `sdlc.sh dream --force` with same-second cursor tracking so periodic consolidation never stalls on low-close weeks.
- **Real `todo/autopilot.mjs` execution**: upgrades CLI autopilot from simulated state flipping to real `sdlc-kit` + pluggable runner/prototype execution (`--mode real|simulate`, keeping browser defaults safe in `simulate`), adds fresh revision slugs on closed-prototype revisions, prioritizes runnable goals behind blocked/failed ones, and blocks simulated prototypes from entering real delivery.
- **Factory RSI telemetry & scheduler-ready `advisor-brief.mjs`**: adds a bounded 4 KB redacted factory telemetry digest (`judge`, `outcomes`, `ratchet`, `usage`, `health`, `lessons`, `discoveries`) into advisor scans, adds `tick --json` for external schedulers, replaces hardcoded schedule times in `todo/workspace/defaults.js` with neutral feed placeholders, and isolates `HOME` in `tests/todo-web.test.mjs` so test runs never touch `~/.sdlc/todo-runs.log`.
