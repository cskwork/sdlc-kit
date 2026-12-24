#!/usr/bin/env bash
# One small feature through all four phases with the real sdlc.sh, in a throwaway project.
# No AI, network or account: this script writes the files an agent, a reviewer and QA would write.
# docs/guide.md explains every step; tests/site-demo.test.mjs checks that the guide quotes this output.
set -euo pipefail

if [ "$#" -gt 0 ]; then
  cat <<'USAGE'
Usage: first-feature.sh
Runs one example feature (CSV output for a sales report) through intent, plan, build and evidence.
It writes only to a new temporary folder and prints the path, so you can read the files it left.
USAGE
  if [ "$1" = --help ] || [ "$1" = -h ]; then exit 0; fi
  exit 2
fi
command -v git >/dev/null 2>&1 || { echo 'first-feature.sh needs git' >&2; exit 1; }

KIT=$(cd "$(dirname "$0")/.." && pwd)
DEMO=$(mktemp -d "${TMPDIR:-/tmp}/sdlc-kit-demo.XXXXXX")
SLUG=sales-csv
F=.sdlc/work/$SLUG
# The run must not depend on the settings of the person who starts it.
unset SDLC_LOCAL_REPAIRS GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE

bold= dim= reset=
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then bold=$'\033[1m' dim=$'\033[2m' reset=$'\033[0m'; fi
phase() { printf '\n%s== %s ==%s\n' "$bold" "$1" "$reset"; }
say() { printf '\n%s# %s%s\n' "$dim" "$1" "$reset"; }

# kit <expected exit code> <sdlc.sh arguments...>: shows the command and its output, and stops on a surprise.
kit() {
  local expected=$1 actual=0 arg shown=
  shift
  for arg in "$@"; do
    if [[ $arg == *' '* ]]; then shown="$shown \"$arg\""; else shown="$shown $arg"; fi
  done
  printf '%s$ sdlc.sh%s%s\n' "$bold" "$shown" "$reset"
  bash "$KIT/sdlc.sh" "$@" 2>&1 || actual=$?
  [ "$actual" -eq "$expected" ] || { printf 'demo: exit %s, expected %s\n' "$actual" "$expected" >&2; exit 1; }
  [ "$actual" -eq 0 ] || printf '%s(exit %s)%s\n' "$dim" "$actual" "$reset"
}
commit() { git add -A && git commit -qm "$1"; SHA=$(git rev-parse HEAD); }

# ---------- what an agent would write ----------
write_intent() {
  cat > "$F/intent.md" <<'DOC'
# Intent: sales-csv

- Requested by: the sales team
- Source: chat

## At a glance
- **Your call:** none
- **What changes:** the sales team can open the monthly report in a spreadsheet
- **Background:** today the report only prints plain text
- **Why:** they retype the numbers by hand every month

## What was asked
- "Let me get the sales report as CSV."

## What we will do
- Included: a --csv option on report.sh
- Not included: Excel files, nobody asked for them
- Done when:
  - O1: **CSV output** — report.sh --csv prints a header and one line per product

## Risks
- A product name with a comma would break a column

## Shipping
- Ship to: local
- Allowed: no

## Questions for you
- none

## How sure we are
| Area | State | Based on |
|---|---|---|
| Goal | clear | the request |
| Boundaries | clear | the request |
| Today | clear | ran report.sh: plain text only |
| After | clear | header, then one line per product |
| Done when | clear | O1 is visible output |
| Limits | assumed | no written policy on file formats found |
DOC
}
write_plan() {
  cat > "$F/PLAN.md" <<'DOC'
# Plan: sales-csv

## Summary
Add --csv to report.sh. Main risk: commas in names. Proven by running the script.

## AS-IS → TO-BE
| Behavior | Policy | AS-IS (observed) | TO-BE |
|---|---|---|---|
| report.sh | code | plain text | unchanged |
| report.sh --csv | none | prints plain text | header and one quoted line per product |

## Side effects
- Whoever reads the plain text report → output stays the same (S3)
- Risk flags: migration no · data deletion no · public API no · security no · infra no

## Changes
1. report.sh — a --csv branch

## Scenarios
| ID | Persona | Steps | Expected | Must | Covers |
|---|---|---|---|---|---|
| S1 | sales lead | run report.sh --csv | header and two lines | yes | O1 |
| S2 | sales lead | same, with "Tea, green" in the data | the name stays in one column | yes | O1 |
| S3 | current reader | run report.sh | same text as before | yes | |
| S4 | sales lead | open the file in a spreadsheet app | columns line up | no | |
DOC
}
write_report() { # [awk program that prints one CSV line]; without it, the script before the feature
  {
    echo '#!/usr/bin/env bash'
    if [ "$#" -gt 0 ]; then
      printf 'if [ "${1:-}" = --csv ]; then echo product,sold; exec awk -F "\\t" '"'%s'"' sales.tsv; fi\n' "$1"
    fi
    echo "awk -F '\\t' '{print \$1 \": \" \$2}' sales.tsv"
  } > report.sh
}
review_round() { printf '\n## Round\n- %s\n\nVERDICT: %s\n' "$2" "$1" >> "$F/review.md"; }

# QA: runs each scenario for real, saves the output and records what it saw.
result() { if [ "$1" = "$2" ]; then printf 'PASS |'; else printf 'FAIL | code'; fi; }
qa() {
  local lines name plain
  bash report.sh --csv > "$F/logs/S1.txt"
  grep green "$F/logs/S1.txt" > "$F/logs/S2.txt"
  bash report.sh > "$F/logs/S3.txt"
  lines=$(grep -c '' "$F/logs/S1.txt"); name=$(cat "$F/logs/S2.txt"); plain=$(cat "$F/logs/S3.txt")
  cat > "$F/evidence.md" <<DOC
# Evidence: sales-csv

- Commit: $SHA

## Results
| ID | Result | Cause | Observed | Log |
|---|---|---|---|---|
| S1 | $(result "$lines" 3) | $lines lines | logs/S1.txt |
| S2 | $(result "$name" '"Tea, green",12') | $name | logs/S2.txt |
| S3 | $(result "$plain" "$BEFORE") | compared with the text before the change | logs/S3.txt |
| S4 | BLOCKED | | no spreadsheet app on this machine | |
DOC
}

# ---------- the run ----------
cd "$DEMO"
git -c init.defaultBranch=main init -q
git config user.name 'sdlc-kit demo'
git config user.email demo@sdlc-kit.invalid
git config core.autocrlf false
git config commit.gpgsign false
printf 'Coffee\t30\nTea, green\t12\n' > sales.tsv
write_report
BEFORE=$(bash report.sh)
commit 'sales report'

phase 'Set up'
say 'A small project: report.sh prints a sales report as plain text.'
kit 0 init
kit 0 new "$SLUG"

phase '1 Intent'
say 'The agent writes intent.md: what was asked, what it understood, the risks.'
write_intent
kit 10 next "$SLUG"
say 'Exit 10 means a person has to answer. You read the page and agree.'
kit 0 approve intent "$SLUG" --human 'yes, that is what I want'

phase '2 Plan'
say 'Scouts look for side effects, then the agent writes PLAN.md with four scenarios.'
write_plan
kit 0 approve plan "$SLUG" --agent 'every outcome and side effect has a scenario'
say 'What if someone widens the request after you approved it?'
approved=$(cat "$F/intent.md")
printf -- '- Also email it to every customer\n' >> "$F/intent.md"
kit 1 check plan "$SLUG"
say 'Your approval belongs to the text you read. With that text back, the gate opens.'
printf '%s\n' "$approved" > "$F/intent.md"
kit 0 check plan "$SLUG"

phase '3 Build'
say 'The agent commits a first version. A separate reviewer reads the change.'
write_report '{print $2}'
commit 'report: add --csv'
review_round FAIL 'the product name is missing from every line'
kit 0 review "$SLUG" fail 'the product name is missing from every line'
write_report '{print $1 "," $2}'
commit 'report: print the product name'
review_round PASS 'the name is back, the plain text is unchanged'
kit 0 review "$SLUG" pass 'the name is back, the plain text is unchanged'

phase '4 Evidence'
say 'QA runs every scenario for real. "Tea, green" breaks into two columns.'
qa
kit 0 score "$SLUG"
say 'The script, not the agent, sent the work back to Build.'
kit 0 next "$SLUG"
write_report '{gsub(/"/, "\"\"", $1); print "\"" $1 "\"," $2}'
commit 'report: quote product names'
review_round PASS 'names are quoted, quotes inside a name are doubled'
kit 0 review "$SLUG" pass 'names are quoted, quotes inside a name are doubled'
qa
kit 0 score "$SLUG"
say 'S4 could not run here. It is optional, so it ships as "not verified", never as passed.'
kit 0 check ship "$SLUG"
cat >> "$F/evidence.md" <<DOC

## Shipping
- Ship to: local
- Shipped: $SHA
- Checked with: bash report.sh --csv
- Output: $(sed -n 3p "$F/logs/S1.txt")
- Memory: none — demo project
DOC
kit 0 close "$SLUG" shipped 'the sales report prints CSV'
kit 30 next "$SLUG"

phase 'Done'
say 'Read what the feature left behind, then delete the folder when you like:'
printf '%s\n' "$DEMO/.sdlc/archive/$SLUG"
