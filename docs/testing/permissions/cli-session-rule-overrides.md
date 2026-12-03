# BUG-20261202-012 — CLI permission rules skipped when reusing Sessions

- Scope covers the compatibility `run` command and native interactive startup in mini and fullscreen modes.
- Observed behavior was that startup could continue with an existing or forked Session after accepting `--allow` or `--deny`. The rules were written only in the fresh Session creation path. Native headless runs already carry the rules on each input.
- Expected behavior is to reject startup before using an existing Session if the selected mode cannot apply the requested rules.
- Reproduce by creating a Session and launching `apexo mini --session-protocol native --session <id> --fork --deny Bash`. The old startup accepted the flag without setting the rule on the fork.
- Startup now reports that these flags require a fresh Session or native headless execution. The check runs before creating a fork or presenting an existing Session.
- Verification from `packages/apexo` passed all three tests in `GITHUB_ACTIONS=false bun test test/cli/headless-p0.test.ts test/cli/tui-parity-e2e.test.tsx`. The flag validation test accepts a fresh Session with `--deny`, rejects the fork with `--deny`, and accepts a fork without permission flags.
