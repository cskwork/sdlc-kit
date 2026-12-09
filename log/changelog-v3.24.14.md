# sdlc-kit v3.24.14

## Detailed Quality Baseline Criteria in Schedule Tooltip
- **Explicit criteria in tooltip**: Expanded the `Daily quality baseline check` (`일일 품질 기준선 점검`) tooltip to list the exact quality & operations criteria checked against saved ceilings.
- **Live current-vs-ceiling breakdown**: When a factory feed is connected, the tooltip dynamically appends each live baseline metric (`current / ceiling`) and its status (`over` / `ok` / `warn` / `unmeasured`), formatted cleanly across multiple lines (`white-space: pre-line`).
