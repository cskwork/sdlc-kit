# Evidence: <slug>

- Commit: <sha> <repo path, omit for the project root>
- QA: <agent or session id | unknown>

## Checks
- build: `<command>` → <verdict line>
- test: `<command>` → <verdict line>
- lint: `<command>` → <verdict line>
- e2e: `<command>` → <verdict line>

## Results
| ID | Result | Cause | Observed | Log |
|---|---|---|---|---|
| S1 | <PASS, FAIL or BLOCKED> | <code or plan, for a FAIL> | <what was seen, or what is missing> | logs/S1.txt |

## Bug proof
<bug fixes only: before the fix at <base sha> → <failing line>; after → <passing line>; reported surface re-driven → <result>>

## Reasoning review
- Proves: <what checks prove>
- Could miss: <gap or shared assumption>
- Least sure: <weakest point>
- Learned: <trap for next person | none>

## Shipping
<!-- config.md stages: sdlc.sh ship records each -->
- Ship to: <local | pr | deploy>
- Shipped: <sha> <repo path, omit for the project root>
- Checked with: <command>
- Output: <the deciding output line, verbatim>
- Allowed: <yes — "the human's words", when intent.md has none for this target>
- Policy: <updated <where> | follow-up <what, owner>, an Undo flag's removal too | unchanged>
- Follow-ups: <optional: comma-separated slugs | none>
- Memory: <pages updated | none — why>
