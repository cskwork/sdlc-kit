# Troubleshooting

Start with `sdlc.sh next <slug>`. It names the first thing that is missing, and most problems end there. Most headings below are messages quoted from the script.

## Setup

### no .sdlc/config.md found

You are outside a project that uses the kit, or it has not been set up. Go to the project folder and run `~/sdlc-kit/sdlc.sh init`. Commands work from any folder below it.

### The agent starts coding straight away

The agent has not loaded the kit. Check these in order:

1. The link exists: `ls ~/.claude/skills/sdlc-kit/SKILL.md` for Claude Code, or `~/.agents/skills/sdlc-kit/SKILL.md` for Codex and Gemini CLI.
2. The project has a `.sdlc/` folder. The agent uses it to recognise that your request belongs to the kit.
3. You started a new session after installing. A running session may not see a new skill.

If it still does not start, say "start SDLC" together with your request.

### bad interpreter: /usr/bin/env bash^M

The files were checked out with Windows line endings. The kit's own `.gitattributes` prevents this in a fresh clone, so clone it again rather than copying the files.

## Intent and plan

### clarity 75% < 90%

The table *How sure we are* in `intent.md` has areas that are not settled. One area may be assumed. Two assumed areas, or one open area, are too many. The message names the areas. The agent should look at the code, reproduce the problem or ask you.

### that note answers a blocking question

The agent tried to use your answer to a question as your approval. Read *At a glance* and *Risks*, then say clearly that this is what you want.

### intent.md changed after approval

Someone edited the file after you approved it, so your approval no longer applies. Read it again and approve it again, or restore the earlier text. `PLAN.md changed after approval` works the same way.

### risk flags need --human approval

The plan touches data, a public API, security or infrastructure. Only you can approve it, whatever the settings say. The plan also needs an `Undo:` line that says how to reverse the change.

### O2 has no must scenario

Each result that the intent promises (`O1`, `O2` and so on) needs at least one required scenario in the plan. Add one that shows the result.

## Review and score

### review PASS required for current build entry

The code changed since the last review, or the work came back to Build. Ask a separate reviewer for a new round.

### review.md has no new round

A verdict counts only once. The reviewer has to add a new round to `review.md` before you record it.

### HEAD differs from Commit

The tested commit is not the one checked out now. Check out the commit in `evidence.md`, or test the new one.

### dirty tree in

There are uncommitted changes, so the test may not match the commit. Commit or remove them. If the message lists only build output, name the exact folder in `artifacts:` in `config.md`.

### missing or empty log

Every pass and every failure needs its raw output in the feature's `logs/` folder. Run the scenario again and save what it printed.

### evidence.md is missing S3

A scenario in the plan has no result. Scenarios are never removed quietly: run it, mark it `BLOCKED` with what is missing, or decide yourself to take it out of the plan.

## The work stopped

### stopped for the human

The work failed review three times, came back three times, or needs an environment you have to provide. The message gives the reason.

1. Read `review.md` and `evidence.md` in `.sdlc/work/<slug>/`.
2. Decide: change the plan, provide what is missing, or stop.
3. To go on, run `sdlc.sh approve plan <slug> --human "<your decision>"`. To stop, run `sdlc.sh close <slug> dropped "<reason>"`.

### is locked by another sdlc.sh run

Another command is changing the same feature. Wait for it to end. If no `sdlc.sh` is running, remove the lock file that the message names.

### legacy v0 feature

The feature was started with version 0 of the kit. Finish it with that version (`git -C ~/sdlc-kit checkout v0.27.0`) or close it as dropped.

## Questions

### Does it send my code anywhere?

The core script makes no network requests. It reads and writes files on your computer. Your AI tool sends what it reads to its own provider, as it does without the kit. The optional workspace listens only on `127.0.0.1` and uses the AI tools you are already signed in to.

### How do I update the kit?

Run `git -C ~/sdlc-kit pull`. Features in progress keep their files. [Release notes are on GitHub](https://github.com/cskwork/sdlc-kit/releases).

### How do I remove it?

Delete the link in your skills folder, `~/sdlc-kit`, and the `.sdlc/` folder of each project. If the workspace was used, its to-do file and settings are in `~/.sdlc/`. The kit does not change tracked files in your project.

### Can it prove who approved something?

No. It records the words of the approval, but any program running under your account could record one. The same applies to the reviewer: the script stores the verdict and cannot tell who wrote it.

### Something else is wrong

[Open an issue on GitHub](https://github.com/cskwork/sdlc-kit/issues) with the output of `sdlc.sh --version`, the command you ran and the full message. Remove anything private first.
