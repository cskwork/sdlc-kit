# v3.10.0: Reasoning review in plans, evidence, and the to-do panel

## Why
Agent-assisted work can look complete before its reasoning is reviewable: polished summaries hide rejected options, validation limits, and what the author is least sure about.

## What changed
- **Templates and phases (`PLAN.md`, `evidence.md`, `phases/2-plan.md`, `phases/4-evidence.md`):**
  - `PLAN.md` adds `## Options considered` (chosen approach and rejected alternatives with why).
  - `evidence.md` adds `## Reasoning review` (`Proves`, `Could miss`, `Least sure`, `Learned`).
- **To-do brief and decision panel (`todo/brief.md`, `todo/page/*`, `todo/locales/*`):**
  - `## At a glance` adds `- **Uncertain:**`, rendered directly under `AI pick` in a quiet warning callout (hidden when empty).
  - The panel header adds a `Plain` (default) / `Dev details` toggle (`쉬운 설명` / `개발자 상세`), remembered in `localStorage`. In `Plain` view, `## Developer details` / `## 개발자 상세` sections are hidden behind a quiet hint and technical spans are stripped from the summary; switching to `Dev details` shows the full technical text in place.
