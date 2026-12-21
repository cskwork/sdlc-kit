# sdlc-kit v3.30.1

A to-do item no longer flips to BLOCKED when `sdlc.sh status` fails for a passing reason on this computer. Busy synced folders interrupted bash at start-up (`shell-init: … getcwd: … Interrupted system call`), which then made `sdlc.sh` miss its `.sdlc/config.md`, and a burst of processes gave `spawn bash EAGAIN`. Each such failure was recorded as BLOCKED with the error as its action, so items jumped between their real state and BLOCKED.

- Both servers (Node and the app's Rust server) now start `sdlc.sh` with `PWD` set to the project's physical path, so bash does not call getcwd and `sdlc.sh` finds its config. Windows and unresolvable paths keep the inherited environment.
- A read that fails with interrupted or busy-resource wording (EINTR, EAGAIN, "Resource temporarily unavailable") or a config.md open error (BSD awk and gawk wording, paths with spaces) is retried once after 250 ms. If it still fails, the item keeps its last state.
- A lasting fault still surfaces: a failing read at least 10 minutes after the first records BLOCKED when it is the third or later failing read, or comes within 10 minutes of the previous one. A good read or another kind of failure ends the episode. A getcwd permission error and a missing config block at once, as before; an unreadable `config.md` counts as a config open error and blocks under the rule above. A BLOCKED that `sdlc.sh` itself reports is recorded as before.
- The episode lives in `todo-sync-kept.json` beside `todo.md`. `todo-app.log` gets one line when an item starts keeping its state and one when it gives up; both files are created with mode 0600.

Tests: Node and Rust cover the error wording, the retry, 5-, 15- and 180-minute cadences, two blips hours apart, batch reads clearing the episode, and the file modes. The Rust parity suite passes against a server built from this tree.
