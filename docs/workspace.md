# Workspace and to-do

The workspace is an optional add-on. It collects what waits for you across projects in one to-do file and shows it in a browser page, a terminal view and a desktop app. The core loop does not need it.

## Open it

The browser page and the terminal view need Node 18 or later.

```bash
node ~/sdlc-kit/todo/todo.mjs web --open     # the workspace in your browser
node ~/sdlc-kit/todo/todo.mjs --ui tui       # the same list in the terminal
node ~/sdlc-kit/todo/todo.mjs add "Fix login ~/code/web"
```

The to-do file is `~/.sdlc/todo.md`; set `SDLC_TODO` to use another one. The page at `/` opens the workspace, and `/legacy` opens the classic board. Installing the desktop app and the full command list are in the [README](../README.md#personal-to-do).

| Screen | What you do there |
|---|---|
| Decisions | Approve an intent or a plan, pick an option, run a command an agent may not run |
| Tasks | See every item by status, stage or as a list |
| Advisors | Read scheduled, read-only suggestions and add one to the to-do |
| Prototypes | Try a proposed change as an HTML draft before asking for it |
| Wiki | Read and edit the project memory that agents start from |
| FullQA | See automated checks, reproduce a failure, clear a false alarm |
| Automation | Follow scheduled jobs over 24 hours, with their cost and results |

## Review a prototype before implementation

The **Prototypes** menu needs v3.18.0 or later. This example shows a proposal to add favorites to consultation notes.

| AS-IS · Before | TO-BE · After |
| :---: | :---: |
| ![Consultation notes before the favorites controls were added](assets/workspace-prototype-before-en.webp) | ![Consultation notes with favorites controls in the proposed version](assets/workspace-prototype-after-en.webp) |

For OpenCode draft generation, set `"prototypeEngine": "opencode"` in the board’s `todo-agent.json`. This uses standalone OpenCode with `openai/gpt-6.3-astra#high` and tools disabled. This setting affects only draft generation. The approved implementation worker keeps its separate Codex workspace sandbox.

1. Sign in to the selected CLI (default **Codex CLI** with access to **GPT-6.3 Astra**). Open **Prototypes** in the workspace and choose a source. Write a request in **Direct input**, select a section of a Jira-linked task or paste one under **Jira excerpt**, or choose a message or section under **Advisor record**. You can also import a local `.txt`, `.md`, `.markdown`, or `.json` record and select an excerpt.
2. Optionally enter the local **Project folder**, then select **Generate HTML draft**. The draft is stored locally and can be reopened from **Saved drafts**. If you change the source, generate a new draft before recording your review.
3. Try **AS-IS** and **TO-BE** using the switch inside the draft. Use **Full screen** for a larger preview or **Download HTML** to open the same interactive draft as a standalone file.
4. Select **Mark as reviewed**, then **Request implementation**. The workspace opens one task linked to that draft on the board. If you left the project folder blank, reply on the task with its local path. The worker follows the project's usual SDLC process, including the configured approval gates.
5. If the handoff stops, use **Retry handoff** or **Start or resume work** on the saved draft or linked task when available. The handoff uses the same task.

## Classic board

The classic board at `/legacy` opens on the **board**, where you answer and approve without leaving it.

Columns follow the sdlc phase: General (items with no sdlc work, shown only when there are some), Intent, Plan, Build, Evidence, Deliver, then Done for the last 7 days, collapsed; older-format (`legacy`) items sit in a collapsed box below.

Rows say whose turn it is, from the same status as everywhere else: your turn, waiting on others, blocked, agent's turn; a pulsing dot marks a card an agent is working on. A card waiting on others shows on one line whom it waits for: its `others` words up to the first ` — `.

Open items that share one ticket link are one card. Cards with no change for more than 14 days hide behind a toggle, unless they are your turn, blocked or pinned.

The top strip shows the counts, the feed status and alerts, the last update, the language menu, **Add to-do**, and the views Board, Runs and Health, which appear only with a feed.

Below about 900 px wide the page shows the list. A wide window has no list view: the panel has **Move to Done** and **Reopen**, and renaming, reordering, deleting and items done more than 7 days ago are in the list of a narrow window, the TUI and the CLI.

### Answer from the decision panel

A card opens the decision panel: the question, an **AI pick** badge on the suggested choice, the brief's Holds up, Background and Why, the choice buttons, a free reply box, Approve intent/plan through the same SHA-bound `/api/approve`, and Fix by agent on a block. When the brief's `## Options` (or the factory's `## 선택지 …`) says what each choice does, the choices become cards: label, what happens if picked, `Pros:` and `Cons:`, the AI's pick outlined, and a send button each (the label is sent word for word). The AI pick box lists the brief's `Assumes:` items, each with **Not true?**, which starts a reply saying so.

A choice sends the same ordinary reply as in the list, to the card's item whose turn is yours.

"Your turn n/N" pages through your cards with ←/→ or j/k, and Esc closes the panel. An answer or approval waits 8 seconds before it is sent: **Undo** in the toast (or `U`) takes it back, and the next answer or closing the window sends it at once. A written answer is never taken back, because an agent may have read it already. A failure shows its reason in the panel.

A brief's line `- **Evidence:** [before](/abs/before.png) [after](after.png)` shows those pictures side by side under the question (six at most, 10 MB each; png, jpg, webp, gif). An intent or plan gate shows the document to approve instead.

**Open ticket** opens the link in one popup window docked to the left edge of the screen, not a tab, beside the decision panel, which stays on the right, so you read the ticket and decide at once. That window follows you to the next card's ticket as you move on. Ticket sites such as Jira refuse to be framed (X-Frame-Options).

In the reply box, Enter sends and Shift+Enter starts a new line; an Enter that confirms Korean (IME) input never sends. The list's reply box works the same.

Every button shows a tooltip with its action and key on hover or keyboard focus, such as "Open ticket (T)". **Keys** in the top strip, or `?`, opens the table below. Single keys work only outside a text box.

### Keyboard

| Key | Does |
|-----|------|
| ←/→, j/k | Previous or next card of yours |
| 1–9 | Send the choice with that number |
| R | Go to the reply box |
| Enter / Shift+Enter | In the reply box: send / new line |
| T | Open ticket |
| F | Fix by agent |
| Q | Ask the AI about this card |
| U | Undo the answer just sent |
| M | More or less |
| A | Go to Approve (approve there with Enter or Space) |
| ? | The key table |
| Esc | Close the tooltip, the key table, then the panel |
| ←/→, Home/End | On the width handle: panel width |

Approval is a human gate, so no single key approves.

A newly opened board asks older board windows to close (BroadcastChannel); a browser closes only windows scripts may close, such as the app's.

### A feed from another program

An optional **feed** lets another program, such as a ticket factory, add its own status to the board. The server reads `SDLC_TODO_FEED`, else `todo-feed.json` beside the to-do file (`~/.sdlc/todo-feed.json` by default; up to 1 MB), watches it, serves it at `GET /api/feed` behind the token like every `/api` route, and sends it as `feed` (and `feedError` when unreadable) in every payload and event. Without the file the board works the same. Schema version 1; every field is optional and every string is shown as plain text:

```json
{"version": 1, "source": "factory", "generatedAt": "ISO time",
 "status": {"state": "idle|running|held|off", "text": "", "lanes": {"busy": 1, "total": 3}, "nextRunAt": "ISO time"},
 "alerts": [{"level": "bad|warn|info", "text": "", "since": "ISO time"}],
 "items": {"<ticket label or sdlc slug>": {"slug": "", "column": "", "chip": "", "turn": "", "waitingText": "", "service": "", "nextStep": "", "updatedAt": "ISO time"}},
 "runs": [{"key": "", "label": "", "startedAt": "ISO time", "endedAt": "ISO time", "outcome": "ok|fail|unknown"}],
 "health": [{"title": "", "rows": [{"label": "", "value": "", "level": "bad|warn|info"}]}]}
```

A feed item matches a card by its ticket label (`WEB-123`), else by a member's sdlc slug. `column` (a phase or `done`) moves the card; `turn` (`you`, `others`, `blocked` or `agent`) changes its row only while the to-do says agent's or others' turn, so a feed never hides your turn or a block; `chip` is shown on the card. Runs draws `runs` as a day timeline; Health shows `health` and `alerts`. The kit still calls no ticket API: the producer writes the file.

## Languages and statuses

The unified workspace (`/`), `/legacy` board, and TUI all default to English and support Korean. Switch `/` between **English** and **한국어** anytime in Settings (persisted in `workspace.json`). For the TUI and `/legacy`, pass `--lang ko` or set `SDLC_TODO_LANG=ko` (flag wins; press `L` in the TUI or use `/legacy`'s language menu to switch until restart or reload).

Statuses say who acts next: your turn (approve intent, approve plan or answer), working now (an agent marked it with `working` within the last 3 minutes; it shows how long and on what), agent's turn (nobody is on it yet), answered — not picked up yet, not started, blocked — fix needed, or done; the row where agents stop says so.

## What an agent can attach to an item

An item may carry a markdown brief (`brief <id> <absolute path>` or `add --brief PATH`, stored as `  - brief: <path>`); the app and page show it like an sdlc work document (At a glance, Questions for you, full text folded) without approval. Write it from `todo/brief.md`, the one format the app reads (Your call, What changes, AI pick, Phase, Background, Why); leave out a line you cannot fill. Every fenced code block in a brief or work document gets a Copy button that copies its exact text, so a run sheet's SQL or command can be pasted as written.

An item may also name the repositories its change touches (`repos <id> web-api,admin-api`, stored as `  - repos: web-api, admin-api`; no name clears it). The board card, the page row and detail, and the TUI row and detail show them.

A decision can offer one-click answers (`choices <id> "proceed | fix first | hold" [--pick N]`, stored as `  - choices: proceed | fix first | hold` and `  - pick: N`; up to 6 labels, no labels clears them). On an open item the page and the TUI (number keys) show one button per label; a click sends that exact label as an ordinary reply, and the picked one comes first, marked Recommended. Open items that need you and share a ticket link sit together under that ticket in the page. When the document has a numbered Options list whose bold labels match the choices one to one, the board shows each option's words on its button.

An agent can also prefill the answer it recommends (`suggest <id> "answer"`, stored as `  - suggest: answer`; a human reply or no text clears it). The page reply box and the TUI reply line (`r`) start with that text, so sending it as-is takes one press; an edit is never overwritten, and a new suggestion replaces only an unedited one. The panel shows the brief's Your call and AI pick, then Background, What changes and Why, and marks a decision without a recommendation "Yours to decide".

## While an agent is working

An agent working on an item right now marks it with `todo.mjs working <id> ["step"]` (e.g. `build`, `dev QA`), repeats it at least every 60 s, and clears it with `working <id> --off`. The mark lives in `todo-working.json` beside the to-do file (owner-only), never in `todo.md`, and expires 3 minutes after its last refresh, so the mark of a worker that died disappears by itself. Every view shows it as "Working now · 12 min · build" with a pulsing green dot; an open item no agent has marked reads "Agent's turn". `list --json` and the web API carry it as `working: {what, since, beat}` or `null`.

**Wake the waiting agent.** An agent that runs in an hc (herdr-core) terminal records that terminal (`$HC_TERMINAL_ID`) when it runs `wait`, `start`, `take`, `next` or `working` on an item; the address and the terminal's creation time live in `todo-wake.json` beside the to-do file (owner-only). When the human answers or approves that item on the page or in the app, the board types one line into the terminal (`hc send`): `sdlc To-do: the human answered item <id>. Run node "<kit>/todo/todo.mjs" take <id> --json …`, which starts the agent's next turn. It types only into a live terminal that is still the recorded one and runs an agent (hc reports its app), never into a shell; hc itself waits for a person's unfinished draft and refuses a program showing a dialog. A removed terminal is forgotten, `done` clears the mark, and `SDLC_TODO_WAKE=0` turns it off. A mark follows the item's id: after a retitle the agent learns of the answer from `next` or `take` instead. Factory and prototype items keep their own wake. Without hc nothing changes: agents learn of answers from `next` and `take`.

## Other computers

With hc connected to other machines (`hc machine ls`), the Decisions list also shows the items another machine's list waits on, tagged with the machine name (`GET /api/peers`). The board reads them there with `hc exec --on <machine>` running that machine's `todo/peers.mjs`, so no port opens and no token leaves either machine. An answer typed here (a reply, a one-click choice or the suggested answer) is written on that machine as the human's reply, checked against the version shown (`POST /api/peers`, same-origin only), and wakes the agent waiting there in its own terminal (`<machine>/<terminal>`). Picking one shows the same panel as a local item, with its brief and the pictures its Evidence line names read on that machine (`POST /api/peers` `document` and `evidence`, 4 MB a picture). Approvals, commands to run, factory and prototype items stay on their own machine; the page says so and shows the document to approve. `todo-peers.json` beside the to-do file picks the machines: `{"machines": ["laptop", {"name": "pc", "kit": "/abs/sdlc-kit", "todo": "/abs/todo.md"}]}`; without it every connected machine is asked, and `{"machines": []}` turns it off. Without a `kit`, the other machine needs sdlc-kit under `~/.agents/skills`, `~/.claude/skills` or `~/.codex/skills`, and `node` on its PATH; it may run macOS, Linux or Windows.

## Commands you run yourself

When the human has to run something (a VPN login that asks for an OTP, say), the agent records it with `run <id> "command"` (`  - run: command`; a reply, `resume`, `done` or no text clears it). The page shows the command with a button. In the app on macOS with zsh it is **Open in Terminal**: Terminal opens with the command typed at the prompt but not run, so you read it and press Enter. Elsewhere it is **Copy command**. The TUI details show the command.

**Run command.** For one command an agent may not run (an `rm -rf` outside its folders, say), it records `exec <id> --json '{"argv":["rm","-rf","/abs/path"],"cwd":"/abs/dir","why":"one sentence"}'` (one `  - exec: JSON` line; `exec <id> --clear`, a reply, `wait`, `resume` or `done` clears it). The terminal `run` above is unchanged, and an item may carry both. An item with `exec` is your turn. The board panel and the list details show it under "Command to run" with its folder, argument count and reason; line breaks, invisible and direction-changing characters are shown as escapes such as `$'…\n…'`, with a warning. **Run command** (key `X`) opens a dialog that shows the program that will actually start, found on your login shell's PATH; if it is not found, nothing can run. A long command must be opened with **Show all** first. Only **Run**, or Enter at least 0.4 s after the dialog opens (a held key's repeats are ignored), makes the server start that program without a shell, for at most 300 s; then the whole process group gets TERM and, 5 s later, KILL. The exit code and the end of the output appear. On exit 0, when no new question arrived meanwhile, `ran: <command> (cwd <folder>) → exit 0 · output: "<last line>"` is saved as your reply and the command is cleared; a failure keeps the wait and the command to retry or answer by hand. Start and end are recorded on the item (`exec started run=…`, `exec finished run=…`) and in `~/.sdlc/todo-runs.log` (owner-only); a run cut off by a server stop is marked "interrupted (server restarted)" at the next start. Each finished run also stores one `  - execResult: {"argv":[…],"cwd":"…","resolved":"/abs/program","exitCode":0,"timedOut":false,"signal":null,"at":"ISO time","run":"id"}` line (the latest run only; `exec --clear`, replies, `wait`, `resume` and `done` keep it), shown as `execResult` in `list`/`next`/`take --json` and `/api/items`; programs read that, not the reply text. On Windows the board does not run commands yet: it shows why, `execPath` is `''`, and `/api/exec` answers 409. A command result is not approval.

## Replies, server and pinned items

A reply shows "answered — no agent has picked it up yet" until an agent reads it with `next` or `take`; after an sdlc wait the item then waits for you again until sdlc.sh moves on. A worker that waits on you outside sdlc (an approval, a ticket answer) records it with `wait` and drops it with `resume`. When someone else must answer first (QA, a planner), `others <id> "who"` marks it "waiting on someone else": it leaves Needs you, `next` passes it by (`take` exits 15), and a reply, `wait` or `resume` clears it.

All surfaces share one server: the first launch writes its port and token to `todo-web.json` beside the to-do file (owner-only), and later launches, the app and `todo.mjs serve` reuse it while it answers.

A pinned item (`todo.mjs pin <id>`), such as a setting switched with its choices, stays at the top of the list and of its board cell and is not counted as needing you. The app (`todo/app`, Tauri 2, macOS and Windows) starts with no window: it sits in the menu bar or tray with a count of items that need you and notifies you when one appears. Launching it or a left click on the icon opens the board: the web page above, in one window of the app drawn by the system webview (WKWebView, WebView2). Its menu has Open board and Quit; starting it again for the same list brings the running one forward. The window keeps its size and place in `todo-app-window.json` beside `todo-app.json`. Closing it frees its webview, unless something is unsent (a draft, a memo not yet saved, a running command); then it only hides. After a server restart it loads the new address without coming forward, and while no server answers a small page says why and opens the board as soon as one does. `--background` or `SDLC_TODO_BACKGROUND=1` starts it in the tray only, for a login item.

## The desktop app

A ticket the board opens (its link, **T**) shows, on macOS, in your own Google Chrome, where your Jira login lives, in one window docked at the screen's left edge (45% wide, full height) and reused for the next ticket; the board and its panel stay where they are. macOS asks once to let the app control Chrome. Without Chrome, when that fails, and on Windows, the ticket opens in the default browser and does not follow the selection. Only http(s) and `mailto:` links leave the board; the window never leaves its server's origin. Where the webview cannot start, the board opens in the default browser.

When no server runs, the app serves the list's API in its own process (Rust, no `node` server), and that server ends with the app: a browser tab on it goes offline on Quit. The CLI and TUI stay on Node and write the same list under the same lock; the app itself starts Node only for the few inputs JavaScript alone answers exactly (unusual links or dates, broken status output).

In the app's window the page also has what is yours alone: a memo on an item, the text size (also ⌘/Ctrl with +, − and 0) and the font, under **Text**. They stay in `todo-app.json` beside the session file and never reach the list, the server or an agent. The page asks the app for them through seven commands that only the page it opened may call, and once that page's server is lost it may only hand in what is still unsaved. Quit asks first when something is unsent, and what you were writing stays when the server is replaced.

On macOS, `todo/app/install-macos.sh [DIR]` builds `sdlc To-do.app` (name: `SDLC_TODO_APP_NAME`) in `~/Applications`; its Info.plist records the kit, node, language and `SDLC_TODO`, because Finder starts apps without a shell `PATH`. Run it again after updating the kit or moving node.

**Phones later.** The app's code is laid out as Tauri 2 expects for iOS and Android (a library with the mobile entry point), but no mobile target is built. Open decisions before one can be: the list and its server stay on the computer, so a phone needs (1) remote access to a server that today listens on `127.0.0.1` only, (2) pairing that gives a phone its own revocable token instead of the per-run one, (3) TLS the phone trusts, and Host/Origin rules for that address, and (4) which rights a remote device gets: reading and answering, or also approvals and Run command. Nothing is opened to the network until these are decided.

## Fix by agent

**Fix by agent** (page button, TUI `f`) on a blocked sdlc item records `fix requested`; the next `next` or `take` hands the block to an agent once (exit `0`, `"fix": true`), then it stops the queue again until cleared.

To start an agent right away, put a command in `todo-agent.json` beside the to-do file, for example `{"fix": ["claude", "-p", "follow {kit}/todo/AGENT.md; take {id} and clear its block"]}`; `{id}`, `{kit}` and `{project}` are filled in and it runs detached in the project.

## Ask the AI about a card

**Ask about a card** (panel, `Q`): a conversation about one card, apart from the answer box, so a question is never recorded as a decision. Ask in the **Dev details** tab for a technical answer that cites the relevant classes, SQL, tables and lines of code. Your own installed and signed-in CLI answers, Claude Code or Codex, switchable per question; the app has no login and stores no token. Asking is on by default: without `ask`, Claude Code (then Codex) answers and reads the item's project. `"ask": false` turns it off (for cards; the advisors keep their defaults), and an `ask` like the one below changes the engines, folders and context. Each card says which AI answers on this computer ("Connected AI: Claude · Codex"), or why none can (`"ask": false`, no Claude Code or Codex found, an unreadable `ask`), with a Check again button; while none can, the AI buttons are hidden and nothing is sent:

```json
{ "ask": { "engines": ["claude", { "id": "codex", "effort": "medium", "tier": "fast" }],
           "read": ["/home/me/code/shop"], "deny": ["**/application*.yml"],
           "context": ["/home/me/bin/ticket-context", "{key}"], "notes": "The wiki index is /home/me/code/shop/wiki/INDEX.md." } }
```

`read` names the folders it may read (default: the item's project and its `.sdlc`); `deny` adds file names to those never read (`.env*`, keys, `.git`, …). `context` is an optional command whose output goes with the question, such as the ticket and its comments (`{key}` is the ticket label, also `{id}`, `{slug}`, `{project}`); a first line `code: /folder (branch · commit)`, a folder inside `read`, makes answers read that checkout and name it; an answer that ends with an error is used once, marked as incomplete, and not kept. An engine can only read. Claude Code runs with `--restricted --safe-mode` and its Read, Grep and Glob tools; Codex runs without a shell and reads through `todo/ask-tools.mjs`; one that shows any other tool is stopped. The card, its brief (wherever it lies, unless `deny` names it), files and the context are data to it, but they do go to the engine's provider: name only folders that may. A conversation replies to nothing, approves nothing and changes nothing; it is kept in `todo-ask/` beside the list (0600) until **New conversation**; one of a card without a link also goes 30 days after its item left the list or got another name.

## Add a language

To add a language, copy `todo/locales/en.mjs` to `todo/locales/<code>.mjs`, translate `name` and every message, and add its import to `locales` in `todo/i18n.mjs`.

The flag, the TUI key, the page menu and the served files follow that registry; the parity test fails on a missing key or `{placeholder}`, and a missing key shows in English.

## For agents and hosts

Agents and programs use `todo.mjs add` to attach a project path and ticket link, including Jira links.

The kit makes no Jira API calls.

Every sdlc slug, new or resumed, has a to-do item.

Have a host follow [todo/AGENT.md](../todo/AGENT.md) to work proactively.

It includes Claude Code `/loop`, cron/launchd and Paseo recipes; the kit never runs a model.

`next` exits `0` workable, `10` waiting for the human, `20` blocked with error text, or `30` nothing to do; it passes items waiting on someone else, which `take` returns with `15`.

Agents must stop at a waiting or blocked first item and never skip to a lower one.

Gate approvals and intent Questions for you surface through sync; the agent stops without adding an explicit wait.

Use `wait` only for questions sdlc.sh does not track, such as which project or a question outside an sdlc artifact.

Decide in the TUI, web page or chat; replies inform the artifact and never count as approval.

The web page shows intent or plan before approval.

## The to-do file

Completed items are checked, struck through and moved to Done, newest first.

Done keeps 30 items; older ones move to `todo-archive.md` beside the to-do file.

History records local time as `YYYY-MM-DD HH:MM`, with the author and action.

You can edit the file directly; saving an old editor buffer can overwrite newer changes.

## Security

Web access stays on `127.0.0.1`, with Host/Origin checks and a per-run token held in memory by the server and page.

The session file `todo-web.json` beside the to-do file holds the token so that the app and later launches can reach the running server. Only its owner can read it, agents never do, and it is removed when the server stops. The browser may keep the opened URL in history.

Approve binds the bytes shown through `sdlc.sh approve <intent|plan> <slug> --human "<words>" --sha <hex>`; changed bytes are refused. A gate sdlc leaves to an agent (`approve intent --agent`, when `human_gates` does not name it) shows Approve too while an agent that may not approve waits on you with a wait that asks for it (approve, 승인); that approval answers the wait.

Same-user programs are outside this boundary, as with `--human`.

The board and the feed change none of this. The feed is untrusted text: the page shows it as plain text, and it can move or label a card but never answer, approve or hide your turn.
