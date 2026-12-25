#!/usr/bin/env bash
# One small feature through all four phases with the real sdlc.sh, in a throwaway project.
# No AI, network or account: this script writes the files an agent, a reviewer and QA would write.
# docs/guide.md explains every step; tests/site-demo.test.mjs checks that the guide quotes this output.
# With --ko the comments, the documents and the answers are Korean. What sdlc.sh prints is the same.
set -euo pipefail

ko=
if [ "$#" -eq 1 ] && [ "$1" = --ko ]; then ko=1; shift; fi
if [ "$#" -gt 0 ]; then
  cat <<'USAGE'
Usage: first-feature.sh [--ko]
Runs one example feature (CSV output for a sales report) through intent, plan, build and evidence.
It writes only to a new temporary folder and prints the path, so you can read the files it left.
--ko explains the run in Korean (한국어로 설명합니다).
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
# t <English> <Korean>: the words of the chosen language.
t() { if [ -n "$ko" ]; then printf '%s' "$2"; else printf '%s' "$1"; fi; }
phase() { printf '\n%s== %s ==%s\n' "$bold" "$(t "$@")" "$reset"; }
say() { printf '\n%s# %s%s\n' "$dim" "$(t "$@")" "$reset"; }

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
  if [ -n "$ko" ]; then cat > "$F/intent.md" <<'DOC'
# Intent: sales-csv

- Requested by: 영업팀
- Source: 대화

## At a glance
- **Your call:** none
- **What changes:** 영업팀이 월간 보고서를 스프레드시트로 열 수 있습니다
- **Background:** 지금은 보고서가 글자로만 나옵니다
- **Why:** 매달 숫자를 손으로 옮겨 적고 있습니다

## What was asked
- "매출 보고서를 CSV로 받고 싶어요."

## What we will do
- Included: report.sh의 --csv 옵션
- Not included: 엑셀 전용 파일. 요청한 사람이 없습니다
- Done when:
  - O1: **CSV 출력** — report.sh --csv가 제목 줄과 상품별 한 줄을 출력한다

## Risks
- 상품 이름에 쉼표가 있으면 칸이 어긋날 수 있습니다

## Shipping
- Ship to: local
- Allowed: no

## Questions for you
- none

## How sure we are
| Area | State | Based on |
|---|---|---|
| Goal | clear | 요청 내용 |
| Boundaries | clear | 요청 내용 |
| Today | clear | report.sh를 실행해 보니 글자로만 나온다 |
| After | clear | 제목 줄, 그다음 상품별 한 줄 |
| Done when | clear | O1은 출력으로 확인할 수 있다 |
| Limits | assumed | 파일 형식에 대한 규칙을 찾지 못했다 |
DOC
    return
  fi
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
  if [ -n "$ko" ]; then cat > "$F/PLAN.md" <<'DOC'
# Plan: sales-csv

## Summary
report.sh에 --csv를 추가합니다. 가장 큰 위험은 이름에 든 쉼표입니다. 스크립트를 실행해서 증명합니다.

## AS-IS → TO-BE
| Behavior | Policy | AS-IS (observed) | TO-BE |
|---|---|---|---|
| report.sh | code | 글자로 출력 | 그대로 |
| report.sh --csv | none | 글자로 출력 | 제목 줄과, 따옴표로 묶은 상품별 한 줄 |

## Side effects
- 지금 글자 보고서를 읽는 사람 → 출력이 그대로다 (S3)
- Risk flags: migration no · data deletion no · public API no · security no · infra no

## Changes
1. report.sh — --csv 처리 추가

## Scenarios
| ID | Persona | Steps | Expected | Must | Covers |
|---|---|---|---|---|---|
| S1 | 영업팀장 | report.sh --csv를 실행한다 | 제목 줄과 두 줄 | yes | O1 |
| S2 | 영업팀장 | "Tea, green"이 든 데이터로 다시 실행한다 | 이름이 한 칸에 들어간다 | yes | O1 |
| S3 | 지금 보고서를 읽는 사람 | report.sh를 실행한다 | 전과 같은 글자 | yes | |
| S4 | 영업팀장 | 스프레드시트 앱으로 파일을 연다 | 칸이 맞는다 | no | |
DOC
    return
  fi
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
| S1 | $(result "$lines" 3) | $(t "$lines lines" "${lines}줄") | logs/S1.txt |
| S2 | $(result "$name" '"Tea, green",12') | $name | logs/S2.txt |
| S3 | $(result "$plain" "$BEFORE") | $(t 'compared with the text before the change' '바꾸기 전 출력과 비교함') | logs/S3.txt |
| S4 | BLOCKED | | $(t 'no spreadsheet app on this machine' '이 컴퓨터에 스프레드시트 앱이 없음') | |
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

phase 'Set up' '준비'
say 'A small project: report.sh prints a sales report as plain text.' '작은 프로젝트입니다. report.sh가 매출 보고서를 글자로 출력합니다.'
kit 0 init
kit 0 new "$SLUG"

phase '1 Intent' '1 의도 (Intent)'
say 'The agent writes intent.md: what was asked, what it understood, the risks.' '에이전트가 intent.md에 요청받은 내용, 이해한 내용, 위험을 적습니다.'
write_intent
kit 10 next "$SLUG"
say 'Exit 10 means a person has to answer. You read the page and agree.' 'exit 10은 사람이 답할 차례라는 뜻입니다. 사람이 문서를 읽고 맞다고 답합니다.'
kit 0 approve intent "$SLUG" --human "$(t 'yes, that is what I want' '네, 원하던 내용이 맞습니다')"

phase '2 Plan' '2 계획 (Plan)'
say 'Scouts look for side effects, then the agent writes PLAN.md with four scenarios.' '보조 AI가 부작용을 찾고, 에이전트가 시나리오 4개를 담은 PLAN.md를 씁니다. 위험 표시가 없으면 에이전트가 승인할 수 있습니다.'
write_plan
kit 0 approve plan "$SLUG" --agent "$(t 'every outcome and side effect has a scenario' '모든 결과와 부작용에 시나리오가 있음')"
say 'What if someone widens the request after you approved it?' '승인한 뒤에 누군가 요청에 한 줄을 덧붙이면 어떻게 될까요?'
approved=$(cat "$F/intent.md")
printf -- '- %s\n' "$(t 'Also email it to every customer' '모든 고객에게 이메일로도 보내기')" >> "$F/intent.md"
kit 1 check plan "$SLUG"
say 'Your approval belongs to the text you read. With that text back, the gate opens.' '승인은 사람이 읽은 그 글에만 유효합니다. 글을 되돌리면 확인 지점이 다시 열립니다.'
printf '%s\n' "$approved" > "$F/intent.md"
kit 0 check plan "$SLUG"

phase '3 Build' '3 만들기 (Build)'
say 'The agent commits a first version. A separate reviewer reads the change.' '에이전트가 첫 결과를 커밋하고, 별도의 검토자가 변경을 살핍니다.'
write_report '{print $2}'
commit 'report: add --csv'
review_round FAIL "$(t 'the product name is missing from every line' '모든 줄에 상품 이름이 빠졌음')"
kit 0 review "$SLUG" fail "$(t 'the product name is missing from every line' '모든 줄에 상품 이름이 빠졌음')"
write_report '{print $1 "," $2}'
commit 'report: print the product name'
review_round PASS "$(t 'the name is back, the plain text is unchanged' '이름이 들어갔고 글자 보고서는 그대로임')"
kit 0 review "$SLUG" pass "$(t 'the name is back, the plain text is unchanged' '이름이 들어갔고 글자 보고서는 그대로임')"

phase '4 Evidence' '4 검증 (Evidence)'
say 'QA runs every scenario for real. "Tea, green" breaks into two columns.' '시험 담당이 모든 시나리오를 실제로 실행합니다. "Tea, green"이 두 칸으로 갈라집니다.'
qa
kit 0 score "$SLUG"
say 'The script, not the agent, sent the work back to Build.' '작업을 만들기로 돌려보낸 것은 에이전트가 아니라 스크립트입니다.'
kit 0 next "$SLUG"
write_report '{gsub(/"/, "\"\"", $1); print "\"" $1 "\"," $2}'
commit 'report: quote product names'
review_round PASS "$(t 'names are quoted, quotes inside a name are doubled' '이름을 따옴표로 묶었고, 이름 안의 따옴표도 처리함')"
kit 0 review "$SLUG" pass "$(t 'names are quoted, quotes inside a name are doubled' '이름을 따옴표로 묶었고, 이름 안의 따옴표도 처리함')"
qa
kit 0 score "$SLUG"
say 'S4 could not run here. It is optional, so it ships as "not verified", never as passed.' 'S4는 여기서 실행하지 못했습니다. 선택 항목이므로 통과가 아니라 "확인하지 못함"으로 적고 납품합니다.'
kit 0 check ship "$SLUG"
cat >> "$F/evidence.md" <<DOC

## Shipping
- Ship to: local
- Shipped: $SHA
- Checked with: bash report.sh --csv
- Output: $(sed -n 3p "$F/logs/S1.txt")
- Memory: none — $(t 'demo project' '예시 프로젝트')
DOC
kit 0 close "$SLUG" shipped "$(t 'the sales report prints CSV' '매출 보고서가 CSV로 나옴')"
kit 30 next "$SLUG"

phase 'Done' '끝'
say 'Read what the feature left behind, then delete the folder when you like:' '이 기능이 남긴 기록입니다. 읽어 보고, 필요 없으면 폴더를 지우세요.'
printf '%s\n' "$DEMO/.sdlc/archive/$SLUG"
