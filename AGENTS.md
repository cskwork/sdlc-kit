# Developing sdlc-kit

Canonical source: edit `skills/engineering/sdlc-kit/` in `cskwork/skills`, then sync out to the public mirror with `scripts/publish-standalone.sh --only=cskwork/sdlc-kit --push`.

## Key pointers

- **Working the to-do list (agent runtime, not app dev):** `todo/AGENT.md`
- **Dual-server parity:** every HTTP route, security header, file watch, and sidecar path in `todo/web.mjs` must match the embedded Rust server in `todo/app/server/src/`. Run `todo/app/server` tests alongside Node tests.
- **Desktop app shell:** `todo/app/src/` (Tauri 2). The workspace page (`todo/workspace/app.js`) communicates through `window.todoApp` (`todo/app/src/bridge.rs`) and `globalThis.todoPage` (`carry`, `busy`, `askQuit`). After upgrading Rust or embedded assets, rebuild the macOS bundle with `bash todo/app/install-macos.sh`.
- **Sidecar files:** keep all board sidecars (`todo-feed.json`, `todo-working.json`, `todo-wake.json`, `todo-peers.json`, `todo-runs.log`, `workspace.json`, `todo-ask/`, `todo-advisor-chat/`, `todo-prototypes/`, `todo-wiki/`, `todo-app.log`) beside `todo.md`, never hardcoded under `$HOME/.sdlc`.
- **Ticket factory:** `factory/` is optional and uses Python 3.11+. Keep the Bash core (`sdlc.sh`) at zero Python dependencies. Feed v1 allows the optional `judge`, `discoveries`, and `items[key].origin` fields.
- **Public repository guard:** run `bash tests/public-trace.sh` before committing. Use generic placeholders (`PROJ-123`, `example.atlassian.net`).

## Verification commands

- Node tests (any working directory): `node --test tests/*.test.mjs`
- Rust server + desktop tests: `cargo test --manifest-path todo/app/Cargo.toml --workspace`
- End-to-end shell selftest: `bash tests/selftest.sh`
- Factory tests from `factory/` with Node on PATH run via `python3 -m unittest discover -s tests -v`.
- Rust-backed HTTP parity: build `sdlc-todo-serve`, then run `SDLC_TODO_RUST_SERVE=<binary> node --test tests/todo-web.test.mjs tests/todo-ask.test.mjs tests/todo-advisor-chat.test.mjs tests/todo-prototype-transport.test.mjs tests/todo-rust.test.mjs`
