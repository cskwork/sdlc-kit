# ADR 0003: The script, not the agent, scores evidence and routes failures

- **Status:** Accepted
- **Source:** `sdlc.sh` (`score`, `score_counts`, `stopped`, `derive`),
  `phases/4-evidence.md`, `SKILL.md` rules 5–6

## Context

An agent that judges its own results tends to call them good enough, and a
loop with no limit can retry forever.

## Decision

`sdlc.sh score` reads `evidence.md` and decides where work goes next:

- a FAIL with cause `plan`, or the same code FAIL after a build return → Plan;
- every must scenario PASS and at least 95% of rows PASS → deliver;
- every must PASS, no FAIL, and each BLOCKED row is an optional scenario of the
  approved plan that has not failed since it last passed → deliver, with those
  rows named as not verified;
- a BLOCKED must scenario, or a BLOCKED row that QA added or that failed
  before → the human;
- otherwise → Build.

BLOCKED never counts as passed. Every PASS/FAIL needs a non-empty log inside the
feature folder. Scenarios can only be removed by the human. Three review FAILs,
three returns to Plan, or three returns to Build stop the loop until
`approve plan --human`.

## Consequences

- Routing is deterministic and testable; `tests/selftest.sh` covers the
  boundaries and caps.
- The thresholds (95%, three returns) are fixed in the script, not
  configurable per project.
- An optional scenario nobody could run does not stop the work: the gap is
  recorded instead. So the plan review must refuse an optional scenario for an
  outcome, a side effect or a bug failure. Only the human can make a must
  scenario optional after the plan is approved, or plan as optional a scenario
  that QA added and that has no PASS in evidence.md.
- `.state` keeps the scenarios that failed and have not passed since
  (`failed:`), so a FAIL reported as BLOCKED next time still needs the human.
  For a `.state` older than that line, `score` replays events.log; when the log
  is not whole, every BLOCKED row that was scored before needs the human.
- A stop that an older kit recorded for BLOCKED rows alone is judged again by
  `score` when evidence.md and PLAN.md are unchanged. Other stops are not.
- The script trusts the result rows; it checks that logs exist, not what they
  say. Independence comes from QA running in a fresh context (`roles/qa.md`).

## Alternatives considered

- **Agent decides the route.** Rejected: the kit's premise is that the author
  does not grade its own work.
- **Unlimited retries.** Rejected: caps make a stuck feature visible to the
  human instead of consuming time.
