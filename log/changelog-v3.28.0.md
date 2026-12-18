# sdlc-kit v3.28.0

An answer wakes the waiting agent. An agent running in an hc (herdr-core) terminal records that terminal when it runs `wait`, `start`, `take`, `next` or `working`; a human answer or approval on the page or in the app then types one line into it (`hc send`), naming `take <id> --json`, which starts the agent's next turn. Only a live terminal that is still the recorded one and runs an agent receives it; a removed terminal is forgotten, `done` clears the mark (`todo-wake.json`), and `SDLC_TODO_WAKE=0` turns it off.

Other computers on one board. With hc connected to other machines, the Decisions list shows the items their lists wait on, tagged with the machine name, read through `hc exec --on <machine>` running that machine's `todo/peers.mjs`. A reply, one-click choice or suggested answer given here is written there as the human's reply, checked against the shown version, and wakes the agent waiting there. `todo-peers.json` picks the machines; `{"machines": []}` turns it off. Both servers serve `GET`/`POST /api/peers` (same-origin POST only).

Without hc, nothing changes.
