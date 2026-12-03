import { Flag } from "@apexo/core/flag/flag"
import { Effect } from "effect"
import path from "path"

const preserveExerciseGlobalRoot = !!process.env.APEXO_HTTPAPI_EXERCISE_GLOBAL
export const exerciseGlobalRoot =
  process.env.APEXO_HTTPAPI_EXERCISE_GLOBAL ??
  path.join(process.env.TMPDIR ?? "/tmp", `apexo-httpapi-global-${process.pid}`)
// Native provider discovery must not read the developer's keyring or call their account during tests.
process.env.APEXO_TEST_HOME = path.join(exerciseGlobalRoot, "home")
process.env.XDG_DATA_HOME = path.join(exerciseGlobalRoot, "data")
process.env.XDG_CONFIG_HOME = path.join(exerciseGlobalRoot, "config")
process.env.XDG_STATE_HOME = path.join(exerciseGlobalRoot, "state")
process.env.XDG_CACHE_HOME = path.join(exerciseGlobalRoot, "cache")
export const exerciseConfigDirectory = path.join(exerciseGlobalRoot, "config", "apexo")
export const exerciseDataDirectory = path.join(exerciseGlobalRoot, "data", "apexo")

const exerciseModelsPath = path.join(import.meta.dir, "..", "..", "tool", "fixtures", "models-api.json")
process.env.APEXO_MODELS_PATH = exerciseModelsPath
Flag.APEXO_MODELS_PATH = exerciseModelsPath
process.env.APEXO_DISABLE_MODELS_FETCH = "true"
Flag.APEXO_DISABLE_MODELS_FETCH = true

const preserveExerciseDatabase = !!process.env.APEXO_HTTPAPI_EXERCISE_DB
export const exerciseDatabasePath =
  process.env.APEXO_HTTPAPI_EXERCISE_DB ??
  path.join(process.env.TMPDIR ?? "/tmp", `apexo-httpapi-exercise-${process.pid}.db`)
process.env.APEXO_DB = exerciseDatabasePath
Flag.APEXO_DB = exerciseDatabasePath

export const original = {
  APEXO_SERVER_PASSWORD: Flag.APEXO_SERVER_PASSWORD,
  APEXO_SERVER_USERNAME: Flag.APEXO_SERVER_USERNAME,
}

// This harness owns these files. Call only after its scenario and HTTP service scopes close.
export const resetExerciseDatabase = Effect.promise(async () => {
  const fs = await import("fs/promises")
  await Promise.all(
    [exerciseDatabasePath, `${exerciseDatabasePath}-wal`, `${exerciseDatabasePath}-shm`].map((file) =>
      fs.rm(file, { force: true }),
    ),
  )
})

export const cleanupExercisePaths = Effect.promise(async () => {
  const fs = await import("fs/promises")
  if (!preserveExerciseDatabase) {
    await Promise.all(
      [exerciseDatabasePath, `${exerciseDatabasePath}-wal`, `${exerciseDatabasePath}-shm`].map((file) =>
        fs.rm(file, { force: true }).catch(() => undefined),
      ),
    )
  }
  if (!preserveExerciseGlobalRoot)
    await fs.rm(exerciseGlobalRoot, { recursive: true, force: true }).catch(() => undefined)
})
