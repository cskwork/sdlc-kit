# sdlc-kit v3.24.8

## FullQA Modal Artifact Viewer, AI Validity Check & General Repro Environment Context
- **CSP-safe Screenshot & DOM Modal Viewer**: Converts PNG artifacts to `blob:` URLs (compatible with strict `img-src 'self' blob:` CSP without weakening policy) and opens screenshots and DOM/ARIA snapshots in a centered modal lightbox with 100%/fit zoom, text copy, backdrop click, and Escape close.
- **Reliable External Page Opening**: Routes "Open page" links through the desktop app bridge (`window.todoApp.ticket`) when running inside the macOS app.
- **AI Validity Check (`Verify with AI`)**: Adds a 1-click button on every failed check (`op: 'verify'` in Node & Rust bridges) that runs live re-check + OAuth LLM triage, displays a persistent verdict card (`Valid Issue` / `Transient Glitch` / `Test / Env Issue` / `Needs Review`, confidence %, root cause, recommended action), and supports 1-click promotion to the Decisions tab (`op: 'promote-check'`).
- **General, App-Agnostic Repro Environment Context**: Displays `env`, `role`, `account`, custom `targetLabel`/`target`, arbitrary `context` key-value pairs, `browser`/runtime, `checkedAt`, and `preconditions` for any web app, and includes all environment details + AI verdict in the copied repro guide.
