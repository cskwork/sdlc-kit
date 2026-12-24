#!/usr/bin/env bash
set -eu
KIT=$(cd "$(dirname "$0")/.." && pwd)
SDLC=$KIT/sdlc.sh
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
COUNT=0
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
ok() { COUNT=$((COUNT + 1)); printf 'ok: %s\n' "$*"; }
# CI must run every symlink check; elsewhere an OS without symlinks skips them.
skip() { [ -z "${CI:-}" ] || fail "symlink check skipped on CI: $*"; printf 'skip: %s\n' "$*"; }
contains() { case "$OUTPUT" in *"$1"*) ;; *) fail "missing '$1' in: $OUTPUT" ;; esac; }
expect() {
  expected=$1; shift
  actual=0
  bash "$SDLC" "$@" > "$TMP/stdout" 2> "$TMP/stderr" || actual=$?
  OUTPUT=$(cat "$TMP/stdout" "$TMP/stderr")
  [ "$actual" -eq "$expected" ] || fail "$* exited $actual, expected $expected: $OUTPUT"
}
assert_file() { [ -f "$1" ] || fail "missing file: $1"; }
state() { awk -F ': ' -v key="$1" '$1==key {print substr($0,index($0,": ")+2)}' "$F/.state"; }
repo() {
  local dir
  dir=$TMP/$1
  mkdir -p "$dir"
  cd "$dir"
  git -c init.defaultBranch=main init -q
  git config user.name 'sdlc selftest'
  git config user.email selftest@sdlc.invalid
  git config init.defaultBranch main
  git config core.autocrlf false
  printf 'baseline\n' > README
  git add README
  git commit -qm baseline
  expect 0 init
  [ -z "$(git status --porcelain)" ] || fail 'init changed the working tree'
  SHA=$(git rev-parse HEAD)
}
clarity() {
  cat <<'DOC'
## Clarity
| Area | State | How settled |
|---|---|---|
| Outcome | clear | the operator's request |
| Scope | clear | the operator's request |
| AS-IS | clear | observed with the real CLI |
| TO-BE | clear | the operator's request |
| Success | clear | O1 is CLI output |
| Constraints | clear | none found in config.md |
DOC
}
intent() {
  cat > "$F/intent.md" <<'DOC'
# Intent
## Understood as
- O1: The operator observes the requested behavior.
## Blocking questions
- none
## Delivery
- Target: local
- Authorized: no
DOC
  clarity >> "$F/intent.md"
}
plan() {
  local i must covers
  N=$1
  cat > "$F/PLAN.md" <<'DOC'
# Plan
- Risk flags: migration no · data deletion no · public API no · security no · infra no
## Scenarios
| ID | Persona | Steps | Expected | Must | Covers |
|---|---|---|---|---|---|
DOC
  i=1
  while [ "$i" -le "$N" ]; do
    must=no; covers=
    if [ "$i" -eq 1 ]; then must=yes; covers=O1; fi
    printf '| S%s | operator | run real CLI | observable output | %s | %s |\n' "$i" "$must" "$covers" >> "$F/PLAN.md"
    i=$((i + 1))
  done
}
feature() {
  SLUG=$1
  expect 0 new "$SLUG"
  F=$PWD/.sdlc/work/$SLUG
  intent
}
reviewed() { printf 'VERDICT: %s\n' "$2" >> "$F/review.md"; expect 0 review "$@"; }

ready() {
  feature "$1"
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan "$2"
  expect 0 approve plan "$SLUG" --agent 'scenarios and risks reviewed'
  reviewed "$SLUG" pass ${3+"$3"} 'independent review passed'
}
evidence() {
  local i result cause override id rest
  E=$F/evidence.md
  printf '# Evidence\n- Commit: %s\n## Results\n| ID | Result | Cause | Observed | Log |\n|---|---|---|---|---|\n' "$SHA" > "$E"
  i=1
  while [ "$i" -le "$N" ]; do
    result=PASS; cause=
    for override in "$@"; do
      id=${override%%:*}; rest=${override#*:}
      if [ "$id" = "S$i" ]; then result=${rest%%:*}; cause=${rest#*:}; fi
    done
    printf 'real observed output S%s\n' "$i" > "$F/logs/S$i.txt"
    printf '| S%s | %s | %s | observed S%s | logs/S%s.txt |\n' "$i" "$result" "$cause" "$i" "$i" >> "$E"
    i=$((i + 1))
  done
}
delivery() {
  cat >> "$E" <<DOC
## Delivery
- Target: ${1:-local}
- Delivered: ${2:-$SHA}
- Checked with: git rev-parse HEAD
- Output: $SHA
- Authorized: ${3:-no}
- Memory: none — selftest fixture, nothing reusable
DOC
}
replace() { awk "$1" "$2" > "$TMP/rewrite"; mv "$TMP/rewrite" "$2"; }
route() { expect 0 score "$SLUG"; contains "ROUTE $1"; }

regression_stop() {
  repo regression-stop
  ready review-stop 2
  for i in 1 2 3; do reviewed "$SLUG" fail "finding $i"; done
  printf '\nagent escape\n' >> "$F/PLAN.md"
  expect 1 approve plan "$SLUG" --agent 'edited plan to reset cap'
  contains 'stopped for the human'
  expect 1 check plan "$SLUG"; contains 'resume with approve plan --human'
  cp "$F/intent.md" "$TMP/stop-intent"
  rm "$F/intent.md"
  expect 1 approve plan "$SLUG" --agent 'missing intent stop bypass'; contains 'stopped for the human'
  mv "$TMP/stop-intent" "$F/intent.md"
  expect 10 next "$SLUG"; contains 'NEEDS-HUMAN'; contains '3 review FAILs'
  expect 0 status "$SLUG"; contains 'NEEDS-HUMAN'
  expect 1 review "$SLUG" pass bypass
  expect 1 score "$SLUG"
  expect 1 close "$SLUG" shipped bypass
  before=$(state entry)
  expect 0 approve plan "$SLUG" --human 'resume after review stop'
  [ "$(state entry)" -eq "$((before+1))" ] && [ "$(state fails)" -eq 0 ] && [ -z "$(state review)" ] || fail 'review stop resume state'
  ok 'regression 1: edited PLAN cannot escape three review FAILs; human resumes'
  ready cap-stop 19
  for i in 2 3 4 5; do
    evidence "S$i:FAIL:code"
    if [ "$i" -lt 5 ]; then route build; reviewed "$SLUG" pass fixed; else route human; fi
  done
  printf '\nagent cap escape\n' >> "$F/PLAN.md"
  expect 1 approve plan "$SLUG" --agent 'edited cap plan'
  contains 'stopped for the human'; contains 'cap: 3 returns to build'
  evidence
  expect 10 next "$SLUG"; contains 'cap: 3 returns to build'
  before=$(state entry)
  expect 0 approve plan "$SLUG" --human 'resume after cap'
  [ "$(state returns_build)" -eq 3 ] && [ "$(state entry)" -eq "$((before+1))" ] || fail 'human resume reset return cap'
  ok 'regression 1: cap human route persists across plan and evidence edits'
  ready unchanged-stop 2
  evidence S1:BLOCKED:; route human
  before=$(state entry)
  expect 0 approve plan "$SLUG" --human 'resume unchanged artifacts'
  [ "$(state entry)" -eq "$((before+1))" ] || fail 'unchanged human resume did not open new entry'
  expect 0 check plan "$SLUG"
  ok 'human can resume a stopped feature with unchanged plan and intent'
  ready pending-plan 1
  evidence S1:FAIL:plan; route plan
  expect 1 check plan "$SLUG"; contains 'GATE CLOSED: Evidence routed to plan: update PLAN.md and approve plan'
  expect 1 review "$SLUG" pass bypass; contains 'Evidence routed to plan'
  expect 1 score "$SLUG"; contains 'Evidence routed to plan'
  expect 1 approve plan "$SLUG" --agent unchanged
  expect 0 approve plan "$SLUG" --human 'override unchanged plan route'
  expect 0 check plan "$SLUG"
  ok 'pending plan route closes the common plan gate; human unchanged override opens it'
}
regression_scenarios() {
  repo regression-scenarios
  ready history 3
  replace '/\| S3 \|/ {$0="| S3 | operator | CLI | output | yes | O1 |"} {print}' "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --agent 'add must scenario'
  reviewed "$SLUG" pass reviewed
  evidence; route deliver
  replace '!/\| S2 \|/ {gsub(/yes \| O1/,"no | O1");if($0~/\| S1 \|/)gsub(/no \| O1/,"yes | O1");print}' "$F/PLAN.md"
  expect 1 approve plan "$SLUG" --agent 'remove scenario and drop must'
  contains 'S2 removed'; contains 'S3 no longer must'
  expect 0 approve plan "$SLUG" --human 'approved smaller scope'
  case "$(state plan)" in *'approved smaller scope (removed: S2; must dropped: S3)'*) :;; *) fail 'human override note missing';; esac
  [ "$(state scored)" = 'S1 S3' ] || fail 'removed scenario not deleted from scored history'
  reviewed "$SLUG" pass reviewed
  evidence
  replace '!/\| S2 \|/ {print}' "$E"
  route deliver
  ok 'regression 3: agent cannot remove scenarios or drop must; human note and scored removal recorded'
  ready qa-history 1
  evidence
  printf 'QA output\n' > "$F/logs/S9.txt"
  printf '| S9 | PASS | | extra QA scenario | logs/S9.txt |\n' >> "$E"
  route deliver
  evidence
  expect 1 score "$SLUG"; contains 'evidence.md is missing S9: scenarios are never removed'
  expect 0 next "$SLUG"; contains 'evidence.md is missing S9: scenarios are never removed'
  expect 0 status "$SLUG"; contains 'evidence.md is missing S9: scenarios are never removed'
  printf '| S9 | PASS | | restored QA scenario | logs/S9.txt |\n' >> "$E"
  route deliver
  [ "$(state scored)" = 'S1 S9' ] || fail 'QA-added ID missing from scored union'
  ok 'scored QA-added scenarios cannot disappear from evidence; next and status agree'
}
regression_delivery() {
  repo regression-delivery
  ready target-authority 1
  replace '/Target:/ {$0="- Target: pr"} /Authorized:/ {$0="- Authorized: **YES** — push approved"} {print}' "$F/intent.md"
  expect 0 approve intent "$SLUG" --human 'approved pr'
  expect 0 approve plan "$SLUG" --agent reviewed
  reviewed "$SLUG" pass reviewed
  evidence; delivery deploy; route deliver
  expect 10 next "$SLUG"; contains 'authorize deploy'
  expect 1 close "$SLUG" shipped 'escalate PR to deploy'; contains 'authorize deploy'
  ok 'regression 4: PR intent authority cannot authorize deploy evidence'
  evidence; delivery pr; route deliver
  expect 0 next "$SLUG"; contains 'READY deliver'
  printf '\nchanged after delivery route\n' >> "$F/intent.md"
  expect 1 close "$SLUG" shipped 'ship edited intent'; contains 'intent.md changed after approval'
  ok 'shipped close requires unchanged approved intent and plan'
  ready nope-authority 1
  evidence; delivery pr "$SHA" nope; route deliver
  expect 10 next "$SLUG"; contains 'authorize pr'
  expect 1 check shipping "$SLUG"; contains 'GATE CLOSED: authorize pr'
  expect 1 close "$SLUG" shipped nope; contains 'authorize pr'
  for auth in yesterday yesman 'not yes' ''; do
    evidence; delivery pr "$SHA" "$auth"; expect 10 next "$SLUG"; contains 'authorize pr'
  done
  evidence; delivery deploy "$SHA" 'Yes — deploy approved'
  expect 0 next "$SLUG"; contains 'READY deliver'
  ok 'only Authorized starting with word yes grants authority; evidence can approve a changed target'
}
regression_review() {
  repo regression-review
  ready binding 1
  rm "$F/review.md"
  expect 1 review "$SLUG" pass missing; contains 'review.md has no VERDICT line'
  printf 'No verdict yet\n' > "$F/review.md"
  expect 1 review "$SLUG" pass missing; contains 'review.md has no VERDICT line'
  printf 'VERDICT: PASS\n**VERDICT:** `fail`\r\n' > "$F/review.md"
  expect 1 review "$SLUG" pass mismatch; contains "review.md's last VERDICT is FAIL"
  expect 0 review "$SLUG" fail matched
  printf 'VERDICT: FAIL\n**VeRdIcT:** `PaSs` — no blocking findings\n<!-- VERDICT: FAIL -->\n' >> "$F/review.md"
  expect 1 review "$SLUG" fail mismatch; contains "review.md's last VERDICT is PASS"
  expect 0 review "$SLUG" pass matched
  [ "$(state rounds)" -eq 4 ] || fail 'review rounds count includes HTML comments or loses prior rounds'
  case "$(state review)" in *" $SHA "*) :;; *) fail 'review did not record HEAD';; esac
  printf 'committed after review\n' >> README
  git add README
  git commit -qm 'change after review'
  SHA=$(git rev-parse HEAD)
  evidence
  expect 1 score "$SLUG"; contains "Commit $SHA is not the reviewed commit"; contains 'commit, then review again'
  reviewed "$SLUG" pass 'review committed change'
  evidence; route deliver
  for alias in . ./ nested/..; do
    mkdir -p nested
    evidence
    replace '/Commit:/ {$0=$0" '"$alias"'"} {print}' "$E"
    route deliver
  done
  ok 'regression 5: review artifact last verdict and project Commit bind to reviewed HEAD'
  cd "$TMP"
  mkdir nonrepo
  cd nonrepo
  expect 0 init
  ready no-git 1
  case "$(state review)" in *' - '*) :;; *) fail 'non-repo review needs dash SHA';; esac
  git -c init.defaultBranch=main init -q
  git config user.name 'sdlc selftest'
  git config user.email selftest@sdlc.invalid
  ready unborn 1
  case "$(state review)" in *' - '*) :;; *) fail 'unborn repo review needs dash SHA';; esac
  ok 'review outside a repo or before its first commit records dash'
}
regression_other() {
  repo regression-other
  contains 'Initialized'
  ready pipes 1
  replace '/\| S1 \|/ {$0="| S1 | operator | run CLI \\| inspect output | expected \\| output | yes | O1 |"} {print}' "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --agent 'escaped pipes preserve must and covers'
  reviewed "$SLUG" pass reviewed
  evidence
  printf 'literal pipe log\n' > "$F/logs/pipe|output.txt"
  replace '/\| S1 \|/ {$0="| S1 | PASS | | left \\| right | logs/pipe\\|output.txt |"} {print}' "$E"
  route deliver
  ok 'escaped table pipes in Steps, Expected, Observed and Log preserve columns and literal filename'
  printf 'untracked\n' > surprise
  expect 1 score "$SLUG"; contains 'dirty tree'; contains 'surprise'
  rm surprise
  printf 'ignored\n' > ignored
  printf 'ignored\n' >> .git/info/exclude
  route deliver
  ok 'untracked source counts as dirty; ignored files and store do not'
  ready build-names 19
  evidence S2:FAIL:code S5:FAIL:code
  route build; contains 'return 1/3: S2 S5'
  expect 0 next "$SLUG"; contains 'READY build: fix S2 S5 (return 1/3), commit, review'
  ok 'build route and next name every code-FAIL scenario'
  mkdir -p .sdlc/archive/archived-v0
  expect 30 next archived-v0; contains 'DONE'
  expect 0 status archived-v0; contains 'DONE'
  expect 1 close archived-v0 dropped archived; contains 'archived'
  ok 'archived feature without state is DONE and cannot close again'
  feature plan-validity
  expect 0 approve intent "$SLUG" --human approved
  plan 1
  while [ "$(wc -l < "$F/PLAN.md")" -lt 151 ]; do printf '\n' >> "$F/PLAN.md"; done
  expect 1 approve plan "$SLUG" --agent invalid; contains 'PLAN.md has 151 lines; keep it to 150 and move detail into refs/'
  for placeholder in '<three lines for the human: summary>' '<file or symbol>' '<another reader or writer>' '<…>' '## Understanding <…>'; do
    plan 1
    printf '%s\n' "$placeholder" >> "$F/PLAN.md"
    expect 1 approve plan "$SLUG" --human invalid; contains 'template placeholder'
  done
  plan 1
  replace '/Risk flags:/ {$0="- Risk flags: migration no · security yes, auth changes; secrets reviewed · infra no"} {print}' "$F/PLAN.md"
  replace '/Risk flags:/ {print; print "- Undo: revert the auth change"; next} {print}' "$F/PLAN.md"
  expect 1 approve plan "$SLUG" --agent flags; contains 'security yes, auth changes; secrets reviewed'
  expect 10 next "$SLUG"; contains 'security yes, auth changes; secrets reviewed'
  ok 'PLAN length/placeholders rejected and raised risk segment shown in full'
  rm "$F/intent.md"
  expect 0 next "$SLUG"; contains 'intent.md missing'
  intent
  expect 0 approve intent "$SLUG" --human approved
  rm "$F/PLAN.md"
  expect 0 next "$SLUG"; contains 'PLAN.md missing'
  ok 'missing artifacts are explicit parser problems'
  mkdir -p subfolder
  cd subfolder
  exclude=$(git rev-parse --git-path info/exclude)
  expect 0 init; contains "Ignored .sdlc/ in $exclude (this clone only; no tracked file changed)."
  [ "$(awk '$0=="/subfolder/.sdlc" {n++} END {print n+0}' "$exclude")" -eq 1 ] || fail 'nested exclude entry'
  [ ! -e .gitignore ] && [ -z "$(git status --porcelain)" ] || fail 'nested init changed the working tree'
  replace '$0!="/subfolder/.sdlc" {print}' "$exclude"
  SHA=$(git rev-parse HEAD)
  ready subfolder-root 1
  evidence
  replace '/Commit:/ {$0=$0" .."} {print}' "$E"
  route deliver
  printf 'parent untracked\n' > ../parent-surprise
  expect 1 score "$SLUG"; contains 'parent-surprise'
  rm ../parent-surprise
  route deliver
  ok 'unignored subfolder ROOT store excluded for parent repo; other untracked files count'
  mv .sdlc "$TMP/external-nested-store"
  if ln -s "$TMP/external-nested-store" .sdlc 2>/dev/null && [ -L .sdlc ]; then
    route deliver
    ok 'unignored external symlink store excluded from parent repo with canonical paths'
  else
    mv "$TMP/external-nested-store" .sdlc
    skip 'external nested symlink unavailable on this OS'
  fi
}
regression_init() {
  mkdir -p "$TMP/preignored"
  cd "$TMP/preignored"
  git -c init.defaultBranch=main init -q
  git config user.name 'sdlc selftest'
  git config user.email selftest@sdlc.invalid
  printf '.sdlc/\n' > .gitignore
  git add .gitignore
  git commit -qm 'existing project ignore'
  exclude=$(git rev-parse --git-path info/exclude)
  cp "$exclude" "$TMP/exclude.before"
  cp .gitignore "$TMP/gitignore.before"
  expect 0 init
  expect 0 init
  cmp "$exclude" "$TMP/exclude.before" || fail 'preignored init appended an exclude entry'
  cmp .gitignore "$TMP/gitignore.before" || fail 'preignored init changed .gitignore'
  [ -z "$(git status --porcelain)" ] || fail 'preignored init changed the working tree'
  ok 'init preserves existing .gitignore and appends nothing when .sdlc is already ignored'
  mkdir -p "$TMP/globby/a[1] b"
  cd "$TMP/globby"
  git -c init.defaultBranch=main init -q
  cd 'a[1] b'
  expect 0 init; contains 'Ignored .sdlc/ in'
  [ -z "$(git status --porcelain)" ] || fail 'store in a glob-named subfolder is not ignored'
  ok 'init escapes glob characters in the subfolder path'
}
regression_round3() {
  mkdir -p "$TMP/plain-root/a" "$TMP/plain-root/b"
  cd "$TMP/plain-root"
  for name in a b; do
    git -C "$name" -c init.defaultBranch=main init -q
    git -C "$name" config user.name 'sdlc selftest'
    git -C "$name" config user.email selftest@sdlc.invalid
    printf '%s\n' "$name" > "$name/file"
    git -C "$name" add file
    git -C "$name" commit -qm base
  done
  expect 0 init
  SHA=$(git -C a rev-parse HEAD); SHA_B=$(git -C b rev-parse HEAD)
  ready plain 1
  evidence
  replace '/Commit:/ {print "- Commit: '"$SHA"' a"; print "- Commit: '"$SHA_B"' b"; next} {print}' "$E"
  route deliver
  ok 'project root outside git: multi-repo evidence scores (no silent exit)'
  repo regression-round3
  ready withdrawn 3
  evidence; route deliver
  replace '!/\| S2 \|/ {print}' "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --human 'drop S2'
  [ "$(state withdrawn)" = S2 ] || fail 'human removal not recorded as withdrawn'
  reviewed "$SLUG" pass reviewed
  evidence
  expect 1 score "$SLUG"; contains 'S2 was removed by the human: delete its row'
  printf '| S2 | operator | run real CLI | observable output | no | |\n' >> "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --agent 're-plan S2'
  [ -z "$(state withdrawn)" ] || fail 're-planned scenario still withdrawn'
  reviewed "$SLUG" pass reviewed
  evidence; route deliver
  ok 'a human-removed scenario cannot return through evidence; re-planning it clears the guard'
  printf 'VERDICT: PASS | FAIL\n' >> "$F/review.md"
  expect 1 review "$SLUG" pass 'template line'; contains "review.md's last VERDICT is UNDECIDED"
  ok 'a copied PASS | FAIL template line is not a verdict'
}
regression_round2() {
  repo "regression-round2-$1"
  case "$1" in
    a)
      ready repeated-review 1
      cp "$F/.state" "$TMP/rounds.before"
      expect 1 review "$SLUG" pass 'reuse recorded review'; contains 'no new round'
      cmp "$F/.state" "$TMP/rounds.before" || fail 'refused repeated review changed state'
      [ "$(state rounds)" -eq 1 ] || fail 'first review round not recorded'
      reviewed "$SLUG" pass 'new appended round'
      [ "$(state rounds)" -eq 2 ] || fail 'appended review round not recorded'
      ok 'round 2 (a): a recorded review cannot be reused; an appended round succeeds'
      ;;
    b)
      feature plan-review
      expect 0 approve intent "$SLUG" --human 'approved scope'
      plan 1
      printf 'VERDICT: PASS\n' > "$F/review.md"
      expect 0 approve plan "$SLUG" --agent 'plan gap check passed'
      expect 1 review "$SLUG" pass 'reuse plan gap check'; contains 'no new round'
      [ "$(state rounds)" -eq 1 ] || fail 'plan approval did not consume existing review rounds'
      expect 0 next "$SLUG"; contains 'implement PLAN.md, commit any change, review'
      reviewed "$SLUG" pass 'new build review'
      [ "$(state rounds)" -eq 2 ] || fail 'build review did not record the appended round'
      ok 'round 2 (b): plan approval consumes its gap-check PASS; build requires a new round'
      ;;
    c)
      ready subfolder-commit 1
      reviewed_sha=$SHA
      mkdir src
      printf 'new committed source\n' > src/change
      git add src/change
      git commit -qm 'change after review'
      SHA=$(git rev-parse HEAD)
      evidence
      replace '/Commit:/ {$0=$0" src"} {print}' "$E"
      expect 1 score "$SLUG"; contains "Commit $SHA is not the reviewed commit $reviewed_sha"
      reviewed "$SLUG" pass 'review new source commit'
      route deliver
      ok 'round 2 (c): a project subfolder Commit binds to the reviewed SHA'
      ;;
    d)
      ready stale-deliver 1
      evidence
      printf 'additional QA check passed\n' > "$F/logs/S2.txt"
      printf '| S2 | PASS | | additional QA check | logs/S2.txt |\n' >> "$E"
      delivery; route deliver
      printf '| S2 | operator | additional CLI check | observable output | no | |\n' >> "$F/PLAN.md"
      expect 0 approve plan "$SLUG" --agent 'additional non-must scenario'
      expect 1 close "$SLUG" shipped 'reuse previous build route'; contains 'current evidence and build need a deliver route'
      reviewed "$SLUG" pass 'review updated plan build'
      N=2; evidence; delivery; route deliver
      # check shipping runs the close's evidence checks and changes nothing: the close after it still runs.
      expect 0 check shipping "$SLUG"; contains 'GATE OPEN'
      expect 0 close "$SLUG" shipped 'current build routed to deliver'
      ok 'round 2 (d): shipped close requires a deliver route for the current build'
      ;;
    e)
      ready qa-action 1
      expect 0 next "$SLUG"; contains 'run QA on S1, fill evidence.md, sdlc.sh score'
      evidence
      printf 'QA-added failure\n' > "$F/logs/S9.txt"
      printf '| S9 | FAIL | code | QA-added failure | logs/S9.txt |\n' >> "$E"
      route build
      reviewed "$SLUG" pass 'QA-added failure fixed'
      evidence
      printf '| S9 | PASS | | QA-added check now passes | logs/S9.txt |\n' >> "$E"
      expect 0 next "$SLUG"; contains 'run QA on S1 S9, fill evidence.md, sdlc.sh score'
      plan 2
      expect 0 approve plan "$SLUG" --agent 'add planned scenario'
      reviewed "$SLUG" pass 'review expanded build'
      evidence
      printf '| S9 | PASS | | QA-added check still passes | logs/S9.txt |\n' >> "$E"
      expect 0 next "$SLUG"; contains 'run QA on S1 S2 S9, fill evidence.md, sdlc.sh score'
      route deliver
      ok 'round 2 (e): QA action lists planned then scored IDs once, including S9 after a build return'
      ;;
    *) fail "unknown round 2 regression: $1";;
  esac
}
sha_of() { if command -v sha256sum >/dev/null 2>&1; then sha256sum < "$1"; else shasum -a 256 < "$1"; fi | awk '{print $1}'; }
regression_clarity() {
  repo regression-clarity
  expect 0 new clarity-template; contains 'until How sure we are reaches 90%'
  SLUG=clarity-template; F=$PWD/.sdlc/work/$SLUG
  replace '/^ *- O1:/ {$0="  - O1: The operator observes it."} /^- Ship to:/ {$0="- Ship to: local"} {print}' "$F/intent.md"
  expect 0 next "$SLUG"; contains 'READY intent'; contains 'Goal (How sure we are): State must be clear, assumed or open'
  expect 1 approve intent "$SLUG" --human 'template'; contains 'Limits (How sure we are): State must be clear, assumed or open'
  ok 'clarity 1: an unfilled How sure we are table from the template blocks intent approval'
  feature clarity-one-assumed
  replace '/^\| TO-BE \|/ {$0="| TO-BE | assumed | wording of the error message not given"} /^\| Constraints \|/ {$0="| Constraints | clear | <200 ms p95, per the SLA page |"} {print}' "$F/intent.md"
  expect 0 approve intent "$SLUG" --human 'one assumption'
  expect 0 next "$SLUG"; contains 'READY plan'
  ok 'clarity 2: one assumed area is 91%: approval passes; evidence that starts with < is not a placeholder'
  feature clarity-two-assumed
  replace '/^\| (TO-BE|Constraints) \|/ {sub(/\| clear \|/,"| assumed |")} {print}' "$F/intent.md"
  expect 0 next "$SLUG"; contains 'READY intent: intent not approved; clarity 83% < 90%: settle TO-BE assumed, Constraints assumed by exploring, reproducing, researching or asking the requester'
  expect 1 approve intent "$SLUG" --human 'two assumptions'; contains 'clarity 83% < 90%'
  printf 'human_gates:\n' > .sdlc/config.md
  expect 1 approve intent "$SLUG" --agent 'agent gate'; contains 'clarity 83% < 90%'
  printf 'human_gates: intent\n' > .sdlc/config.md
  replace '/^\| AS-IS \|/ {$0="| AS-IS | open | not reproduced yet |"} /^\| (TO-BE|Constraints) \|/ {sub(/\| assumed \|/,"| clear |")} {print}' "$F/intent.md"
  expect 1 approve intent "$SLUG" --human 'one open'; contains 'clarity 83% < 90%: settle AS-IS open'
  replace '/^- none$/ {print "- Which account sees the error? — asked: ABC-1 comment, 2026-10-19"; next} {print}' "$F/intent.md"
  expect 10 next "$SLUG"; contains 'asked: ABC-1 comment'
  ok 'clarity 3: two assumed or one open area is 83%: refused for human and agent gates, naming the areas; an asked question waits for the requester'
  feature clarity-shape
  replace '/^\| Success \|/ {next} /^\| Scope \|/ {$0="| Scope | clear |  |"} /^\| Outcome \|/ {print; print "| Outcome | clear | again |"; print "| Budget | clear | invented |"; next} /^\| AS-IS \|/ {$0="| AS-IS | clear | <…> |"} /^\| TO-BE \|/ {$0="| TO-BE | clear | — |"} /^\| Constraints \|/ {$0="| Constraints | clear | <policy \\| owner> |"} {print}' "$F/intent.md"
  expect 1 approve intent "$SLUG" --human 'bad shape'
  for problem in 'How sure we are needs a row for Done when (was Success)' 'Scope (How sure we are): Based on needs its evidence or reason' 'How sure we are: duplicate area Outcome' 'How sure we are: unknown area Budget' 'AS-IS (How sure we are): Based on needs its evidence or reason' 'TO-BE (How sure we are): Based on needs its evidence or reason' 'Constraints (How sure we are): Based on needs its evidence or reason'; do contains "$problem"; done
  case "$OUTPUT" in *'clarity '*'% < 90%'*) fail "score shown beside table problems: $OUTPUT";; esac
  ok 'clarity 4: a missing, duplicate, unknown or unsettled area is named, and no score is shown beside it'
  expect 0 new clarity-legacy
  SLUG=clarity-legacy; F=$PWD/.sdlc/work/$SLUG
  printf '# Intent\n## Understood as\n- O1: The operator observes it.\n## Blocking questions\n- none\n## Delivery\n- Target: local\n- Authorized: no\n' > "$F/intent.md"
  expect 1 approve intent "$SLUG" --human 'no table'; contains 'How sure we are table missing under a "## How sure we are" heading'
  printf 'intent: %s human 1 2026-10-01T00:00:00Z approved by v2.5.1\n' "$(sha_of "$F/intent.md")" >> "$F/.state"
  expect 0 check intent "$SLUG"; contains 'GATE OPEN'
  expect 0 next "$SLUG"; contains 'READY plan'
  expect 0 approve intent "$SLUG" --human 'again'; contains 'intent already approved'
  printf '\nedited after approval\n' >> "$F/intent.md"
  expect 0 next "$SLUG"; contains 'intent.md changed after approval; How sure we are table missing'
  ok 'clarity 5: an intent approved before Clarity existed stays approved; editing it brings the bar back'
}
regression_ultra() {
  repo regression-ultra
  feature inline-question
  replace '/^- none$/ {print "- Can we drop the legacy column? <!-- waiting on the DBA -->"; next} {print}' "$F/intent.md"
  expect 1 approve intent "$SLUG" --human 'question open'; contains 'drop the legacy column'
  expect 10 next "$SLUG"; contains 'drop the legacy column'
  printf 'human_gates: intent plan <!-- every plan needs me -->\n' > .sdlc/config.md
  expect 0 status; contains 'human_gates: intent plan ·'
  printf '<!-- gates\n-->lazymode: 0\n' > .sdlc/config.md
  expect 0 status; contains 'human_gates: intent plan ·'
  ok 'ultra 1: text beside an inline or closing HTML comment still counts'
  for gates in all '[intent, plan]' 'intent;plan' spec; do
    printf 'human_gates: %s\n' "$gates" > .sdlc/config.md
    expect 0 status; contains 'human_gates: intent plan ·'; contains 'unknown human_gates value'
  done
  printf 'human_gates: Plan, intent, plan\n' > .sdlc/config.md
  expect 0 status; contains 'human_gates: plan intent ·'
  printf 'human_gates: intent\n' > .sdlc/config.md
  ok 'ultra 2: an unknown human_gates word fails closed to intent and plan'
  ready fail-cap 2
  reviewed "$SLUG" fail 'finding 1'; reviewed "$SLUG" fail 'finding 2'
  printf '\nagent edit before the third FAIL\n' >> "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --agent 'reapproved mid-build'
  [ "$(state fails)" -eq 2 ] || fail 'agent plan approval reset the review FAIL cap'
  reviewed "$SLUG" fail 'finding 3'
  expect 10 next "$SLUG"; contains '3 review FAILs'
  expect 0 approve plan "$SLUG" --human 'human resumes'
  [ "$(state fails)" -eq 0 ] || fail 'human plan approval kept the review FAIL cap'
  ok 'ultra 3: an agent plan re-approval keeps the review FAIL count; the human resets it'
  printf 'services/\n' >> .git/info/exclude
  mkdir -p services/other
  git -C services/other -c init.defaultBranch=main init -q
  git -C services/other config user.name 'sdlc selftest'; git -C services/other config user.email selftest@sdlc.invalid
  printf 'v1\n' > services/other/source; git -C services/other add source; git -C services/other commit -qm v1
  ready nested-bound 1
  printf 'v2 unreviewed\n' > services/other/source; git -C services/other commit -qam v2
  evidence
  replace '/## Results/ {print "- Commit: '"$(git -C services/other rev-parse HEAD)"' services/other"} {print}' "$E"
  expect 1 score "$SLUG"; contains 'is not the reviewed commit'
  reviewed "$SLUG" pass 'review covers the nested commit'
  route deliver
  ok 'ultra 4: a review PASS binds the HEAD of every repository under the project root'
  ready log-escape 1
  evidence
  printf 'outside\n' > "$F/../outside.txt"
  replace '{sub(/logs\/S1\.txt/, "../outside.txt")} {print}' "$E"
  expect 1 score "$SLUG"; contains 'inside the feature folder'
  replace '{sub(/\.\.\/outside\.txt/, "logs/../../outside.txt")} {print}' "$E"
  expect 1 score "$SLUG"; contains 'inside the feature folder'
  replace '{sub(/logs\/\.\.\/\.\.\/outside\.txt/, "logs/S1.txt")} {print}' "$E"
  route deliver
  ok 'ultra 6: a Results log cannot point outside the feature folder'
  ready qa-added 1
  evidence
  printf 'qa only\n' > "$F/logs/S9.txt"
  printf '| S9 | PASS | | QA-added check | logs/S9.txt |\n' >> "$E"
  route deliver
  replace '!/^\| S9 /' "$E"
  expect 1 score "$SLUG"; contains 'missing S9'
  expect 1 approve plan "$SLUG" --agent 'agent cannot drop QA scenario'; contains 'S9 removed'
  expect 0 approve plan "$SLUG" --human 'S9 was a false lead'
  case " $(state scored) " in *" S9 "*) fail 'human approval kept S9 scored';; esac
  case " $(state withdrawn) " in *" S9 "*) :;; *) fail 'human approval did not withdraw S9';; esac
  reviewed "$SLUG" pass 'review after the withdrawal'
  route deliver
  ok 'ultra 7: the human withdraws a scenario only QA added by deleting its evidence row'
  mkdir -p "$TMP/no-store/deep"; cd "$TMP/no-store/deep"
  expect 2 status; contains 'no .sdlc/config.md found'
  ok 'ultra 8: the store walk-up stops at the filesystem root'
  if git -c init.defaultBranch=main init -q --object-format=sha256 "$TMP/sha256" 2>/dev/null; then
    cd "$TMP/sha256"
    git config user.name 'sdlc selftest'; git config user.email selftest@sdlc.invalid
    printf 'baseline\n' > README; git add README; git commit -qm baseline
    expect 0 init; SHA=$(git rev-parse HEAD)
    [ "${#SHA}" -eq 64 ] || fail "sha256 repository gave a ${#SHA}-character HEAD"
    ready sha256 1
    evidence; route deliver
    delivery
    expect 0 close "$SLUG" shipped 'full SHA-256 Commit and Delivered'
    ok 'ultra 9: 64-character SHA-256 Commit and Delivered hashes'
  else
    printf 'skip: git without SHA-256 repositories\n'
  fi
}
nested_repo() {
  mkdir -p "$1"
  git -C "$1" -c init.defaultBranch=main init -q
  git -C "$1" config user.name 'sdlc selftest'; git -C "$1" config user.email selftest@sdlc.invalid
  printf '%s\n' "$1" > "$1/source"; git -C "$1" add source; git -C "$1" commit -qm base
}
regression_repos() {
  repo regression-repos
  printf 'services/\n' >> .git/info/exclude
  for name in a b c; do nested_repo "services/$name"; done
  printf 'human_gates: intent\nrepos: . services/a # repositories a review binds\n' > .sdlc/config.md
  ready bound 1
  case "$(state heads)" in *'/services/a'*) :;; *) fail 'repos: did not bind services/a';; esac
  case "$(state heads)" in *'/services/b'*|*'/services/c'*) fail 'repos: bound an unlisted repository';; esac
  [ "${#OUTPUT}" -lt 200 ] || fail "review printed ${#OUTPUT} bytes"
  evidence
  replace '/## Results/ {print "- Commit: '"$(git -C services/a rev-parse HEAD)"' services/a"} {print}' "$E"
  route deliver
  replace '/## Results/ {print "- Commit: '"$(git -C services/b rev-parse HEAD)"' services/b"} {print}' "$E"
  expect 1 score "$SLUG"; contains 'services/b was not under review'; contains 'config repos: (now: . services/a) or review --repos names'
  printf 'human_gates: intent\nrepos: ., services/a\n' > .sdlc/config.md
  reviewed "$SLUG" pass 'comma-separated repos'
  case "$(state heads)" in *'/services/b'*|*'/services/c'*) fail 'comma-separated repos: bound an unlisted repository';; esac
  [ "$(state heads | awk -F'\t' '{print NF}')" -eq 4 ] || fail "comma-separated repos: did not bind . and services/a: $(state heads)"
  ok 'config repos: takes commas between entries, as human_gates does'
  printf 'human_gates: intent\nrepos: ,\n' > .sdlc/config.md
  printf 'VERDICT: PASS\n' >> "$F/review.md"
  expect 1 review "$SLUG" pass 'only a comma'; contains "repos: ',' lists no repository"
  printf 'human_gates: intent\nrepos: services/a services/none\n' > .sdlc/config.md
  printf 'VERDICT: PASS\n' >> "$F/review.md"
  expect 1 review "$SLUG" pass 'listed path is missing'; contains "repos: 'services/none' is not a directory under the project root"
  printf 'human_gates: intent\nrepos: %s\n' "$PWD/services/a" > .sdlc/config.md
  expect 1 review "$SLUG" pass 'listed path is absolute'; contains "repos: '$PWD/services/a' must be a path relative to the project root"
  printf 'human_gates: intent\nrepos: services\n' > .sdlc/config.md
  expect 1 review "$SLUG" pass 'listed path is a plain folder'; contains "repos: 'services' is not the top folder of a git repository"
  nested_repo "$TMP/outside-repos"
  printf 'human_gates: intent\nrepos: . ../outside-repos\n' > .sdlc/config.md
  expect 1 review "$SLUG" pass 'listed path leaves the root'; contains "repos: '../outside-repos' is not a directory under the project root"
  if ln -s "$TMP/outside-repos" services/out 2>/dev/null && [ -L services/out ]; then
    printf 'human_gates: intent\nrepos: services/out\n' > .sdlc/config.md
    expect 1 review "$SLUG" pass 'listed symlink leaves the root'; contains "repos: 'services/out' is not a directory under the project root"
  else
    skip 'symlink to a repository outside the root unavailable on this OS'
  fi
  ok 'config repos: limits the repositories a review binds, takes only repository top folders under the root, and names itself when a Commit is outside it'
}
regression_cells() {
  repo regression-cells
  ready cells 1
  evidence
  replace '/\| S1 \|/ {$0="| S1 | PASS | | observed | extra cell | logs/S1.txt |"} {print}' "$E"
  expect 1 score "$SLUG"; contains 'S1: row has 6 cells, header has 5'
  case "$OUTPUT" in *'needs a non-empty log'*) fail 'cell mismatch reported as a log problem';; esac
  replace '/\| S1 \|/ {$0="| S1 | PASS | | left \\| right | logs/S1.txt"} {print}' "$E"
  route deliver
  printf '| S2 | operator | run CLI | output | no | O1 | extra |\n' >> "$F/PLAN.md"
  expect 1 approve plan "$SLUG" --agent 'long scenario row'; contains 'S2: row has 7 cells, header has 6'
  feature short-rows
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 1; printf '| S2 | operator | run CLI | output | no |\n' >> "$F/PLAN.md"; N=2
  expect 0 approve plan "$SLUG" --agent 'short scenario row as v2.1.0 read it'
  reviewed "$SLUG" pass 'short rows'
  evidence; replace '/\| S2 \|/ {$0="| S2 | BLOCKED | | no env |"} {print}' "$E"
  route deliver; contains 'not verified: S2'
  case "$OUTPUT" in *'row has'*) fail 'a short row was refused';; esac
  feature trailing-cells
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 1; replace '/\| S1 \|/ {$0=$0" |"} {print}' "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --agent 'scenario row with a trailing empty cell'
  reviewed "$SLUG" pass 'trailing empty cells'
  evidence; replace '/\| S1 \|/ {$0=$0" |  |"} {print}' "$E"
  route deliver
  case "$OUTPUT" in *'row has'*) fail 'a trailing empty cell was refused';; esac
  ok 'a Results or Scenarios row with more cells than its header is named, a shorter row reads as before; escaped pipes still count as text; trailing empty cells are allowed'
}
regression_paths() {
  repo regression-paths
  ready paths 1
  evidence
  replace '/Commit:/ {$0=$0" (reviewed)"} {print}' "$E"
  expect 1 score "$SLUG"; contains "Commit path '(reviewed)' is not a directory under the project root: write '- Commit: <sha> <relative-path>'"
  evidence; route deliver; delivery local "$SHA nowhere"
  expect 1 close "$SLUG" shipped 'delivered path is not a folder'; contains "Shipped missing for repo: .: add '- Shipped: <sha> .'"; contains "the line for 'nowhere' was skipped: it is not a folder under the project root"
  ok 'a Commit path that is not a folder says so with the line format; a Delivered line for no folder is skipped and named when nothing matches'
  evidence; route deliver; delivery local "$SHA deploy-repo"; printf -- '- Delivered: %s\n' "$SHA" >> "$E"
  expect 0 close "$SLUG" shipped 'extra Delivered line for a repository not checked out here'; contains 'Archived'
  ok 'a Delivered line for a repository not present locally is skipped when another Delivered line matches'
}
regression_uncommitted() {
  repo regression-uncommitted
  feature precommit
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 1; expect 0 approve plan "$SLUG" --agent reviewed
  printf 'reviewed change\n' >> README; printf 'new file\n' > added.txt
  reviewed "$SLUG" pass --uncommitted 'reviewed before the human commits'; review_output=$OUTPUT
  [ ! -e "$(git rev-parse --git-path pre-commit-gate-receipt)" ] || fail 'a review PASS wrote a pre-commit-gate receipt: only that skill, after verify and review, may'
  git add README added.txt; git commit -qm 'commit the reviewed change'; SHA=$(git rev-parse HEAD)
  evidence; route deliver; delivery
  expect 0 close "$SLUG" shipped 'reviewed before commit, committed unchanged'
  OUTPUT=$review_output; contains 'Uncommitted changes are bound'
  ok 'a review PASS on uncommitted changes accepts the commit of exactly that change'
  feature precommit-changed
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 1; expect 0 approve plan "$SLUG" --agent reviewed
  printf 'reviewed two\n' >> README
  reviewed "$SLUG" pass --uncommitted 'reviewed before commit'
  reviewed_sha=$SHA
  printf 'unreviewed extra\n' >> README; git commit -qam 'commit more than was reviewed'; SHA=$(git rev-parse HEAD)
  evidence
  expect 1 score "$SLUG"; contains "is not the reviewed uncommitted change"; contains "on top of the reviewed commit $reviewed_sha"
  git reset -q --hard "$reviewed_sha"; printf 'reviewed two\n' >> README
  git stash -q; git commit -q --amend --allow-empty -m 'rewritten base'; git stash pop -q
  git commit -qam 'reviewed change on another base'; SHA=$(git rev-parse HEAD)
  evidence
  expect 1 score "$SLUG"; contains 'is not the reviewed uncommitted change'
  reviewed "$SLUG" pass 'review the committed change'
  route deliver
  ok 'a commit that differs from the reviewed uncommitted change, or sits on another base, needs a new review'
  feature precommit-dropped
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 1; expect 0 approve plan "$SLUG" --agent reviewed
  printf 'reviewed three\n' >> README
  reviewed "$SLUG" pass --uncommitted 'reviewed before commit'
  git checkout -q README; SHA=$(git rev-parse HEAD)
  evidence
  expect 1 score "$SLUG"; contains 'is not the reviewed uncommitted change'
  printf 'reviewed three\n' >> README; git stash -q
  expect 1 score "$SLUG"; contains 'is not the reviewed uncommitted change'
  git stash pop -q; git commit -qam 'commit the reviewed change at last'; SHA=$(git rev-parse HEAD)
  evidence; route deliver
  ok 'the reviewed HEAD alone does not satisfy a review of uncommitted changes that were reverted or stashed'
  feature precommit-gone
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 1; expect 0 approve plan "$SLUG" --agent reviewed
  printf 'reviewed four\n' >> README
  reviewed "$SLUG" pass --uncommitted 'reviewed before commit'
  tree=$(state heads | awk -F'\t' '{print $1}'); tree=${tree#*+}
  git checkout -q README; rm -f ".git/objects/${tree:0:2}/${tree:2}"
  ! git cat-file -e "$tree" 2>/dev/null || fail 'the reviewed tree is still in the object store'
  SHA=$(git rev-parse HEAD); evidence
  expect 1 score "$SLUG"; contains "the reviewed tree $tree of . is gone (git gc?): review again"
  ok 'a reviewed tree pruned from the object store asks for a new review'
}
# Without --uncommitted a review binds HEAD alone, as in v2.1.0: a stray file present at review and gone by score
# does not matter, and nothing is written to the object store. A FAIL binds nothing.
regression_optin() {
  repo regression-optin
  feature committed-first
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 1; expect 0 approve plan "$SLUG" --agent reviewed
  printf 'committed change\n' >> README; git commit -qam 'commit first'; SHA=$(git rev-parse HEAD)
  printf 'test artifact\n' > coverage.txt; printf 'unstaged\n' >> README; objects=$(git count-objects -v)
  reviewed "$SLUG" pass 'review after commit, stray artifact present'; review_output=$OUTPUT
  rm coverage.txt; git checkout -q README
  evidence; route deliver
  case "$(state heads)" in *+*) fail 'a review without --uncommitted bound the working tree';; esac
  [ "$(git count-objects -v)" = "$objects" ] || fail 'a review without --uncommitted wrote to the object store'
  OUTPUT=$review_output; case "$OUTPUT" in *'Uncommitted changes are bound'*) fail 'notice printed without --uncommitted';; esac
  ok 'without --uncommitted a review binds HEAD alone: a stray file deleted before score does not block the reviewed commit'
  feature flag-args
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 1; expect 0 approve plan "$SLUG" --agent reviewed
  printf 'VERDICT: FAIL\n' >> "$F/review.md"
  expect 2 review "$SLUG" fail --uncommitted 'flag on a FAIL'; contains '--uncommitted binds a PASS'
  expect 2 review "$SLUG" pass --uncommitted; contains 'review <slug> pass --uncommitted note'
  expect 0 review "$SLUG" fail 'finding'
  [ -z "$(state heads)" ] || fail 'a review FAIL recorded heads'
  ok '--uncommitted goes with a PASS and a note; a FAIL binds no heads'
}
regression_nested() {
  repo regression-nested
  for name in a b c; do nested_repo "worktrees/$name"; done
  git worktree add -q --detach worktrees/linked
  ready nested-clean 1 --uncommitted
  case "$(state heads)" in *+*) fail 'untracked nested repositories bound as uncommitted changes';; esac
  feature nested
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 1; expect 0 approve plan "$SLUG" --agent reviewed
  printf 'real change\n' >> README
  reviewed "$SLUG" pass --uncommitted 'reviewed beside untracked nested repositories'; contains 'Uncommitted changes are bound'
  case "$OUTPUT" in *'embedded git repository'*) fail 'review warned about nested repositories';; esac
  [ "${#OUTPUT}" -lt 400 ] || fail "review printed ${#OUTPUT} bytes"
  git commit -qam 'commit only the real change'; SHA=$(git rev-parse HEAD)
  evidence; route deliver
  git init -q worktrees/empty
  printf 'more\n' >> README
  reviewed "$SLUG" pass --uncommitted 'nested repository without a commit'
  ok 'untracked nested repositories stay out of the bound change, its dirty check and the review output'
}
# Uncommitted changes outside every Commit path do not block a reviewed commit, as in v2.1.0.
regression_scoped() {
  local parent=$TMP/regression-scoped
  mkdir -p "$parent/proj" "$parent/other"; cd "$parent"
  git -c init.defaultBranch=main init -q
  git config user.name 'sdlc selftest'; git config user.email selftest@sdlc.invalid; git config core.autocrlf false
  printf 'other\n' > other/o.txt; printf 'baseline\n' > proj/README; git add other proj; git commit -qm baseline
  cd proj; expect 0 init
  printf 'committed change\n' >> README; git commit -qam 'change in the project'; SHA=$(git rev-parse HEAD)
  printf 'outside the project\n' >> ../other/o.txt
  ready scoped-parent 1 --uncommitted
  evidence; route deliver
  ok 'a reviewed commit passes beside uncommitted changes in the parent repository outside the project root'
  printf 'reviewed in the project\n' >> README
  feature scoped-later
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 1; expect 0 approve plan "$SLUG" --agent reviewed
  reviewed "$SLUG" pass --uncommitted 'reviewed before commit beside outside changes'
  printf 'unreviewed\n' > ../other/x.txt; git add README ../other/x.txt; git commit -qm 'reviewed change plus an unreviewed one'; SHA=$(git rev-parse HEAD)
  evidence
  expect 1 score "$SLUG"; contains 'is not the reviewed uncommitted change'
  git reset -q HEAD~1; rm ../other/x.txt; git add README; git commit -qm 'only the reviewed change'; SHA=$(git rev-parse HEAD)
  evidence; route deliver
  ok 'a commit after an uncommitted review is compared inside its path, and refused for unreviewed changes outside it'
  repo regression-scoped-pkg
  mkdir pkg; printf 'package\n' > pkg/file; git add pkg; git commit -qm 'add package'; SHA=$(git rev-parse HEAD)
  printf 'notes\n' > notes.txt
  ready scoped-pkg 1 --uncommitted
  evidence; replace '/^- Commit:/ {$0=$0" pkg"} {print}' "$E"
  route deliver
  ok 'an untracked file outside the Commit path does not block a reviewed commit'
  mkdir out; seq 1 50 > out/secret.txt; git add out; git commit -qm 'add a file outside the package'
  feature scoped-rename
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 1; expect 0 approve plan "$SLUG" --agent reviewed
  printf 'reviewed\n' >> pkg/file
  reviewed "$SLUG" pass --uncommitted 'reviewed before commit'
  git mv out/secret.txt other-secret.txt; printf 'EVIL\n' >> other-secret.txt
  git add -A; git commit -qm 'reviewed change plus an unreviewed rename and edit'; SHA=$(git rev-parse HEAD)
  evidence; replace '/^- Commit:/ {$0=$0" pkg"} {print}' "$E"
  expect 1 score "$SLUG"; contains 'is not the reviewed uncommitted change'
  ok 'an unreviewed rename outside the Commit path is refused like any other unreviewed change'
}
# Fingerprinting uncommitted changes never breaks a review that v2.1.0 accepted.
regression_fingerprint() {
  repo regression-fingerprint
  mkdir -p .sdlc/memory; printf 'shared\n' > .sdlc/memory/team.md; git add -f .sdlc/memory/team.md; git commit -qm 'share store knowledge'
  mkdir pkg; printf 'package\n' > pkg/file; git add pkg; git commit -qm 'add package'; SHA=$(git rev-parse HEAD)
  printf 'notes\n' > notes.txt
  ready tracked-store 1 --uncommitted
  evidence; replace '/^- Commit:/ {$0=$0" pkg"} {print}' "$E"
  route deliver
  ok 'a partly tracked, ignored store does not stop the working tree fingerprint'
  repo 'regression-c++proj'
  ready plus-path 1 --uncommitted
  case "$OUTPUT" in *'Uncommitted changes are bound'*) fail 'a + in the repository path read as bound uncommitted changes';; esac
  ok 'a + in a repository path is not a bound working tree'
  case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) printf 'skip: unreadable files need POSIX permissions\n'; return;; esac
  repo regression-unreadable
  mkdir pkg; printf 'package\n' > pkg/file; git add pkg; git commit -qm 'add package'; SHA=$(git rev-parse HEAD)
  mkdir build; printf 'locked\n' > build/locked.bin; chmod 000 build/locked.bin
  if cat build/locked.bin > /dev/null 2>&1; then chmod 600 build/locked.bin; printf 'skip: unreadable files are readable for this user\n'; return; fi
  ready unreadable 1 --uncommitted; contains 'the PASS binds its HEAD only'
  [ "$(printf '%s\n' "$OUTPUT" | grep -c 'cannot fingerprint')" -eq 1 ] || fail "fingerprint warning not printed once: $OUTPUT"
  evidence; replace '/^- Commit:/ {$0=$0" pkg"} {print}' "$E"
  route deliver
  chmod 600 build/locked.bin
  ok 'an unreadable untracked file binds HEAD alone with one warning, as v2.1.0 bound it'
}
# An interrupted review removes its temporary index folder. Needs job control and POSIX signals.
regression_interrupt() {
  local real mark dir pid n
  case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) printf 'skip: interrupt cleanup needs POSIX signals\n'; return;; esac
  repo regression-interrupt
  feature interrupt
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 1; expect 0 approve plan "$SLUG" --agent reviewed
  printf 'change\n' >> README; printf 'VERDICT: PASS\n' >> "$F/review.md"
  real=$(command -v git); mark=$TMP/interrupt-mark; mkdir -p "$TMP/slowgit"
  printf '#!/bin/sh\ncase " $* " in *" write-tree"*) printf %%s "$GIT_INDEX_FILE" > "%s"; sleep 5;; esac\nexec "%s" "$@"\n' "$mark" "$real" > "$TMP/slowgit/git"
  chmod +x "$TMP/slowgit/git"
  set -m; PATH="$TMP/slowgit:$PATH" bash "$SDLC" review "$SLUG" pass --uncommitted interrupted > /dev/null 2>&1 & pid=$!; set +m
  n=0; while [ ! -s "$mark" ] && [ "$n" -lt 100 ]; do sleep 0.1; n=$((n+1)); done
  [ -s "$mark" ] || fail 'review never fingerprinted the working tree'
  dir=$(dirname "$(cat "$mark")"); kill -INT -- "-$pid"; wait "$pid" || :
  n=0; while [ -e "$dir" ] && [ "$n" -lt 30 ]; do sleep 0.1; n=$((n+1)); done
  [ ! -e "$dir" ] || { rm -rf "$dir"; fail 'interrupted review left its temporary index'; }
  ok 'an interrupted review removes its temporary index'
}
regression_reposflag() {
  repo regression-reposflag
  printf 'services/\n' >> .git/info/exclude
  for name in a b; do nested_repo "services/$name"; done
  printf 'human_gates: intent\nrepos: services/b\n' > .sdlc/config.md
  feature flag-repos
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 1; expect 0 approve plan "$SLUG" --agent reviewed
  reviewed "$SLUG" pass --repos 'services/a' 'review names its repository'
  case "$(state heads)" in *'/services/a') :;; *) fail "review --repos did not bind services/a: $(state heads)";; esac
  [ "$(state heads | awk -F'\t' '{print NF}')" -eq 2 ] || fail "review --repos bound more than services/a: $(state heads)"
  evidence
  replace '/^- Commit:/ {print "- Commit: '"$(git -C services/a rev-parse HEAD)"' services/a"; next} {print}' "$E"
  route deliver
  replace '/^- Commit:/ {print "- Commit: '"$(git -C services/b rev-parse HEAD)"' services/b"; next} {print}' "$E"
  expect 1 score "$SLUG"; contains 'services/b was not under review'; contains 'or review --repos names'
  printf 'VERDICT: PASS\n' >> "$F/review.md"
  expect 0 review "$SLUG" pass --repos 'services/a' --uncommitted 'flags in either order'
  printf 'VERDICT: PASS\n' >> "$F/review.md"
  expect 0 review "$SLUG" pass --uncommitted --repos 'services/a, services/b' 'commas between entries'
  [ "$(state heads | awk -F'\t' '{print NF}')" -eq 4 ] || fail "review --repos with a comma did not bind both: $(state heads)"
  printf 'VERDICT: PASS\n' >> "$F/review.md"
  expect 2 review "$SLUG" pass --repos '' 'empty list'; contains 'review --repos lists no repository'
  expect 2 review "$SLUG" pass --repos 'services/a'; contains 'review <slug> pass|fail note'
  expect 2 review "$SLUG" pass --repos 'services/a' --repos 'services/b' 'repeated flag'; contains 'review <slug> pass|fail note'
  printf 'VERDICT: FAIL\n' >> "$F/review.md"
  expect 2 review "$SLUG" fail --repos 'services/a' 'flag on a FAIL'; contains 'as --repos does'
  printf 'VERDICT: PASS\n' >> "$F/review.md"
  expect 1 review "$SLUG" pass --repos 'services/none' 'missing path'; contains "review --repos 'services/none' is not a directory under the project root"
  ok 'review --repos replaces config repos: for one review, takes either flag order, and refuses an empty or missing list'
}
regression_carry() {
  repo regression-carry
  ready blocked-retry 2
  evidence S1:BLOCKED:; route human
  replace '/^\| S2 / {sub(/run real CLI/, "run the CLI with a fixture")} {print}' "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --human 'retry S1 with a fixture'; contains 'review PASS carried'
  case "$(state review)" in "pass $(state entry) "*' carried: independent review passed') :;; *) fail "review not carried: $(state review)";; esac
  evidence S1:BLOCKED:; route human
  printf '## Round — plan gap check\nVERDICT: PASS\n' >> "$F/review.md"
  expect 0 approve plan "$SLUG" --human 'retry S1 again after a passing gap check'; contains 'review PASS carried'
  case "$(state review)" in *'carried: carried:'*) fail "carried note stacked: $(state review)";; esac
  evidence; route deliver
  ok 'a plan re-approval that changes only Scenarios keeps the review PASS while every reviewed HEAD is unchanged'
  ready code-moved 2
  evidence S1:BLOCKED:; route human
  printf 'fix\n' >> README; git commit -qam fix; SHA=$(git rev-parse HEAD)
  expect 0 approve plan "$SLUG" --human 'retry after a new commit'
  case "$OUTPUT" in *carried*) fail 'review carried across a new commit';; esac
  [ -z "$(state review)" ] && [ -z "$(state heads)" ] || fail 'a new commit kept the review'
  evidence; expect 1 score "$SLUG"; contains 'review PASS required'
  ready plan-moved 2
  evidence S1:BLOCKED:; route human
  replace '/^## Scenarios/ {print "## Changes"; print "1. README — one more step"} {print}' "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --human 'plan changed outside Scenarios'
  [ -z "$(state review)" ] || fail 'a PLAN.md change outside Scenarios kept the review'
  ready legacy-state 2
  evidence S1:BLOCKED:; route human
  replace '!/^planbody:/' "$F/.state"
  expect 0 approve plan "$SLUG" --human 'state from an older kit'
  [ -z "$(state review)" ] || fail 'a state without planbody kept the review'
  printf 'work in progress\n' > wip.txt
  ready tree-bound 2 --uncommitted
  case "$(state heads)" in *+*) :;; *) fail "review --uncommitted bound no working tree: $(state heads)";; esac
  rm wip.txt
  replace '/^\| S2 / {sub(/run real CLI/, "run the CLI again")} {print}' "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --agent 'scenario wording'
  [ -z "$(state review)" ] || fail 'a review bound to a working tree was carried'
  ready intent-moved 2
  evidence S1:BLOCKED:; route human
  printf -- '- O2: The operator also observes the log.\n' > "$TMP/o2"
  replace '/^- O1:/ {print; while ((getline l < "'"$TMP/o2"'") > 0) print l; next} {print}' "$F/intent.md"
  replace '/^\| S1 / {sub(/\| O1 \|$/, "| O1 O2 |")} {print}' "$F/PLAN.md"
  expect 0 approve intent "$SLUG" --human 'added O2'
  expect 0 approve plan "$SLUG" --human 'S1 covers O2'
  [ -z "$(state review)" ] || fail 'an intent change kept the review'
  ready build-return 2
  evidence S2:FAIL:code; route build
  replace '/^\| S2 / {sub(/run real CLI/, "run the CLI after the fix")} {print}' "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --agent 'scenario wording after a build return'
  [ -z "$(state review)" ] || fail 'a review from before a build return was carried'
  ready unrecorded-round 2
  evidence S1:BLOCKED:; route human
  printf 'VERDICT: FAIL\n' >> "$F/review.md"
  expect 0 approve plan "$SLUG" --human 'retry with a newer round unrecorded'
  [ -z "$(state review)" ] || fail 'a PASS was carried past a newer unrecorded round'
  feature commented-change
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 2; replace '/^## Scenarios/ {print "## Changes"; print "<!--"; print "## Scenarios draft"; print "-->"} {print}' "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --agent reviewed; reviewed "$SLUG" pass 'independent review passed'
  evidence S1:BLOCKED:; route human
  replace '{print} /^-->/ {print "1. README — a change after a commented heading"}' "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --human 'change hidden after a commented heading'
  [ -z "$(state review)" ] || fail 'a commented Scenarios heading hid a change outside Scenarios'
  ok 'the review is not carried after a new commit, a change to intent.md or PLAN.md outside Scenarios, a build return, an unrecorded round, a state without planbody, or a bound working tree'
}
regression_target() {
  repo regression-target
  feature target-detail
  replace '{sub(/^- Target: local$/, "- Target: deploy (dev then stg)")} {print}' "$F/intent.md"
  expect 1 approve intent "$SLUG" --human 'approved scope'; contains 'found "deploy (dev then stg)"'; contains 'put any detail on a "- Note:" line'
  replace '!/^- Target:/' "$F/intent.md"
  expect 1 approve intent "$SLUG" --human 'approved scope'; contains 'or deploy, alone on its line (missing)'
  intent
  replace '/^- Target:/ {print; print "- Note: push the branch after review"; next} {print}' "$F/intent.md"
  expect 0 approve intent "$SLUG" --human 'approved scope'
  ready target-close 1
  evidence; route deliver; delivery 'deploy (dev)'
  expect 1 close "$SLUG" shipped 'detail after the target'; contains 'or deploy (found "deploy (dev)")'
  case "$OUTPUT" in *'")deploy'*|*'"deploy (dev)"deploy'*) fail "Target repeated: $OUTPUT";; esac
  ok 'an intent or evidence Target error quotes what it found once and points intent detail to a Note line'
}
# v2.14.0 renamed the intent and evidence labels; features started earlier keep the old ones and must still parse.
shipping() {
  cat >> "$E" <<DOC
## Shipping
- **Ship to**: ${1:-local}
- **Shipped**: ${2:-$SHA}
- Checked with: git rev-parse HEAD
- Output: $SHA
- **Allowed**: ${3:-no}
- **Memory**: none — selftest fixture, nothing reusable
DOC
}
labels_intent() {
  cat > "$F/intent.md" <<'DOC'
# Intent
## At a glance
- **What changes:** the operator sees the requested behavior
## What was asked
- add the behavior
## Why this came up
- (inferred) the old output confused operators — ABC-1 history
## What we will do
- Included: the CLI output
- Not included: the web page, later
- Done when:
  - O1: **visible** — the operator observes the requested behavior.
## Shipping
- **Ship to**: pr
- Note: push the branch after review
- **Allowed**: yes — "push the branch"
## Questions for you
- none
## How sure we are
| Area | State | Based on |
|---|---|---|
| Goal | clear | the operator's request |
| Boundaries | clear | the operator's request |
| Today | clear | observed with the real CLI |
| After | clear | the operator's request |
| Done when | clear | O1 is CLI output |
| Limits | clear | none found in config.md |
DOC
}
regression_labels() {
  repo regression-labels
  expect 0 new labels-template; SLUG=labels-template; F=$PWD/.sdlc/work/$SLUG
  replace '/^ *- O1:/ {$0="  - O1: **visible** — the operator sees it."} /^- Ship to:/ {$0="- Ship to: local"} /^\| [A-Z][a-z ]+ \| <state> \|/ {sub(/<state> \| <[^|]*>/,"clear | the operator request")} {print}' "$F/intent.md"
  expect 0 approve intent "$SLUG" --human 'yes, this is what I want'
  expect 0 next "$SLUG"; contains 'READY plan'
  ok 'labels 1: the new intent template, once filled, parses and approves'
  expect 0 new labels-new; SLUG=labels-new; F=$PWD/.sdlc/work/$SLUG; labels_intent
  replace '/^\| (After|Limits) \|/ {sub(/\| clear \|/,"| assumed |")} {print}' "$F/intent.md"
  expect 1 approve intent "$SLUG" --human 'two assumed'; contains 'clarity 83% < 90%: settle After assumed, Limits assumed'
  replace '/^\| Done when \|/ {next} /^\| Goal \|/ {print; print "| Outcome | clear | again |"; next} {print}' "$F/intent.md"
  expect 1 approve intent "$SLUG" --human 'bad shape'; contains 'How sure we are: duplicate area Outcome'; contains 'How sure we are needs a row for Done when (was Success)'
  labels_intent; replace '/^- none$/ {print "- Which account? — asked: ABC-1 comment, 2026-10-26"; next} {print}' "$F/intent.md"
  expect 10 next "$SLUG"; contains 'Which account?'
  expect 1 approve intent "$SLUG" --human 'yes, this is what I want'
  replace '{sub(/— asked: ABC-1 comment, 2026-10-26/, "— resolved: \"the operator\" (requester, ABC-1)")} {print}' "$F/intent.md"
  expect 0 approve intent "$SLUG" --human 'yes, this is what I want'
  plan 1; expect 0 approve plan "$SLUG" --agent reviewed; reviewed "$SLUG" pass reviewed
  evidence; shipping pr; route deliver
  expect 0 next "$SLUG"; contains 'READY deliver: ship, fill Shipping, sdlc.sh close'
  evidence; shipping deploy; route deliver
  expect 10 next "$SLUG"; contains 'authorize deploy'
  evidence; shipping deploy "$SHA" 'Yes — deploy approved'; route deliver
  expect 0 next "$SLUG"; contains 'READY deliver'
  evidence; shipping local "$SHA nowhere"; route deliver
  expect 1 close "$SLUG" shipped 'no Shipped line here'; contains "Shipped missing for repo: .: add '- Shipped: <sha> .'"
  evidence; shipping local; route deliver
  expect 0 close "$SLUG" shipped 'new labels verified'; contains 'Archived'
  ok 'labels 2: What we will do, How sure we are (new areas), Questions for you, Shipping with Ship to and Allowed; evidence Shipping and Shipped'
  ready labels-old 1
  grep -q '^## Understood as' "$F/intent.md" && grep -q '^| Outcome |' "$F/intent.md" && grep -q '^- Target: local' "$F/intent.md" || fail 'old-format fixture changed'
  expect 0 next "$SLUG"; contains 'READY evidence'
  evidence; delivery; route deliver
  expect 0 next "$SLUG"; contains 'READY deliver'
  expect 0 close "$SLUG" shipped 'old labels verified'; contains 'Archived'
  ok 'labels 3: an old-format intent (Understood as, Clarity, Blocking questions, Delivery Target) and evidence (Delivery, Delivered) still parse, approve and ship'
}
regression_sha() {
  repo regression-sha
  feature sha-bound
  expect 0 approve intent "$SLUG" --human 'approved scope'
  expect 0 check intent "$SLUG"; contains 'GATE OPEN'
  shown=$(sha_of "$F/intent.md")
  printf '\nChanged since shown\n' >> "$F/intent.md"
  cp "$F/.state" "$TMP/sha-state.before"
  expect 1 approve intent "$SLUG" --human 'approved shown scope' --sha "$shown"
  contains 'intent.md changed since it was shown'
  cmp "$F/.state" "$TMP/sha-state.before" || fail 'stale intent approval changed state'
  expect 1 check intent "$SLUG"; contains 'GATE CLOSED'
  current=$(sha_of "$F/intent.md")
  expect 0 approve intent "$SLUG" --human 'approved current scope' --sha "$current"
  expect 0 check intent "$SLUG"; contains 'GATE OPEN'
  plan 1
  shown=$(sha_of "$F/PLAN.md")
  expect 0 approve plan "$SLUG" --human 'approved shown plan' --sha "$shown"
  expect 0 check plan "$SLUG"; contains 'GATE OPEN'
  printf '\nChanged since shown\n' >> "$F/PLAN.md"
  cp "$F/.state" "$TMP/sha-state.before"
  expect 1 approve plan "$SLUG" --human 'approved shown plan' --sha "$shown"
  contains 'PLAN.md changed since it was shown'
  cmp "$F/.state" "$TMP/sha-state.before" || fail 'stale plan approval changed state'
  expect 1 check plan "$SLUG"; contains 'GATE CLOSED'
  current=$(sha_of "$F/PLAN.md" | tr 'a-f' 'A-F')
  expect 0 approve plan "$SLUG" --human 'approved current plan' --sha "$current"
  expect 0 check plan "$SLUG"; contains 'GATE OPEN'
  ok 'four-argument approval stays compatible; intent and plan bind the shown hash before saving'
  cp "$F/.state" "$TMP/sha-state.before"
  for gate in intent plan; do
    expect 2 approve "$gate" "$SLUG" --human approved --sha
    expect 2 approve "$gate" "$SLUG" --human approved --sha invalid
    expect 2 approve "$gate" "$SLUG" --human approved --sha "${current}0"
    expect 2 approve "$gate" "$SLUG" --human approved --sha "${current%?}g"
    expect 2 approve "$gate" "$SLUG" --human approved --hash "$current"
    expect 2 approve "$gate" "$SLUG" --human approved --sha "$current" extra
  done
  cmp "$F/.state" "$TMP/sha-state.before" || fail 'malformed hash approval changed state'
  ok 'approve rejects missing, malformed and extra hash arguments with usage exit 2'
}
# The ship gate opens only when close shipped would accept the delivery that is about to happen.
regression_ship() {
  repo regression-ship
  ready ship-local 1
  expect 1 check ship "$SLUG"; contains 'GATE CLOSED: no evidence yet'
  ok 'ship gate: closed with no evidence'
  evidence
  expect 1 check ship "$SLUG"; contains 'GATE CLOSED: evidence not scored'
  ok 'ship gate: closed when evidence is not scored'
  evidence S1:FAIL:code; route build
  expect 1 check ship "$SLUG"; contains 'GATE CLOSED: route is build'
  reviewed "$SLUG" pass fixed; evidence; route deliver
  expect 0 next "$SLUG"; contains "before shipping: sdlc.sh check ship $SLUG"
  ok 'ship gate: next names the ship gate on a deliver route'
  expect 0 check ship "$SLUG"; contains 'GATE OPEN'
  ok 'ship gate: open on a current deliver route to a local target'
  printf 'QA output\n' > "$F/logs/S2.txt"; printf '| S2 | PASS | | row added after scoring | logs/S2.txt |\n' >> "$E"
  expect 1 check ship "$SLUG"; contains 'GATE CLOSED: evidence not scored'
  evidence; route deliver
  printf 'dirty after QA\n' >> README
  expect 1 check ship "$SLUG"; contains 'GATE CLOSED: code changed after QA'; contains 'README'
  git checkout -- README
  printf 'after QA\n' >> README; git commit -qam 'change after scoring'
  expect 1 check ship "$SLUG"; contains 'GATE CLOSED: code changed after QA: HEAD differs from Commit'
  ok 'ship gate: closed when the evidence, the tree or HEAD changed after scoring'
  SHA=$(git rev-parse HEAD)
  ready ship-plan 1; evidence S1:FAIL:plan; route plan
  expect 1 check ship "$SLUG"; contains 'GATE CLOSED: route is plan'
  ready ship-human 1; evidence S1:BLOCKED:; route human
  expect 1 check ship "$SLUG"; contains 'GATE CLOSED: route is human'
  ok 'ship gate: closed on a build, plan or human route'
  ready ship-remote 1; evidence; delivery pr; route deliver
  expect 1 check ship "$SLUG"; contains 'GATE CLOSED: target not authorized: authorize pr'
  evidence; delivery deploy; route deliver
  expect 1 check ship "$SLUG"; contains 'GATE CLOSED: target not authorized: authorize deploy'
  ok 'ship gate: closed when a pr or deploy target is not authorized'
  evidence; delivery deploy "$SHA" 'Yes — deploy approved'; route deliver
  expect 0 check ship "$SLUG"; contains 'GATE OPEN'
  ok 'ship gate: open on a current deliver route to an authorized deploy target'
  SLUG=ship-local; F=$PWD/.sdlc/work/$SLUG; expect 0 close "$SLUG" dropped 'ship gate case done'
  expect 1 check ship "$SLUG"; contains 'GATE CLOSED: feature is closed'
  expect 2 check bogus "$SLUG"; contains 'gate must be intent, plan, ship or shipping'
  expect 2 approve ship "$SLUG" --agent reviewed; contains 'gate must be intent or plan'
  expect 0 help; contains 'check intent|plan|ship|shipping slug'
  ok 'ship gate: closed for a closed feature; approve has no ship gate; help names it'
}
regression_memory() {
  repo regression-memory
  M=.sdlc/memory
  mkdir -p "$M/areas" "$M/.private"
  printf '# Billing rules\n- invoices round half up [verified: src/bill.c @ abcdef1234]\n- [unconfirmed] refunds wait a day\n' > "$M/DOMAIN.md"
  printf 'just text, no title\n' > "$M/areas/no title.md"
  printf '# hidden\n' > "$M/.private/skip.md"
  printf '# Memory index\nhand-written line\n' > "$M/INDEX.md"
  expect 0 memory index
  contains 'Indexed 2 pages'; contains '1 without a summary'; contains 'memory page without a summary: areas/no title.md'
  grep -q '^hand-written line$' "$M/INDEX.md" || fail 'memory index dropped the hand-written lines'
  grep -q '^- \[DOMAIN.md\](<DOMAIN.md>) — Billing rules · verified 1 @ abcdef1, unconfirmed 1 · 1 KB$' "$M/INDEX.md" || fail "index line for DOMAIN.md: $(cat "$M/INDEX.md")"
  grep -q '^### areas/$' "$M/INDEX.md" && grep -q 'areas/no title.md.*(no summary' "$M/INDEX.md" || fail 'index groups by folder and flags a page without a summary'
  ! grep -q 'skip.md' "$M/INDEX.md" || fail 'index listed a page under a dot folder'
  cp "$M/INDEX.md" "$TMP/index1"; expect 0 memory index; cmp -s "$TMP/index1" "$M/INDEX.md" || fail 'memory index is not stable'
  expect 2 memory list; contains 'memory index'
  ok 'memory index: one line per page grouped by folder, summary, verified marks, missing summary flagged, hand lines kept, stable'
  grep -q '^## Core$' "$M/INDEX.md" && [ "$(grep -n '^## Core$' "$M/INDEX.md" | cut -d: -f1)" -lt "$(grep -n '^<!-- sdlc:index start' "$M/INDEX.md" | cut -d: -f1)" ] || fail "Core stub not added above the block: $(cat "$M/INDEX.md")"
  replace '/^## Core$/ {print; print "- Round half up, never to even [DOMAIN.md](DOMAIN.md)"; next} {print}' "$M/INDEX.md"
  expect 0 memory index; contains 'Core 1 lines'
  grep -q '^- Round half up, never to even' "$M/INDEX.md" && [ "$(grep -c '^## Core$' "$M/INDEX.md")" -eq 1 ] || fail "memory index dropped or duplicated Core: $(cat "$M/INDEX.md")"
  case "$OUTPUT" in *'memory Core is'*) fail "Core within budget warned: $OUTPUT";; esac
  for i in $(seq 1 25); do printf -- '- rule %s [DOMAIN.md](DOMAIN.md)\n' "$i"; done > "$TMP/core"
  awk 'FNR==NR {r=r $0 "\n"; next} /^## Core$/ {print; printf "%s", r; next} {print}' "$TMP/core" "$M/INDEX.md" > "$TMP/rewrite"; mv "$TMP/rewrite" "$M/INDEX.md"
  expect 0 memory index; contains 'memory Core is 26 lines'; contains 'over 25 lines or memory_core_kb 2'
  replace '!/^- rule [0-9]/ {print}' "$M/INDEX.md"
  printf 'memory_core_kb: 0\n' >> .sdlc/config.md
  expect 0 memory index; contains 'memory Core is 1 lines'
  replace '!/^memory_core_kb:/ {print}' .sdlc/config.md
  ok 'memory index: keeps the hand-kept ## Core above the block (stub added once), warns over 25 lines or memory_core_kb'
  printf '# Billing old\nMOVED TO [DOMAIN.md](../DOMAIN.md)\n' > "$M/areas/old.md"
  printf '# Links\n- see [rules](DOMAIN.md), [old](areas/old.md), [web](https://example.invalid/x) and [gone](areas/gone.md#top) [source: s1 | as-of: 2026-11-16]\n' > "$M/links.md"
  printf '# Big\n- [unconfirmed] filler\n' > "$M/big.md"; head -c 9000 /dev/zero | tr '\0' 'x' >> "$M/big.md"
  printf 'memory_page_kb: 8\n' >> .sdlc/config.md
  expect 0 memory index
  contains 'Lint: 1 dangling links, 1 MOVED TO stubs, 1 pages without a basis tag, 1 over memory_page_kb 8, 1 over 8000 bytes without ## Current picture.'
  contains 'memory link points at no file: links.md -> areas/gone.md'; contains 'memory page is a MOVED TO stub: areas/old.md'
  contains 'memory page without a basis tag: areas/no title.md'
  grep -q '^- \[links.md\](<links.md>) — Links · unverified, source 1 · 1 KB$' "$M/INDEX.md" && grep -q 'areas/old.md.* · moved · ' "$M/INDEX.md" || fail "lint index lines: $(cat "$M/INDEX.md")"
  rm "$M/areas/old.md" "$M/links.md" "$M/big.md"; replace '!/^memory_page_kb:/ {print}' .sdlc/config.md
  ok 'memory index lint: dangling links (anchors and URLs skipped), MOVED TO stubs, pages without a basis tag, pages over memory_page_kb and over 8000 bytes without a Current picture'

  ready mem-ship 1; evidence; route deliver
  cat >> "$E" <<DOC
## Shipping
- Ship to: local
- Shipped: $SHA
- Checked with: git rev-parse HEAD
- Output: $SHA
DOC
  expect 0 check ship "$SLUG"; contains 'GATE OPEN'
  # check ship gates the delivery; check shipping is the one that sees the close's missing Memory decision.
  expect 1 check shipping "$SLUG"; contains 'GATE CLOSED: evidence.md needs a Memory: line'
  expect 1 close "$SLUG" shipped 'no memory decision'; contains 'evidence.md needs a Memory: line'
  printf -- '- Memory: none\n' >> "$E"
  expect 1 check shipping "$SLUG"; contains 'GATE CLOSED: Memory: none needs its reason'
  expect 1 close "$SLUG" shipped 'bare none'; contains 'Memory: none needs its reason'
  replace '/^- Memory:/ {$0="- Memory: areas/missing.md"} {print}' "$E"
  expect 1 close "$SLUG" shipped 'unknown page'; contains "Memory: 'areas/missing.md' is not a page in the memory folder"
  replace '/^- Memory:/ {$0="- Memory: DOMAIN.md (rounding rule), areas/no title.md"} {print}' "$E"
  printf '# Rounding\n' > "$M/areas/rounding.md"
  expect 0 close "$SLUG" shipped 'pages named'; contains 'Archived'; contains 'Indexed 3 pages'
  grep -q 'areas/rounding.md' "$M/INDEX.md" || fail 'close did not refresh the memory index'
  ready mem-none 1; evidence; delivery; route deliver
  expect 0 close "$SLUG" shipped 'nothing reusable'; contains 'Archived'
  ok 'close shipped: refused without a Memory line, with a bare none or an unknown page; accepts pages or none with a reason; refreshes the index'

  ready mem-drop 1
  expect 0 close "$SLUG" dropped 'not needed'; contains 'Archived'
  ok 'close dropped needs no memory decision'

  ready mem-prune 1; evidence
  L=$F/logs
  mkdir -p "$L/run/gradle-home/caches" "$L/web/node_modules/pkg" "$L/app/build/reports" "$L/app/target"
  head -c 262144 /dev/zero > "$L/run/gradle-home/caches/big.jar"
  head -c 131072 /dev/zero > "$L/web/node_modules/pkg/index.js"
  printf '{"tests":1}\n' > "$L/app/build/reports/result.json"
  printf 'cited\n' > "$L/app/build/cited.txt"; printf '| S9 | PASS | | cited inside a cache | logs/app/build/cited.txt |\n' >> "$E"
  head -c 2048 /dev/zero > "$L/app/build/shot.png"; head -c 4096 /dev/zero > "$L/app/target/out.class"
  printf 'evidence\n' > "$L/keep.txt"
  delivery; route deliver
  printf 'archive_warn_mb: 0\n' >> .sdlc/config.md
  expect 0 close "$SLUG" shipped 'pruned'; contains 'Pruned'; contains 'reproducible caches from logs/'; contains "archived $SLUG is still"
  A=.sdlc/archive/$SLUG/logs
  [ ! -e "$A/run/gradle-home" ] && [ ! -e "$A/web/node_modules" ] && [ ! -e "$A/app/target" ] || fail "caches left: $(find "$A")"
  for f in app/build/reports/result.json app/build/cited.txt app/build/shot.png keep.txt S1.txt; do assert_file "$A/$f"; done
  ok 'close prunes reproducible caches under logs/, keeps evidence (json, screenshots, cited logs), warns over archive_warn_mb'
  ready mem-prune-cfg 1; mkdir -p "$F/logs/build"; head -c 8192 /dev/zero > "$F/logs/build/x.bin"
  replace '!/^archive_warn_mb:/ {print}' .sdlc/config.md; printf 'prune:\n' >> .sdlc/config.md
  expect 0 close "$SLUG" dropped 'nothing pruned'
  assert_file ".sdlc/archive/$SLUG/logs/build/x.bin"
  case "$OUTPUT" in *Pruned*) fail "empty prune: still pruned: $OUTPUT";; esac
  replace '!/^prune:/ {print}' .sdlc/config.md
  ok 'an empty prune: in config.md turns pruning off'

  repo regression-dream
  printf '# Page\n' > .sdlc/memory/page.md
  expect 0 dream --check; contains 'not due: 0/3 closes since the start'
  ready dream-a 1; evidence; delivery; route deliver; expect 0 close "$SLUG" shipped 'first'
  expect 10 dream --check; contains 'due: 1/3 closes since the start, never dreamed'
  ready dream-b 1; expect 0 close "$SLUG" dropped 'not needed'
  expect 0 dream
  contains 'Role: Dreamer'; contains 'Memory folder:'; contains '/.sdlc/memory'; contains 'Code at HEAD:'; contains "@ $(git rev-parse --short HEAD)"$'\n'
  contains 'Slugs closed since:'; contains 'dream-a (shipped'; contains 'Memory: none — selftest fixture'; contains '.sdlc/archive/dream-a/evidence.md'
  contains 'dream-b (dropped'; contains 'memory_top_kb 64'; contains 'memory_core_kb 2'; contains '- Lint: 0 dangling links'; contains '.dream-log.md'
  contains 'Transcripts: none (config.md transcripts: is empty)'; contains '/.sdlc/archive/dream-a/logs — 1 files: S1.txt'
  cursor=$(printf '%s\n' "$OUTPUT" | sed -n 's/.*dream --done --through \([^`]*\)`.*/\1/p')
  [ -n "$cursor" ] && [ ! -e .sdlc/memory/.dream-state ] || fail "dream recorded a run before --done, or named no cursor: $OUTPUT"
  expect 0 dream; expect 10 dream --check; contains 'due: 2/3 closes since the start, never dreamed'
  ok 'dream: the brief records nothing; two briefs without --done leave the dream due'
  mkdir -p .sdlc/archive/late; printf 'closed: dropped 2998-01-01T00:00:00Z later\n' > .sdlc/archive/late/.state
  expect 2 dream --done --through yesterday; contains 'ISO UTC time'
  expect 0 dream --done --through "$cursor" --note 'selftest run'; contains "Dream recorded through $cursor: dream-a dream-b."
  grep -q "^last: $cursor$" .sdlc/memory/.dream-state && grep -q '^slugs: dream-a dream-b$' .sdlc/memory/.dream-state && grep -q '^last_epoch: [0-9][0-9]*$' .sdlc/memory/.dream-state || fail "dream state: $(cat .sdlc/memory/.dream-state)"
  grep -q 'dream done (recorded by sdlc.sh, no report from the dreamer): slugs dream-a dream-b; selftest run' .sdlc/memory/.dream-log.md || fail "dream log: $(cat .sdlc/memory/.dream-log.md)"
  expect 0 dream --check; contains "not due: 1/3 closes since $cursor"
  rm -r .sdlc/archive/late
  expect 0 dream --check; contains "not due: 0/3 closes since $cursor"
  expect 0 dream; contains 'Slugs closed since: none'
  ok 'dream --done records the slugs through the brief cursor (a later close stays due) and logs a line when the dreamer wrote none'
  replace '/^last_epoch:/ {$0="last_epoch: 1000"} {print}' .sdlc/memory/.dream-state
  expect 0 dream --check; contains 'not due: 0/3'
  for s in f1 f2 f3; do mkdir -p ".sdlc/archive/$s"; printf 'closed: dropped 2999-01-01T00:00:00Z later\n' > ".sdlc/archive/$s/.state"; done
  expect 10 dream --check; contains 'due: 3/3 closes since'
  rm -r .sdlc/archive/f2 .sdlc/archive/f3
  expect 10 dream --check; contains 'due: 1/3 closes since'; contains '/14 days'
  printf 'dream_max_days: 1000000\n' >> .sdlc/config.md
  expect 0 dream --check; contains 'not due: 1/3'
  printf 'dream_every: 1\n' >> .sdlc/config.md
  expect 10 dream --check; contains 'due: 1/1 closes'
  expect 2 dream --now; contains 'dream [--check | --force | --done'
  expect 2 dream --done --bogus; contains 'dream [--check | --force | --done'
  repo regression-transcripts
  mkdir -p sessions; printf 'one\nabout tx-a here: SECRET-TEXT\n' > sessions/a.log; printf 'tx-a again\nand tx-a\n' > sessions/b.log
  ready tx-a 1; expect 0 close "$SLUG" dropped 'not needed'
  expect 0 dream; contains 'Transcripts: none (config.md transcripts: is empty)'
  case "$OUTPUT" in *'    - Transcripts:'*) fail "transcript hits listed with no transcripts: command: $OUTPUT";; esac
  printf 'transcripts: grep -n {slug} sessions/*.log; echo "since {since}" >&2\ntranscripts_max: 2\n' >> .sdlc/config.md
  expect 0 dream
  contains '- Transcripts: `grep -n {slug} sessions/*.log; echo "since {since}" >&2`'; contains 'Transcripts: 3 hits, first 2'
  contains '      - sessions/a.log:2'$'\n''      - sessions/b.log:1'$'\n'
  case "$OUTPUT" in *SECRET-TEXT*|*sessions/b.log:2*) fail "dream pasted transcript text or exceeded transcripts_max: $OUTPUT";; esac
  replace '!/^transcripts_max:/ {print}' .sdlc/config.md
  expect 0 dream; contains 'Transcripts: 3 hits'$'\n'; contains 'sessions/b.log:2'
  replace '/^transcripts:/ {$0="transcripts: grep -n {slug} sessions/none.log"} {print}' .sdlc/config.md
  expect 0 dream; contains 'Transcripts: none found (command exited 2)'
  ok 'dream lists transcript hits from config.md transcripts: with {slug}, as path:line only, capped by transcripts_max; none without the key'
  contains 'Peers: none (config.md peers: is empty)'
  mkdir -p peer-a/sub peer-b; printf 'PEER-SECRET\n' > peer-a/x.md; printf 'y\n' > peer-a/sub/y.md; printf 'z\n' > peer-b/notes.md
  printf 'peers: peer-a, peer-*/notes.md  missing-*\n' >> .sdlc/config.md
  expect 0 dream; contains '- Peers (read-only'; contains "  - $PWD/peer-a — 2 files, "; contains "  - $PWD/peer-b/notes.md — 1 files, "; contains '  - missing-* — no match'
  case "$OUTPUT" in *PEER-SECRET*|*'Peers: none'*) fail "dream pasted peer content or still said none: $OUTPUT";; esac
  ok 'dream lists config.md peers: (comma or space, globs) with file counts and size, no content; none without the key'
  ok 'dream: --check is due after dream_every closes (shipped or dropped), or dream_max_days with at least one close, never with none; the brief lists memory, HEAD, closed slugs and their evidence'

  repo regression-lock
  ready lock-race 1
  for i in 1 2 3 4; do printf 'VERDICT: FAIL\n' >> "$F/review.md"; done
  seq0=$(state seq)
  for i in 1 2 3 4; do ( rc=0; bash "$SDLC" review "$SLUG" fail "race $i" > "$TMP/race$i" 2>&1 || rc=$?; printf '%s\n' "$rc" > "$TMP/rc$i" ) & done; wait
  wins=0; for i in 1 2 3 4; do [ "$(cat "$TMP/rc$i")" != 0 ] || wins=$((wins+1)); done
  [ "$wins" -eq 1 ] && [ "$(state fails)" -eq 1 ] && [ "$(state seq)" -eq "$((seq0+1))" ] || fail "concurrent reviews: $wins succeeded, fails $(state fails), seq $seq0 -> $(state seq): $(cat "$TMP"/race*)"
  [ ! -e "$F/.state.lock" ] || fail 'lock left behind'
  ok 'state lock: four concurrent review runs on one round record it once'
  ready lock-stress 1
  for round in 1 2 3; do
    for i in 1 2 3 4 5 6 7 8; do printf 'VERDICT: FAIL\n' >> "$F/review.md"; done
    seq0=$(state seq)
    for i in 1 2 3 4 5 6 7 8; do ( rc=0; bash "$SDLC" review "$SLUG" fail "stress $round.$i" > "$TMP/stress$i" 2>&1 || rc=$?; printf '%s\n' "$rc" > "$TMP/src$i" ) & done; wait
    wins=0; for i in 1 2 3 4 5 6 7 8; do [ "$(cat "$TMP/src$i")" != 0 ] || wins=$((wins+1)); done
    [ "$wins" -eq 1 ] && [ "$(state fails)" -eq "$round" ] && [ "$(state seq)" -eq "$((seq0+1))" ] || fail "stress round $round: $wins succeeded, fails $(state fails), seq $seq0 -> $(state seq): $(cat "$TMP"/stress*)"
    [ ! -e "$F/.state.lock" ] && [ ! -e "$F/.state.lock.reclaim" ] || fail "stress round $round: lock left behind"
  done
  ok 'state lock: eight concurrent review runs, three rounds, each round recorded once'
  # The reclaim race replayed: W reads live B's token, B releases, C takes the lock, then W's (slowed)
  # liveness check finds B dead. W must not remove C's live lock.
  cat > "$TMP/aba.sh" <<'ABA'
die() { echo "die: $*"; exit 1; }
. "$1/lib/store.sh"; LOCK=$2/.state.lock; mkdir -p "$2"
( lock_take "$LOCK" "$(sh -c 'echo $PPID').b"; sleep 0.3; rm -f "$LOCK" ) &
sleep 0.1
( while ! lock_take "$LOCK" C.live; do sleep 0.01; done; sleep 2 ) &
kill() { sleep 1; builtin kill "$@"; }
reclaim_lock; sleep 0.2
cat "$LOCK" 2>/dev/null || echo gone
wait
ABA
  [ "$(bash "$TMP/aba.sh" "$KIT" "$TMP/aba" | head -1)" = C.live ] || fail 'a reclaimer removed a live lock taken after the owner it judged dead'
  ok 'state lock: a reclaimer never removes a lock taken after the owner it read'
  SLUG=lock-race; F=$PWD/.sdlc/work/$SLUG
  ( exit 0 ) & dead=$!; wait "$dead" || :
  # The lock file: a live token blocks until the wait runs out, a dead one is reclaimed.
  printf '%s.1\n' "$$" > "$F/.state.lock"
  printf 'VERDICT: FAIL\n' >> "$F/review.md"
  SDLC_LOCK_WAIT=1 expect 1 review "$SLUG" fail 'held lock'; contains 'is locked by another sdlc.sh run'
  printf '%s.1\n' "$dead" > "$F/.state.lock"
  expect 0 review "$SLUG" fail 'stale lock'; contains 'review FAIL 2/3'
  [ ! -e "$F/.state.lock" ] || fail 'stale lock left behind'
  ok 'state lock: a live owner blocks until the wait runs out; a dead owner is reclaimed'
  # An older kit's lock directory (bare pid in pid): the same, removed whole.
  mkdir "$F/.state.lock"; printf '%s\n' "$$" > "$F/.state.lock/pid"
  printf 'VERDICT: FAIL\n' >> "$F/review.md"
  SDLC_LOCK_WAIT=1 expect 1 review "$SLUG" fail 'held old lock'; contains 'is locked by another sdlc.sh run'
  printf '%s\n' "$dead" > "$F/.state.lock/pid"
  expect 0 review "$SLUG" fail 'stale old lock'; contains 'review FAIL 3/3'
  [ ! -e "$F/.state.lock" ] || fail 'stale old-style lock left behind'
  ok 'state lock: an older kit lock directory with a live pid is waited for, with a dead pid reclaimed'
}
# Event log: one tab-separated line per state change, moved into archive/ with the folder.
events_of() { awk -F'\t' '{print $2 ":" $3 ":" $4}' "$1" | tr '\n' ' '; }
regression_events() {
  repo regression-events
  ready evented 1; evidence; route deliver; delivery
  [ "$(events_of "$F/events.log")" = 'new:intent:created approve:plan:intent approve:build:plan review:evidence:pass score:deliver:deliver ' ] || fail "events: $(events_of "$F/events.log")"
  awk -F'\t' 'NF!=5 || $1!~/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/ {exit 1}' "$F/events.log" || fail 'event line is not five tab-separated fields led by an ISO UTC time'
  grep -q $'\tscore\tdeliver\tdeliver\t1/1 (100.0%) · must 1/1 · every must PASS; threshold met$' "$F/events.log" || fail "score event detail: $(cat "$F/events.log")"
  expect 0 status "$SLUG" --json
  printf '%s\n' "$OUTPUT" | python3 -c 'import json,sys; f=json.load(sys.stdin)["features"][0]; assert f["ageDays"]==0 and f["lastEventAt"].endswith("Z") and f["stage"] is None and f["stages"]==[], f; assert set(("slug","phase","state","action","score","route","returns_plan","returns_build","review_fails")) <= set(f)' || fail "status JSON new fields: $OUTPUT"
  ok 'events: new, approve, review and score each append one five-field line; status JSON adds ageDays, lastEventAt, stage and stages'
  first=$(head -1 "$F/events.log")
  expect 0 close "$SLUG" shipped 'shipped with events'
  A=.sdlc/archive/$SLUG/events.log; assert_file "$A"
  [ "$(head -1 "$A")" = "$first" ] || fail 'events.log was rewritten'
  tail -1 "$A" | grep -q $'\tclose\tdone\tshipped\tshipped with events$' || fail "close event: $(tail -1 "$A")"
  feature failing; expect 0 approve intent "$SLUG" --human 'approved scope'; plan 1; expect 0 approve plan "$SLUG" --agent reviewed
  reviewed "$SLUG" fail 'missing case'
  tail -1 "$F/events.log" | grep -q $'\treview\tbuild\tfail\tround 1: missing case$' || fail "review FAIL event: $(tail -1 "$F/events.log")"
  ok 'events: close appends its line and the log moves into archive/ unchanged; a review FAIL is logged with the build phase after it'
  expect 0 close "$SLUG" dropped 'free the slug'
  ready unwritable 1; evidence; route deliver; delivery
  rm "$F/events.log"; mkdir "$F/events.log"
  expect 0 close "$SLUG" shipped 'log cannot be written'; contains 'events.log not written'; contains 'Archived unwritable'
  grep -q '^closed: shipped ' ".sdlc/archive/$SLUG/.state" || fail 'close did not finish when events.log could not be written'
  ok 'events: a failed events.log append warns and the command still completes'
  # Logging began after the slug was made: its first event is not new, so the folder's age counts.
  feature aged; sed -i.bak 1d "$F/events.log"; rm -f "$F/events.log.bak"; touch -t 202001010000 "$F"
  expect 0 status "$SLUG" --json
  if [ "$(stat -f %B "$F" 2>/dev/null || stat -c %W "$F" 2>/dev/null)" -lt 1600000000 ] 2>/dev/null; then
    printf '%s\n' "$OUTPUT" | python3 -c 'import json,sys; f=json.load(sys.stdin)["features"][0]; assert f["ageDays"]>365, f' || fail "ageDays ignored the older folder: $OUTPUT"
    ok 'events: ageDays runs from the folder when it is older than the first event'
  else printf 'skip: this file system cannot move a folder creation time back\n'; fi
  mkdir -p .sdlc/work/old-legacy
  printf '# Intent\n' > .sdlc/work/old-legacy/intent.md
  expect 0 status old-legacy --json
  printf '%s\n' "$OUTPUT" | python3 -c 'import json,sys; f=json.load(sys.stdin)["features"][0]; assert f["lastEventAt"] is None and f["stages"]==[] and (f["ageDays"] is None or f["ageDays"]==0), f' || fail "legacy status JSON: $OUTPUT"
  ok 'events: a legacy folder has no last event and its age from the folder'
}
regression_stats() {
  repo regression-stats
  ready shipped-one 1; evidence; route deliver; delivery; expect 0 close "$SLUG" shipped 'stats fixture'
  ready blocked-one 1; evidence S1:BLOCKED:; route human
  ready returned-one 2; evidence S2:FAIL:code; route build
  mkdir -p .sdlc/work/old-legacy
  printf '# Intent\n' > .sdlc/work/old-legacy/intent.md
  # In flight when logging began: its log does not start with new, so it has no phase timings.
  ready partial-one 1; sed -i.bak 1d "$F/events.log"; rm -f "$F/events.log.bak"
  expect 0 stats
  contains 'Slugs: 5 (open 4, archived 1); left out of timings: legacy (no events.log) 1, partial (logging began mid-flight) 1'
  contains 'done DONE: 1'; contains 'Score rounds: 3 over 3 slugs (median 1, max 1)'; contains 'Returns: 0 to plan, 1 to build (1 slugs)'
  contains '1× observed S1'; contains ': 1 shipped, 0 dropped'
  for p in intent plan build evidence deliver; do contains "  $p: "; done
  ok 'stats: counts by phase and state, phase times, score rounds, returns, BLOCKED reasons, closes per week; legacy counted apart'
  expect 0 stats --json
  printf '%s\n' "$OUTPUT" | python3 -c '
import json,sys; d=json.load(sys.stdin)
assert d["slugs"]=={"total":5,"open":4,"archived":1,"legacy":1,"partial":1}, d["slugs"]
assert next(p for p in d["phaseTimes"] if p["phase"]=="intent")["slugs"]==3, d["phaseTimes"]
assert {"phase":"done","state":"DONE","n":1} in d["counts"], d["counts"]
assert [p["phase"] for p in d["phaseTimes"]]==["intent","plan","build","evidence","deliver"], d["phaseTimes"]
assert all(p["p90Seconds"]>=p["medianSeconds"]>=0 for p in d["phaseTimes"])
assert d["scoreRounds"]["total"]==3 and d["returns"]=={"plan":0,"build":1,"slugs":1}
assert d["blocked"]==[{"reason":"observed S1","n":1}] and len(d["closesPerWeek"])==1 and d["closesPerWeek"][0]["shipped"]==1' || fail "stats JSON: $OUTPUT"
  ok 'stats --json: the same figures as machine output; a slug whose log does not start with new counts as partial, without timings'
  SLUG=blocked-one; F=$PWD/.sdlc/work/$SLUG
  esc=$(printf '\033'); replace '/\| S1 \|/ {$0="| S1 | BLOCKED | | red '"$esc"'[31m text | |"} {print}' "$F/evidence.md"
  expect 0 stats --json
  printf '%s\n' "$OUTPUT" | python3 -c 'import json,sys; d=json.load(sys.stdin); assert {"reason":"red \x1b[31m text","n":1} in d["blocked"], d["blocked"]' || fail "stats JSON with a control character: $OUTPUT"
  ok 'stats --json escapes control characters in a BLOCKED reason'
  expect 0 stats --json --since 2999-01-01
  printf '%s\n' "$OUTPUT" | python3 -c 'import json,sys; d=json.load(sys.stdin); assert d["since"]=="2999-01-01" and d["slugs"]["archived"]==0 and d["closesPerWeek"]==[] and d["phaseTimes"]==[], d' || fail "stats --since: $OUTPUT"
  expect 2 stats --since 11/23; contains 'stats [--json] [--since YYYY-MM-DD]'
  ok 'stats --since leaves out earlier closes and phase times; a malformed date is refused'
}
# A store with stages: ships in steps; close shipped needs the last stage or --at a recorded one.
regression_stages() {
  repo regression-stages
  ready plain 1; evidence; route deliver
  expect 1 ship "$SLUG" dev "$SHA" --checked 'git rev-parse HEAD' --output "$SHA"; contains 'no stages: in config.md'
  delivery; expect 1 close "$SLUG" shipped --at dev 'no ladder'; contains 'close --at needs stages: in config.md'
  expect 0 close "$SLUG" shipped 'no ladder: unchanged'
  ok 'stages: without stages: ship and close --at are refused and close shipped is unchanged'
  printf 'stages: dev, stg, prd\n' >> .sdlc/config.md
  ready ladder 1
  expect 1 ship "$SLUG" dev "$SHA" --checked 'git rev-parse HEAD' --output "$SHA"; contains 'current evidence and build need a deliver route'
  evidence; route deliver
  expect 0 next "$SLUG"; contains "ship to dev, then sdlc.sh ship $SLUG dev"
  expect 2 ship "$SLUG" dev "$SHA"; contains 'ship <slug> <stage> <sha> [repo] --checked'
  expect 1 ship "$SLUG" qa "$SHA" --checked 'git rev-parse HEAD' --output "$SHA"; contains "unknown stage 'qa': config.md stages: dev stg prd"
  expect 1 ship "$SLUG" stg "$SHA" --checked 'git rev-parse HEAD' --output "$SHA"; contains 'out of order: ship dev before stg'
  # A commit with another tree and no Commit in its history (an empty root commit).
  OTHER=$(git commit-tree "$(git mktree < /dev/null)" -m 'unrelated root')
  expect 1 ship "$SLUG" dev "$OTHER" --checked 'git rev-parse HEAD' --output "$OTHER"; contains "stage commit $OTHER neither has the verified tree of Commit $SHA nor contains it"
  [ ! -f "$F/.state" ] || ! grep -q '^stage:' "$F/.state" || fail 'a refused ship recorded a stage'
  ok 'ship: refuses no evidence, missing options, an unknown stage, a later stage first and a tree that differs from the verified Commit'
  expect 0 ship "$SLUG" dev "$SHA" --checked 'git rev-parse HEAD' --output "$SHA"; contains 'Recorded ladder at dev (1/3) for .'
  expect 0 next "$SLUG"; contains 'READY deliver · at dev (1/3): ship to stg'
  expect 0 status; contains 'ladder deliver READY · at dev (1/3)'
  expect 0 status "$SLUG" --json
  printf '%s\n' "$OUTPUT" | python3 -c 'import json,sys; f=json.load(sys.stdin)["features"][0]; s=f["stages"]; assert f["stage"]=="dev" and len(s)==1 and s[0]["stage"]=="dev" and s[0]["sha"]==sys.argv[1] and s[0]["repo"]=="." and s[0]["current"] and s[0]["match"]=="exact" and s[0]["ts"].endswith("Z") and f["state"]=="READY" and f["phase"]=="deliver", f' "$SHA" || fail "status JSON stage: $OUTPUT"
  tail -1 "$F/events.log" | grep -q $'\tship\tdeliver\tdev\t'"$SHA"' . (exact) · checked: git rev-parse HEAD · output: '"$SHA"'$' || fail "ship event: $(tail -1 "$F/events.log")"
  ok 'ship: records the stage in .state and an event; next, status and status JSON show it'
  delivery
  expect 1 close "$SLUG" shipped 'only dev'; contains "stage prd not recorded for .: sdlc.sh ship $SLUG prd"; contains 'or close --at'
  expect 0 ship "$SLUG" stg "$SHA" --checked 'git rev-parse HEAD' --output "$SHA"
  expect 1 close "$SLUG" shipped --at prd 'prd not recorded'; contains 'stage prd not recorded'
  expect 1 close "$SLUG" shipped --at qa 'unknown'; contains "unknown stage 'qa'"
  expect 2 close "$SLUG" dropped --at stg 'dropped has no stage'
  expect 0 close "$SLUG" shipped --at stg 'production is released by the operations team'
  grep -q '^closed: shipped .* production is released by the operations team (closed at stg of dev stg prd)$' ".sdlc/archive/$SLUG/.state" || fail "closed note: $(grep '^closed:' ".sdlc/archive/$SLUG/.state")"
  tail -1 ".sdlc/archive/$SLUG/events.log" | grep -q $'\tclose\tdone\tshipped\t.*(closed at stg of dev stg prd)$' || fail 'close --at event'
  ok 'close shipped with stages: needs the last stage, or --at a recorded stage with its reason in the note and event'
  ready full-ladder 1; evidence; route deliver; delivery
  for stage in dev stg prd; do expect 0 ship "$SLUG" "$stage" "$SHA" --checked 'git rev-parse HEAD' --output "$SHA"; done
  expect 1 ship "$SLUG" dev "$SHA" --checked again --output again; contains 'dev is already recorded for this evidence'
  expect 0 next "$SLUG"; contains 'at prd (3/3): every stage shipped'
  evidence; printf 'more QA output\n' > "$F/logs/S2.txt"; printf '| S2 | PASS | | added | logs/S2.txt |\n' >> "$E"; delivery; route deliver
  expect 0 next "$SLUG"; contains "READY deliver: ship to dev"
  expect 1 close "$SLUG" shipped 'stages were for older evidence'; contains 'stage prd not recorded'
  for stage in dev stg prd; do expect 0 ship "$SLUG" "$stage" "$SHA" --checked 'git rev-parse HEAD' --output "$SHA"; done
  expect 0 close "$SLUG" shipped 'every stage shipped'
  ok 'close shipped after every stage; a new score starts the ladder again'
  mkdir -p svc-a svc-b svc-c; printf a > svc-a/x; printf b > svc-b/x; printf c > svc-c/x; git add svc-a svc-b svc-c; git commit -qm 'two folders, one repository'; SHA=$(git rev-parse HEAD)
  ready mono 1; evidence; replace '/^- Commit:/ {print "- Commit: '"$SHA"' svc-a"; print "- Commit: '"$SHA"' svc-b"; next} {print}' "$E"; route deliver; delivery
  expect 1 ship "$SLUG" dev "$SHA" svc-c --checked 'git rev-parse HEAD' --output "$SHA"; contains "no Commit line for repo 'svc-c'"
  expect 1 ship "$SLUG" dev "$SHA" --checked 'git rev-parse HEAD' --output "$SHA"; contains "no Commit line for repo '.'"
  expect 0 ship "$SLUG" dev "$SHA" svc-b/. --checked 'git rev-parse HEAD' --output "$SHA"; contains 'Recorded mono at dev (1/3) for svc-b/. (exact).'
  tail -1 "$F/events.log" | grep -q $'\tship\tdeliver\tdev\t'"$SHA"' svc-b/. (exact) · ' || fail "ship event names another folder: $(tail -1 "$F/events.log")"
  expect 1 ship "$SLUG" dev "$SHA" svc-a --checked 'git rev-parse HEAD' --output "$SHA"; contains 'dev is already recorded'
  expect 0 next "$SLUG"; contains 'at dev (1/3): ship to stg'
  expect 0 close "$SLUG" shipped --at dev 'monorepo: later stages belong to the release team'
  ok 'stages: Commit lines for folders of one repository share its stage records'
  ready rebind 1; evidence; route deliver
  expect 0 ship "$SLUG" dev "$SHA" --checked 'git rev-parse HEAD' --output "$SHA"
  printf -- '- More: out of scope note\n' >> "$F/PLAN.md"; expect 0 approve plan "$SLUG" --agent 'plan re-approved'
  reviewed "$SLUG" pass 'review again'; route deliver
  expect 0 next "$SLUG"; contains 'READY deliver: ship to dev'
  ok 'stages: a re-approved plan with the same evidence starts the ladder again'
  replace '!/^stages:/ {print}' .sdlc/config.md; printf 'stages: dev, stg, dev\n' >> .sdlc/config.md
  expect 1 next "$SLUG"; contains 'config.md stages: names dev twice'
  expect 1 ship "$SLUG" dev "$SHA" --checked x --output y; contains 'names dev twice'
  replace '!/^stages:/ {print}' .sdlc/config.md; printf 'stages: dev, q?a\n' >> .sdlc/config.md
  expect 1 next "$SLUG"; contains "config.md stages: 'q?a' is not a stage name"
  for raw in 'dev, *' 'dev, `stg`' 'dev, stg # comment'; do
    replace '!/^stages:/ {print}' .sdlc/config.md; printf 'stages: %s\n' "$raw" >> .sdlc/config.md
    expect 1 next "$SLUG"; contains 'is not a stage name'
  done
  for raw in 'dev,,prd' 'dev, stg,' ', dev'; do
    replace '!/^stages:/ {print}' .sdlc/config.md; printf 'stages: %s\n' "$raw" >> .sdlc/config.md
    expect 1 next "$SLUG"; contains 'config.md stages: has an empty item'
  done
  ok 'stages: a stage named twice, or a name with other characters, is refused wherever stages: is read'
}
# A plan that raises a risk flag names how to undo it.
undo_plan() { plan 1; replace '/Risk flags:/ {$0="- Risk flags: migration yes · data deletion no · public API no · security no · infra no"} {print}' "$F/PLAN.md"; [ -z "$1" ] || replace '/Risk flags:/ {print; print "- Undo: '"$1"'"; next} {print}' "$F/PLAN.md"; }
regression_undo() {
  repo regression-undo
  feature undo-missing; expect 0 approve intent "$SLUG" --human 'approved scope'
  undo_plan ''
  expect 1 approve plan "$SLUG" --human 'risk accepted'; contains 'a risk flag says yes (migration yes): add "- Undo:'
  # The agent adds the line, so it is the agent's turn (READY), naming the human approval that follows.
  expect 0 next "$SLUG"; contains 'READY plan: edit PLAN.md: a risk flag says yes (migration yes)'; contains '; plan not approved; then approve plan --human migration yes'
  undo_plan '<flag <name> | revert <what> | config <key> | none — why>'
  expect 1 approve plan "$SLUG" --human 'risk accepted'; contains 'a risk flag says yes'
  for placeholder in 'flag <name>' 'revert <what>' 'config <key>' 'none — <why>'; do
    undo_plan "$placeholder"; expect 1 approve plan "$SLUG" --human 'risk accepted'; contains 'Undo: replace the placeholder'
  done
  for bare in 'none' 'none —' 'none:' 'none--'; do
    undo_plan "$bare"; expect 1 approve plan "$SLUG" --human 'risk accepted'; contains 'Undo: none needs its reason'
  done
  undo_plan 'maybe later'
  expect 1 approve plan "$SLUG" --human 'risk accepted'; contains 'Undo: must start with flag, revert, config or none'
  ok 'undo: a plan with a risk flag yes and no filled Undo: line cannot be approved, and next says so'
  undo_plan 'revert the migration commit and run its down script'
  expect 0 approve plan "$SLUG" --human 'risk and undo accepted'
  feature undo-none; expect 0 approve intent "$SLUG" --human 'approved scope'
  undo_plan 'none — the new column is additive and unused'
  expect 0 approve plan "$SLUG" --human 'risk accepted'
  undo_plan 'none — a<b holds for every row'
  expect 10 next "$SLUG"; contains 'NEEDS-HUMAN plan: PLAN.md changed after approval; approve plan --human migration yes'
  undo_plan 'revert the commit <'
  expect 0 next "$SLUG"; contains 'READY plan: edit PLAN.md: Undo: replace the placeholder'; contains '; PLAN.md changed after approval; then approve plan --human migration yes'
  undo_plan 'none — a<b holds for every row'
  expect 0 approve plan "$SLUG" --human 'risk accepted'
  n=0; for reason in 'none—additive' 'none –additive' 'none--additive' 'none - additive' 'none: additive'; do
    n=$((n+1)); feature "undo-none-$n"; expect 0 approve intent "$SLUG" --human 'approved scope'
    undo_plan "$reason"; expect 0 approve plan "$SLUG" --human 'risk accepted'
  done
  feature undo-flag; expect 0 approve intent "$SLUG" --human 'approved scope'
  undo_plan 'flag new_export off'
  expect 0 approve plan "$SLUG" --human 'risk accepted'
  feature undo-free; expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 1; grep -q 'Undo:' "$F/PLAN.md" && fail 'fixture plan has an Undo line'
  expect 0 approve plan "$SLUG" --agent 'no risk, no undo line'
  ok 'undo: revert, flag and none with a reason pass; a plan with every risk flag no needs no Undo: line'
  # A risk plan approved before the rule (no Undo line): re-approving it is a no-op and the build goes on.
  feature undo-legacy; expect 0 approve intent "$SLUG" --human 'approved scope'
  undo_plan 'revert the change commit'; expect 0 approve plan "$SLUG" --human 'risk accepted'
  replace '!/^- Undo:/ {print}' "$F/PLAN.md"; old=$(sha_of "$F/PLAN.md")
  replace '/^plan: / {sub(/^plan: [0-9a-f]+/,"plan: '"$old"'")} {print}' "$F/.state"
  expect 0 approve plan "$SLUG" --human 'risk accepted again'; contains 'plan already approved'
  expect 0 next "$SLUG"; contains 'READY build'
  for i in 1 2 3; do reviewed "$SLUG" fail "finding $i"; done
  # The human cannot approve until the line is there: the agent's turn, not an approval request.
  expect 0 next "$SLUG"; contains 'READY build: edit PLAN.md: a risk flag says yes (migration yes)'; contains '; stopped for the human: 3 review FAILs'; contains 'then approve plan --human migration yes'
  ok 'undo: a risk plan approved before the rule stays approved; a stop names the missing Undo line'
}
# A stage sha may contain the verified Commit (a --no-ff promotion merge), and a repository is the same in
# every worktree: a Commit made in a worktree ships from the main checkout, also after the worktree is gone.
regression_stagerepos() {
  repo regression-stagerepos
  printf 'stages: dev, stg, prd\n' >> .sdlc/config.md
  printf 'worktrees/\n' >> .git/info/exclude
  git worktree add -q -b ticket worktrees/ticket; WT=worktrees/ticket
  printf 'ticket change\n' >> "$WT/README"; git -C "$WT" commit -qam 'ticket change'; SHA=$(git -C "$WT" rev-parse HEAD)
  ready wt 1; evidence; replace '/^- Commit:/ {$0=$0" worktrees/ticket"} {print}' "$E"; route deliver
  grep -q "^repo: $(cd .git && pwd -P)"$'\t\tworktrees/ticket$' "$F/.state" || fail "score did not store the Commit's repository: $(grep '^repo:' "$F/.state")"
  # Promotion: dev gets other work, then a --no-ff merge of the ticket branch.
  git checkout -q -b dev; printf 'other work\n' > other.txt; git add other.txt; git commit -qm 'other work on dev'
  git merge -q --no-ff -m 'promote ticket to dev' ticket; DEV=$(git rev-parse HEAD); git checkout -q main
  # Revert the change on top of the promotion: the merge still contains the Commit but no longer has it.
  git checkout -q -b reverted dev; git revert --no-edit "$SHA" > /dev/null; REVERTED=$(git rev-parse HEAD); git checkout -q main
  expect 1 ship "$SLUG" dev "$REVERTED" . --checked 'git rev-parse reverted' --output "$REVERTED"; contains "stage commit $REVERTED no longer has the verified change of $SHA: reverted by $REVERTED"
  expect 0 ship "$SLUG" dev "$DEV" . --checked 'git rev-parse dev' --output "$DEV"; contains 'Recorded wt at dev (1/3) for . (contains).'
  # A record in another field count (an earlier pre-release format) is ignored.
  printf 'stage: dev\t%s\tts\tbind\tid\t.\n' "$DEV" >> "$F/.state"
  expect 0 status "$SLUG" --json
  printf '%s\n' "$OUTPUT" | python3 -c 'import json,sys; s=json.load(sys.stdin)["features"][0]["stages"]; assert [(x["stage"],x["match"],x["repo"]) for x in s]==[("dev","contains",".")], s' || fail "stages match: $OUTPUT"
  ok 'ship: a merge that contains the verified Commit is recorded as contains, from the main checkout of the worktree it was made in; a later revert of the change is refused; an odd-sized record is ignored'
  # On a case-insensitive file system, the same checkout typed in other letter case is the same repository.
  up=$(dirname "$PWD")/$(basename "$PWD" | tr '[:lower:]' '[:upper:]')
  if [ -d "$up" ] && [ "$up" != "$PWD" ]; then
    git checkout -q -b dev2 dev; git commit -q --allow-empty -m 'another promotion'; DEV2=$(git rev-parse HEAD); git checkout -q main
    home=$PWD; cd "$up"; expect 1 ship "$SLUG" dev "$DEV2" . --checked x --output y; contains 'dev is already recorded'; cd "$home"
    ok 'ship: the checkout typed in another letter case is the same repository'
  else printf 'skip: the file system is case-sensitive\n'; fi
  mkdir -p elsewhere; git -C elsewhere -c init.defaultBranch=main init -q; printf 'elsewhere/\n' >> .git/info/exclude
  git -C elsewhere -c user.name=t -c user.email=t@t.invalid commit -q --allow-empty -m 'other repository'
  expect 1 ship "$SLUG" stg "$(git -C elsewhere rev-parse HEAD)" elsewhere --checked x --output y; contains "no Commit line for repo 'elsewhere'"
  ok 'ship: a folder of another repository is still refused'
  git worktree remove --force "$WT"; [ ! -d "$WT" ] || fail 'worktree not removed'
  expect 0 check ship "$SLUG"; contains 'GATE OPEN'
  git checkout -q -b stg; git merge -q --no-ff -m 'promote dev to stg' dev; STG=$(git rev-parse HEAD); git checkout -q main
  expect 0 ship "$SLUG" stg "$STG" . --checked 'git rev-parse stg' --output "$STG"; contains '(contains)'
  expect 0 next "$SLUG"; contains 'at stg (2/3): ship to prd'
  printf '## Shipping\n- Ship to: local\n- Shipped: %s\n- Checked with: git rev-parse ticket\n- Output: %s\n- Memory: none — fixture\n' "$SHA" "$SHA" >> "$E"
  expect 0 close "$SLUG" shipped --at stg 'production is released by another team'; contains 'Archived wt'
  ok 'ship, check ship and close: once the worktree is gone, the stored repository lets the main checkout check, ship the next stage and close'
  # The verified Commit's object is gone (its branch deleted and pruned): say so, not "tree differs".
  git worktree add -q -b lost worktrees/lost; printf 'lost\n' >> worktrees/lost/README; git -C worktrees/lost commit -qam 'lost change'; LOST=$(git -C worktrees/lost rev-parse HEAD)
  ready lost 1; evidence; replace '/^- Commit:/ {$0="- Commit: '"$LOST"' worktrees/lost"} {print}' "$E"; route deliver
  git worktree remove --force worktrees/lost; git update-ref -d refs/heads/lost; rm -f ".git/objects/${LOST:0:2}/${LOST:2}"
  expect 1 ship "$SLUG" dev "$DEV" . --checked x --output y; contains "verified Commit $LOST is not in this repository"
  ok 'ship: a verified Commit missing from the repository is named as such'
  ready gone 1; evidence; replace '/^- Commit:/ {$0=$0" gone-tree"} {print}' "$E"
  expect 1 score "$SLUG"; contains "Commit path 'gone-tree' is not a directory"
  ok 'score still needs every Commit folder to exist'
}
# contains is a patch-presence check: the Commit's change must reverse-apply onto the stage commit.
# promote <branch> <commit>: a branch from main with other work, then a --no-ff merge of <commit>; prints its sha.
promote() { git checkout -q -b "$1" main; printf 'other %s\n' "$1" > "other-$1.txt"; git add "other-$1.txt"; git commit -qm "other work on $1"; git merge -q --no-ff -m "promote to $1" "$2"; git rev-parse HEAD; git checkout -q main; }
contains_slug() { ready "$1" 1; evidence; [ -z "${2:-}" ] || replace '/^- Commit:/ {$0=$0" '"$2"'"} {print}' "$E"; route deliver; }
regression_contains() {
  repo regression-contains
  printf 'stages: dev, stg, prd\n' >> .sdlc/config.md
  mkdir -p app/sub; seq 1 40 > app/sub/config.txt; git add app; git commit -qm 'app config'; git branch -q base
  # A ticket edits line 5; QA verifies it at the tip of its branch, checked out on main.
  git checkout -q -b t1 base; sed 's/^5$/five/' app/sub/config.txt > x && mv x app/sub/config.txt; git commit -qam 'ticket edits line 5'; C1=$(git rev-parse HEAD)
  git checkout -q main; git merge -q --ff-only t1; SHA=$C1
  contains_slug sub app/sub
  # Another ticket later edits line 35 of the same file on dev: the verified hunk is still there.
  DEV=$(promote dev "$C1"); git checkout -q dev; sed 's/^35$/thirty-five/' app/sub/config.txt > x && mv x app/sub/config.txt; git commit -qam 'other ticket, same file'; DEV=$(git rev-parse HEAD); git checkout -q main
  expect 0 ship "$SLUG" dev "$DEV" app/sub --checked x --output y; contains '(contains)'
  ok 'contains: a later edit to another hunk of the same file is accepted'
  # Reverted on stg, shipped from the subfolder the Commit names: refused (paths are repository-relative).
  git checkout -q -b stg dev; git revert --no-edit "$C1" > /dev/null; STG=$(git rev-parse HEAD); git checkout -q main
  expect 1 ship "$SLUG" stg "$STG" app/sub --checked x --output y; contains "stage commit $STG no longer has the verified change of $C1: reverted by $STG"
  ok 'contains: a revert is refused, also when shipped from a subfolder'
  # A promotion branch that rewrote the line right before the verified hunk (a context line) still holds it.
  CTX=$(promote ctx "$C1"); git checkout -q ctx; sed 's/^4$/four-on-ctx/' app/sub/config.txt > x && mv x app/sub/config.txt; git commit -qam 'neighbour line on ctx'; CTX=$(git rev-parse HEAD); git checkout -q main
  expect 0 ship "$SLUG" stg "$CTX" app/sub --checked x --output y; contains '(contains)'
  ok 'contains: an edit to the line next to the verified hunk on the promotion branch is accepted'
  # The verified Commit is a merge: its change is the diff to its first parent.
  git checkout -q -b t2 main; git checkout -q -b side main; printf 'side\n' > side.txt; git add side.txt; git commit -qm 'side work'
  git checkout -q t2; git merge -q --no-ff -m 'merge side into the ticket' side; C2=$(git rev-parse HEAD); git checkout -q main; git merge -q --ff-only t2; SHA=$C2
  contains_slug merged
  D2=$(promote dev2 "$C2"); expect 0 ship "$SLUG" dev "$D2" --checked x --output y; contains '(contains)'
  ok 'contains: a merge Commit is checked against its first parent'
  # Spaces (and, where the file system allows it, a newline) in paths; and a large change, all through a pipe.
  git checkout -q -b t3 main; mkdir -p 'dir with space'; printf 'a\n' > 'dir with space/a b.txt'
  # Git for Windows can create such a file but not add it by that name: then the newline case is skipped.
  nl=$(printf 'new\nline.txt'); if printf 'x\n' > "$nl" 2>/dev/null && git add -- "$nl" 2>/dev/null; then :; else rm -f -- "$nl" 2>/dev/null || :; nl=; fi
  i=0; mkdir -p many; while [ "$i" -lt 500 ]; do printf '%s\n' "$i" > "many/f$i.txt"; i=$((i+1)); done
  git add -A 'dir with space' many ${nl:+"$nl"}; git commit -qm 'odd paths and 500 files'; C3=$(git rev-parse HEAD); git checkout -q main; git merge -q --ff-only t3; SHA=$C3
  contains_slug odd
  D3=$(promote dev3 "$C3"); expect 0 ship "$SLUG" dev "$D3" --checked x --output y; contains '(contains)'
  git checkout -q -b rev3 "$D3"; git rm -q 'dir with space/a b.txt'; git commit -qm 'drop the spaced file'; R3=$(git rev-parse HEAD); git checkout -q main
  expect 0 ship "$SLUG" stg "$R3" --checked x --output y; contains '(contains-edited)'
  # Reverting the merge that promoted the Commit is a revert of the Commit too.
  git checkout -q -b prd3 "$C3^"; printf 'prd\n' > prd3.txt; git add prd3.txt; git commit -qm 'prd work'; git merge -q --no-ff -m 'promote to prd3' "$C3"; PM=$(git rev-parse HEAD)
  git revert --no-edit -m 1 "$PM" > /dev/null; P3=$(git rev-parse HEAD); git checkout -q main
  expect 1 ship "$SLUG" prd "$P3" --checked x --output y; contains "no longer has the verified change of $C3: reverted by $P3"
  ok "contains: paths with spaces${nl:+ and a newline} and a 500-file change go through a pipe; a later removal of one file is contains-edited; reverting the promoting merge is refused"
}
# A root commit as the verified Commit is compared with the empty tree; an old git that echoes
# --path-format back still yields the repository identity.
regression_rootcommit() {
  local oldpath real
  repo regression-rootcommit
  printf 'stages: dev, stg, prd\n' >> .sdlc/config.md
  [ -z "$(git rev-list --parents -n 1 HEAD | awk '{print $2}')" ] || fail 'fixture HEAD is not a root commit'
  ready root 1; evidence; route deliver
  git checkout -q -b dev; printf 'dev work\n' > dev.txt; git add dev.txt; git commit -qm 'dev work'; git checkout -q main
  expect 0 ship "$SLUG" dev "$(git rev-parse dev)" --checked x --output y; contains '(contains)'
  ok 'contains: a root Commit is compared with the empty tree'
  mkdir -p "$TMP/oldgit"; real=$(command -v git)
  printf '#!/usr/bin/env bash\nargs=()\nfor a in "$@"; do if [ "$a" = --path-format=absolute ]; then printf "%%s\\n" "$a"; else args+=("$a"); fi; done\nexec "%s" "${args[@]}"\n' "$real" > "$TMP/oldgit/git"; chmod +x "$TMP/oldgit/git"
  oldpath=$PATH; PATH="$TMP/oldgit:$PATH"
  [ "$(git rev-parse --path-format=absolute --git-common-dir | head -1)" = --path-format=absolute ] || fail 'fake old git does not echo the flag'
  ready oldgit 1; evidence; expect 0 score "$SLUG"; PATH=$oldpath
  grep -q "^repo: $(cd .git && pwd -P)"$'\t\t'".$" "$F/.state" || fail "old git identity: $(grep '^repo:' "$F/.state")"
  ok 'identity: a git that echoes --path-format back falls back to the relative common dir'
}
# config.md artifacts: untracked build outputs the dirty check leaves out, each named in a warning. A tracked
# or modified file under the same path still counts, and without the key an untracked output is dirty.
regression_artifacts() {
  repo regression-artifacts
  mkdir -p dist-dev; printf 'kept\n' > dist-dev/tracked.txt; git add dist-dev; git commit -qm 'tracked file under an artifact path'; SHA=$(git rev-parse HEAD)
  printf 'artifacts: dist-dev/, *.lcov # build outputs\n' >> .sdlc/config.md
  ready artifacts 1; evidence
  printf 'bundle\n' > dist-dev/app.js; printf 'y\n' > top.lcov
  route deliver; contains 'ignoring untracked build artifacts in'; contains 'dist-dev/app.js'; contains 'top.lcov'
  case "$OUTPUT" in *'dirty tree'*) fail "artifacts counted as dirty: $OUTPUT";; esac
  ok 'artifacts: untracked outputs matching it are left out of the dirty check, named in one warning'
  printf 'changed\n' >> dist-dev/tracked.txt
  expect 1 score "$SLUG"; contains 'dirty tree'; contains 'dist-dev/tracked.txt'
  git checkout -q dist-dev/tracked.txt; printf 'source\n' > new.txt
  expect 1 score "$SLUG"; contains 'dirty tree'; contains 'new.txt'
  rm new.txt
  ok 'artifacts: a modified tracked file under it and an untracked source file stay dirty'
  feature artifacts-uncommitted
  expect 0 approve intent "$SLUG" --human 'approved scope'
  plan 1; expect 0 approve plan "$SLUG" --agent reviewed
  printf 'reviewed change\n' >> README
  reviewed "$SLUG" pass --uncommitted 'reviewed beside build outputs'; contains 'Uncommitted changes are bound'
  git commit -qam 'commit the reviewed change'; SHA=$(git rev-parse HEAD)
  evidence; route deliver
  ok 'artifacts: review --uncommitted leaves them out of the bound change, so the reviewed commit matches'
  replace '!/^artifacts:/' .sdlc/config.md
  expect 1 score "$SLUG"; contains 'dirty tree'; contains 'dist-dev/app.js'
  case "$OUTPUT" in *'ignoring untracked'*) fail "warned without artifacts: $OUTPUT";; esac
  ok 'artifacts: without the key an untracked build output is dirty, as before'
}
regression_units() {
  repo regression-units
  expect 0 new first
  mkdir -p .sdlc/work/factory-unit/jira/draft
  printf 'keep this draft\n' > .sdlc/work/factory-unit/jira/draft/comment.md
  expect 0 status factory-unit; contains 'factory-unit intent READY not started: sdlc.sh new factory-unit'
  expect 0 status --json factory-unit
  printf '%s\n' "$OUTPUT" | python3 -c '
import json, sys
f, = json.load(sys.stdin)["features"]
assert (f["phase"], f["state"], f["action"]) == ("intent", "READY", "not started: sdlc.sh new factory-unit"), f
assert f["parent"] is None and f["follow_ups"] == [], f
  ' || fail "artifact-only status JSON: $OUTPUT"
  expect 0 new factory-unit
  for file in .state intent.md events.log; do assert_file ".sdlc/work/factory-unit/$file"; done
  [ -d .sdlc/work/factory-unit/refs ] && [ -d .sdlc/work/factory-unit/logs ] || fail 'adopted unit missing kit directories'
  [ "$(cat .sdlc/work/factory-unit/jira/draft/comment.md)" = 'keep this draft' ] || fail 'adoption changed the draft'
  expect 0 status factory-unit; contains 'O1 line (done when)'; case "$OUTPUT" in *'not started'*) fail 'adopted unit still shows not started';; esac
  ok 'new adopts an artifact-only folder without replacing files; text and JSON show it as not started before adoption'
  for file in intent.md plan.md PLAN.md spec.md progress.md evidence.md summary.md \
              map.md origin.md deviations.md harvest.md delivery.md qa-guide.md verify.md \
              baseline.txt approvals scratch CLOSED checkpoint.md verify-receipt.md; do
    mkdir -p .sdlc/work/legacy-doc
    printf 'legacy contents\n' > ".sdlc/work/legacy-doc/$file"
    expect 0 status legacy-doc; contains 'legacy-doc legacy BLOCKED legacy v0 feature'
    expect 1 new legacy-doc; contains 'feature already exists: legacy-doc'
    [ "$(cat ".sdlc/work/legacy-doc/$file")" = 'legacy contents' ] || fail 'new overwrote a legacy document'
    rm ".sdlc/work/legacy-doc/$file"
  done
  rmdir .sdlc/work/legacy-doc
  ok 'each legacy document still blocks new and status reports legacy'
  expect 2 new follow-up --from absent-parent; contains 'feature not found: absent-parent'
  [ ! -e .sdlc/work/follow-up ] || fail 'new with a missing parent created a folder'
  expect 2 new follow-up --from
  expect 1 new first --from absent-parent; contains 'feature already exists: first'
  replace '/^- Source:/ {$0="- Source: [request](https://example.invalid/request#details)"} {print}' .sdlc/work/first/intent.md
  mkdir -p .sdlc/work/follow-up/jira-ack-draft
  expect 0 new follow-up --from first
  [ -d .sdlc/work/follow-up/jira-ack-draft ] || fail 'follow-up adoption removed the draft directory'
  grep -Fxq -- '- Follows: first' .sdlc/work/follow-up/intent.md || fail 'follow-up intent is missing parent'
  grep -Fxq -- '- Source: [request](https://example.invalid/request#details)' .sdlc/work/follow-up/intent.md || fail 'follow-up intent is missing the parent Source'
  grep -q $'\tnew\tintent\tcreated\tadopted; Follows: first$' .sdlc/work/follow-up/events.log || fail 'new event is missing the parent'
  replace 'NR==2 {print "<!--\n- Follows: in-comment\n-->\n```md\n- Follows: in-fence\n```"} {print}' .sdlc/work/follow-up/intent.md
  expect 0 status follow-up; contains 'follows=first'
  expect 0 status first; contains 'follow-ups=follow-up'
  expect 0 status --json
  printf '%s\n' "$OUTPUT" | python3 -c '
import json, sys
f = {row["slug"]: row for row in json.load(sys.stdin)["features"]}
assert f["first"]["parent"] is None and f["first"]["follow_ups"] == ["follow-up"], f
assert f["follow-up"]["parent"] == "first" and f["follow-up"]["follow_ups"] == [], f
  ' || fail "follow-up links in status JSON: $OUTPUT"
  expect 0 close follow-up dropped 'follow-up recorded'
  expect 1 new follow-up; contains 'feature already exists: follow-up'
  replace '/^- Source:/ {$0="- Source: <https://example.invalid/follow-up>"} {print}' .sdlc/archive/follow-up/intent.md
  expect 0 new next-follow-up --from follow-up
  grep -Fxq -- '- Source: <https://example.invalid/follow-up>' .sdlc/work/next-follow-up/intent.md || fail 'follow-up intent is missing the archived parent Source'
  expect 0 status first; contains 'follow-ups=follow-up'
  expect 0 status follow-up --json
  printf '%s\n' "$OUTPUT" | python3 -c '
import json, sys
f, = json.load(sys.stdin)["features"]
assert f["state"] == "DONE" and f["parent"] == "first" and f["follow_ups"] == ["next-follow-up"], f
  ' || fail "archived follow-up links in status JSON: $OUTPUT"
  ok 'new --from rejects a missing parent, copies Source, logs the link, and reports links across work and archive'
}
regression_no_change() {
  mkdir "$TMP/no-change"; cd "$TMP/no-change"
  expect 0 init
  expect 0 dream --check; contains 'not due: 0/3 closes since the start'
  expect 2 dream --force --check
  expect 0 dream --force; contains 'Slugs closed since: none'; contains 'Dream recorded through the start: no slugs.'
  assert_file .sdlc/memory/.dream-state

  printf 'stages: dev, production\n' >> .sdlc/config.md
  feature investigate
  expect 2 close "$SLUG" shipped --no-change
  expect 2 close "$SLUG" shipped --at dev --no-change reason
  expect 2 close "$SLUG" shipped --no-change --at
  expect 1 close "$SLUG" shipped --no-change reason; contains 'needs intent.md and evidence.md'
  E=$F/evidence.md
  printf '## Answer\n---\n- Memory: none — no new rule\n' > "$E"
  expect 1 close "$SLUG" shipped --no-change reason; contains 'needs a current deliver route or an Investigation or Answer'
  printf -- '- Shipped: 0123456 .\n' >> "$E"
  expect 1 close "$SLUG" shipped --no-change reason; contains 'cannot include Shipped: or Delivered:'
  printf '## Investigation\nThe existing output answers the question.\n' > "$E"
  expect 1 close "$SLUG" shipped --no-change reason; contains 'needs a Memory: line'
  printf -- '- Memory: none\n' >> "$E"
  expect 1 close "$SLUG" shipped --no-change reason; contains 'none needs its reason'
  printf -- '- **Commit:** 0123456 .\n' >> "$E"
  expect 1 close "$SLUG" shipped --no-change reason; contains 'cannot include Commit:'
  [ ! -e ".sdlc/archive/$SLUG" ] && [ -f "$F/.state" ] || fail 'a refused close moved the feature'
  printf '## Answer\nThe existing output answers the question.\n- Memory: none — no new rule\n' > "$E"
  cp "$F/.state" "$TMP/no-change.state"
  replace '/^fails:/ {$0="fails: 3"} {print}' "$F/.state"
  expect 1 close "$SLUG" shipped --no-change 'Already supported'; contains 'stopped for the human: 3 review FAILs'; contains 'resume with approve plan --human'
  assert_file "$F/.state"
  cp "$TMP/no-change.state" "$F/.state"
  printf 'route: human fixture 0 2 Human review required\n' >> "$F/.state"
  expect 1 close "$SLUG" shipped --no-change 'Already supported'; contains 'stopped for the human: Human review required'
  cp "$TMP/no-change.state" "$F/.state"
  expect 0 close "$SLUG" shipped --no-change 'Already supported'; contains 'Archived investigate (shipped).'
  F=.sdlc/archive/$SLUG
  assert_file "$F/intent.md"; assert_file "$F/evidence.md"
  case "$(state closed)" in 'shipped '*' (no-change) Already supported') :;; *) fail "unexpected close state: $(state closed)";; esac
  expect 0 status "$SLUG" --json; contains '"state":"DONE"'; contains '(no-change) Already supported'
  ok 'close --no-change archives a verified answer without git or stage records and refuses Commit lines'

  expect 0 dream --check; contains 'not due: 1/3 closes'
  expect 0 dream --force; contains 'investigate (shipped'; contains ': investigate.'
  grep -Fxq 'slugs: investigate' .sdlc/memory/.dream-state || fail 'dream --force did not advance the cursor'
  expect 0 dream --check; contains 'not due: 0/3 closes'

  # A close can reach the archive after the scan, even with the same timestamp.
  cursor=$(awk '/^last: /{print $2}' .sdlc/memory/.dream-state)
  mkdir .sdlc/archive/same-second
  printf 'closed: dropped %s archived after the snapshot\n' "$cursor" > .sdlc/archive/same-second/.state
  expect 0 dream --check; contains 'not due: 1/3 closes'
  expect 0 dream --force; contains "same-second (dropped $cursor)"
  expect 0 dream --force; contains 'Slugs closed since: none'
  expect 0 dream --check; contains 'not due: 0/3 closes'
  mv .sdlc/memory .sdlc/memory-backup
  expect 1 dream --force; contains 'no memory folder'
  ok 'dream --force records the brief below the threshold and requires a memory folder'
}
run_regressions() {
  case "$1" in
    stop) regression_stop;; scenarios) regression_scenarios;; delivery) regression_delivery;; review) regression_review;; other) regression_other;;
    init) regression_init;; ultra) regression_ultra;; round2-[abcde]) regression_round2 "${1#round2-}";; round3) regression_round3;;
    repos) regression_repos;; cells) regression_cells;; paths) regression_paths;; uncommitted) regression_uncommitted;;
    nested) regression_nested;; interrupt) regression_interrupt;; scoped) regression_scoped;; fingerprint) regression_fingerprint;; optin) regression_optin;;
    reposflag) regression_reposflag;; carry) regression_carry;; target) regression_target;; clarity) regression_clarity;; labels) regression_labels;; sha) regression_sha;; ship) regression_ship;; memory) regression_memory;;
    events) regression_events;; stats) regression_stats;; stages) regression_stages;; stagerepos) regression_stagerepos;; contains) regression_contains;; rootcommit) regression_rootcommit;; undo) regression_undo;; artifacts) regression_artifacts;;
    units) regression_units;; no-change) regression_no_change;;
    all) regression_units; regression_no_change; regression_stop; regression_scenarios; regression_delivery; regression_review; regression_other; regression_init; regression_ultra
      for round2 in a b c d e; do regression_round2 "$round2"; done; regression_round3
      regression_repos; regression_cells; regression_paths; regression_uncommitted; regression_nested; regression_interrupt; regression_scoped; regression_fingerprint; regression_optin
      regression_reposflag; regression_carry; regression_target; regression_clarity; regression_labels; regression_sha; regression_ship; regression_memory
      regression_events; regression_stats; regression_stages; regression_stagerepos; regression_contains; regression_rootcommit; regression_undo; regression_artifacts;;
    *) fail "unknown regression group: $1";;
  esac
}
if [ "$#" -gt 0 ]; then
  [ "$#" -eq 1 ] || fail 'selftest accepts one regression group'
  run_regressions "$1"
  printf 'PASS: %s checks\n' "$COUNT"
  exit
fi
# The Windows runner spends most of its time starting Git Bash processes.
# Run the independent Node suite alongside the shell fixtures. The shell
# lock tests use bare wait, so record success separately from the job table.
todo_tests() { (cd "$KIT" && exec node --test "$KIT"/tests/todo*.test.mjs "$KIT"/tests/site*.test.mjs); }
todo_pid=
if [ "${RUNNER_OS:-}" = Windows ] && command -v node >/dev/null 2>&1; then
  (todo_tests && touch "$TMP/todo.passed") > "$TMP/todo.log" 2>&1 &
  todo_pid=$!
  trap 'wait "$todo_pid" 2>/dev/null || :; rm -rf "$TMP"' EXIT
fi
run_regressions all

# One memory folder: init names .sdlc/memory, an older knowledge: line still
# names the folder, and a default folder that is not the configured one is
# reported instead of silently ignored (a rewritten config once hid a v0
# store's .sdlc/memory this way).
repo memory-folder
expect 0 init
grep -q '^memory: \.sdlc/memory$' .sdlc/config.md || fail 'init writes memory: .sdlc/memory'
[ -d .sdlc/memory ] || fail 'init creates .sdlc/memory'
expect 0 status
case "$OUTPUT" in *'is not the memory folder'*) fail "no stray folder, yet: $OUTPUT";; esac
mkdir .sdlc/knowledge
expect 0 status
contains '.sdlc/knowledge is not the memory folder (.sdlc/memory)'
awk '/^memory:/ {print "knowledge: .sdlc/knowledge"; next} {print}' .sdlc/config.md > "$TMP/memory-config" && mv "$TMP/memory-config" .sdlc/config.md
rmdir .sdlc/memory
expect 0 status
case "$OUTPUT" in *'is not the memory folder'*) fail "older knowledge: line not read: $OUTPUT";; esac
mkdir .sdlc/memory
expect 0 status
contains '.sdlc/memory is not the memory folder (.sdlc/knowledge)'
ok 'memory folder: init default, older knowledge: line, stray default folder reported'

cd "$KIT"
if command -v node >/dev/null 2>&1; then
  if [ -n "$todo_pid" ]; then
    wait
    cat "$TMP/todo.log"
    [ -f "$TMP/todo.passed" ] || fail 'to-do node tests failed'
  else
    todo_tests || fail 'to-do node tests failed'
  fi
  ok 'to-do node tests'
else
  skip 'node is unavailable for to-do tests'
fi
[ ! -f todo/AGENT.md ] || [ "$(wc -w < todo/AGENT.md)" -le 600 ] || fail 'todo/AGENT.md exceeds 600 words'
# The dreamer is not loaded in any phase; like todo/AGENT.md it has its own budget.
[ "$(wc -w < roles/dreamer.md)" -le 300 ] || fail 'roles/dreamer.md exceeds 300 words'
words=$(ls SKILL.md phases/*.md roles/*.md templates/*.md | grep -v '^roles/dreamer\.md$' | while IFS= read -r f; do cat "$f"; done | wc -w | tr -d ' ')
[ "$words" -le 6000 ] || fail "prompt total $words words > 6000"
for phase in intent plan build evidence; do
  case "$phase" in
    intent) files='phases/1-intent.md templates/intent.md templates/config.md' ;;
    plan) files='phases/2-plan.md roles/scout.md roles/reviewer.md templates/PLAN.md templates/ref.md' ;;
    build) files='phases/3-build.md roles/reviewer.md' ;;
    evidence) files='phases/4-evidence.md roles/qa.md templates/evidence.md' ;;
  esac
  words=$(cat SKILL.md $files | wc -w | tr -d ' ')
  [ "$words" -le 2500 ] || fail "$phase load $words words > 2500"
  ok "$phase prompt load <= 2500 words ($words)"
done
assert_file "$SDLC"
[ "$(wc -l < "$SDLC")" -le 600 ] || fail 'sdlc.sh exceeds 600 lines'
ok 'all prompts <= 6000 words; sdlc.sh <= 600 lines'
# The public-trace guard: a match fails (1), no match passes (0), a bad pattern is an error (2), never a silent pass.
if git -C "$KIT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  printf 'a(\n' > "$TMP/trace-bad"; printf 'zz-never-%s\n' 'there-q9' > "$TMP/trace-miss"; printf 'sdlc-kit\n' > "$TMP/trace-hit"
  for case in bad:2 miss:0 hit:1; do
    rc=0; bash tests/public-trace.sh "$TMP/trace-${case%%:*}" >/dev/null 2>&1 || rc=$?
    [ "$rc" -eq "${case#*:}" ] || fail "public-trace with a ${case%%:*} pattern exited $rc, expected ${case#*:}"
  done
  ok 'public-trace: a match fails, no match passes, a bad pattern is an error'
else
  printf 'skip: public-trace needs a git checkout of the kit\n'
fi
# bash 3.2 (macOS /bin/bash) writes each here-string to a temp file and deletes it; where file deletion is slow
# that costs seconds each, and `status` ran eight of them. Feed read from `< <(printf ...)` instead.
if grep -n '<<<' "$SDLC"; then fail 'sdlc.sh uses a here-string'; fi
ok 'sdlc.sh uses no here-string'
awk 'NR==1 && $0!="---" {exit 1} NR>1 && $0=="---" {exit !(name && description)} /^name: sdlc-kit$/ {name=1} /^description: .+/ {description=1}' SKILL.md || fail 'invalid SKILL frontmatter'
paths=$(awk '{line=$0; while (match(line,/`(phases|roles|templates)\/[^`]+`/)) {print substr(line,RSTART+1,RLENGTH-2); line=substr(line,RSTART+RLENGTH)}}' SKILL.md phases/*.md roles/*.md)
while IFS= read -r path; do [ -e "$path" ] || fail "missing linked path $path"; done <<DOC
$paths
DOC
ok 'SKILL frontmatter and every linked phase/role/template path'
cd "$TMP"
expect 0 help
expect 0
expect 0 --version
[ "$OUTPUT" = "$(cat "$KIT/VERSION")" ] || fail 'version differs from VERSION'
expect 2 status
contains 'sdlc:'
expect 2 new '../unsafe'
expect 2 unknown
ok 'help, version, missing store and usage errors'
repo 'project with spaces'
assert_file .sdlc/config.md
[ -d .sdlc/work ] && [ -d .sdlc/archive ] && [ -d .sdlc/memory ] || fail 'init directories'
exclude=$(git rev-parse --git-path info/exclude)
contains "Ignored .sdlc/ in $exclude (this clone only; no tracked file changed)."
[ ! -e .gitignore ] || fail 'init created .gitignore'
case "$(cat .sdlc/config.md)" in *"kit: $KIT"*) ;; *) fail 'init kit path';; esac
cp .sdlc/config.md "$TMP/config.before"
expect 0 init --memory ignored
cmp .sdlc/config.md "$TMP/config.before" || fail 'second init overwrote config'
[ "$(awk '$0=="/.sdlc" {n++} END {print n+0}' "$exclude")" -eq 1 ] || fail 'two inits must append one exclude entry'
[ ! -e .gitignore ] && [ -z "$(git status --porcelain)" ] || fail 'second init changed the working tree'
expect 0 new first
F=$PWD/.sdlc/work/first; SLUG=first
assert_file "$F/.state"
assert_file "$F/intent.md"
[ -d "$F/refs" ] && [ -d "$F/logs" ] || fail 'new directories'
case "$(cat "$F/intent.md")" in *'<slug>'*) fail 'unreplaced slug';; esac
expect 0 next first; contains 'O1 line (done when); Ship to (under Shipping) must be'
[ "$(awk '/Date:/ {print $3}' "$F/intent.md")" = "$(date +%Y-%m-%d)" ] || fail 'new date'
expect 1 new first; contains 'feature already exists: first'
for bad in '../escape' 'Bad' '-bad' 'bad space' ''; do expect 2 new "$bad"; done
long=$(printf '%081d' 0); expect 2 new "$long"
expect 0 next first; contains 'READY intent'
expect 1 approve intent first --human approved
intent
expect 10 next first; contains 'NEEDS-HUMAN intent'
expect 1 approve intent first --agent checked
expect 2 approve intent first --human ''
expect 2 approve intent first --human yes --agent yes
ok 'init/new, duplicate and invalid slugs, default human intent gate'
for v in 'none (all six areas clear; nothing open)' 'None — every area was settled' 'None.'; do
  V=$v replace ' /^- none/ {$0="- " ENVIRON["V"]} {print}' "$F/intent.md"
  expect 10 next first; case "$OUTPUT" in *"$v"*) fail "none with a reason read as an open question: $v";; esac
  V=$v replace ' $0=="- " ENVIRON["V"] {$0="- none"} {print}' "$F/intent.md"
done
replace ' /^- none$/ {$0="- Which output format?"} {print}' "$F/intent.md"
expect 10 next first; contains 'Which output format?'
replace ' /^- Which output format\?$/ {$0="- none"} {print}' "$F/intent.md"
ok 'a blocking question of none with a reason is answered; a real question stays open'
replace ' /- none/ {$0="- not resolved: x"} {print}' "$F/intent.md"
expect 1 approve intent first --human approved
expect 10 next first
contains 'NEEDS-HUMAN intent'
replace ' /not resolved:/ {$0="1. Which output?\n   -- resolved: plain text"} {print}' "$F/intent.md"
expect 0 approve intent first --human $'approved\nby the user'
expect 0 check intent first; contains 'GATE OPEN'
cp "$F/.state" "$TMP/state.before"
expect 0 approve intent first --human again; contains 'already approved'
cmp "$F/.state" "$TMP/state.before" || fail 'repeat intent approval changed state'
printf '\nChanged intent\n' >> "$F/intent.md"
expect 1 check intent first; contains 'changed after approval'
expect 1 check plan first; contains 'GATE CLOSED'
intent
awk '{printf "%s\r\n",$0}' "$F/intent.md" > "$TMP/crlf"
mv "$TMP/crlf" "$F/intent.md"
expect 0 approve intent first --human 'CRLF reviewed'
ok 'unresolved questions, continuation resolution, approval idempotence and CRLF'
plan 1
cp "$F/PLAN.md" "$TMP/plan.valid"
for invalid in risk coverage placeholder must duplicate; do
  cp "$TMP/plan.valid" "$F/PLAN.md"
  case "$invalid" in
    risk) replace '!/Risk flags:/ {print}' "$F/PLAN.md" ;;
    coverage) replace '{gsub(/yes \| O1/,"no | O1"); print}' "$F/PLAN.md" ;;
    placeholder) replace '{gsub(/operator/,"<who>"); print}' "$F/PLAN.md" ;;
    must) replace '{gsub(/yes \| O1/,"maybe | O1"); print}' "$F/PLAN.md" ;;
    duplicate) printf '| S1 | operator | CLI | output | yes | O1 |\n' >> "$F/PLAN.md" ;;
  esac
  expect 1 approve plan first --human approved
  ok "PLAN rejects $invalid"
done
cp "$TMP/plan.valid" "$F/PLAN.md"
replace '{gsub(/security no/,"security YES"); print}' "$F/PLAN.md"
# A raised risk flag needs its Undo: line (a plan without one is refused; see regression_undo).
replace '/Risk flags:/ {print; print "- Undo: revert the change commit"; next} {print}' "$F/PLAN.md"
expect 1 approve plan first --agent reviewed; contains 'security'
expect 10 next first; contains 'NEEDS-HUMAN plan'
expect 0 approve plan first --human 'security scope approved'
expect 0 check plan first
printf '\nchanged\n' >> "$F/intent.md"
expect 1 check plan first; contains 'GATE CLOSED'
intent
expect 0 approve intent first --human restored
expect 0 approve plan first --human restored
expect 1 score first
for i in 1 2 3; do reviewed first fail "finding $i"; contains "review FAIL $i/3"; done
expect 10 next first; contains 'NEEDS-HUMAN build'
expect 1 review first fail fourth
expect 1 review first pass bypass
ok 'risk approval, upstream invalidation, review precondition and three-FAIL cap'
mkdir -p .sdlc/work/legacy
printf '# Intent\n' > .sdlc/work/legacy/intent.md
expect 20 next legacy; contains 'legacy v0'
expect 1 close legacy shipped 'cannot ship'
expect 0 close legacy dropped 'retire old records'
expect 30 next legacy; contains 'DONE'
expect 1 new legacy; contains 'feature already exists: legacy'
ok 'legacy exit 20, dropped archive exit 30, archived duplicate refusal'
repo lazy
printf 'kit: %s # trailing comment\nlazymode: 4 # no human gate\n' "$KIT" > .sdlc/config.md
feature lazy
expect 0 approve intent lazy --agent reviewed
plan 1
expect 0 approve plan lazy --agent reviewed
ok 'legacy lazymode 4 and trailing config comments'
for mode in 0 1 2 3 4 invalid absent; do
  printf 'lazymode: %s # old setting\n' "$mode" > .sdlc/config.md
  if [ "$mode" = absent ]; then printf 'kit: %s\n' "$KIT" > .sdlc/config.md; fi
  expect 0 status
  actual_gates=$(printf '%s\n' "$OUTPUT" | awk 'NR==1{sub(/^.*human_gates: /,"");sub(/ · kit:.*/,"");print}')
  case "$mode" in 0|1|invalid) expected_gates='intent plan';; 2|3|absent) expected_gates=intent;; 4) expected_gates=;; esac
  [ "$actual_gates" = "$expected_gates" ] || fail "lazymode $mode gates '$actual_gates', expected '$expected_gates'"
  feature "mode-$mode"
  case "$mode" in
    4) expect 0 approve intent "$SLUG" --agent reviewed ;;
    *) expect 1 approve intent "$SLUG" --agent reviewed; expect 0 approve intent "$SLUG" --human reviewed ;;
  esac
  plan 1
  case "$mode" in
    0|1|invalid) expect 1 approve plan "$SLUG" --agent reviewed ;;
    *) expect 0 approve plan "$SLUG" --agent reviewed ;;
  esac
  ok "lazymode mapping $mode"
done
printf 'human_gates: # deliberately empty\n' > .sdlc/config.md
feature ungated
expect 0 approve intent ungated --agent reviewed
ok 'present empty human_gates allows agent approval'
printf 'human_gates: intent\n' > .sdlc/config.md
feature answered
printf '## Blocking questions\n- Q1. scope? — resolved: "TC-25 later, the rest go ahead" (requester, chat)\n' >> "$F/intent.md"
expect 1 approve intent answered --human 'TC-25 later, the rest go ahead'; contains 'answers a blocking question'
expect 0 approve intent answered --human 'yes, this is what I want'
feature answered2
printf '## Blocking questions\n- Q1. scope? -- Resolved: "**나머진** 진행" (requester)\n<!-- the line ends with "— resolved: <answer, source>" -->\n' >> "$F/intent.md"
expect 1 approve intent answered2 --human '나머진 진행'; contains 'answers a blocking question'
expect 0 approve intent answered2 --human 'the line ends with'
ok 'an answer to a blocking question is not --human approval of the intent'
printf 'human_gates: # deliberately empty\n' > .sdlc/config.md
mkdir -p nested/deep
cd nested/deep
expect 0 status ungated; contains 'ungated'
cd ../..
ok 'store discovery from a nested project directory'
feature formatting
cat > "$F/intent.md" <<'DOC'
# Intent
## **UNDERSTOOD AS**
- **O1**: `The CLI works.`
<!-- ignored across lines
- O2: <unfilled criterion>
## Blocking questions
- this fake question must be ignored
-->
## BLOCKING QUESTIONS
* unresolved: choose the format
## DELIVERY
- **Target**: `LOCAL`
- **Authorized**: no
## **CLARITY**
| **Area** | State | How settled |
|---|---|---|
| `Outcome` | **Clear** | the request |
| Scope | CLEAR | the request |
| as is | clear | observed |
<!-- | Budget | open | ignored | -->
| To Be | clear | the request |
| Success | clear | O1 |
| Constraints | clear | none \| checked config.md |
DOC
expect 1 approve intent "$SLUG" --agent reviewed
expect 10 next "$SLUG"; contains 'NEEDS-HUMAN intent'
replace '/unresolved: choose/ {$0="* Which format?\n    -- resolved: text approved"} {print}' "$F/intent.md"
awk '{printf "%s\r\n",$0}' "$F/intent.md" > "$TMP/crlf"; mv "$TMP/crlf" "$F/intent.md"
expect 0 approve intent "$SLUG" --agent 'formatting and comment parsing'
plan 1
printf '<!--\n| S99 | <who> | <steps through> | <observable> | nonsense | O2 |\n-->\n' >> "$F/PLAN.md"
expect 0 approve plan "$SLUG" --agent 'comments ignored'
ok 'CRLF, case, backticks, bold, asterisk continuations and multiline HTML comments'
repo symlink-project
mv .sdlc "$TMP/shared-store"
if ln -s "$TMP/shared-store" .sdlc 2>/dev/null && [ -L .sdlc ]; then
  expect 0 new linked
  assert_file "$TMP/shared-store/work/linked/.state"
  mkdir -p nested; cd nested
  expect 0 status linked; contains 'linked'
  cd ..
  ok 'real symlink store discovered and updated from nested directories'
else
  skip 'real symlink creation unavailable on this OS'
fi

repo scoring
printf 'human_gates: intent\n' > .sdlc/config.md
ready threshold 20
evidence S20:FAIL:code
route deliver; contains '19/20 (95.0%)'; contains 'must 1/1'
cp "$F/.state" "$TMP/state.before"
route deliver
cmp "$F/.state" "$TMP/state.before" || fail 'idempotent deliver re-score'
replace '{gsub(/observed S20/,"reworded observation"); print}' "$E"
route deliver
cmp "$F/.state" "$TMP/state.before" || fail 'Observed changed evidence identity'
ok '19/20=95.0% delivers; re-score and Observed rewording preserve state'
rm "$F/logs/S20.txt"
expect 1 score "$SLUG"
printf 'restored raw output\n' > "$F/logs/S20.txt"
printf 'dirty after scoring\n' >> README
expect 1 score "$SLUG"; contains 'README'
git checkout -- README
reviewed "$SLUG" fail 'new finding invalidates review PASS'
expect 1 score "$SLUG"
reviewed "$SLUG" pass 'finding fixed and re-reviewed'
route deliver
ok 'score replay still refuses deleted logs, dirty trees and a later review FAIL'
ready below 19
evidence S19:FAIL:code
route build; contains '18/19 (94.7%)'
cp "$F/.state" "$TMP/state.before"
route build
cmp "$F/.state" "$TMP/state.before" || fail 'idempotent build re-score'
reviewed "$SLUG" fail 'new-entry review failed'
expect 1 score "$SLUG"
reviewed "$SLUG" pass 'fixed and reviewed'
evidence S19:FAIL:code
route plan; contains 'S19'
expect 1 approve plan "$SLUG" --agent unchanged; contains 'unchanged'
expect 0 next "$SLUG"; contains 'READY plan'
ok '18/19 builds; repeated same code FAIL routes to plan; unchanged plan refused'
evidence
expect 1 score "$SLUG"; contains 'routed to plan'
expect 1 review "$SLUG" pass 'skip the plan return'; contains 'routed to plan'
plan 20
expect 0 approve plan "$SLUG" --agent 'missed scenario added'
reviewed "$SLUG" pass 'reviewed after the plan return'
evidence
route deliver
ok 'a plan return blocks review and score until PLAN.md changes and is approved again'
ready added 20
evidence
printf 'QA missed-caller proof\n' > "$F/logs/extra.txt"
printf '| QA.extra | FAIL | plan | new caller failed | logs/extra.txt |\n' >> "$E"
route plan; contains '20/21 (95.2%)'; contains 'QA.extra'
ok 'QA-added plan FAIL wins over >=95% score'
ready must-fail 20
evidence S1:FAIL:code
route build; contains 'must 0/1'
ok 'must code FAIL at 95% still returns to build'
ready must-blocked 20
evidence S1:BLOCKED:
route human; contains 'BLOCKED S1'
expect 10 next "$SLUG"; contains 'NEEDS-HUMAN evidence'
ok 'must BLOCKED routes to human'
optional_blocked() {
  local before
  ready environment 2
  evidence S2:BLOCKED:
  route deliver; contains '1/2 (50.0%)'; contains 'BLOCKED S2'; contains 'every must PASS; not verified: S2'
  [ "$(state score)" = '1/2 50.0 must 1/1' ] || fail "a BLOCKED row counted as PASS: $(state score)"
  expect 0 next "$SLUG"; contains 'READY deliver'; contains 'not verified: S2'
  expect 0 status "$SLUG" --json; contains '"route":"deliver"'; contains 'not verified: S2'
  expect 0 check ship "$SLUG"; contains 'GATE OPEN'; contains 'NOT VERIFIED S2'
  evidence; route deliver
  expect 0 next "$SLUG"; case "$OUTPUT" in *'not verified'*) fail "a full PASS names a gap: $OUTPUT";; esac
  expect 0 check ship "$SLUG"; [ "$OUTPUT" = 'GATE OPEN' ] || fail "a full PASS names a gap: $OUTPUT"
  ok 'only optional BLOCKED with every must PASS delivers below 95% and names what was not verified'
  ready threshold-gap 20; evidence S20:BLOCKED:; route deliver; contains 'threshold met; not verified: S20'
  ok 'a deliver at 95% names its BLOCKED row too'
  ready must-and-optional 3; evidence S1:BLOCKED: S2:BLOCKED:; route human; contains 'S1(must)'
  expect 10 next "$SLUG"; contains 'NEEDS-HUMAN evidence'
  ready optional-fail 3; evidence S2:FAIL:code S3:BLOCKED:; route build; contains 'return 1/3: S2'
  ok 'a must BLOCKED still needs the human; an optional FAIL beside a BLOCKED row still returns to build'
  ready qa-row 2; evidence; printf '| S3 | BLOCKED | | no account for the new caller | |\n' >> "$E"
  route human; contains 'S3(not in PLAN.md)'
  ok 'a BLOCKED row QA added is not an optional scenario of the approved plan'
  # S2 fails, then S3 fails while S2 is BLOCKED, then both are BLOCKED: lastfail alone would forget S2.
  ready relabel 3; evidence S2:FAIL:code; route build; reviewed "$SLUG" pass 'fixed S2'
  evidence S2:BLOCKED: S3:FAIL:code; route build; reviewed "$SLUG" pass 'fixed S3'
  evidence S2:BLOCKED:; route human; contains 'S2(failed before)'
  ready relabel-plan 2; evidence S2:FAIL:plan; route plan; printf '\nS2 corrected\n' >> "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --agent 'corrected plan checked'; reviewed "$SLUG" pass 'rebuilt'
  evidence S2:BLOCKED:; route human; contains 'S2(failed before)'
  ready recovered 2; evidence S2:FAIL:code; route build; reviewed "$SLUG" pass 'fixed S2'
  evidence S1:BLOCKED:; route human; expect 0 approve plan "$SLUG" --human 'environment restored'
  evidence S2:BLOCKED:; route deliver; contains 'not verified: S2'
  ok 'a FAIL relabelled BLOCKED needs the human until the scenario passes'
  feature no-must; expect 0 approve intent "$SLUG" --human 'approved scope'; plan 2
  replace '{gsub(/\| yes \|/,"| no |"); print}' "$F/PLAN.md"
  expect 1 approve plan "$SLUG" --agent 'no must'; contains 'O1 has no must scenario'
  expect 1 approve plan "$SLUG" --human 'no must'; contains 'O1 has no must scenario'
  ok 'a plan without a must scenario cannot be approved'
  # One must blocks; the agent marks it optional.
  ready lower 2; replace '{sub(/\| no \|  \|/,"| yes | O1 |"); print}' "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --agent 'two musts'; reviewed "$SLUG" pass 'reviewed'
  cp "$F/PLAN.md" "$TMP/two-musts"; replace '/^\| S2 / {sub(/\| yes \|/,"| no |")} {print}' "$F/PLAN.md"
  expect 1 approve plan "$SLUG" --agent 'S2 is optional'; contains 'S2 no longer must'
  evidence S2:BLOCKED:; expect 1 score "$SLUG"; contains 'PLAN.md changed after approval'
  cp "$TMP/two-musts" "$F/PLAN.md"; route human; contains 'S2(must)'
  ok 'a must cannot become optional without the human, before or after it blocks'
  # QA adds S3 and cannot run it; the agent writes it into the plan as optional.
  ready qa-optional 2; evidence; printf '| S3 | BLOCKED | | no account for the new caller | |\n' >> "$E"; plan 3
  expect 1 approve plan "$SLUG" --agent 'S3 is optional'; contains 'S3 came from QA and has no PASS in evidence.md'
  cp "$F/PLAN.md" "$TMP/qa-optional"; replace '/^\| S3 / {sub(/\| no \|/,"| yes |")} {print}' "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --agent 'S3 is a must'; route human; contains 'S3(must)'
  ready qa-scored 3; evidence S2:FAIL:code; printf '| S4 | BLOCKED | | no account for the new caller | |\n' >> "$E"; route build
  plan 4; expect 1 approve plan "$SLUG" --agent 'S4 is optional'; contains 'S4 came from QA and has no PASS in evidence.md'
  mv "$E" "$TMP/qa-evidence"; expect 1 approve plan "$SLUG" --agent 'S4 is optional'; contains 'S4 came from QA and has no PASS in evidence.md'; mv "$TMP/qa-evidence" "$E"
  expect 0 approve plan "$SLUG" --human 'S4 may ship unverified'
  case "$(state plan)" in *'S4 may ship unverified (optional from QA: S4)'*) :;; *) fail "human choice not noted: $(state plan)";; esac
  ready qa-passed 2; evidence; printf 'seen\n' > "$F/logs/S3.txt"; printf '| S3 | PASS | | new caller works | logs/S3.txt |\n' >> "$E"; plan 3
  expect 0 approve plan "$SLUG" --agent 'S3 passed'
  ok 'a scenario QA added that has no PASS in evidence.md becomes optional only with the human'
}
# Rewrites the stored route as an older kit recorded a stop for BLOCKED rows.
old_stop() { replace '/^route: / {$2="human"; $0=$1 " " $2 " " $3 " " $4 " " $5 " '"${1:-BLOCKED scenarios need the human}"'"} /^failed: / {next} {print}' "$F/.state"; }
old_optional_stop() {
  local before
  ready old-stop 2; evidence S2:BLOCKED:; expect 0 score "$SLUG"; old_stop
  expect 10 next "$SLUG"; contains 'NEEDS-HUMAN evidence'; contains 'approve plan --human'; contains "first run sdlc.sh score $SLUG"
  cp "$F/logs/S1.txt" "$TMP/S1"; : > "$F/logs/S1.txt"
  expect 10 next "$SLUG"; case "$OUTPUT" in *'first run'*) fail "next names a score that would be refused: $OUTPUT";; esac
  cp "$TMP/S1" "$F/logs/S1.txt"
  expect 1 check plan "$SLUG"; contains 'stopped for the human'
  route deliver; contains 'not verified: S2'
  expect 0 next "$SLUG"; contains 'READY deliver'
  ok 'score judges an old stop for optional BLOCKED rows again on unchanged evidence'
  ready old-must 2; evidence S1:BLOCKED:; expect 0 score "$SLUG"; old_stop
  cp "$F/.state" "$TMP/state.before"
  expect 10 next "$SLUG"; contains 'approve plan --human'
  expect 1 score "$SLUG"; contains 'stopped for the human: BLOCKED scenarios need the human'
  evidence S2:BLOCKED:; expect 1 score "$SLUG"; contains 'stopped for the human'
  expect 10 next "$SLUG"; contains 'approve plan --human'
  cmp "$F/.state" "$TMP/state.before" || fail 'a refused score changed the stop'
  ok 'an old stop for a must, or with changed evidence, still waits for the human'
  ready old-cap 2; evidence S2:BLOCKED:; expect 0 score "$SLUG"; old_stop 'cap: 3 returns to build; code failures: S2'
  expect 1 score "$SLUG"; contains 'cap: 3 returns to build'
  expect 10 next "$SLUG"; contains 'approve plan --human'
  ready old-plan 2; evidence S2:BLOCKED:; expect 0 score "$SLUG"; old_stop; printf '\nedited\n' >> "$F/PLAN.md"
  expect 1 score "$SLUG"; contains 'stopped for the human'; contains 'not judged again: PLAN.md changed after approval'
  expect 10 next "$SLUG"; contains 'approve plan --human'
  ready old-fails 2; evidence S2:BLOCKED:; expect 0 score "$SLUG"; old_stop; replace '/^fails: / {$2=3} {print}' "$F/.state"
  expect 1 score "$SLUG"; contains '3 review FAILs'
  # An older .state has no failed: line: the scores in events.log still say what failed.
  ready old-relabel 3; evidence S2:FAIL:code; route build; reviewed "$SLUG" pass 'fixed S2'
  evidence S2:BLOCKED: S3:FAIL:code; route build; reviewed "$SLUG" pass 'fixed S3'
  evidence S2:BLOCKED:; expect 0 score "$SLUG"; old_stop
  expect 1 score "$SLUG"; contains 'stopped for the human'
  ready old-replan 2; evidence S2:FAIL:plan; route plan; printf '\nS2 corrected\n' >> "$F/PLAN.md"
  expect 0 approve plan "$SLUG" --agent 'corrected plan checked'; reviewed "$SLUG" pass 'rebuilt'
  replace '/^failed: / {next} {print}' "$F/.state"; evidence S2:BLOCKED:; route human; contains 'S2(failed before)'
  ready old-repaired 2; evidence S2:FAIL:code; route build; reviewed "$SLUG" pass 'fixed S2'; evidence; route deliver
  reviewed "$SLUG" pass 'reviewed again'; evidence S2:BLOCKED:; expect 0 score "$SLUG"; old_stop; route deliver
  # Without the whole log nothing shows whether S2 failed.
  ready old-nolog 2; evidence S2:BLOCKED:; expect 0 score "$SLUG"; old_stop; replace 'NR>1' "$F/events.log"
  expect 1 score "$SLUG"; contains 'stopped for the human'
  ok 'an old stop at a cap, with a changed plan, or after the same row failed is not judged again'
}
optional_blocked
old_optional_stop
ready build-cap 19
for i in 2 3 4 5; do
  evidence "S$i:FAIL:code"
  if [ "$i" -lt 5 ]; then
    route build
    [ "$(state returns_build)" -eq "$((i - 1))" ] || fail 'build return counter'
    reviewed "$SLUG" pass 'different failure fixed and reviewed'
  else
    route human; contains '3 returns to build'
    [ "$(state returns_build)" -eq 3 ] || fail 'build cap exceeded'
  fi
done
ok 'fourth distinct build return stops at human without exceeding cap'
ready plan-cap 1
for i in 1 2 3 4; do
  evidence S1:FAIL:plan
  if [ "$i" -lt 4 ]; then
    route plan
    [ "$(state returns_plan)" -eq "$i" ] || fail 'plan return counter'
    printf '\nPlan correction %s\n' "$i" >> "$F/PLAN.md"
    expect 0 approve plan "$SLUG" --agent 'corrected plan independently checked'
    reviewed "$SLUG" pass 'rebuilt and reviewed'
  else
    route human; contains '3 returns to plan'
    [ "$(state returns_plan)" -eq 3 ] || fail 'plan cap exceeded'
  fi
done
ok 'fourth plan return stops at human without exceeding cap'
ready invalid-evidence 2
for invalid in missing cause log empty-log duplicate blocked placeholder bad-sha missing-repo; do
  evidence
  case "$invalid" in
    missing) replace '!/\| S2 \|/ {print}' "$E" ;;
    cause) replace '/\| S2 \|/ {$0="| S2 | FAIL | | failed | logs/S2.txt |"} {print}' "$E" ;;
    log) replace '/\| S2 \|/ {$0="| S2 | PASS | | passed | logs/missing.txt |"} {print}' "$E" ;;
    empty-log) : > "$F/logs/S2.txt" ;;
    duplicate) printf '| S2 | PASS | | passed | logs/S2.txt |\n' >> "$E" ;;
    blocked) replace '/\| S2 \|/ {$0="| S2 | BLOCKED | | | |"} {print}' "$E" ;;
    placeholder) replace '/Commit:/ {$0="- Commit: <sha>"} {print}' "$E" ;;
    bad-sha) replace '/Commit:/ {$0="- Commit: 1234567"} {print}' "$E" ;;
    missing-repo) replace '/Commit:/ {$0=$0" nonexistent repo"} {print}' "$E" ;;
  esac
  expect 1 score "$SLUG"
  ok "score refuses $invalid evidence"
done
evidence
printf 'dirty\n' >> README
expect 1 score "$SLUG"; contains 'README'
git checkout -- README
printf 'new source\n' > README
git add README; git commit -qm 'new HEAD'
expect 1 score "$SLUG"
git reset --hard -q "$SHA"
ok 'dirty tracked tree and HEAD != evidence Commit refused'
ready no-route 1
evidence; delivery
expect 1 close "$SLUG" shipped 'not yet scored'
expect 0 close "$SLUG" dropped 'stop feature'
assert_file .sdlc/archive/no-route/.state
ok 'close requires deliver route; dropped feature archives'
ready local 1
evidence
awk '/^## Shipping/ {delivery=1} delivery {print}' "$KIT/templates/evidence.md" >> "$E"
route deliver
expect 0 next "$SLUG"; contains 'READY deliver'
expect 1 close "$SLUG" shipped 'delivery placeholders not filled'; contains 'Ship to (under Shipping) must be local, pr or deploy'
ok "raw template Shipping allows scoring; next falls back to intent's target; close requires a valid target"
evidence; route deliver
OLD_SHA=$SHA
printf 'different tree\n' > README
git add README; git commit -qm 'different tree'
OTHER=$(git rev-parse HEAD)
git reset --hard -q "$SHA"
delivery local "$OTHER"
expect 1 close "$SLUG" shipped 'different tree'
evidence; delivery; route deliver
expect 0 close "$SLUG" shipped 'local delivery complete'
assert_file .sdlc/archive/local/evidence.md
[ ! -d .sdlc/work/local ] || fail 'shipped directory remained in work'
expect 30 next local
ok 'different delivered tree refused; verified local delivery ships and archives'
ready remote 1
evidence; delivery pr "$SHA" no; route deliver
expect 10 next "$SLUG"; contains 'authorize pr'
expect 1 close "$SLUG" shipped 'unauthorized PR'
evidence; delivery pr "$SHA" 'No — ask before delivery'; route deliver
expect 1 close "$SLUG" shipped 'a no with a note is not authorization'
evidence; delivery pr "$SHA" 'yes — push approved'; route deliver
expect 1 close "$SLUG" shipped 'not on remote'
git -c init.defaultBranch=main init -q --bare "$TMP/remote.git"
git remote add origin "$TMP/remote.git"
git push -q -u origin main
expect 0 close "$SLUG" shipped 'review branch on throwaway remote'
assert_file .sdlc/archive/remote/.state
ok 'PR requires authorization and remote containment; temp remote PR ships'
mkdir -p .sdlc/work/old-v0
printf '# Intent\n' > .sdlc/work/old-v0/intent.md
expect 0 status; contains 'old-v0'; contains 'legacy'; contains 'threshold'
expect 0 status --json
printf '%s\n' "$OUTPUT" > "$TMP/status.json"
if command -v python3 >/dev/null 2>&1; then
  python3 -c 'import json,sys; d=json.load(sys.stdin); assert isinstance(d["features"],list); assert all(set(("slug","phase","state","action","score","route","returns_plan","returns_build","review_fails")) <= set(f) for f in d["features"])' < "$TMP/status.json" || fail 'invalid status JSON'
else
  case "$OUTPUT" in '{"store":'*'"human_gates":'*'"features":['*']}') ;; *) fail 'invalid JSON structure';; esac
fi
ok 'text status lists live and legacy features; JSON parses with every required field'
mkdir -p '.sdlc/work/Old Ticket'
expect 0 status; contains 'skipped Old Ticket'; contains 'old-v0'
rmdir '.sdlc/work/Old Ticket'
ok 'status skips a folder that is not a valid slug instead of failing'
feature json-escaped
expect 0 close "$SLUG" dropped 'stopped "quoted" \ reason'
expect 0 status "$SLUG" --json
case "$OUTPUT" in *'\"quoted\"'*'\\ reason'*) ;; *) fail 'JSON action quote or backslash not escaped';; esac
if command -v python3 >/dev/null 2>&1; then
  printf '%s\n' "$OUTPUT" | python3 -c 'import json,sys; d=json.load(sys.stdin); a=d["features"][0]["action"]; assert "\"quoted\"" in a and "\\ reason" in a' || fail 'escaped JSON does not round trip'
fi
ok 'JSON escapes and round trips quotes and backslashes in an action'
repo multi-repository
printf 'services/\n' >> .git/info/exclude
mkdir -p 'services/other repo'
git -C 'services/other repo' -c init.defaultBranch=main init -q
git -C 'services/other repo' config user.name 'sdlc selftest'
git -C 'services/other repo' config user.email selftest@sdlc.invalid
git -C 'services/other repo' config init.defaultBranch main
git -C 'services/other repo' config core.autocrlf false
printf 'secondary source\n' > 'services/other repo/source'
git -C 'services/other repo' add source
git -C 'services/other repo' commit -qm 'secondary baseline'
SECOND_SHA=$(git -C 'services/other repo' rev-parse HEAD)
ready multi 1
evidence
replace '/## Results/ {print "- Commit: '"$SECOND_SHA"' services/other repo"} {print}' "$E"
printf 'dirty secondary\n' >> 'services/other repo/source'
expect 1 score "$SLUG"; contains 'source'
git -C 'services/other repo' checkout -- source
route deliver
delivery local "$SHA ./"
printf -- '- Delivered: %s services/other repo/.\n' "$SECOND_SHA" >> "$E"
expect 0 close "$SLUG" shipped 'both repository trees verified'
ok 'multiple repositories, space-containing paths, secondary dirty tree and same-repository delivery path aliases'
ready same-tree 1
evidence; route deliver
git commit --allow-empty -qm 'different commit, identical tree'
SAME_TREE=$(git rev-parse HEAD)
git reset --hard -q "$SHA"
delivery local "$SAME_TREE"
expect 0 close "$SLUG" shipped 'same tree is the delivery contract'
ok 'different delivered commit with identical tree is accepted'

repo lifecycle
cp "$KIT/tests/fixture/"*.sh .
git add todo.sh test.sh; git commit -qm 'baseline todo CLI'
SHA=$(git rev-parse HEAD)
bash test.sh > "$TMP/baseline-test"
export TODO_FILE=$TMP/old-data
bash todo.sh add 'written by old version'
expect 0 new count-todos
SLUG=count-todos; F=$PWD/.sdlc/work/$SLUG
cat > "$F/intent.md" <<'DOC'
# Intent: count-todos
## Understood as
- O1: A CLI user can count saved tasks.
- O2: Data written by the old CLI still lists unchanged.
## Blocking questions
- none
## Delivery
- Target: local
- Authorized: local feature implementation approved
DOC
clarity >> "$F/intent.md"
expect 0 approve intent "$SLUG" --human 'add count and preserve old saved tasks'
printf '[verified: bash todo.sh list] Existing add/list commands store one task per line.\n' > "$F/refs/logic.md"
printf '[verified: old-data fixture] Existing saved data contains written by old version.\n' > "$F/refs/data.md"
printf '[verified: bash test.sh] Existing add/list and invalid-input checks passed.\n' > "$F/refs/flow.md"
cat > "$F/PLAN.md" <<'DOC'
# Plan: count-todos
## Summary
Add a count command while preserving add/list behavior and saved data.
## Understanding
- Logic: refs/logic.md
- Data: refs/data.md
- Flow: refs/flow.md
## Side effects
- Old saved files continue to list unchanged (S2).
- Risk flags: migration no · data deletion no · public API no · security no · infra no
## Changes
1. todo.sh: count lines, return zero when the data file is missing.
## Scenarios
| ID | Persona | Steps | Expected | Must | Covers |
|---|---|---|---|---|---|
| S1 | CLI user | add tasks then run count | exact saved count | yes | O1 |
| S2 | existing user | list data written by old CLI | original text unchanged | yes | O2 |
| S3 | new user | count with no data file | zero | no | O1 |
| S4 | existing user | run existing test.sh | add/list and invalid-input checks pass | no | O2 |
DOC
expect 0 approve plan "$SLUG" --agent 'scenarios cover both outcomes and data compatibility'
awk '/^  \*\)/ {print "  count)"; print "    if [ -f \"$file\" ]; then awk '\''END {print NR+0}'\'' \"$file\"; else echo 0; fi"; print "    ;;"} {print}' todo.sh > "$TMP/product"
mv "$TMP/product" todo.sh
chmod +x todo.sh
bash test.sh > "$TMP/changed-test"
git add todo.sh; git commit -qm 'add task count command'
SHA=$(git rev-parse HEAD)
printf 'VERDICT: PASS\n' > "$F/review.md"
reviewed "$SLUG" pass 'count path and old add/list independently checked'
bash todo.sh add 'new task'
actual=$(bash todo.sh count)
[ "$actual" = 2 ] || fail "lifecycle S1 count: $actual"
printf 'bash todo.sh count -> %s\n' "$actual" > "$F/logs/S1.txt"
actual=$(bash todo.sh list)
[ "$actual" = "$(printf 'written by old version\nnew task')" ] || fail 'lifecycle S2 old data changed'
printf 'bash todo.sh list ->\n%s\n' "$actual" > "$F/logs/S2.txt"
actual=$(TODO_FILE="$TMP/absent-data" bash todo.sh count)
[ "$actual" = 0 ] || fail 'lifecycle S3 missing data is not zero'
printf 'TODO_FILE=absent bash todo.sh count -> %s\n' "$actual" > "$F/logs/S3.txt"
bash test.sh > "$F/logs/S4.txt"
E=$F/evidence.md
printf '# Evidence\n- Commit: %s\n## Results\n| ID | Result | Cause | Observed | Log |\n|---|---|---|---|---|\n' "$SHA" > "$E"
for i in 1 2 3 4; do printf '| S%s | PASS | | real CLI output asserted | logs/S%s.txt |\n' "$i" "$i" >> "$E"; done
route deliver; contains '4/4 (100.0%)'; contains 'must 2/2'
delivery
expect 0 close "$SLUG" shipped 'count command and old saved data verified locally'
assert_file .sdlc/archive/count-todos/evidence.md
assert_file .sdlc/archive/count-todos/refs/data.md
expect 30 next "$SLUG"
ok 'real four-phase lifecycle: old CLI data, scouts, plan, change, commit, review, four CLI scenarios, score, local archive'
# The e2e adapter is self-contained: vendored guide with its license, a pinned VERSION, a runnable updater.
A=$KIT/adapters/e2e
for f in README.md VERSION update.sh vendor/e2e-skill/SKILL.md vendor/e2e-skill/LICENSE vendor/e2e-skill/NOTICE templates/e2e.config.ts templates/session.setup.e2e.ts templates/scenario.e2e.ts templates/popup-bridge.ts; do assert_file "$A/$f"; done
awk -F': *' '$1=="e2e"&&$2~/^[0-9]+\.[0-9]+\.[0-9]+$/{ok=1}END{exit !ok}' "$A/VERSION" || fail 'adapters/e2e/VERSION has no pinned e2e version'
bash "$A/update.sh" --help > "$TMP/update-help" || fail 'adapters/e2e/update.sh --help failed'
ok 'e2e adapter: vendored guide, license, pinned version, templates, updater help'
printf 'PASS: %s checks\n' "$COUNT"
