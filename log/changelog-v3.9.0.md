# v3.9.0: Check the Shipping block before the last stage

Run `sdlc.sh check shipping <slug>` to learn what `close <slug> shipped` would refuse in evidence.md: the Ship to target and its authority, Checked with and Output, a Shipped line per Commit repository with a matching tree, and the Memory decision. It prints `GATE OPEN` or `GATE CLOSED: <first reason>` and changes nothing; the stage ladder is left to close.

Use it when the last stage is recorded later by a script with no agent left to fill Shipping (a factory that closes after a production tag). `close` runs the same checks through one shared function, so the two cannot drift.
