# v3.23.1

Fix Project Wiki discovery and access for repositories whose `.sdlc` store is a symlink outside the project root.

## Changes

- **Symlinked `.sdlc` store support (`todo/wiki.mjs`)**: adds `memoryBase()` so `memoryReal()` and `wikiModel()` accept symlinked external `.sdlc` stores only when `memory:` stays logically under `<project>/.sdlc` and the target is a real directory with a `config.md` store marker and no hidden non-`.sdlc` path segments (not home/root). Real `.sdlc` directories keep full in-project symlink compatibility, while broken `.sdlc` symlinks, unverified external targets, config escapes (`../`, absolute paths), and out-of-store symlinks fail closed with `403`.
- **Regression coverage (`tests/todo-wiki.test.mjs`)**: verifies read, save, and scaffold through a verified symlinked external `.sdlc` store, real `.sdlc` with an in-project memory symlink, and `403` rejection of missing-`config.md`, hidden-path, home-dir, broken-symlink, out-of-store symlink, and `memory:` config escape targets.
