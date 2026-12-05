# v3.18.0 — Interactive feature prototypes

The Prototypes menu lets you try a requested change before adding it to your task board. Each draft has its own AS-IS and TO-BE switch, including in full-screen preview and in the standalone HTML download.

- Generate a draft from a request, a passage from a Jira-linked task, or selected messages from an advisor conversation or local file. Generation uses the local Codex CLI with GPT-6.2 Sol and the installed prototype skill when available.
- Review the draft and request implementation to create one linked board task. Repeated requests reuse the same task. A Sol worker follows the selected project's existing SDLC approval gates.
- Reopen saved drafts or resume a task after an interrupted handoff from the web or desktop workspace.

The macOS app embeds its own server. Rebuild with `bash todo/app/install-macos.sh` when upgrading an existing desktop installation.
