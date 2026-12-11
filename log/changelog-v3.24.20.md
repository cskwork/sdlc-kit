# sdlc-kit v3.24.20

## Placeholder and meta-instruction reply guard
- `hasReplyPlaceholder` now catches both bracketed blanks (`[value]`, `<url>`) and meta-instruction replies such as "replace this sentence with the actual key" or Korean equivalents.
- `parseSuggestion` disables one-click sending whenever a suggestion contains a placeholder or meta-instruction, and manual reply submission shows a confirmable inline warning before sending a placeholder reply on a waiting card.

## Repeat-reply loop detection
- `analyzeReplyLoop` detects waiting cards where repeated identical or unresolved human replies have not cleared the block and surfaces the latest non-mechanical agent note right above the action area.
- When an AI suggestion matches the last human reply that already failed to unblock the card, one-click send is demoted to [Edit, then send] with a warning.

## Automation system switches shortcut
- Automation → Ratchets & Quotas now shows a [Change in Settings] shortcut next to the health header whenever the connected feed advertises `system.flags`, jumping straight to the switches section in Settings.
