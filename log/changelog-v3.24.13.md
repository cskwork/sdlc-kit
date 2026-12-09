# sdlc-kit v3.24.13

## Plain-Language Automation Schedule Labels
- **Intuitive schedule titles**: Renamed technical job labels (`worker-tick`, `ratchet`, `quota`, `todo-worker`) to plain Korean and English names (`할 일 자동 진행` / `Auto task runner`, `일일 품질 기준선 점검` / `Daily quality baseline check`, `AI 사용량·한도 확인` / `AI usage & quota check`, `대기 작업 실행` / `Pending task runner`).
- **Automatic legacy name migration**: Updated `schedDisplay()` to seamlessly upgrade previously saved default names in `workspace.json` while preserving user-customized titles.
- **Clearer quality baseline copy**: Replaced "ratchet" jargon in Automation tab headers and baseline status summaries with plain quality-baseline phrasing.
