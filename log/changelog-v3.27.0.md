# sdlc-kit v3.27.0

Opt-in local repair budget. With `SDLC_LOCAL_REPAIRS=1` or `2`, an approved local-only plan without flagged risks can record a review FAIL with `review <slug> fail --local-cause <id>`. One cause may fail twice before `next` asks for the rescue adviser and three times before the human decides; the total stops at 3 plus the budget. A PASS after local repairs needs `review <slug> pass --full`. `review-scope <slug> [--final]` prints FULL or a bounded DELTA review input. A missing, repeatable local observation can be marked BLOCKED with Cause `local-evidence` and rechecked with `score <slug> --attempt N` on the same revision.

With `SDLC_LOCAL_REPAIRS` unset, every gate behaves as before and `.state` files are written byte for byte as in v3.26. A feature left on the evidence route after the budget is removed now shows NEEDS-HUMAN instead of an `--attempt` that `score` would refuse.
