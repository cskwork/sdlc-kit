# sdlc-kit v3.24.10

## FullQA Visual QA & Quiet-Monolith Consistency Polish
- **Fix trend-dot CSS collision**: Namespaced `.fqa-trend-dot` modifiers (`is-ok`, `is-resolved`, `is-fail`, `is-skip`) so resolved dots never inherit global `.resolved` card padding.
- **Fix toolbar & schedule input sizing**: Prevented `.fqa-select-wrap` label wrapping and aligned `<select>` and `<input type="time">` heights cleanly with Quiet-Monolith tokens.
- **Clean 2-line check rows & deduplicated actions**: Restructured `.fqa-check-row` into a crisp header + 2-line clamped detail row with ANSI escape stripping, removed duplicate screenshot/DOM/reopen buttons, and replaced raw English run summary text with localized resolution-aware counts.
- **Clean initial loading state & Quiet Monolith borders**: Added a calm initial loading placeholder, hid empty environment segmented controls while loading, replaced left edge stripes on failed rows with subtle 1px borders, and added consistent `:focus-visible` outlines.
