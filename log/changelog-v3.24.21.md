# sdlc-kit v3.24.21

## Codex engine defaults to GPT-6.3 Astra
- `ask`, advisor chat, and prototype generation now run Codex with `gpt-6.3-astra` instead of `gpt-6.2-sol`.
- Built-in IT, QA, and FinOps advisors and the autopilot steps that used GPT-6.2 Sol now use GPT-6.3 Astra. GPT-6.2 Sol stays in the model list.
- `factory.example.toml` builder worker uses `gpt-6.3-astra`.

## No Fast service tier by default
- Prototype generation and the prototype worker use the `default` Codex service tier instead of `fast`. A `tier` in `todo-agent.json` still overrides it.
