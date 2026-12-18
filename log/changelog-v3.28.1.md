# sdlc-kit v3.28.1

Windows machines on one board. Without a `kit` in `todo-peers.json`, the board found the other machine's sdlc-kit with `/bin/sh`, so a Windows machine showed only an error. Node now looks in `~/.agents/skills`, `~/.claude/skills` and `~/.codex/skills` and runs that kit's `todo/peers.mjs`, on macOS, Linux and Windows alike. The other machine needs `node` on its PATH, as before.
