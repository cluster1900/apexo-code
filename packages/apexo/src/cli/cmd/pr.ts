import { Effect } from "effect"
import { Location } from "@apexo/core/location"
import { UI } from "../ui"
import { effectCmd, fail } from "../effect-cmd"
import { Process } from "@/util/process"

export const PrCommand = effectCmd({
  command: "pr <number>",
  describe: "fetch and checkout a GitHub PR branch, then run apexo",
  builder: (yargs) =>
    yargs.positional("number", {
      type: "number",
      describe: "PR number to checkout",
      demandOption: true,
    }),
  handler: Effect.fn("Cli.pr")(function* (args) {
    const location = yield* Location.Service
    if (location.vcs?.type !== "git") {
      return yield* fail("Could not find git repository. Please run this command from a git repository.")
    }

    const worktree = location.project.directory
    const prNumber = args.number
    const localBranchName = `pr/${prNumber}`
    UI.println(`Fetching and checking out PR #${prNumber}...`)

    const checkout = yield* Effect.promise(() =>
      Process.run(["gh", "pr", "checkout", `${prNumber}`, "--branch", localBranchName, "--force"], { nothrow: true }),
    )
    if (checkout.code !== 0) {
      return yield* fail(`Failed to checkout PR #${prNumber}. Make sure you have gh CLI installed and authenticated.`)
    }

    const prInfoResult = yield* Effect.promise(() =>
      Process.text(
        [
          "gh",
          "pr",
          "view",
          `${prNumber}`,
          "--json",
          "headRepository,headRepositoryOwner,isCrossRepository,headRefName",
        ],
        { nothrow: true },
      ),
    )

    if (prInfoResult.code === 0 && prInfoResult.text.trim()) {
      const prInfo = JSON.parse(prInfoResult.text)

      if (prInfo?.isCrossRepository && prInfo.headRepository && prInfo.headRepositoryOwner) {
        const forkOwner = prInfo.headRepositoryOwner.login
        const forkName = prInfo.headRepository.name
        const remoteName = forkOwner

        const remotes = (yield* Effect.promise(() => Process.text(["git", "remote"], { cwd: worktree, nothrow: true })))
          .text.trim()
        if (!remotes.split("\n").includes(remoteName)) {
          yield* Effect.promise(() =>
            Process.run(["git", "remote", "add", remoteName, `https://github.com/${forkOwner}/${forkName}.git`], {
              cwd: worktree,
              nothrow: true,
            }),
          )
          UI.println(`Added fork remote: ${remoteName}`)
        }

        yield* Effect.promise(() =>
          Process.run(["git", "branch", `--set-upstream-to=${remoteName}/${prInfo.headRefName}`, localBranchName], {
            cwd: worktree,
            nothrow: true,
          }),
        )
      }
    }

    UI.println(`Successfully checked out PR #${prNumber} as branch '${localBranchName}'`)
    UI.println()
    UI.println("Starting apexo...")
    UI.println()

    const code = yield* Effect.promise(
      () =>
        Process.spawn(["apexo"], {
          stdin: "inherit",
          stdout: "inherit",
          stderr: "inherit",
          cwd: process.cwd(),
        }).exited,
    )
    if (code !== 0) return yield* Effect.die(new Error(`apexo exited with code ${code}`))
  }),
})
