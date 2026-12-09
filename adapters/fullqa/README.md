# Adapter: fullqa (4-tier QA runner)

Use when `.sdlc/config.md` declares `qa_runner: fullqa`. FullQA separates zero-LLM deterministic checks (Tier 1 heartbeat, Tier 2 regression gate) from budgeted isolated OAuth LLM verification (Tier 3 diff-aware impact checks, Tier 4 non-prod exploratory patrol and locator healer).

## Setup

1. Install the standalone `fullqa` CLI so `fullqa` is on `PATH` (or set `FULLQA_BIN`).
2. Initialize a local project pack outside git:

```bash
fullqa init my-project
fullqa auth-check --json
```

3. Configure `.sdlc/config.md`:

```text
qa_runner: fullqa
```

4. Run tiers from CLI or from the **FullQA** menu in the SDLC Workspace app:

```bash
fullqa run --project my-project --env dev --tier 1 --json
fullqa run --project my-project --env dev --tier 2 --json
fullqa run --project my-project --env dev --tier 3 --repo . --json
fullqa run --project my-project --env dev --tier 4 --json
```

## Guardrails

- Project configs, URLs, credentials (`.env.<env>`, mode `0600`), and run artifacts live under `~/.fullqa/projects/<id>/` (override via `FULLQA_HOME`), never inside tracked repository files.
- Tier 3 and Tier 4 are disabled on `prod` (`llm_allowed: false`).
- Candidate tests and locator-heal patches appear in the **FullQA** workspace tab and can be sent to **Inbox** for explicit human approval before any merge.
