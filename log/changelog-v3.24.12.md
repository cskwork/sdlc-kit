# sdlc-kit v3.24.12

## Always-Visible Judge Human-Review Reason
- **Surface why human review is needed**: Whenever a Judge verdict includes `humanNeeded`, Decisions cards, Task drawers, and the Automation → Judge list now render it directly above the collapsed Judge review disclosure instead of hiding it inside `<details>`.
- **Preserve compact decision layout without hiding escalations**: Compact environment-action decision cards still keep routine background details folded, while keeping any active `humanNeeded` notice visible outside the background fold.
- **No duplication**: Removed the duplicate `humanNeeded` row from inside the expanded fold while keeping the counter-argument (`against`) and rationale (`why`) collapsible.
