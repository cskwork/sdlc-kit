# sdlc-kit v3.24.19

## Judge outcome alerts
- `normalizeFeedJudge` now preserves `judge.accuracy.outcomeAlert`.
- When `outcomeAlert` is `true`, the Judge tab shows an outcome-alert badge and note in both collecting and measured states, and the Automation Judge pill surfaces the alert immediately.

## Generic factory runtime switches
- `normalizeFeedFlags` and `formatFactoryFlagCommand` read optional `feed.system.flags` definitions (`id`, `label`, `value`, `options`, `description`) and format `flag <id>=<value>` commands.
- Settings renders segmented switch controls whenever the connected feed advertises `system.flags` and sends `flag <id>=<value>` replies to the pinned control card, with pending confirmation state and read-only fallback when no control card is active.

## Health warning tone
- Health metric rows with `level: "warn"` now render with the `tone-warn` highlight class backed by the new `--warn` light/dark theme token.
