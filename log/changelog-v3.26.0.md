# sdlc-kit v3.26.0

## Connect a project in Settings

Choose **Investigate only** or **Local edits and commits**, review the folder and commit, then confirm on the computer running the worker. You can change permissions and disconnect projects without editing JSON. Only connect repositories that your provider is allowed to process.

## Give each goal its own branch

New goals start in a Git worktree at the submitted commit. Your original working files stay in place. The task card shows the branch and folder. Completed worktrees remain available for review. The worker does not merge, push or deploy changes.

## Recover from failed checks

The worker can repair a failing test in the isolated worktree and check the result again. Temporary errors retry with backoff when the work is unchanged. The default limit is two retries. Set it to zero to turn recovery off. An uncertain result keeps the task open, and required approvals still apply.

## Track cost and outcomes

Open **Automation → Cost and performance** for per-goal costs, unattended completion, rework and median completion time. The dashboard separates reported charges from estimates and missing data. Optional token rates apply to future calls.

## Upgrading

Rebuild and restart the desktop app so its embedded server can load the new workspace module. Existing project entries are preserved. Review unfinished in-place jobs before resuming them. The [local automation guide](https://github.com/cskwork/sdlc-kit/blob/v3.26.0/docs/local-automation.md) covers permissions, recovery limits and legacy adapters.
