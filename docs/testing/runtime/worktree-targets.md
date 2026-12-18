# BUG-20261217-005 Worktree reset and removal accepted unrelated paths

**Scope.** V2 Git worktree reset and removal, including Desktop calls.

**Observed and expected behavior.** In a disposable repository the removal endpoint recursively deleted the primary checkout after Git refused to remove it. Resetting a subdirectory rolled back tracked changes and cleaned untracked files. Both operations should only act on a registered linked root in the selected repository and should propagate Git failures.

**Reproduction.** Use two disposable Git repositories. Create a linked worktree and local changes. Request reset and removal for the primary checkout, a subdirectory, a symlink to the primary checkout, and the unrelated repository. Lock the linked tree and request removal. Never target a working copy containing real data.

**Cause and fix.** The optional path check compared path strings and missed parent-repository discovery. An unconditional filesystem fallback bypassed Git's removal protections. Both actions now canonicalize the target, match a NUL-delimited Git registration, and verify the worktree root and common Git directory. Git exclusively owns removal. A failed clean is surfaced.

**Verification.** From `packages/apexo`, `bun test ./test/server/httpapi-v2-cleanup.test.ts` exercised the actual HTTP handlers and Git. All unsafe targets and a locked removal returned 400. The local edit, untracked file and unrelated Git metadata survived. The valid linked tree with a space in its path reset and was removed successfully after unlocking.
