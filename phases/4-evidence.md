# Phase 4: Evidence

Goal: prove every persona through real interfaces, score, and ship what was verified.

## Run

Dispatch QA (`roles/qa.md`) with intent.md, PLAN.md, `refs/`, config.md and
the reviewed commit. QA runs the checks and every scenario, saves raw output
and scripts in `logs/`, adds scenarios for anything new it finds, and fills
`evidence.md` (`templates/evidence.md`): one row per scenario — PASS, FAIL
with a cause (`plan` or `code`), or BLOCKED with what is missing. Fill
**Reasoning review** (proves vs could miss, least sure, trap for next person).

## Score

`sdlc.sh score <slug>` checks evidence.md against PLAN.md — every planned
scenario present, every PASS and FAIL with its log, the commit is the one
checked out — then counts and routes:

1. a `plan` failure, or a `code` failure that also failed last round →
   **plan** (phase 2)
2. every must scenario PASS and PASS/total ≥ 95% → **deliver** (ship)
3. only missing reproducible local observations (BLOCKED with Cause `local-evidence`)
   on a risk-free local plan with remaining recovery budget → **evidence**.
   Dispatch independent QA on the same revision, keep all prior logs and rows,
   and use the exact `score <slug> --attempt N` shown by next.
   Never use this tag for approvals, permissions, infrastructure, secrets or external access.
4. every must PASS, no FAIL, and each BLOCKED row an optional scenario of the
   approved plan that has not failed since it last passed → **deliver**; the
   route, `next` and `check ship` name those rows `not verified`, never PASS
5. a must BLOCKED, or a BLOCKED row that QA added or that failed before →
   **human**
6. otherwise → **build** (phase 3)

On a human route, show score lines, failing rows and logs; resume via
`sdlc.sh approve plan <slug> --human` or drop. For BLOCKED, offer remove
(records the gap), retry (with missing piece and cap), or drop. If
intent.md, review-bound HEADs, and PLAN.md outside Scenarios are unchanged,
approval keeps review PASS: go straight to QA. An older kit's stop for optional
BLOCKED rows only: `score` again, evidence.md and PLAN.md unchanged.

## Ship

Deliver (push, merge, release, deploy) only after `sdlc.sh check ship <slug>`
prints `GATE OPEN`, not on a review PASS. Delivery the human orders
earlier is unverified: record
`Shipped before evidence: <sha> — "<their words>"` in Shipping and the
report; the slug stays open until `score` routes deliver.
Ship the verified commit per Ship to: `local` needs no more; `pr`/`deploy`
need human words in intent.md or Shipping `Allowed: yes — "<their words>"`.
Never edit code after scoring. Fill
Shipping: Ship to, the shipped commit per repository, the checking command
and its deciding output line. Update any changed policy in the same delivery,
or record its follow-up and owner in `Policy:`. With config.md `stages:`,
record each stage with `sdlc.sh ship` (`next` names it). Then:
- record reusable verified facts, rules, or traps from `refs/` once in `memory`
  (terms in `glossary.md`, `# Glossary` first), tagged `[verified: <path> @ <short sha>]`;
  list updated pages in Shipping's `Memory:`, or `none — <why>`;
- add the saved scripts (`logs/scripts/`) worth keeping to the project's
  `e2e` suite, or create a follow-up with `sdlc.sh new <slug> --from <parent>`.
  Shipping's optional `Follow-ups:` lists comma-separated slugs or `none`;
- `sdlc.sh close <slug> shipped "<one line>"` — refused if the shipped
  tree differs from the verified one, `Memory:` is missing, or the last stage
  is unrecorded (else `--at <stage>`).

## Report

The bottom line — shipped where, and the score — then known issues
(failing non-must rows; BLOCKED rows as not verified) and the scenario table, which is the
human's own QA checklist.
