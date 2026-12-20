# `/pr sync` — Synchronize the Stack

Synchronize the current `gh stack` with GitHub: fetch, reconcile remote stack
state, fast-forward the trunk, cascade-rebase layers as necessary, force-push
safely, and refresh pull-request/stack state.

## Flags

- `--no-push` — rebase locally without pushing. This is implemented with
  `gh stack rebase`, because `gh stack sync` intentionally always pushes.

## Workflow

### 1. Pre-flight

```bash
gh stack --help >/dev/null || {
  echo 'Install the official extension: gh extension install github/gh-stack' >&2
  exit 1
}
git status --porcelain
```

If anything is uncommitted, stop. Do not auto-stash: different layers may own
different work.

### 2. Synchronize

For normal synchronization:

```bash
gh stack sync
```

This rebases the bottom layer onto updated trunk, then cascades upward so each
higher layer remains based on its updated parent. It does not rebase every
branch directly onto trunk.

For `--no-push`, fetch and cascade-rebase locally without pushing:

```bash
gh stack rebase
```

If a rebase conflicts, stop. Tell the user to resolve, stage the resolution,
then run `gh stack rebase --continue`; `gh stack rebase --abort` restores the
stack to its pre-rebase state.

### 3. Report

Run `gh stack view` and report the resulting branch/PR state. When using
`--no-push`, explicitly say that the rebased branches remain local and require
`gh stack push` (or `/pr submit`) after inspection/testing.

## Important

- Never use plain `git push --force`.
- Never merge trunk into a stack branch, use an unqualified `git pull` there, or
  independently rebase every branch onto trunk.
- After a full stack merge, use `gh stack sync --prune`; after a partial merge,
  use `gh stack sync` and let GitHub and `gh stack` retarget and rebase the
  remaining layers.
- In a linked git worktree where trunk is checked out in the primary worktree,
  `gh stack sync --prune` cannot check out or fast-forward local trunk and may
  leave the merged current branch checked out. After confirming the branch(es)
  merged, fetch `origin/<trunk>`, run `git checkout --detach origin/<trunk>`,
  and delete only the merged local branch(es) with `git branch -D` rather than
  modifying the primary worktree.
- Do not manually retarget child PRs; `gh stack` owns the remote stack state.
- Do not auto-resolve conflicts.
