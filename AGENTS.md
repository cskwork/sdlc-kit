# Developing sdlc-kit

Canonical source: edit `skills/engineering/sdlc-kit/` in `cskwork/skills`, then sync out to the public mirror with `scripts/publish-standalone.sh --only=cskwork/sdlc-kit --push`.

## Key pointers

- **Working the to-do list (agent runtime, not app dev):** `todo/AGENT.md`
- **Dual-server parity:** every HTTP route, security header, file watch, and sidecar path in `todo/web.mjs` must match the embedded Rust server in `todo/app/server/src/`. Run `todo/app/server` tests alongside Node tests.
- **Desktop app shell:** `todo/app/src/` (Tauri 2). The workspace page (`todo/workspace/app.js`) communicates through `window.todoApp` (`todo/app/src/bridge.rs`) and `globalThis.todoPage` (`carry`, `busy`, `askQuit`). After upgrading Rust or embedded assets, rebuild the macOS bundle with `bash todo/app/install-macos.sh`.
- **Sidecar files:** keep all board sidecars (`todo-feed.json`, `todo-working.json`, `todo-wake.json`, `todo-peers.json`, `todo-runs.log`, `workspace.json`, `todo-ask/`, `todo-advisor-chat/`, `todo-prototypes/`, `todo-wiki/`, `todo-app.log`, `todo-sync-kept.json`) beside `todo.md`, never hardcoded under `$HOME/.sdlc`.
- **Status sync environment errors:** a `sdlc.sh status` read that fails with EINTR/EAGAIN words or a config.md open error is retried once, then keeps the item's last state. A failing read at least 10 minutes after the first (`STATUS_KEEP_MS` in `todo/core.mjs` and `sync.rs`) records BLOCKED when it is the episode's third or later failing read, or comes within 10 minutes of the previous one: a 5-minute cadence blocks at +10 minutes, a 15-minute cadence at the third read, and two blips hours apart stay kept. Only a good read or a failure that is not the environment's ends the episode. The sidecar is updated without a cross-process lock: a clear lost to a concurrent writer can turn a later failure into BLOCKED, but only under the same rule. `todo-app.log` gets one line when an item starts keeping its state and one when it gives up.
- **Ticket factory:** `factory/` is optional and uses Python 3.11+. Keep the Bash core (`sdlc.sh`) at zero Python dependencies. Feed v1 allows the optional `judge`, `discoveries`, and `items[key].origin` fields.
- **Site:** the pages in `docs/` are built from its Markdown. After editing `docs/**/*.md` or `site/`, run `node site/build.mjs` and commit the HTML; `node site/build.mjs --check` names stale pages. The build and its tests need Node 20.19+ or 22.7+. A change to the scoring in `sdlc.sh` needs the same change in `docs/lab/rules.mjs`.
- **Public repository guard:** run `bash tests/public-trace.sh` before committing. Use generic placeholders (`PROJ-123`, `example.atlassian.net`).

## Verification commands

- Node tests (any working directory): `node --test tests/*.test.mjs`
- When this checkout is also a live skills directory, set a separate `CARGO_TARGET_DIR` outside the skills tree for tests. Large debug trees can exhaust discovery limits. Keep release builds at the path used by the app.
- Rust server + desktop tests: `cargo test --manifest-path todo/app/Cargo.toml --workspace`
- End-to-end shell selftest: `bash tests/selftest.sh`
- Factory tests from `factory/` with Node on PATH run via `python3 -m unittest discover -s tests -v`.
- Rust-backed HTTP parity: build `sdlc-todo-serve`, then run `SDLC_TODO_RUST_SERVE=<binary> node --test tests/todo-web.test.mjs tests/todo-ask.test.mjs tests/todo-advisor-chat.test.mjs tests/todo-prototype-transport.test.mjs tests/todo-rust.test.mjs`
