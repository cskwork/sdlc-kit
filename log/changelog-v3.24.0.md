# v3.24.0

- Add the **FullQA** workspace menu (`fullqa`) with Node (`todo/web.mjs`) and Rust (`todo/app/server/src/fullqa.rs`) dual-server parity via `todo/fullqa-bridge.mjs`.
- Add `adapters/fullqa/README.md` documenting `qa_runner: fullqa` for portable 4-tier QA (Tiers 1–2 deterministic + Tiers 3–4 isolated OAuth LLM).
- Support project/env switching, OAuth health & daily budget visibility, 4-tier manual triggers, confined artifact preview, and one-click promotion of Tier 3/4 proposals into the SDLC Inbox.
- **Project Wiki**: support verified symlinked `.sdlc` stores (`config.md` marker + non-hidden target), allow top-level `.dream-log.md` in Dream write confinement while steering engines to leave log recording to the app, and polish the Quiet Monolith Wiki UI (collapsible L3 shelf groups, hairline-divided budget/Core layout, quiet basis micro-badges, duplicate title/frontmatter stripping, and radial CJK-aware SVG link map hub labels).
- **Non-macOS workspace shell (#83)**: hide `Open in Terminal` and promote `Copy command` to primary when `canOpenTerminal` is false.
