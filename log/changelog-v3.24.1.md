# v3.24.1

- Fix `fullqa.js` `api()` call signature (`api(url, { method, body })`) so Recent Runs and project details load immediately.
- Fix Finder minimal-PATH invocation in `todo/fullqa-bridge.mjs` by executing `.mjs` CLI scripts via `process.execPath` with an enriched `PATH`.
- Upgrade the **FullQA** workspace tab with Quiet-Monolith light/dark tokens, hover/focus tooltips (`data-tip`), 1-click Quick Check (Tier 1+2), in-app `0600` credential configuration, 1-click `launchd` schedule switches, and run filter chips.
