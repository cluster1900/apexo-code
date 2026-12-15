export type UpdateInstallMode = "auto" | "manual"

export type UpdateErrorCode =
  | "network"
  | "download-failed"
  | "release-invalid"
  | "asset-missing"
  | "checksum-missing"
  | "hash-mismatch"
  | "tampered"
  | "install-failed"

export type UpdateVerificationSource = "sha256sums" | "github-asset-digest"

export type UpdateState =
  | {
      status: "idle"
      autoUpdateEnabled: boolean
      checkedAt?: number
    }
  | {
      status: "checking"
      autoUpdateEnabled: boolean
      checkedAt?: number
    }
  | {
      status: "up-to-date"
      autoUpdateEnabled: boolean
      version: string
      checkedAt: number
    }
  | {
      status: "downloading"
      autoUpdateEnabled: boolean
      version: string
      releaseUrl: string
      assetName: string
      downloadedBytes: number
      totalBytes: number | null
      checkedAt: number
    }
  | {
      status: "verifying"
      autoUpdateEnabled: boolean
      version: string
      releaseUrl: string
      assetName: string
      checkedAt: number
    }
  | {
      status: "ready"
      autoUpdateEnabled: boolean
      version: string
      releaseUrl: string
      assetName: string
      sha256: string
      size: number
      installMode: UpdateInstallMode
      verifiedSources: UpdateVerificationSource[]
      dismissed: boolean
      checkedAt: number
    }
  | {
      status: "installing"
      autoUpdateEnabled: boolean
      version: string
      assetName: string
      installMode: UpdateInstallMode
      checkedAt: number
    }
  | {
      status: "error"
      autoUpdateEnabled: boolean
      code: UpdateErrorCode
      message: string
      version?: string
      releaseUrl?: string
      checkedAt: number
    }

export type DesktopUpdaterPlatform = {
  getState: () => Promise<UpdateState>
  subscribe: (cb: (state: UpdateState) => void) => () => void
  checkAndDownload: () => Promise<UpdateState>
  installUpdate: (version: string) => Promise<void>
  setAutoUpdateEnabled: (enabled: boolean) => Promise<UpdateState>
  dismissVersion: (version: string) => Promise<UpdateState>
}
