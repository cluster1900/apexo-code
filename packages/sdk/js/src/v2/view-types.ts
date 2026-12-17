// UI presentation and projection view-model types preserved for App, TUI, and CLI.
// Wire HTTP types live in ./gen/types.gen.ts (generated strictly from the V2 OpenAPI spec).

import type {
  ApiError,
  ContentFilterError,
  ContextOverflowError,
  FilePartSource,
  GoalRoleModel,
  LlmProviderMetadata,
  LlmToolContent,
  LocationRef,
  McpElicitationForm,
  Message,
  MessageAbortedError,
  MessageOutputLengthError,
  ModelRef,
  Part,
  PermissionReviewMode,
  PermissionRuleset,
  PermissionV2Reply,
  PermissionV2Source,
  ProjectCommands,
  ProjectIcon,
  ProjectTime,
  ProjectVcs,
  Prompt,
  PromptFileAttachment,
  ProviderAuthError,
  Pty,
  QuestionV2Answer,
  QuestionV2Info,
  QuestionV2Tool,
  RevertState,
  Session,
  SessionErrorUnknown,
  SessionInputExecutionPolicy,
  SessionInputOrigin1,
  SessionMessage,
  SessionNextEventPeerSender,
  SessionNextRetryError,
  SnapshotFileDiff,
  StructuredOutputError,
  Todo,
  UnknownError1,
} from "./gen/types.gen.js"

export type Agent = {
  name: string
  description?: string
  mode: "subagent" | "primary" | "all"
  native?: boolean
  hidden?: boolean
  topP?: number
  temperature?: number
  color?: string
  permission: PermissionRuleset
  model?: {
    modelID: string
    providerID: string
  }
  variant?: string
  prompt?: string
  options: {
    [key: string]: unknown
  }
  steps?: number
}

export type AgentConfig = {
  model?: string
  variant?: string
  temperature?: number
  top_p?: number
  prompt?: string
  tools?: {
    [key: string]: boolean
  }
  disable?: boolean
  description?: string
  mode?: "subagent" | "primary" | "all"
  hidden?: boolean
  options?: {
    [key: string]: unknown
  }
  /**
   * Hex color code (e.g., #FF5733) or theme color (e.g., primary)
   */
  color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
  steps?: number
  maxSteps?: number
  permission?: PermissionConfig
  [key: string]:
    | unknown
    | string
    | number
    | {
        [key: string]: boolean
      }
    | boolean
    | "subagent"
    | "primary"
    | "all"
    | {
        [key: string]: unknown
      }
    | string
    | "primary"
    | "secondary"
    | "accent"
    | "success"
    | "warning"
    | "error"
    | "info"
    | number
    | PermissionConfig
    | undefined
}

export type AgentPartInput = {
  id?: string
  type: "agent"
  name: string
  source?: {
    value: string
    start: number
    end: number
  }
}

export type ApiAuth = {
  type: "api"
  key: string
  metadata?: {
    [key: string]: string
  }
}

export type AttachmentConfig = {
  image?: ImageAttachmentConfig
}

export type Auth = OAuth | ApiAuth | WellKnownAuth | ExternalAuth

export type BackgroundTaskDetail = {
  id: string
  type: string
  title?: string
  status: "running" | "completed" | "error" | "cancelled"
  started_at: number
  completed_at?: number
  sessionID: string
  childSessionID?: string
  nextFireAt?: number
  background: boolean
  output: string
  error?: string
}

export type BackgroundTaskSummary = {
  id: string
  type: string
  title?: string
  status: "running" | "completed" | "error" | "cancelled"
  started_at: number
  completed_at?: number
  sessionID: string
  childSessionID?: string
  nextFireAt?: number
  background: boolean
}

export type Command = {
  name: string
  description?: string
  agent?: string
  model?: string
  source?: "command" | "mcp" | "skill"
  template: string
  subtask?: boolean
  hints: Array<string>
}

export type Config = {
  $schema?: string
  shell?: string
  logLevel?: LogLevel
  server?: ServerConfig
  command?: {
    [key: string]: {
      template: string
      description?: string
      agent?: string
      model?: string
      variant?: string
      subtask?: boolean
    }
  }
  skills?: {
    paths?: Array<string>
    urls?: Array<string>
  }
  references?: {
    [key: string]: string | ConfigV2ReferenceGit | ConfigV2ReferenceLocal
  }
  reference?: {
    [key: string]: string | ConfigV2ReferenceGit | ConfigV2ReferenceLocal
  }
  watcher?: {
    ignore?: Array<string>
  }
  ui?: {
    compact_mode?: boolean
    permission_mode?: "ask" | "auto" | "always-approve"
    vim_mode?: boolean
  }
  snapshot?: boolean
  plugin?: Array<
    | string
    | [
        string,
        {
          [key: string]: unknown
        },
      ]
  >
  disabled_providers?: Array<string>
  enabled_providers?: Array<string>
  model?: string
  small_model?: string
  default_agent?: string
  subagent_depth?: number
  username?: string
  mode?: {
    build?: AgentConfig
    plan?: AgentConfig
    [key: string]: AgentConfig | undefined
  }
  agent?: {
    plan?: AgentConfig
    build?: AgentConfig
    general?: AgentConfig
    explore?: AgentConfig
    title?: AgentConfig
    summary?: AgentConfig
    compaction?: AgentConfig
    [key: string]: AgentConfig | undefined
  }
  provider?: {
    [key: string]: ProviderConfig
  }
  mcp?: {
    [key: string]:
      | McpLocalConfig
      | McpRemoteConfig
      | {
          enabled: boolean
        }
  }
  /**
   * Enable or configure formatters. Omit or set to false to disable, true to enable built-ins, or an object to enable built-ins with overrides.
   */
  formatter?:
    | boolean
    | {
        [key: string]: {
          disabled?: boolean
          command?: Array<string>
          environment?: {
            [key: string]: string
          }
          extensions?: Array<string>
        }
      }
  /**
   * Enable or configure LSP servers. Omit or set to false to disable, true to enable built-ins, or an object to enable built-ins with overrides.
   */
  lsp?:
    | boolean
    | {
        [key: string]:
          | {
              disabled: true
            }
          | {
              command: Array<string>
              transport?: "stdio" | "socket"
              extensions?: Array<string>
              languageIds?: {
                [key: string]: string
              }
              disabled?: boolean
              env?: {
                [key: string]: string
              }
              initialization?: {
                [key: string]: unknown
              }
              settings?: {
                [key: string]: unknown
              }
              workspaceFolder?: string
              workspaceOpen?: {
                solution?: string
                projects?: Array<string>
              }
              restartOnCrash?: boolean
              maxRestarts?: number
              timeout?: {
                startup?: number
                shutdown?: number
                request?: number
              }
            }
      }
  env?: {
    [key: string]: string
  }
  instructions?: Array<string>
  memory?: {
    embedding?: {
      provider?: "api" | "local" | "auto"
      model?: string
      dimensions?: number
    }
    search?: {
      max_results?: number
      min_score?: number
      vector_weight?: number
      text_weight?: number
      recency_decay?: number
      temporal_decay?: {
        enabled?: boolean
        half_life_days?: number
      }
      mmr?: {
        enabled?: boolean
        lambda?: number
      }
      source_weights?: {
        global?: number
        workspace?: number
        session?: number
      }
    }
    enabled?: boolean
    initial_injection?: {
      enabled?: boolean
      min_score?: number
    }
    dream?: {
      enabled?: boolean
      min_hours?: number
      min_sessions?: number
      stale_lock_secs?: number
      check_interval_secs?: number
    }
    session?: {
      save_on_end?: boolean
    }
  }
  memory_v2?: {
    enabled?: boolean
    rollout?: "off" | "record_only" | "shadow" | "active"
    capture_enabled?: boolean
    capture_status_enabled?: boolean
    compact_index_enabled?: boolean
    capture_model?: string
    automatic_dream_enabled?: boolean
    manual_dream_enabled?: boolean
    batch_dream_enabled?: boolean
    batch_dream_max_run_secs?: number
    batch_dream_max_calls_per_batch?: number
    batch_dream_max_batch_note_bytes?: number
    dream_model?: string
    archived_retention_days?: number
    job_retention_days?: number
    maintenance_interval_secs?: number
    file_writes_enabled?: boolean
  }
  goal?: {
    report_retention_days?: number
    use_current_model_only?: boolean
    planner_model?: GoalRoleModel
    summary_enabled?: boolean
    strategist_model?: GoalRoleModel
    strategist_every?: number
    skeptic_models?: Array<GoalRoleModel>
    verifier_count?: number
  }
  task?: {
    activeMessages?: boolean
    peerMessages?: boolean
    maxDepth?: number
  }
  toolset?: {
    bash?: {
      cmd_prefix?: string
      output_byte_limit?: number
      default_block_until_ms?: number
      max_block_until_ms?: number
      max_timeout_secs?: number
      scrub_env?: boolean
      env_allow?: Array<string>
    }
  }
  grok_media?: {
    image_gen_model_override?: string
    image_edit_model_override?: string
    disable_zdr_incompatible_tools?: boolean
    team_blocked_reasons?: Array<string>
    zdr_video_output_s3?: {
      bucket: string
      endpoint: string
      region: string
      key_prefix?: string
      expires_secs?: number
      zdr_only?: boolean
      read_write: {
        access_key_id: string
        secret_access_key: string
      }
      read_only?: {
        access_key_id: string
        secret_access_key: string
      }
    }
  }
  media?: {
    image_gen_model_override?: string
    image_edit_model_override?: string
    disable_zdr_incompatible_tools?: boolean
    team_blocked_reasons?: Array<string>
    video_output?:
      | {
          type: "provider"
        }
      | {
          type: "s3"
          bucket: string
          endpoint: string
          region: string
          key_prefix?: string
          expires_secs?: number
          zdr_only?: boolean
          read_write: {
            access_key_id_env: string
            secret_access_key_env: string
          }
          read_only?: {
            access_key_id_env: string
            secret_access_key_env: string
          }
        }
  }
  layout?: LayoutConfig
  permission?: PermissionConfig
  tools?: {
    [key: string]: boolean
  }
  attachment?: AttachmentConfig
  tool_output?: {
    max_lines?: number
    max_bytes?: number
  }
  compaction?: {
    memory_flush?: {
      enabled?: boolean
      soft_threshold_tokens?: number
      max_flush_write_chars?: number
      flush_model?: string
      idle_timeout_secs?: number
      semantic_dedup_threshold?: number
    }
    auto?: boolean
    prune?: boolean
    tail_turns?: number
    preserve_recent_tokens?: number
    reserved?: number
  }
  experimental?: {
    disable_paste_summary?: boolean
    batch_tool?: boolean
    openTelemetry?: boolean
    primary_tools?: Array<string>
    continue_loop_on_deny?: boolean
    mcp_timeout?: number
    policies?: Array<ConfigV2ExperimentalPolicy>
  }
}

export type ConfigV2ExperimentalPolicy = {
  action: "provider.use"
  effect: PolicyEffect
  resource: string
}

export type ConfigV2ReferenceGit = {
  repository: string
  branch?: string
  description?: string
  hidden?: boolean
}

export type ConfigV2ReferenceLocal = {
  path: string
  description?: string
  hidden?: boolean
}

export type Event =
  | EventModelsDevRefreshed
  | EventIntegrationUpdated
  | EventIntegrationConnectionUpdated
  | EventCatalogUpdated
  | EventSessionCreated
  | EventSessionUpdated
  | EventSessionDeleted
  | EventMessageUpdated
  | EventMessageRemoved
  | EventMessagePartUpdated
  | EventMessagePartRemoved
  | EventSessionNextHistoryCopyStarted
  | EventSessionNextHistoryCopyMessage
  | EventSessionNextHistoryCopyCompleted
  | EventSessionNextAgentSwitched
  | EventSessionNextModelSwitched
  | EventSessionNextMoved
  | EventSessionNextPrompted
  | EventSessionNextPromptAdmitted
  | EventSessionNextPromptWithdrawn
  | EventSessionNextInputExecutionSettled
  | EventSessionNextContextUpdated
  | EventSessionNextSynthetic
  | EventSessionNextShellStarted
  | EventSessionNextShellEnded
  | EventSessionNextStepStarted
  | EventSessionNextStepEnded
  | EventSessionNextStepFailed
  | EventSessionNextTextStarted
  | EventSessionNextTextDelta
  | EventSessionNextTextEnded
  | EventSessionNextReasoningStarted
  | EventSessionNextReasoningDelta
  | EventSessionNextReasoningEnded
  | EventSessionNextToolInputStarted
  | EventSessionNextToolInputDelta
  | EventSessionNextToolInputEnded
  | EventSessionNextToolCalled
  | EventSessionNextToolProgress
  | EventSessionNextToolSuccess
  | EventSessionNextToolFailed
  | EventSessionNextRetried
  | EventSessionNextCompactionStarted
  | EventSessionNextCompactionDelta
  | EventSessionNextCompactionEnded
  | EventSessionNextRevertStaged
  | EventSessionNextRevertCleared
  | EventSessionNextRevertCommitted
  | EventMessagePartDelta
  | EventSessionDiff
  | EventSessionError
  | EventCodeReviewStarted
  | EventCodeReviewUpdated
  | EventCodeReviewFinished
  | EventMcpElicitationRequested
  | EventMcpElicitationSettled
  | EventFileEdited
  | EventReferenceUpdated
  | EventPermissionV2Asked
  | EventPermissionV2Replied
  | EventPermissionReviewStarted
  | EventPermissionReviewSettled
  | EventPermissionReviewModeChanged
  | EventPluginAdded
  | EventProjectDirectoriesUpdated
  | EventFileWatcherUpdated
  | EventPtyCreated
  | EventPtyUpdated
  | EventPtyExited
  | EventPtyDeleted
  | EventQuestionV2Asked
  | EventQuestionV2Replied
  | EventQuestionV2Rejected
  | EventTodoUpdated
  | EventLspUpdated
  | EventPermissionAsked
  | EventPermissionReplied
  | EventTuiPromptAppend2
  | EventTuiCommandExecute2
  | EventTuiToastShow2
  | EventTuiSessionSelect2
  | EventMcpToolsChanged
  | EventMcpBrowserOpenFailed
  | EventMcpStatusChanged
  | EventCommandExecuted
  | EventProjectUpdated
  | EventSessionStatus
  | EventSessionIdle
  | EventMemoryCaptureActivity
  | EventQuestionAsked
  | EventQuestionReplied
  | EventQuestionRejected
  | EventSessionCompacted
  | EventVcsBranchUpdated
  | EventWorkspaceReady
  | EventWorkspaceFailed
  | EventWorkspaceStatus
  | EventWorktreeReady
  | EventWorktreeFailed
  | EventServerConnected
  | EventGlobalDisposed
  | EventServerInstanceDisposed

export type EventCatalogUpdated = {
  id: string
  type: "catalog.updated"
  properties: {
    [key: string]: unknown
  }
}

export type EventCodeReviewFinished = {
  id: string
  type: "code_review.finished"
  properties: {
    sessionID: string
    reviewID: string
    revision: number
    status: "admitted" | "capturing" | "running" | "completed" | "failed" | "cancelled" | "interrupted"
  }
}

export type EventCodeReviewStarted = {
  id: string
  type: "code_review.started"
  properties: {
    sessionID: string
    reviewID: string
    revision: number
    status: "admitted" | "capturing" | "running" | "completed" | "failed" | "cancelled" | "interrupted"
  }
}

export type EventCodeReviewUpdated = {
  id: string
  type: "code_review.updated"
  properties: {
    sessionID: string
    reviewID: string
    revision: number
    status: "admitted" | "capturing" | "running" | "completed" | "failed" | "cancelled" | "interrupted"
  }
}

export type EventCommandExecuted = {
  id: string
  type: "command.executed"
  properties: {
    name: string
    sessionID: string
    arguments: string
    messageID: string
  }
}

export type EventFileEdited = {
  id: string
  type: "file.edited"
  properties: {
    file: string
  }
}

export type EventFileWatcherUpdated = {
  id: string
  type: "file.watcher.updated"
  properties: {
    file: string
    event: "add" | "change" | "unlink"
  }
}

export type EventGlobalDisposed = {
  id: string
  type: "global.disposed"
  properties: {
    [key: string]: unknown
  }
}

export type EventIntegrationConnectionUpdated = {
  id: string
  type: "integration.connection.updated"
  properties: {
    integrationID: string
  }
}

export type EventIntegrationUpdated = {
  id: string
  type: "integration.updated"
  properties: {
    [key: string]: unknown
  }
}

export type EventLspUpdated = {
  id: string
  type: "lsp.updated"
  properties: {
    [key: string]: unknown
  }
}

export type EventMcpBrowserOpenFailed = {
  id: string
  type: "mcp.browser.open.failed"
  properties: {
    mcpName: string
    url: string
  }
}

export type EventMcpElicitationRequested = {
  id: string
  type: "mcp.elicitation.requested"
  properties: {
    id: string
    sessionID: string
    assistantMessageID: string
    toolCallID: string
    server: string
    message: string
    form: McpElicitationForm
    createdAt: number
    deadlineAt: number
    status: "pending"
  }
}

export type EventMcpElicitationSettled = {
  id: string
  type: "mcp.elicitation.settled"
  properties: {
    sessionID: string
    requestID: string
    server: string
    action: "accept" | "decline" | "cancel"
    reason:
      | "replied"
      | "dismissed"
      | "server_cancelled"
      | "interrupted"
      | "timed_out"
      | "call_completed"
      | "disconnected"
  }
}

export type EventMcpStatusChanged = {
  id: string
  type: "mcp.status.changed"
  properties: {
    server?: string
  }
}

export type EventMcpToolsChanged = {
  id: string
  type: "mcp.tools.changed"
  properties: {
    server: string
  }
}

export type EventMemoryCaptureActivity = {
  id: string
  type: "memory.capture.activity"
  properties: {
    sessionID: string
    activity: "queued" | "running" | "completed" | "no_op" | "retry" | "failed"
    fromTurn: number
    throughTurn: number
    attempt: number
    memories?: Array<MemoryCaptureEntry>
  }
}

export type EventMessagePartDelta = {
  id: string
  type: "message.part.delta"
  properties: {
    sessionID: string
    messageID: string
    partID: string
    field: string
    delta: string
  }
}

export type EventMessagePartRemoved = {
  id: string
  type: "message.part.removed"
  properties: {
    sessionID: string
    messageID: string
    partID: string
  }
}

export type EventMessagePartUpdated = {
  id: string
  type: "message.part.updated"
  properties: {
    sessionID: string
    part: Part
    time: number
  }
}

export type EventMessageRemoved = {
  id: string
  type: "message.removed"
  properties: {
    sessionID: string
    messageID: string
  }
}

export type EventMessageUpdated = {
  id: string
  type: "message.updated"
  properties: {
    sessionID: string
    info: Message
  }
}

export type EventModelsDevRefreshed = {
  id: string
  type: "models-dev.refreshed"
  properties: {
    [key: string]: unknown
  }
}

export type EventPermissionAsked = {
  id: string
  type: "permission.asked"
  properties: {
    id: string
    sessionID: string
    permission: string
    patterns: Array<string>
    metadata: {
      [key: string]: unknown
    }
    always: Array<string>
    tool?: {
      messageID: string
      callID: string
    }
  }
}

export type EventPermissionReplied = {
  id: string
  type: "permission.replied"
  properties: {
    sessionID: string
    requestID: string
    reply: "once" | "always" | "reject"
  }
}

export type EventPermissionReviewModeChanged = {
  id: string
  type: "permission.review.mode.changed"
  properties: {
    sessionID: string
    mode: PermissionReviewMode
    revision: number
  }
}

export type EventPermissionReviewSettled = {
  id: string
  type: "permission.review.settled"
  properties: {
    sessionID: string
    requestID: string
    model?: string
    outcome: "allowed_once" | "ask_manual" | "superseded"
    reason: string
  }
}

export type EventPermissionReviewStarted = {
  id: string
  type: "permission.review.started"
  properties: {
    sessionID: string
    requestID: string
    model?: string
  }
}

export type EventPermissionV2Asked = {
  id: string
  type: "permission.v2.asked"
  properties: {
    id: string
    sessionID: string
    action: string
    resources: Array<string>
    save?: Array<string>
    metadata?: {
      [key: string]: unknown
    }
    source?: PermissionV2Source
    review?: {
      status: "reviewing" | "ask_manual"
      reason?: string
    }
  }
}

export type EventPermissionV2Replied = {
  id: string
  type: "permission.v2.replied"
  properties: {
    sessionID: string
    requestID: string
    reply: PermissionV2Reply
  }
}

export type EventPluginAdded = {
  id: string
  type: "plugin.added"
  properties: {
    id: string
  }
}

export type EventProjectDirectoriesUpdated = {
  id: string
  type: "project.directories.updated"
  properties: {
    projectID: string
  }
}

export type EventProjectUpdated = {
  id: string
  type: "project.updated"
  properties: {
    id: string
    worktree: string
    vcs?: ProjectVcs
    name?: string
    icon?: ProjectIcon
    commands?: ProjectCommands
    time: ProjectTime
    sandboxes: Array<string>
  }
}

export type EventPtyCreated = {
  id: string
  type: "pty.created"
  properties: {
    info: Pty
  }
}

export type EventPtyDeleted = {
  id: string
  type: "pty.deleted"
  properties: {
    id: string
  }
}

export type EventPtyExited = {
  id: string
  type: "pty.exited"
  properties: {
    id: string
    exitCode: number
  }
}

export type EventPtyUpdated = {
  id: string
  type: "pty.updated"
  properties: {
    info: Pty
  }
}

export type EventQuestionAsked = {
  id: string
  type: "question.asked"
  properties: {
    id: string
    sessionID: string
    /**
     * Questions to ask
     */
    questions: Array<QuestionInfo>
    tool?: QuestionTool
  }
}

export type EventQuestionRejected = {
  id: string
  type: "question.rejected"
  properties: {
    sessionID: string
    requestID: string
  }
}

export type EventQuestionReplied = {
  id: string
  type: "question.replied"
  properties: {
    sessionID: string
    requestID: string
    answers: Array<QuestionAnswer>
  }
}

export type EventQuestionV2Asked = {
  id: string
  type: "question.v2.asked"
  properties: {
    id: string
    sessionID: string
    /**
     * Questions to ask
     */
    questions: Array<QuestionV2Info>
    tool?: QuestionV2Tool
  }
}

export type EventQuestionV2Rejected = {
  id: string
  type: "question.v2.rejected"
  properties: {
    sessionID: string
    requestID: string
  }
}

export type EventQuestionV2Replied = {
  id: string
  type: "question.v2.replied"
  properties: {
    sessionID: string
    requestID: string
    answers: Array<QuestionV2Answer>
  }
}

export type EventReferenceUpdated = {
  id: string
  type: "reference.updated"
  properties: {
    [key: string]: unknown
  }
}

export type EventServerConnected = {
  id: string
  type: "server.connected"
  properties: {
    [key: string]: unknown
  }
}

export type EventServerInstanceDisposed = {
  id: string
  type: "server.instance.disposed"
  properties: {
    directory: string
  }
}

export type EventSessionCompacted = {
  id: string
  type: "session.compacted"
  properties: {
    sessionID: string
  }
}

export type EventSessionCreated = {
  id: string
  type: "session.created"
  properties: {
    sessionID: string
    info: Session
  }
}

export type EventSessionDeleted = {
  id: string
  type: "session.deleted"
  properties: {
    sessionID: string
    info: Session
  }
}

export type EventSessionDiff = {
  id: string
  type: "session.diff"
  properties: {
    sessionID: string
    diff: Array<SnapshotFileDiff>
  }
}

export type EventSessionError = {
  id: string
  type: "session.error"
  properties: {
    sessionID?: string
    error?:
      | ProviderAuthError
      | UnknownError1
      | MessageOutputLengthError
      | MessageAbortedError
      | StructuredOutputError
      | ContextOverflowError
      | ContentFilterError
      | ApiError
  }
}

export type EventSessionIdle = {
  id: string
  type: "session.idle"
  properties: {
    sessionID: string
  }
}

export type EventSessionNextAgentSwitched = {
  id: string
  type: "session.next.agent.switched"
  properties: {
    timestamp: number
    sessionID: string
    messageID: string
    agent: string
  }
}

export type EventSessionNextCompactionDelta = {
  id: string
  type: "session.next.compaction.delta"
  properties: {
    timestamp: number
    sessionID: string
    messageID: string
    text: string
  }
}

export type EventSessionNextCompactionEnded = {
  id: string
  type: "session.next.compaction.ended"
  properties: {
    timestamp: number
    sessionID: string
    messageID: string
    reason: "auto" | "manual"
    text: string
    recent: string
    files?: Array<PromptFileAttachment>
    imageFiles?: Array<string>
  }
}

export type EventSessionNextCompactionStarted = {
  id: string
  type: "session.next.compaction.started"
  properties: {
    timestamp: number
    sessionID: string
    messageID: string
    reason: "auto" | "manual"
  }
}

export type EventSessionNextContextUpdated = {
  id: string
  type: "session.next.context.updated"
  properties: {
    timestamp: number
    sessionID: string
    messageID: string
    text: string
  }
}

export type EventSessionNextHistoryCopyCompleted = {
  id: string
  type: "session.next.history.copy.completed"
  properties: {
    timestamp: number
    sessionID: string
    source: {
      sessionID: string
      created: string
      revision: number
    }
    count: number
    todos: Array<Todo>
  }
}

export type EventSessionNextHistoryCopyMessage = {
  id: string
  type: "session.next.history.copy.message"
  properties: {
    timestamp: number
    sessionID: string
    source: {
      sessionID: string
      created: string
      revision: number
    }
    sourceMessageID: string
    message: SessionMessage
  }
}

export type EventSessionNextHistoryCopyStarted = {
  id: string
  type: "session.next.history.copy.started"
  properties: {
    timestamp: number
    sessionID: string
    source: {
      sessionID: string
      created: string
      revision: number
    }
    count: number
  }
}

export type EventSessionNextInputExecutionSettled = {
  id: string
  type: "session.next.input.execution.settled"
  properties: {
    timestamp: number
    sessionID: string
    messageID: string
    status: "completed" | "failed" | "interrupted" | "superseded"
    reason:
      | "completed"
      | "provider_error"
      | "turn_limit"
      | "budget_limit"
      | "interrupted"
      | "process_restart"
      | "superseded"
      | "withdrawn"
      | "unavailable"
    finish?: string
    usageIncomplete: boolean
  }
}

export type EventSessionNextModelSwitched = {
  id: string
  type: "session.next.model.switched"
  properties: {
    timestamp: number
    sessionID: string
    messageID: string
    model: ModelRef
  }
}

export type EventSessionNextMoved = {
  id: string
  type: "session.next.moved"
  properties: {
    timestamp: number
    sessionID: string
    location: LocationRef
    subdirectory?: string
  }
}

export type EventSessionNextPromptAdmitted = {
  id: string
  type: "session.next.prompt.admitted"
  properties: {
    timestamp: number
    sessionID: string
    messageID: string
    prompt: Prompt
    delivery: "steer" | "queue"
    origin?: SessionInputOrigin1
    executionPolicy?: SessionInputExecutionPolicy
    peerSender?: SessionNextEventPeerSender
  }
}

export type EventSessionNextPromptWithdrawn = {
  id: string
  type: "session.next.prompt.withdrawn"
  properties: {
    timestamp: number
    sessionID: string
    messageID: string
  }
}

export type EventSessionNextPrompted = {
  id: string
  type: "session.next.prompted"
  properties: {
    timestamp: number
    sessionID: string
    messageID: string
    prompt: Prompt
    delivery: "steer" | "queue"
    origin?: SessionInputOrigin1
    executionPolicy?: SessionInputExecutionPolicy
    peerSender?: SessionNextEventPeerSender
  }
}

export type EventSessionNextReasoningDelta = {
  id: string
  type: "session.next.reasoning.delta"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    reasoningID: string
    delta: string
  }
}

export type EventSessionNextReasoningEnded = {
  id: string
  type: "session.next.reasoning.ended"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    reasoningID: string
    text: string
    providerMetadata?: LlmProviderMetadata
  }
}

export type EventSessionNextReasoningStarted = {
  id: string
  type: "session.next.reasoning.started"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    reasoningID: string
    providerMetadata?: LlmProviderMetadata
  }
}

export type EventSessionNextRetried = {
  id: string
  type: "session.next.retried"
  properties: {
    timestamp: number
    sessionID: string
    attempt: number
    error: SessionNextRetryError
  }
}

export type EventSessionNextRevertCleared = {
  id: string
  type: "session.next.revert.cleared"
  properties: {
    timestamp: number
    sessionID: string
  }
}

export type EventSessionNextRevertCommitted = {
  id: string
  type: "session.next.revert.committed"
  properties: {
    timestamp: number
    sessionID: string
    messageID: string
  }
}

export type EventSessionNextRevertStaged = {
  id: string
  type: "session.next.revert.staged"
  properties: {
    timestamp: number
    sessionID: string
    revert: RevertState
  }
}

export type EventSessionNextShellEnded = {
  id: string
  type: "session.next.shell.ended"
  properties: {
    timestamp: number
    sessionID: string
    callID: string
    output: string
  }
}

export type EventSessionNextShellStarted = {
  id: string
  type: "session.next.shell.started"
  properties: {
    timestamp: number
    sessionID: string
    messageID: string
    callID: string
    command: string
  }
}

export type EventSessionNextStepEnded = {
  id: string
  type: "session.next.step.ended"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    finish: string
    cost: number
    tokens: {
      input: number
      output: number
      reasoning: number
      cache: {
        read: number
        write: number
      }
    }
    snapshot?: string
    files?: Array<string>
  }
}

export type EventSessionNextStepFailed = {
  id: string
  type: "session.next.step.failed"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    error: SessionErrorUnknown
  }
}

export type EventSessionNextStepStarted = {
  id: string
  type: "session.next.step.started"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    agent: string
    model: ModelRef
    snapshot?: string
  }
}

export type EventSessionNextSynthetic = {
  id: string
  type: "session.next.synthetic"
  properties: {
    timestamp: number
    sessionID: string
    messageID: string
    text: string
  }
}

export type EventSessionNextTextDelta = {
  id: string
  type: "session.next.text.delta"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    textID: string
    delta: string
  }
}

export type EventSessionNextTextEnded = {
  id: string
  type: "session.next.text.ended"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    textID: string
    text: string
  }
}

export type EventSessionNextTextStarted = {
  id: string
  type: "session.next.text.started"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    textID: string
  }
}

export type EventSessionNextToolCalled = {
  id: string
  type: "session.next.tool.called"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    callID: string
    tool: string
    input: {
      [key: string]: unknown
    }
    provider: {
      executed: boolean
      metadata?: LlmProviderMetadata
    }
  }
}

export type EventSessionNextToolFailed = {
  id: string
  type: "session.next.tool.failed"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    callID: string
    error: SessionErrorUnknown
    result?: unknown
    provider: {
      executed: boolean
      metadata?: LlmProviderMetadata
    }
  }
}

export type EventSessionNextToolInputDelta = {
  id: string
  type: "session.next.tool.input.delta"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    callID: string
    delta: string
  }
}

export type EventSessionNextToolInputEnded = {
  id: string
  type: "session.next.tool.input.ended"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    callID: string
    text: string
  }
}

export type EventSessionNextToolInputStarted = {
  id: string
  type: "session.next.tool.input.started"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    callID: string
    name: string
  }
}

export type EventSessionNextToolProgress = {
  id: string
  type: "session.next.tool.progress"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    callID: string
    structured: {
      [key: string]: unknown
    }
    content: Array<LlmToolContent>
  }
}

export type EventSessionNextToolSuccess = {
  id: string
  type: "session.next.tool.success"
  properties: {
    timestamp: number
    sessionID: string
    assistantMessageID: string
    callID: string
    structured: {
      [key: string]: unknown
    }
    content: Array<LlmToolContent>
    outputPaths?: Array<string>
    result?: unknown
    provider: {
      executed: boolean
      metadata?: LlmProviderMetadata
    }
  }
}

export type EventSessionStatus = {
  id: string
  type: "session.status"
  properties: {
    sessionID: string
    status: SessionStatus
  }
}

export type EventSessionUpdated = {
  id: string
  type: "session.updated"
  properties: {
    sessionID: string
    info: Session
  }
}

export type EventTodoUpdated = {
  id: string
  type: "todo.updated"
  properties: {
    sessionID: string
    todos: Array<Todo>
  }
}

export type EventTuiCommandExecute2 = {
  id: string
  type: "tui.command.execute"
  properties: {
    command:
      | "session.list"
      | "session.new"
      | "session.interrupt"
      | "session.compact"
      | "session.page.up"
      | "session.page.down"
      | "session.line.up"
      | "session.line.down"
      | "session.half.page.up"
      | "session.half.page.down"
      | "session.first"
      | "session.last"
      | "prompt.clear"
      | "prompt.submit"
      | "agent.cycle"
      | string
  }
}

export type EventTuiPromptAppend2 = {
  id: string
  type: "tui.prompt.append"
  properties: {
    text: string
  }
}

export type EventTuiSessionSelect2 = {
  id: string
  type: "tui.session.select"
  properties: {
    /**
     * Session ID to navigate to
     */
    sessionID: string
  }
}

export type EventTuiToastShow2 = {
  id: string
  type: "tui.toast.show"
  properties: {
    title?: string
    message: string
    variant: "info" | "success" | "warning" | "error"
    duration?: number
  }
}

export type EventVcsBranchUpdated = {
  id: string
  type: "vcs.branch.updated"
  properties: {
    branch?: string
  }
}

export type EventWorkspaceFailed = {
  id: string
  type: "workspace.failed"
  properties: {
    message: string
  }
}

export type EventWorkspaceReady = {
  id: string
  type: "workspace.ready"
  properties: {
    name: string
  }
}

export type EventWorkspaceStatus = {
  id: string
  type: "workspace.status"
  properties: {
    workspaceID: string
    status: "connected" | "connecting" | "disconnected" | "error"
  }
}

export type EventWorktreeFailed = {
  id: string
  type: "worktree.failed"
  properties: {
    message: string
  }
}

export type EventWorktreeReady = {
  id: string
  type: "worktree.ready"
  properties: {
    name: string
    branch?: string
  }
}

export type ExternalAuth = {
  type: "external"
  method: number | "NaN" | "Infinity" | "-Infinity" | "Infinity" | "-Infinity" | "NaN"
}

export type FileContent = {
  type: "text" | "binary"
  content: string
  diff?: string
  patch?: {
    oldFileName: string
    newFileName: string
    oldHeader?: string
    newHeader?: string
    hunks: Array<{
      oldStart: number
      oldLines: number
      newStart: number
      newLines: number
      lines: Array<string>
    }>
    index?: string
  }
  encoding?: "base64"
  mimeType?: string
}

export type FileNode = {
  name: string
  path: string
  absolute: string
  type: "file" | "directory"
  ignored: boolean
}

export type FilePartInput = {
  id?: string
  type: "file"
  mime: string
  filename?: string
  url: string
  source?: FilePartSource
}

export type FormatterStatus = {
  name: string
  extensions: Array<string>
  enabled: boolean
}

export type GlobalEvent = {
  directory: string
  project?: string
  workspace?: string
  payload:
    | {
        id: string
        type: "models-dev.refreshed"
        properties: {
          [key: string]: unknown
        }
      }
    | {
        id: string
        type: "integration.updated"
        properties: {
          [key: string]: unknown
        }
      }
    | {
        id: string
        type: "integration.connection.updated"
        properties: {
          integrationID: string
        }
      }
    | {
        id: string
        type: "catalog.updated"
        properties: {
          [key: string]: unknown
        }
      }
    | {
        id: string
        type: "session.created"
        properties: {
          sessionID: string
          info: Session
        }
      }
    | {
        id: string
        type: "session.updated"
        properties: {
          sessionID: string
          info: Session
        }
      }
    | {
        id: string
        type: "session.deleted"
        properties: {
          sessionID: string
          info: Session
        }
      }
    | {
        id: string
        type: "message.updated"
        properties: {
          sessionID: string
          info: Message
        }
      }
    | {
        id: string
        type: "message.removed"
        properties: {
          sessionID: string
          messageID: string
        }
      }
    | {
        id: string
        type: "message.part.updated"
        properties: {
          sessionID: string
          part: Part
          time: number
        }
      }
    | {
        id: string
        type: "message.part.removed"
        properties: {
          sessionID: string
          messageID: string
          partID: string
        }
      }
    | {
        id: string
        type: "session.next.history.copy.started"
        properties: {
          timestamp: number
          sessionID: string
          source: {
            sessionID: string
            created: string
            revision: number
          }
          count: number
        }
      }
    | {
        id: string
        type: "session.next.history.copy.message"
        properties: {
          timestamp: number
          sessionID: string
          source: {
            sessionID: string
            created: string
            revision: number
          }
          sourceMessageID: string
          message: SessionMessage
        }
      }
    | {
        id: string
        type: "session.next.history.copy.completed"
        properties: {
          timestamp: number
          sessionID: string
          source: {
            sessionID: string
            created: string
            revision: number
          }
          count: number
          todos: Array<Todo>
        }
      }
    | {
        id: string
        type: "session.next.agent.switched"
        properties: {
          timestamp: number
          sessionID: string
          messageID: string
          agent: string
        }
      }
    | {
        id: string
        type: "session.next.model.switched"
        properties: {
          timestamp: number
          sessionID: string
          messageID: string
          model: ModelRef
        }
      }
    | {
        id: string
        type: "session.next.moved"
        properties: {
          timestamp: number
          sessionID: string
          location: LocationRef
          subdirectory?: string
        }
      }
    | {
        id: string
        type: "session.next.prompted"
        properties: {
          timestamp: number
          sessionID: string
          messageID: string
          prompt: Prompt
          delivery: "steer" | "queue"
          origin?: SessionInputOrigin1
          executionPolicy?: SessionInputExecutionPolicy
          peerSender?: SessionNextEventPeerSender
        }
      }
    | {
        id: string
        type: "session.next.prompt.admitted"
        properties: {
          timestamp: number
          sessionID: string
          messageID: string
          prompt: Prompt
          delivery: "steer" | "queue"
          origin?: SessionInputOrigin1
          executionPolicy?: SessionInputExecutionPolicy
          peerSender?: SessionNextEventPeerSender
        }
      }
    | {
        id: string
        type: "session.next.prompt.withdrawn"
        properties: {
          timestamp: number
          sessionID: string
          messageID: string
        }
      }
    | {
        id: string
        type: "session.next.input.execution.settled"
        properties: {
          timestamp: number
          sessionID: string
          messageID: string
          status: "completed" | "failed" | "interrupted" | "superseded"
          reason:
            | "completed"
            | "provider_error"
            | "turn_limit"
            | "budget_limit"
            | "interrupted"
            | "process_restart"
            | "superseded"
            | "withdrawn"
            | "unavailable"
          finish?: string
          usageIncomplete: boolean
        }
      }
    | {
        id: string
        type: "session.next.context.updated"
        properties: {
          timestamp: number
          sessionID: string
          messageID: string
          text: string
        }
      }
    | {
        id: string
        type: "session.next.synthetic"
        properties: {
          timestamp: number
          sessionID: string
          messageID: string
          text: string
        }
      }
    | {
        id: string
        type: "session.next.shell.started"
        properties: {
          timestamp: number
          sessionID: string
          messageID: string
          callID: string
          command: string
        }
      }
    | {
        id: string
        type: "session.next.shell.ended"
        properties: {
          timestamp: number
          sessionID: string
          callID: string
          output: string
        }
      }
    | {
        id: string
        type: "session.next.step.started"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          agent: string
          model: ModelRef
          snapshot?: string
        }
      }
    | {
        id: string
        type: "session.next.step.ended"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          finish: string
          cost: number
          tokens: {
            input: number
            output: number
            reasoning: number
            cache: {
              read: number
              write: number
            }
          }
          snapshot?: string
          files?: Array<string>
        }
      }
    | {
        id: string
        type: "session.next.step.failed"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          error: SessionErrorUnknown
        }
      }
    | {
        id: string
        type: "session.next.text.started"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          textID: string
        }
      }
    | {
        id: string
        type: "session.next.text.delta"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          textID: string
          delta: string
        }
      }
    | {
        id: string
        type: "session.next.text.ended"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          textID: string
          text: string
        }
      }
    | {
        id: string
        type: "session.next.reasoning.started"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          reasoningID: string
          providerMetadata?: LlmProviderMetadata
        }
      }
    | {
        id: string
        type: "session.next.reasoning.delta"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          reasoningID: string
          delta: string
        }
      }
    | {
        id: string
        type: "session.next.reasoning.ended"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          reasoningID: string
          text: string
          providerMetadata?: LlmProviderMetadata
        }
      }
    | {
        id: string
        type: "session.next.tool.input.started"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          callID: string
          name: string
        }
      }
    | {
        id: string
        type: "session.next.tool.input.delta"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          callID: string
          delta: string
        }
      }
    | {
        id: string
        type: "session.next.tool.input.ended"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          callID: string
          text: string
        }
      }
    | {
        id: string
        type: "session.next.tool.called"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          callID: string
          tool: string
          input: {
            [key: string]: unknown
          }
          provider: {
            executed: boolean
            metadata?: LlmProviderMetadata
          }
        }
      }
    | {
        id: string
        type: "session.next.tool.progress"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          callID: string
          structured: {
            [key: string]: unknown
          }
          content: Array<LlmToolContent>
        }
      }
    | {
        id: string
        type: "session.next.tool.success"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          callID: string
          structured: {
            [key: string]: unknown
          }
          content: Array<LlmToolContent>
          outputPaths?: Array<string>
          result?: unknown
          provider: {
            executed: boolean
            metadata?: LlmProviderMetadata
          }
        }
      }
    | {
        id: string
        type: "session.next.tool.failed"
        properties: {
          timestamp: number
          sessionID: string
          assistantMessageID: string
          callID: string
          error: SessionErrorUnknown
          result?: unknown
          provider: {
            executed: boolean
            metadata?: LlmProviderMetadata
          }
        }
      }
    | {
        id: string
        type: "session.next.retried"
        properties: {
          timestamp: number
          sessionID: string
          attempt: number
          error: SessionNextRetryError
        }
      }
    | {
        id: string
        type: "session.next.compaction.started"
        properties: {
          timestamp: number
          sessionID: string
          messageID: string
          reason: "auto" | "manual"
        }
      }
    | {
        id: string
        type: "session.next.compaction.delta"
        properties: {
          timestamp: number
          sessionID: string
          messageID: string
          text: string
        }
      }
    | {
        id: string
        type: "session.next.compaction.ended"
        properties: {
          timestamp: number
          sessionID: string
          messageID: string
          reason: "auto" | "manual"
          text: string
          recent: string
          files?: Array<PromptFileAttachment>
          imageFiles?: Array<string>
        }
      }
    | {
        id: string
        type: "session.next.revert.staged"
        properties: {
          timestamp: number
          sessionID: string
          revert: RevertState
        }
      }
    | {
        id: string
        type: "session.next.revert.cleared"
        properties: {
          timestamp: number
          sessionID: string
        }
      }
    | {
        id: string
        type: "session.next.revert.committed"
        properties: {
          timestamp: number
          sessionID: string
          messageID: string
        }
      }
    | {
        id: string
        type: "message.part.delta"
        properties: {
          sessionID: string
          messageID: string
          partID: string
          field: string
          delta: string
        }
      }
    | {
        id: string
        type: "session.diff"
        properties: {
          sessionID: string
          diff: Array<SnapshotFileDiff>
        }
      }
    | {
        id: string
        type: "session.error"
        properties: {
          sessionID?: string
          error?:
            | ProviderAuthError
            | UnknownError1
            | MessageOutputLengthError
            | MessageAbortedError
            | StructuredOutputError
            | ContextOverflowError
            | ContentFilterError
            | ApiError
        }
      }
    | {
        id: string
        type: "code_review.started"
        properties: {
          sessionID: string
          reviewID: string
          revision: number
          status: "admitted" | "capturing" | "running" | "completed" | "failed" | "cancelled" | "interrupted"
        }
      }
    | {
        id: string
        type: "code_review.updated"
        properties: {
          sessionID: string
          reviewID: string
          revision: number
          status: "admitted" | "capturing" | "running" | "completed" | "failed" | "cancelled" | "interrupted"
        }
      }
    | {
        id: string
        type: "code_review.finished"
        properties: {
          sessionID: string
          reviewID: string
          revision: number
          status: "admitted" | "capturing" | "running" | "completed" | "failed" | "cancelled" | "interrupted"
        }
      }
    | {
        id: string
        type: "mcp.elicitation.requested"
        properties: {
          id: string
          sessionID: string
          assistantMessageID: string
          toolCallID: string
          server: string
          message: string
          form: McpElicitationForm
          createdAt: number
          deadlineAt: number
          status: "pending"
        }
      }
    | {
        id: string
        type: "mcp.elicitation.settled"
        properties: {
          sessionID: string
          requestID: string
          server: string
          action: "accept" | "decline" | "cancel"
          reason:
            | "replied"
            | "dismissed"
            | "server_cancelled"
            | "interrupted"
            | "timed_out"
            | "call_completed"
            | "disconnected"
        }
      }
    | {
        id: string
        type: "file.edited"
        properties: {
          file: string
        }
      }
    | {
        id: string
        type: "reference.updated"
        properties: {
          [key: string]: unknown
        }
      }
    | {
        id: string
        type: "permission.v2.asked"
        properties: {
          id: string
          sessionID: string
          action: string
          resources: Array<string>
          save?: Array<string>
          metadata?: {
            [key: string]: unknown
          }
          source?: PermissionV2Source
          review?: {
            status: "reviewing" | "ask_manual"
            reason?: string
          }
        }
      }
    | {
        id: string
        type: "permission.v2.replied"
        properties: {
          sessionID: string
          requestID: string
          reply: PermissionV2Reply
        }
      }
    | {
        id: string
        type: "permission.review.started"
        properties: {
          sessionID: string
          requestID: string
          model?: string
        }
      }
    | {
        id: string
        type: "permission.review.settled"
        properties: {
          sessionID: string
          requestID: string
          model?: string
          outcome: "allowed_once" | "ask_manual" | "superseded"
          reason: string
        }
      }
    | {
        id: string
        type: "permission.review.mode.changed"
        properties: {
          sessionID: string
          mode: PermissionReviewMode
          revision: number
        }
      }
    | {
        id: string
        type: "plugin.added"
        properties: {
          id: string
        }
      }
    | {
        id: string
        type: "project.directories.updated"
        properties: {
          projectID: string
        }
      }
    | {
        id: string
        type: "file.watcher.updated"
        properties: {
          file: string
          event: "add" | "change" | "unlink"
        }
      }
    | {
        id: string
        type: "pty.created"
        properties: {
          info: Pty
        }
      }
    | {
        id: string
        type: "pty.updated"
        properties: {
          info: Pty
        }
      }
    | {
        id: string
        type: "pty.exited"
        properties: {
          id: string
          exitCode: number
        }
      }
    | {
        id: string
        type: "pty.deleted"
        properties: {
          id: string
        }
      }
    | {
        id: string
        type: "question.v2.asked"
        properties: {
          id: string
          sessionID: string
          /**
           * Questions to ask
           */
          questions: Array<QuestionV2Info>
          tool?: QuestionV2Tool
        }
      }
    | {
        id: string
        type: "question.v2.replied"
        properties: {
          sessionID: string
          requestID: string
          answers: Array<QuestionV2Answer>
        }
      }
    | {
        id: string
        type: "question.v2.rejected"
        properties: {
          sessionID: string
          requestID: string
        }
      }
    | {
        id: string
        type: "todo.updated"
        properties: {
          sessionID: string
          todos: Array<Todo>
        }
      }
    | {
        id: string
        type: "lsp.updated"
        properties: {
          [key: string]: unknown
        }
      }
    | {
        id: string
        type: "permission.asked"
        properties: {
          id: string
          sessionID: string
          permission: string
          patterns: Array<string>
          metadata: {
            [key: string]: unknown
          }
          always: Array<string>
          tool?: {
            messageID: string
            callID: string
          }
        }
      }
    | {
        id: string
        type: "permission.replied"
        properties: {
          sessionID: string
          requestID: string
          reply: "once" | "always" | "reject"
        }
      }
    | {
        id: string
        type: "tui.prompt.append"
        properties: {
          text: string
        }
      }
    | {
        id: string
        type: "tui.command.execute"
        properties: {
          command:
            | "session.list"
            | "session.new"
            | "session.interrupt"
            | "session.compact"
            | "session.page.up"
            | "session.page.down"
            | "session.line.up"
            | "session.line.down"
            | "session.half.page.up"
            | "session.half.page.down"
            | "session.first"
            | "session.last"
            | "prompt.clear"
            | "prompt.submit"
            | "agent.cycle"
            | string
        }
      }
    | {
        id: string
        type: "tui.toast.show"
        properties: {
          title?: string
          message: string
          variant: "info" | "success" | "warning" | "error"
          duration?: number
        }
      }
    | {
        id: string
        type: "tui.session.select"
        properties: {
          /**
           * Session ID to navigate to
           */
          sessionID: string
        }
      }
    | {
        id: string
        type: "mcp.tools.changed"
        properties: {
          server: string
        }
      }
    | {
        id: string
        type: "mcp.browser.open.failed"
        properties: {
          mcpName: string
          url: string
        }
      }
    | {
        id: string
        type: "mcp.status.changed"
        properties: {
          server?: string
        }
      }
    | {
        id: string
        type: "command.executed"
        properties: {
          name: string
          sessionID: string
          arguments: string
          messageID: string
        }
      }
    | {
        id: string
        type: "project.updated"
        properties: {
          id: string
          worktree: string
          vcs?: ProjectVcs
          name?: string
          icon?: ProjectIcon
          commands?: ProjectCommands
          time: ProjectTime
          sandboxes: Array<string>
        }
      }
    | {
        id: string
        type: "session.status"
        properties: {
          sessionID: string
          status: SessionStatus
        }
      }
    | {
        id: string
        type: "session.idle"
        properties: {
          sessionID: string
        }
      }
    | {
        id: string
        type: "memory.capture.activity"
        properties: {
          sessionID: string
          activity: "queued" | "running" | "completed" | "no_op" | "retry" | "failed"
          fromTurn: number
          throughTurn: number
          attempt: number
          memories?: Array<MemoryCaptureEntry>
        }
      }
    | {
        id: string
        type: "question.asked"
        properties: {
          id: string
          sessionID: string
          /**
           * Questions to ask
           */
          questions: Array<QuestionInfo>
          tool?: QuestionTool
        }
      }
    | {
        id: string
        type: "question.replied"
        properties: {
          sessionID: string
          requestID: string
          answers: Array<QuestionAnswer>
        }
      }
    | {
        id: string
        type: "question.rejected"
        properties: {
          sessionID: string
          requestID: string
        }
      }
    | {
        id: string
        type: "session.compacted"
        properties: {
          sessionID: string
        }
      }
    | {
        id: string
        type: "vcs.branch.updated"
        properties: {
          branch?: string
        }
      }
    | {
        id: string
        type: "workspace.ready"
        properties: {
          name: string
        }
      }
    | {
        id: string
        type: "workspace.failed"
        properties: {
          message: string
        }
      }
    | {
        id: string
        type: "workspace.status"
        properties: {
          workspaceID: string
          status: "connected" | "connecting" | "disconnected" | "error"
        }
      }
    | {
        id: string
        type: "worktree.ready"
        properties: {
          name: string
          branch?: string
        }
      }
    | {
        id: string
        type: "worktree.failed"
        properties: {
          message: string
        }
      }
    | {
        id: string
        type: "server.connected"
        properties: {
          [key: string]: unknown
        }
      }
    | {
        id: string
        type: "global.disposed"
        properties: {
          [key: string]: unknown
        }
      }
    | EventServerInstanceDisposed
    | SyncEventSessionCreated
    | SyncEventSessionUpdated
    | SyncEventSessionDeleted
    | SyncEventMessageUpdated
    | SyncEventMessageRemoved
    | SyncEventMessagePartUpdated
    | SyncEventMessagePartRemoved
    | SyncEventSessionNextHistoryCopyStarted
    | SyncEventSessionNextHistoryCopyMessage
    | SyncEventSessionNextHistoryCopyCompleted
    | SyncEventSessionNextAgentSwitched
    | SyncEventSessionNextModelSwitched
    | SyncEventSessionNextMoved
    | SyncEventSessionNextPrompted
    | SyncEventSessionNextPromptAdmitted
    | SyncEventSessionNextPromptWithdrawn
    | SyncEventSessionNextInputExecutionSettled
    | SyncEventSessionNextContextUpdated
    | SyncEventSessionNextSynthetic
    | SyncEventSessionNextShellStarted
    | SyncEventSessionNextShellEnded
    | SyncEventSessionNextStepStarted
    | SyncEventSessionNextStepEnded
    | SyncEventSessionNextStepFailed
    | SyncEventSessionNextTextStarted
    | SyncEventSessionNextTextEnded
    | SyncEventSessionNextReasoningStarted
    | SyncEventSessionNextReasoningEnded
    | SyncEventSessionNextToolInputStarted
    | SyncEventSessionNextToolInputEnded
    | SyncEventSessionNextToolCalled
    | SyncEventSessionNextToolProgress
    | SyncEventSessionNextToolSuccess
    | SyncEventSessionNextToolFailed
    | SyncEventSessionNextRetried
    | SyncEventSessionNextCompactionStarted
    | SyncEventSessionNextCompactionEnded
    | SyncEventSessionNextRevertStaged
    | SyncEventSessionNextRevertCleared
    | SyncEventSessionNextRevertCommitted
}

export type ImageAttachmentConfig = {
  auto_resize?: boolean
  max_width?: number
  max_height?: number
  max_base64_bytes?: number
}

export type LayoutConfig = "auto" | "stretch"

export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR"

export type LspStatus = {
  id: string
  name: string
  root: string
  status: "connected" | "error"
}

export type McpLocalConfig = {
  /**
   * Type of MCP server connection
   */
  type: "local"
  /**
   * Command and arguments to run the MCP server
   */
  command: Array<string>
  cwd?: string
  environment?: {
    [key: string]: string
  }
  enabled?: boolean
  elicitation?: boolean
  timeout?: number
}

export type McpOAuthConfig = {
  clientId?: string
  clientSecret?: string
  scope?: string
  callbackPort?: number
  redirectUri?: string
}

export type McpRemoteConfig = {
  /**
   * Type of MCP server connection
   */
  type: "remote"
  /**
   * URL of the remote MCP server
   */
  url: string
  elicitation?: boolean
  enabled?: boolean
  headers?: {
    [key: string]: string
  }
  /**
   * OAuth authentication configuration for the MCP server. Set to false to disable OAuth auto-detection.
   */
  oauth?: McpOAuthConfig | false
  timeout?: number
}

export type MemoryCaptureActivity = {
  id: string
  metadata?: {
    [key: string]: unknown
  }
  type: "memory.capture.activity"
  durable?: {
    aggregateID: string
    seq: number
    version: number
  }
  location?: LocationRef
  data: {
    sessionID: string
    activity: "queued" | "running" | "completed" | "no_op" | "retry" | "failed"
    fromTurn: number
    throughTurn: number
    attempt: number
    memories?: Array<MemoryCaptureEntry>
  }
}

export type MemoryCaptureEntry = {
  statement: string
  body?: string
  path: string
}

export type MemoryHealthInfo = {
  backend: "legacy" | "v2"
  enabled: boolean
  scopes: Array<MemoryHealthScope>
}

export type MemoryHealthScope = {
  scope: "global" | "workspace"
  state: "ready" | "empty" | "denied" | "unavailable"
  reason?: "path" | "schema" | "corrupt" | "storage"
  snapshot?: MemoryHealthSnapshot
}

export type MemoryHealthSnapshot = {
  pendingCaptureJobs: number
  runningCaptureJobs: number
  publishingCaptureJobs: number
  retryCaptureJobs: number
  failedCaptureJobs: number
  completedCaptureJobs: number
  pendingObservations: number
  hiddenPendingObservations: number
  quarantinedObservations: number
  oldestPendingAgeSecs: number
  dreamLease: "none" | "active" | "expired"
  dreamSnapshotSize: number
  dreamPlanPending: boolean
  hasCoalescedTrigger: boolean
  lastSuccessAt: number
  lastFailureAt: number
  archiveCount: number
  tombstoneCount: number
  pendingDeletions: number
}

export type MemoryModeInfo = {
  enabled: boolean
  busy: boolean
  canToggle: boolean
  source: "process" | "profile" | "session" | "config" | "environment" | "default"
}

export type MemoryWorkInfo = {
  id: string
  kind: "flush" | "dream"
  state: "running" | "finished"
  startedAt: number
  finishedAt?: number
  result?: MemoryWorkResult
}

export type MemoryWorkResult = {
  status:
    | "completed"
    | "shadow"
    | "no_work"
    | "disabled"
    | "too_soon"
    | "too_few_sessions"
    | "busy"
    | "denied"
    | "conflict"
    | "cancelled"
    | "failed"
    | "retry_required"
    | "timed_out"
  reason?: "historical_capture_ownership"
  eligible?: number
  processed?: number
  deferred?: number
  unplaceable?: number
  topics?: number
  cleaned?: number
  chars?: number
  path?: string
}

export type Model = {
  id: string
  providerID: string
  api: {
    id: string
    url: string
    npm: string
  }
  name: string
  family?: string
  capabilities: {
    temperature: boolean
    reasoning: boolean
    attachment: boolean
    toolcall: boolean
    input: {
      text: boolean
      audio: boolean
      image: boolean
      video: boolean
      pdf: boolean
    }
    output: {
      text: boolean
      audio: boolean
      image: boolean
      video: boolean
      pdf: boolean
    }
    interleaved:
      | boolean
      | {
          field: "reasoning" | "reasoning_content" | "reasoning_text" | string
        }
  }
  cost: {
    input: number
    output: number
    cache: {
      read: number
      write: number
    }
    tiers?: Array<{
      input: number
      output: number
      cache: {
        read: number
        write: number
      }
      tier: {
        type: "context"
        size: number
      }
    }>
    experimentalOver200K?: {
      input: number
      output: number
      cache: {
        read: number
        write: number
      }
    }
  }
  limit: {
    context: number
    input?: number
    output: number
    context_options?: Array<number>
  }
  status: "alpha" | "beta" | "deprecated" | "active"
  options: {
    [key: string]: unknown
  }
  headers: {
    [key: string]: string
  }
  release_date: string
  variants?: {
    [key: string]: {
      [key: string]: unknown
    }
  }
}

export type OAuth = {
  type: "oauth"
  refresh: string
  access: string
  expires: number
  accountId?: string
  enterpriseUrl?: string
}

export type Path = {
  home: string
  state: string
  config: string
  worktree: string
  directory: string
}

export type PermissionActionConfig = "ask" | "allow" | "deny"

export type PermissionConfig =
  | PermissionActionConfig
  | {
      read?: PermissionRuleConfig
      edit?: PermissionRuleConfig
      glob?: PermissionRuleConfig
      grep?: PermissionRuleConfig
      list?: PermissionRuleConfig
      bash?: PermissionRuleConfig
      task?: PermissionRuleConfig
      external_directory?: PermissionRuleConfig
      todowrite?: PermissionActionConfig
      question?: PermissionActionConfig
      webfetch?: PermissionActionConfig
      websearch?: PermissionActionConfig
      lsp?: PermissionRuleConfig
      doom_loop?: PermissionActionConfig
      skill?: PermissionRuleConfig
      [key: string]: PermissionRuleConfig | PermissionActionConfig | undefined
    }

export type PermissionObjectConfig = {
  [key: string]: PermissionActionConfig
}

export type PermissionRequest = {
  id: string
  sessionID: string
  permission: string
  patterns: Array<string>
  metadata: {
    [key: string]: unknown
  }
  always: Array<string>
  tool?: {
    messageID: string
    callID: string
  }
}

export type PermissionRuleConfig = PermissionActionConfig | PermissionObjectConfig

export type PolicyEffect = "allow" | "deny"

export type ProjectDirectories = Array<{
  directory: string
  strategy?: string
}>

export type Provider = {
  id: string
  name: string
  source: "env" | "config" | "custom" | "api"
  env: Array<string>
  key?: string
  options: {
    [key: string]: unknown
  }
  models: {
    [key: string]: Model
  }
}

export type ProviderAuthMethod = {
  type: "oauth" | "api" | "external"
  label: string
  command?: Array<string>
  prompts?: Array<
    | {
        type: "text"
        key: string
        message: string
        placeholder?: string
        when?: {
          key: string
          op: "eq" | "neq"
          value: string
        }
      }
    | {
        type: "select"
        key: string
        message: string
        options: Array<{
          label: string
          value: string
          hint?: string
        }>
        when?: {
          key: string
          op: "eq" | "neq"
          value: string
        }
      }
  >
}

export type ProviderAuthResponse = ProviderAuthResponses[keyof ProviderAuthResponses]

export type ProviderAuthResponses = {
  /**
   * Provider auth methods
   */
  200: {
    [key: string]: Array<ProviderAuthMethod>
  }
}

export type ProviderConfig = {
  api?: string
  name?: string
  env?: Array<string>
  id?: string
  npm?: string
  whitelist?: Array<string>
  blacklist?: Array<string>
  options?: {
    apiKey?: string
    baseURL?: string
    enterpriseUrl?: string
    setCacheKey?: boolean
    /**
     * Timeout in milliseconds for full requests to this provider. Set to false to disable timeout.
     */
    timeout?: number | false
    /**
     * Timeout in milliseconds to wait for response headers (default: 300000). Set to false to disable timeout.
     */
    headerTimeout?: number | false
    /**
     * Timeout in milliseconds between streamed SSE chunks for this provider (default: 300000). If no chunk arrives within this window, the request is aborted. Set to false to disable timeout.
     */
    chunkTimeout?: number | false
    [key: string]: unknown | string | boolean | number | false | number | false | number | false | undefined
  }
  models?: {
    [key: string]: {
      id?: string
      name?: string
      family?: string
      release_date?: string
      attachment?: boolean
      reasoning?: boolean
      temperature?: boolean
      tool_call?: boolean
      interleaved?:
        | boolean
        | "reasoning"
        | "reasoning_content"
        | "reasoning_text"
        | string
        | {
            field: "reasoning" | "reasoning_content" | "reasoning_text" | string
          }
      cost?: {
        input: number
        output: number
        cache_read?: number
        cache_write?: number
        context_over_200k?: {
          input: number
          output: number
          cache_read?: number
          cache_write?: number
        }
      }
      limit?: {
        context: number
        input?: number
        output: number
        context_options?: Array<number>
      }
      modalities?: {
        input?: Array<"text" | "audio" | "image" | "video" | "pdf">
        output?: Array<"text" | "audio" | "image" | "video" | "pdf">
      }
      experimental?: boolean
      status?: "alpha" | "beta" | "deprecated" | "active"
      provider?: {
        npm?: string
        api?: string
      }
      options?: {
        [key: string]: unknown
      }
      headers?: {
        [key: string]: string
      }
      /**
       * Variant-specific configuration
       */
      variants?: {
        [key: string]: {
          disabled?: boolean
          [key: string]: unknown | boolean | undefined
        }
      }
    }
  }
}

export type ProviderListResponse = ProviderListResponses[keyof ProviderListResponses]

export type ProviderListResponses = {
  /**
   * List of providers
   */
  200: {
    all: Array<Provider>
    default: {
      [key: string]: string
    }
    connected: Array<string>
  }
}

export type QuestionAnswer = Array<string>

export type QuestionInfo = {
  /**
   * Complete question
   */
  question: string
  /**
   * Very short label (max 30 chars)
   */
  header: string
  /**
   * Available choices
   */
  options: Array<QuestionOption>
  multiple?: boolean
  custom?: boolean
}

export type QuestionOption = {
  /**
   * Display text (1-5 words, concise)
   */
  label: string
  /**
   * Explanation of choice
   */
  description: string
}

export type QuestionRequest = {
  id: string
  sessionID: string
  /**
   * Questions to ask
   */
  questions: Array<QuestionInfo>
  tool?: QuestionTool
}

export type QuestionTool = {
  messageID: string
  callID: string
}

export type ServerConfig = {
  port?: number
  hostname?: string
  mdns?: boolean
  mdnsDomain?: string
  cors?: Array<string>
}

export type SessionStatus =
  | {
      type: "idle"
    }
  | {
      type: "retry"
      attempt: number
      message: string
      action?: {
        reason: string
        provider: string
        title: string
        message: string
        label: string
        link?: string
      }
      next: number
    }
  | {
      type: "busy"
    }

export type SubtaskPartInput = {
  id?: string
  type: "subtask"
  prompt: string
  description: string
  agent: string
  model?: {
    providerID: string
    modelID: string
  }
  command?: string
}

export type SyncEventMessagePartRemoved = {
  type: "sync"
  id: string
  syncEvent: {
    type: "message.part.removed.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      sessionID: string
      messageID: string
      partID: string
    }
  }
}

export type SyncEventMessagePartUpdated = {
  type: "sync"
  id: string
  syncEvent: {
    type: "message.part.updated.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      sessionID: string
      part: Part
      time: number
    }
  }
}

export type SyncEventMessageRemoved = {
  type: "sync"
  id: string
  syncEvent: {
    type: "message.removed.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      sessionID: string
      messageID: string
    }
  }
}

export type SyncEventMessageUpdated = {
  type: "sync"
  id: string
  syncEvent: {
    type: "message.updated.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      sessionID: string
      info: Message
    }
  }
}

export type SyncEventSessionCreated = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.created.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      sessionID: string
      info: Session
    }
  }
}

export type SyncEventSessionDeleted = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.deleted.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      sessionID: string
      info: Session
    }
  }
}

export type SyncEventSessionNextAgentSwitched = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.agent.switched.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      messageID: string
      agent: string
    }
  }
}

export type SyncEventSessionNextCompactionEnded = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.compaction.ended.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      messageID: string
      reason: "auto" | "manual"
      text: string
      recent: string
      files?: Array<PromptFileAttachment>
      imageFiles?: Array<string>
    }
  }
}

export type SyncEventSessionNextCompactionStarted = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.compaction.started.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      messageID: string
      reason: "auto" | "manual"
    }
  }
}

export type SyncEventSessionNextContextUpdated = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.context.updated.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      messageID: string
      text: string
    }
  }
}

export type SyncEventSessionNextHistoryCopyCompleted = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.history.copy.completed.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      source: {
        sessionID: string
        created: string
        revision: number
      }
      count: number
      todos: Array<Todo>
    }
  }
}

export type SyncEventSessionNextHistoryCopyMessage = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.history.copy.message.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      source: {
        sessionID: string
        created: string
        revision: number
      }
      sourceMessageID: string
      message: SessionMessage
    }
  }
}

export type SyncEventSessionNextHistoryCopyStarted = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.history.copy.started.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      source: {
        sessionID: string
        created: string
        revision: number
      }
      count: number
    }
  }
}

export type SyncEventSessionNextInputExecutionSettled = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.input.execution.settled.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      messageID: string
      status: "completed" | "failed" | "interrupted" | "superseded"
      reason:
        | "completed"
        | "provider_error"
        | "turn_limit"
        | "budget_limit"
        | "interrupted"
        | "process_restart"
        | "superseded"
        | "withdrawn"
        | "unavailable"
      finish?: string
      usageIncomplete: boolean
    }
  }
}

export type SyncEventSessionNextModelSwitched = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.model.switched.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      messageID: string
      model: ModelRef
    }
  }
}

export type SyncEventSessionNextMoved = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.moved.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      location: LocationRef
      subdirectory?: string
    }
  }
}

export type SyncEventSessionNextPromptAdmitted = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.prompt.admitted.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      messageID: string
      prompt: Prompt
      delivery: "steer" | "queue"
      origin?: SessionInputOrigin1
      executionPolicy?: SessionInputExecutionPolicy
      peerSender?: SessionNextEventPeerSender
    }
  }
}

export type SyncEventSessionNextPromptWithdrawn = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.prompt.withdrawn.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      messageID: string
    }
  }
}

export type SyncEventSessionNextPrompted = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.prompted.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      messageID: string
      prompt: Prompt
      delivery: "steer" | "queue"
      origin?: SessionInputOrigin1
      executionPolicy?: SessionInputExecutionPolicy
      peerSender?: SessionNextEventPeerSender
    }
  }
}

export type SyncEventSessionNextReasoningEnded = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.reasoning.ended.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      assistantMessageID: string
      reasoningID: string
      text: string
      providerMetadata?: LlmProviderMetadata
    }
  }
}

export type SyncEventSessionNextReasoningStarted = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.reasoning.started.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      assistantMessageID: string
      reasoningID: string
      providerMetadata?: LlmProviderMetadata
    }
  }
}

export type SyncEventSessionNextRetried = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.retried.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      attempt: number
      error: SessionNextRetryError
    }
  }
}

export type SyncEventSessionNextRevertCleared = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.revert.cleared.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
    }
  }
}

export type SyncEventSessionNextRevertCommitted = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.revert.committed.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      messageID: string
    }
  }
}

export type SyncEventSessionNextRevertStaged = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.revert.staged.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      revert: RevertState
    }
  }
}

export type SyncEventSessionNextShellEnded = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.shell.ended.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      callID: string
      output: string
    }
  }
}

export type SyncEventSessionNextShellStarted = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.shell.started.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      messageID: string
      callID: string
      command: string
    }
  }
}

export type SyncEventSessionNextStepEnded = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.step.ended.2"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      assistantMessageID: string
      finish: string
      cost: number
      tokens: {
        input: number
        output: number
        reasoning: number
        cache: {
          read: number
          write: number
        }
      }
      snapshot?: string
      files?: Array<string>
    }
  }
}

export type SyncEventSessionNextStepFailed = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.step.failed.2"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      assistantMessageID: string
      error: SessionErrorUnknown
    }
  }
}

export type SyncEventSessionNextStepStarted = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.step.started.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      assistantMessageID: string
      agent: string
      model: ModelRef
      snapshot?: string
    }
  }
}

export type SyncEventSessionNextSynthetic = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.synthetic.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      messageID: string
      text: string
    }
  }
}

export type SyncEventSessionNextTextEnded = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.text.ended.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      assistantMessageID: string
      textID: string
      text: string
    }
  }
}

export type SyncEventSessionNextTextStarted = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.text.started.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      assistantMessageID: string
      textID: string
    }
  }
}

export type SyncEventSessionNextToolCalled = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.tool.called.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      assistantMessageID: string
      callID: string
      tool: string
      input: {
        [key: string]: unknown
      }
      provider: {
        executed: boolean
        metadata?: LlmProviderMetadata
      }
    }
  }
}

export type SyncEventSessionNextToolFailed = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.tool.failed.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      assistantMessageID: string
      callID: string
      error: SessionErrorUnknown
      result?: unknown
      provider: {
        executed: boolean
        metadata?: LlmProviderMetadata
      }
    }
  }
}

export type SyncEventSessionNextToolInputEnded = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.tool.input.ended.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      assistantMessageID: string
      callID: string
      text: string
    }
  }
}

export type SyncEventSessionNextToolInputStarted = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.tool.input.started.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      assistantMessageID: string
      callID: string
      name: string
    }
  }
}

export type SyncEventSessionNextToolProgress = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.tool.progress.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      assistantMessageID: string
      callID: string
      structured: {
        [key: string]: unknown
      }
      content: Array<LlmToolContent>
    }
  }
}

export type SyncEventSessionNextToolSuccess = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.next.tool.success.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      timestamp: number
      sessionID: string
      assistantMessageID: string
      callID: string
      structured: {
        [key: string]: unknown
      }
      content: Array<LlmToolContent>
      outputPaths?: Array<string>
      result?: unknown
      provider: {
        executed: boolean
        metadata?: LlmProviderMetadata
      }
    }
  }
}

export type SyncEventSessionUpdated = {
  type: "sync"
  id: string
  syncEvent: {
    type: "session.updated.1"
    id: string
    seq: number
    aggregateID: string
    data: {
      sessionID: string
      info: Session
    }
  }
}

export type TextPartInput = {
  id?: string
  type: "text"
  text: string
  synthetic?: boolean
  ignored?: boolean
  time?: {
    start: number
    end?: number
  }
  metadata?: {
    [key: string]: unknown
  }
}

export type WellKnownAuth = {
  type: "wellknown"
  key: string
  token: string
}

export type Workspace = {
  id: string
  type: string
  name: string
  branch?: string | null
  directory?: string | null
  extra?: unknown | null
  projectID: string
  timeUsed: number | "NaN" | "Infinity" | "-Infinity" | "Infinity" | "-Infinity" | "NaN"
}
