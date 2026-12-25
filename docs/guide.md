# Your first feature

This page installs the kit, then follows one small feature from request to delivery. Every command and every line of output below comes from a script you can run yourself.

## What you need

- Bash and git. On Windows, use Git Bash or WSL.
- An AI coding tool that reads files and runs commands: Claude Code, Codex, Gemini CLI, pi or a similar one.
- Node 18 or later, only for the optional [workspace](workspace.md).

## Install it

Clone the kit once per computer, then link it where your tool looks for skills.

```bash
git clone https://github.com/cskwork/sdlc-kit ~/sdlc-kit
```

For Claude Code:

```bash
mkdir -p ~/.claude/skills && ln -s ~/sdlc-kit ~/.claude/skills/sdlc-kit
```

For Codex and Gemini CLI, which both read `~/.agents/skills`:

```bash
mkdir -p ~/.agents/skills && ln -s ~/sdlc-kit ~/.agents/skills/sdlc-kit
```

For a tool without a skills folder, add this line to the instruction file it reads (`AGENTS.md`, `CLAUDE.md` or `GEMINI.md`):

```text
For SDLC work, read ~/sdlc-kit/SKILL.md and follow it.
```

## See it run without an AI

This command takes one feature through all four phases in a temporary folder. It uses the real script. The files that an agent, a reviewer and a tester would write are prepared in advance, so you need no account.

```bash
bash ~/sdlc-kit/examples/first-feature.sh
```

The project in the example has one script, `report.sh`, which prints a sales report as plain text. The sales team asks for CSV. The next four sections explain what you see.

### 1. Intent: agree on the request

The agent writes `intent.md`: what was asked, what it understood, what is left out and what could go wrong. Then it asks the script for the next step.

```console
$ sdlc.sh next sales-csv
NEEDS-HUMAN intent: intent not approved; approve intent --human
(exit 10)
```

The agent stops here. You read the page and answer in your own words, and the agent records them:

```console
$ sdlc.sh approve intent sales-csv --human "yes, that is what I want"
intent approved. Run sdlc.sh next sales-csv.
```

### 2. Plan: find side effects first

Separate helpers look at everything that reads or writes the same data. The plan is one page with today's behaviour, the new behaviour and the scenarios that will prove it. This plan has no risk flag, so the agent may approve it.

The approval belongs to the exact text you read. In the example, someone adds a line to the approved request, and the next checkpoint closes:

```console
$ sdlc.sh check plan sales-csv
GATE CLOSED: intent gate closed: intent.md changed after approval
(exit 1)
```

### 3. Build: a second pair of eyes

The agent makes the smallest complete change and commits it. A separate reviewer, who did not write it, assumes it is wrong. Here the reviewer finds a real mistake, and after the fix the second round passes:

```console
$ sdlc.sh review sales-csv fail "the product name is missing from every line"
review FAIL 1/3
$ sdlc.sh review sales-csv pass "the name is back, the plain text is unchanged"
review PASS. Phase 4: run QA, fill evidence.md, score.
```

### 4. Evidence: the script decides

A tester runs every scenario and saves the output. The product name `Tea, green` contains a comma and breaks into two columns, so scenario S2 fails. The script counts the results and sends the work back:

```console
$ sdlc.sh score sales-csv
SCORE 2/4 (50.0%) · must 2/3
FAIL S2(code)
BLOCKED S4
ROUTE build — return 1/3: S2
```

After the fix, a new review and a new test run:

```console
$ sdlc.sh score sales-csv
SCORE 3/4 (75.0%) · must 3/3
FAIL none
BLOCKED S4
ROUTE deliver — every must PASS; not verified: S4
```

S4 needs a spreadsheet app that this machine does not have. The plan marked it as optional, so the work ships and S4 is listed as not verified. If S4 were required, the script would wait for you. You can [try other results on the front page](https://cskwork.github.io/sdlc-kit/#lab).

## Set up your own project

In your terminal, go to the folder of your project first. `init` prepares the folder you are in:

```bash
~/sdlc-kit/sdlc.sh init
```

It creates the `.sdlc/` folder, prints the full path, and keeps it out of git without changing a tracked file. If the path is not your project, delete that new `.sdlc` folder and run the command again in the right place. Then open the settings:

```bash
${EDITOR:-nano} .sdlc/config.md
```

In `config.md`, fill in the commands your project already has. A small web project could look like this:

```text
build: npm run build
test: npm test
lint: npm run lint
run: npm run dev
e2e: npx playwright test
human_gates: intent
```

Leave a line empty when the project has no such command. You can also ask the agent to fill in the file from the repository. [Every setting is in the reference](reference.md#settings-in-configmd).

## Ask for a change

Write the request in plain words, as you would to a colleague:

```text
Add a CSV download to the monthly sales report.
```

The agent starts the four phases on its own. Its first answer says what will change and what the risks are, and asks whether that is what you want. It may ask a question before that. If it starts changing code straight away instead, send this:

```text
Stop and use sdlc-kit. Read ~/sdlc-kit/SKILL.md first, and confirm the intent with me before you change any code.
```

You are asked at these moments:

| Moment | What you do | Usually answered by |
|---|---|---|
| The intent is ready | Read *At a glance* and *Risks*. Say yes, or correct it. | Whoever made the request |
| The plan raises a risk flag | Decide on data migration or deletion, a public API change, security or infrastructure. | A developer |
| A required scenario could not run | Provide the environment, drop the scenario or stop the work. | A developer, and the requester if a scenario is dropped |
| Something failed three times | Read the record and decide how to continue. | A developer, and the requester if the request changes |
| The work should leave your computer | Allow the push, merge or deployment. | Whoever is in charge of release |

The last column is a common split. The kit does not decide who answers in your team. A plan without a risk flag is approved by the agent, unless you add `plan` to `human_gates`.

A clear answer such as "yes, that is what I want" counts as approval. Silence, "continue" and an answer to a different question do not.

## Pick up where you left off

```bash
~/sdlc-kit/sdlc.sh status            # every open feature and its phase
~/sdlc-kit/sdlc.sh next sales-csv    # the next step for one feature, and why
```

Or tell the agent "continue sales-csv". Everything it needs is in `.sdlc/work/sales-csv/`, so a new session can take over.

## Where to go next

- [Commands and settings](reference.md) lists every command, exit code, setting and file.
- [Troubleshooting](troubleshooting.md) explains the messages you are most likely to see.
- [Workspace](workspace.md) collects the decisions of all your projects in one window.
