import { batch } from "solid-js"
import type { Path, Workspace } from "@apexo/sdk/v2"
import { createStore, reconcile } from "solid-js/store"
import { createSimpleContext } from "./helper"
import { useSDK } from "./sdk"

type WorkspaceStatus = "connected" | "connecting" | "disconnected" | "error"

export const { use: useProject, provider: ProjectProvider } = createSimpleContext({
  name: "Project",
  init: () => {
    const sdk = useSDK()

    const defaultPath = {
      home: "",
      state: "",
      config: "",
      worktree: "",
      directory: sdk.directory ?? "",
    } satisfies Path

    const [store, setStore] = createStore({
      project: {
        id: undefined as string | undefined,
        worktree: undefined as string | undefined,
        mainDir: undefined as string | undefined,
      },
      instance: {
        path: defaultPath,
      },
      workspace: {
        current: undefined as string | undefined,
        list: [] as Workspace[],
        status: {} as Record<string, WorkspaceStatus>,
      },
    })

    async function sync() {
      const selected = await sdk.transport()
      const [catalog, locationPath] = await Promise.all([
        selected.catalog(),
        sdk.client.v2.location
          .path({ location: sdk.directory ? { directory: sdk.directory } : undefined })
          .then((res) => res.data)
          .catch(() => undefined),
      ])
      const directories = catalog.project.id
        ? await sdk.client.v2.project
            .directories({ projectID: catalog.project.id })
            .then((res) => res.data)
            .catch(() => undefined)
        : undefined
      batch(() => {
        setStore(
          "instance",
          "path",
          reconcile(
            locationPath ?? {
              ...defaultPath,
              directory: catalog.location.directory,
              worktree: catalog.project.directory,
            },
          ),
        )
        setStore("project", {
          id: catalog.project.id,
          worktree: catalog.project.directory,
          mainDir: directories?.findLast((item) => item.strategy === undefined)?.directory ?? catalog.project.directory,
        })
      })
    }

    async function syncWorkspace() {
      // Explicit remote workspace identity is reserved for future placement semantics.
    }

    return {
      data: store,
      project() {
        return store.project.id
      },
      instance: {
        path() {
          return store.instance.path
        },
        directory() {
          return store.instance.path.directory
        },
      },
      workspace: {
        current() {
          return store.workspace.current
        },
        set(next?: string | null) {
          const workspace = next ?? undefined
          if (store.workspace.current === workspace) return
          setStore("workspace", "current", workspace)
        },
        list() {
          return store.workspace.list
        },
        get(workspaceID: string) {
          return store.workspace.list.find((item) => item.id === workspaceID)
        },
        status(workspaceID: string) {
          return store.workspace.status[workspaceID]
        },
        statuses() {
          return store.workspace.status
        },
        sync: syncWorkspace,
      },
      sync,
    }
  },
})
