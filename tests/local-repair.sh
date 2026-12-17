#!/usr/bin/env bash
set -eu
kit=$(cd "$(dirname "$0")/.." && pwd)
# Reuse disposable repository helpers only.
eval "$(sed '/^regression_stop() {/,$d' "$kit/tests/selftest.sh")"
repo repairs
export SDLC_LOCAL_REPAIRS=2
ready independent 1
for key in title field layout; do reviewed "$SLUG" fail --local-cause "$key" "repair $key"; done
expect 0 next "$SLUG"; contains 'implement'
reviewed "$SLUG" fail --local-cause field 'still broken'
expect 0 next "$SLUG"; contains 'astra-rescue'
reviewed "$SLUG" fail --local-cause field 'still broken'
expect 10 next "$SLUG"; contains 'human'
ready budget 1
for key in a b c d e; do reviewed "$SLUG" fail --local-cause "$key" "repair $key"; done
expect 10 next "$SLUG"
ready proof 1
evidence S1:BLOCKED:local-evidence
route evidence
expect 0 next "$SLUG"; contains '--attempt 1'
route evidence
expect 0 score "$SLUG" --attempt 1; contains 'ROUTE evidence'
expect 1 score "$SLUG" --attempt 1
expect 0 score "$SLUG" --attempt 2; contains 'ROUTE human'
expect 10 next "$SLUG"
ready recovered 1
evidence S1:BLOCKED:local-evidence
route evidence
evidence
expect 0 score "$SLUG" --attempt 1; contains 'ROUTE deliver'
ready hold 2
evidence S1:BLOCKED:local-evidence S2:BLOCKED:credentials
route human
export SDLC_LOCAL_REPAIRS=0
ready manual 1
evidence S1:BLOCKED:local-evidence
route human
ok 'independent failures, rescue, local evidence, boundaries and budgets'
export SDLC_LOCAL_REPAIRS=2
ready focus 1
printf 'export function renderPanel() { return 1 }\n' > display.ts
printf 'renderPanel()\n' > screen.ts
git add display.ts screen.ts
expect 0 review-scope "$SLUG"; contains FULL
reviewed "$SLUG" fail --local-cause display "incorrect renderPanel"
printf 'export function renderPanel() { return 2 }\n' > display.ts
expect 0 review-scope "$SLUG"; contains FULL
git add display.ts
expect 0 review-scope "$SLUG"; contains DELTA; contains screen.ts; contains 'return 2'
expect 0 review-scope "$SLUG" --final; contains FULL
printf 'export function renderPanel() { return checkPermission() }\n' > display.ts
git add display.ts
expect 0 review-scope "$SLUG"; contains FULL
printf 'VERDICT: PASS\n' >> "$F/review.md"
expect 1 review "$SLUG" pass 'intermediate verdict'
expect 0 review "$SLUG" pass --full --uncommitted 'independent full review'
ok 'selective review, caller, sensitive, unstaged and final review boundaries'
