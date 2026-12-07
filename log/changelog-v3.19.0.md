# v3.19.0

Portable factory integration, Judge transparency and policy tuning, production self-discovery support, and Todo Kanban polish.

## Changes

- **Optional `factory/` subsystem**: merged the portable `dark-factory` harness (v0.13.0) under `factory/` as an optional Python 3.11+ add-on while keeping the core `sdlc.sh` loop pure Bash with zero runtime dependencies. Added Python 3.11+ CI and anchored root excludes in `publish-standalone.sh`.
- **Judge transparency & customizable policy**: extended `todo-feed.json` (additive v1) with `judge` (mode, rules, accuracy, stats, recent verdicts with adversarial `against`/`why`/`humanNeeded`, and live `policy`) plus `discoveries`. Added the Automation **Judge** and **Discoveries** tabs, contextual Judge folds in Decisions and Task Detail, and Settings controls for four automation switches (ticket filing, dev promotion, staging promotion, low-risk choices) and two tunable confidence thresholds (%).
- **Todo Kanban polish**: removed focus-ring clipping (`overflow: hidden`), craft-floor edge stripes, and dark-mode pulse glow; fixed filtered Done column empty copy; improved contrast on tinted working/blocked cards; and themed browser surfaces (`::selection`, `caret-color`, `scrollbar-color`, `accent-color`).
