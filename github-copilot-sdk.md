# GitHub Copilot SDK — Technical Deep-Dive

## Executive Summary

The [GitHub Copilot SDK](https://github.com/github/copilot-sdk) is a multi-platform, open-source (MIT-licensed) SDK that enables developers to embed GitHub Copilot's agentic AI capabilities—planning, tool invocation, file editing, streaming responses—directly into their applications[^1]. Available in **TypeScript/Node.js**, **Python**, **Go**, **.NET**, and **Java** (in a separate repository), the SDK communicates with the Copilot CLI running in server mode via a **JSON-RPC 2.0** protocol[^2]. Currently in **Technical Preview** (created January 2026), it has already accumulated ~7,900 stars and is under very active development with protocol version 3 as of March 2026[^3][^4]. The SDK exposes the same production-tested agent runtime that powers the Copilot CLI, eliminating the need for developers to build their own orchestration layer.

## Architecture Overview

```
┌──────────────────────────────────────────────────────────┐
│                    Your Application                       │
│                                                          │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐   │
│  │ Custom Tools  │  │    Hooks     │  │  MCP Servers  │   │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘   │
│         │                 │                  │            │
│  ┌──────┴─────────────────┴──────────────────┴───────┐   │
│  │              SDK Client (CopilotClient)            │   │
│  │                                                    │   │
│  │  ┌───────────┐  ┌───────────────┐  ┌───────────┐  │   │
│  │  │  Session   │  │  Permission   │  │ Telemetry │  │   │
│  │  │  Manager   │  │  Handler      │  │ (OTel)    │  │   │
│  │  └─────┬─────┘  └───────────────┘  └───────────┘  │   │
│  │        │                                           │   │
│  │  ┌─────┴──────────────────────────────────────┐    │   │
│  │  │         JSON-RPC 2.0 Transport              │    │   │
│  │  │     (stdio or TCP, Content-Length framing)   │    │   │
│  │  └─────┬──────────────────────────────────────┘    │   │
│  └────────┼───────────────────────────────────────────┘   │
│           │                                               │
└───────────┼───────────────────────────────────────────────┘
            │
            ▼
┌──────────────────────────────────────────────────────────┐
│              Copilot CLI (Server Mode)                    │
│                                                          │
│  ┌───────────┐  ┌───────────┐  ┌───────────────────┐    │
│  │   Agent    │  │   Model   │  │  Built-in Tools   │    │
│  │  Runtime   │  │  Router   │  │  (grep, edit, etc)│    │
│  └───────────┘  └───────────┘  └───────────────────┘    │
│                                                          │
│  ┌───────────────────────────────────────────────────┐   │
│  │              LLM Providers                         │   │
│  │  (GitHub Copilot / OpenAI / Azure / Anthropic)     │   │
│  └───────────────────────────────────────────────────┘   │
└──────────────────────────────────────────────────────────┘
```

**Key architectural decisions:**

- **CLI as Runtime**: All SDKs are thin clients that delegate to the Copilot CLI running in server mode. The CLI hosts the full agent runtime, model routing, and built-in tool execution[^2].
- **JSON-RPC 2.0**: The communication protocol uses standard JSON-RPC 2.0 with Content-Length framing (same framing as Language Server Protocol). Messages flow bidirectionally: the SDK sends requests/notifications to the CLI, and the CLI sends requests back (e.g., for tool calls, permissions) and notifications (session events)[^5].
- **Transport Modes**: SDKs support **stdio** (default, the SDK spawns and manages the CLI process) or **TCP** (connect to an external CLI server)[^6].
- **Protocol Versioning**: The SDK negotiates a protocol version with the CLI on connection. Protocol v3 is current, with automatic backward compatibility to v2[^3][^7].

## SDK Client (`CopilotClient`)

The client is the entry point for all SDK interactions. It manages the CLI process lifecycle and provides session management.

### Core Responsibilities

1. **CLI Process Management**: Spawns the Copilot CLI in server mode (or connects to an external server)
2. **Connection State**: Tracks `disconnected` → `connecting` → `connected` (or `error`)[^8]
3. **Session Factory**: Creates and resumes conversation sessions
4. **Model Discovery**: Lists available LLM models from the CLI
5. **Authentication**: Configures tokens, BYOK providers, or logged-in user credentials

### Client Structure (Go)

```go
// go/client.go:75-104
type Client struct {
    options          ClientOptions
    process          *exec.Cmd
    client           *jsonrpc2.Client
    actualPort       int
    actualHost       string
    state            ConnectionState
    sessions         map[string]*Session
    sessionsMux      sync.Mutex
    isExternalServer bool
    conn             net.Conn
    useStdio         bool
    autoStart        bool

    modelsCache               []ModelInfo
    modelsCacheMux            sync.Mutex
    lifecycleHandlers         []SessionLifecycleHandler
    negotiatedProtocolVersion int

    RPC *rpc.ServerRpc  // typed server-scoped RPC methods
}
```

### Connection Flow

1. `NewClient(options)` — creates client, parses options (validates mutually exclusive fields like `CLIUrl` vs `CLIPath`)[^9]
2. `Start(ctx)` — if not external server: spawns CLI process (`startCLIServer`), then `connectToServer`, then `verifyProtocolVersion`[^10]
3. Protocol negotiation sends `sdk_protocol_version: 3` and falls back gracefully[^7]
4. `Stop()` — gracefully disconnects sessions, terminates CLI process

### Key Configuration Options

| Option | Description | Default |
|--------|-------------|---------|
| `CLIPath` | Path to `copilot` executable | Auto-detected (or `COPILOT_CLI_PATH` env var) |
| `CLIUrl` | Connect to existing CLI server (e.g., `localhost:8080`) | — |
| `UseStdio` | Use stdio transport instead of TCP | `true` |
| `GitHubToken` | Explicit GitHub token for auth | — |
| `UseLoggedInUser` | Use stored OAuth credentials | `true` |
| `AutoStart` | Start CLI server on first session create | `true` |
| `Telemetry` | OpenTelemetry configuration | — |
| `OnListModels` | Custom model list handler (for BYOK) | — |

Source: `go/types.go:19-68`[^8]

## Session System

Sessions represent individual conversation contexts. Each session maintains its own history, tool registrations, and event handlers.

### Session Structure (Go)

```go
// go/session.go:51-75
type Session struct {
    SessionID         string
    workspacePath     string
    client            *jsonrpc2.Client
    handlers          []sessionHandler
    nextHandlerID     uint64
    handlerMutex      sync.RWMutex
    toolHandlers      map[string]ToolHandler
    toolHandlersM     sync.RWMutex
    permissionHandler PermissionHandlerFunc
    hooks             *SessionHooks
    eventCh           chan SessionEvent   // 128-buffered channel for FIFO dispatch
    closeOnce         sync.Once

    RPC *rpc.SessionRpc  // typed session-scoped RPC methods
}
```

### Session Configuration

The `SessionConfig` struct is the richest type in the SDK, controlling every aspect of a session[^11]:

| Field | Type | Description |
|-------|------|-------------|
| `Model` | `string` | LLM model to use (e.g., `"gpt-4.1"`, `"claude-sonnet-4.5"`) |
| `ReasoningEffort` | `string` | `"low"`, `"medium"`, `"high"`, `"xhigh"` |
| `Tools` | `[]Tool` | Custom tools exposed to the agent |
| `SystemMessage` | `*SystemMessageConfig` | Append to or replace the system prompt |
| `AvailableTools` / `ExcludedTools` | `[]string` | Whitelist/blacklist built-in tools |
| `OnPermissionRequest` | `PermissionHandlerFunc` | Approve/deny tool operations |
| `OnUserInputRequest` | `UserInputHandler` | Handle agent questions to the user |
| `Hooks` | `*SessionHooks` | Pre/post tool use, prompt modification, lifecycle hooks |
| `WorkingDirectory` | `string` | CWD for tool operations |
| `Streaming` | `bool` | Enable delta events for streaming responses |
| `Provider` | `*ProviderConfig` | BYOK model provider config |
| `MCPServers` | `map[string]MCPServerConfig` | MCP server connections |
| `CustomAgents` | `[]CustomAgentConfig` | Sub-agent definitions |
| `SkillDirectories` | `[]string` | Directories to load prompt-based skills |
| `InfiniteSessions` | `*InfiniteSessionConfig` | Auto context compaction & persistence |

Source: `go/types.go:381-443`[^11]

### Session Lifecycle

```
CreateSession(config)
    │
    ├── Registers tool handlers
    ├── Sets permission handler
    ├── Starts event dispatch goroutine (128-buffered channel)
    ├── Issues session.create RPC
    │
    ▼
  Active Session
    │
    ├── Send(prompt)    → session.message RPC → events stream back
    ├── On(handler)     → subscribes to session events
    ├── SetModel(model) → switch model mid-session
    ├── GetHistory()    → retrieve conversation history
    │
    ▼
  Disconnect()
    │
    ├── Closes event channel
    └── Removes from client session map
```

### Multi-Client Sessions (Protocol v3)

Protocol v3 introduced multi-client session support[^7]. Multiple SDK clients can connect to the same session:

```typescript
// Two clients each register different tools; the agent can use both
const session1 = await client1.createSession({
  tools: [defineTool("search", { handler: doSearch })],
  onPermissionRequest: approveAll,
});
const session2 = await client2.resumeSession(session1.id, {
  tools: [defineTool("analyze", { handler: doAnalyze })],
  onPermissionRequest: approveAll,
});
```

Tool invocations and permission requests are broadcast to all connected clients as session events[^7].

## Custom Tools

Tools are the primary extension mechanism, allowing applications to expose custom capabilities to the Copilot agent.

### Tool Definition (Go — Generic/Type-safe)

```go
// go/definetool.go — Full source
func DefineTool[T any, U any](name, description string,
    handler func(T, ToolInvocation) (U, error)) Tool {
    var zero T
    schema := generateSchemaForType(reflect.TypeOf(zero))
    return Tool{
        Name:        name,
        Description: description,
        Parameters:  schema,
        Handler:     createTypedHandler(handler),
    }
}
```

The Go SDK uses generics to auto-generate JSON schemas from struct types via `google/jsonschema-go`. The handler receives typed parameters (auto-deserialized from JSON) and the raw `ToolInvocation` context[^12].

### Tool Definition (Python — Pydantic Decorator)

```python
# python/copilot/tools.py
from pydantic import BaseModel, Field
from copilot import define_tool

class LookupIssueParams(BaseModel):
    id: str = Field(description="Issue identifier")

@define_tool(description="Fetch issue details")
def lookup_issue(params: LookupIssueParams) -> str:
    return fetch_issue(params.id).summary
```

The Python SDK uses Pydantic models for parameter schemas and supports both decorator and function-call syntax. It introspects handler signatures to determine if the handler takes `(params)`, `(invocation)`, or `(params, invocation)` arguments[^13].

### Tool Result Normalization

All SDKs normalize return values into a standard `ToolResult`:

| Return Type | Behavior |
|-------------|----------|
| `nil`/`None` | Empty success result |
| `string` | Pass-through as `textResultForLlm` |
| `ToolResult` | Pass-through directly |
| Any other type | JSON-serialized into `textResultForLlm` |

Source: `go/definetool.go:75-97`[^12], `python/copilot/tools.py:158-200`[^13]

### Tool Structure

```go
// go/types.go:444-451
type Tool struct {
    Name                 string         `json:"name"`
    Description          string         `json:"description,omitempty"`
    Parameters           map[string]any `json:"parameters,omitempty"`
    OverridesBuiltInTool bool           `json:"overridesBuiltInTool,omitempty"`
    SkipPermission       bool           `json:"skipPermission,omitempty"`
    Handler              ToolHandler    `json:"-"`
}
```

Key fields:
- `OverridesBuiltInTool`: Set `true` to replace a built-in tool like `grep` or `edit_file`[^14]
- `SkipPermission`: Execute without a permission prompt[^11]

## Permission System

The permission system gates agent actions (file writes, shell commands, URL fetches) through user-defined handlers.

### Permission Handler

```go
// go/types.go:167-168
type PermissionHandlerFunc func(
    request PermissionRequest,
    invocation PermissionInvocation,
) (PermissionRequestResult, error)
```

### Result Kinds

| Kind | Constant | Description |
|------|----------|-------------|
| `"approved"` | `PermissionRequestResultKindApproved` | Operation allowed |
| `"denied-by-rules"` | `PermissionRequestResultKindDeniedByRules` | Denied by configured rules |
| `"denied-interactively-by-user"` | `PermissionRequestResultKindDeniedInteractivelyByUser` | User explicitly denied |
| `"denied-no-approval-rule-and-could-not-request-from-user"` | `PermissionRequestResultKindDeniedCouldNotRequestFromUser` | No rule matched, user unavailable |
| `"no-result"` | `PermissionRequestResultKindNoResult` | No decision (v3 only; not valid with v2 servers) |

Source: `go/types.go:139-158`[^15]

### Convenience Handler

```go
// go/permissions.go — Full source
var PermissionHandler = struct {
    ApproveAll PermissionHandlerFunc
}{
    ApproveAll: func(_ PermissionRequest, _ PermissionInvocation) (PermissionRequestResult, error) {
        return PermissionRequestResult{Kind: PermissionRequestResultKindApproved}, nil
    },
}
```

Source: `go/permissions.go`[^16]

## Hooks System

Hooks allow interception and modification of agent behavior at key points in the execution lifecycle.

### Available Hooks

| Hook | Input | Output | Purpose |
|------|-------|--------|---------|
| `OnPreToolUse` | Tool name, args, cwd | Permission decision, modified args, extra context | Gate/modify tool calls |
| `OnPostToolUse` | Tool name, args, result | Modified result, extra context | Transform tool results |
| `OnUserPromptSubmitted` | Prompt, cwd | Modified prompt, extra context | Filter/modify user messages |
| `OnSessionStart` | Source (startup/resume/new), initial prompt | Additional context, modified config | Session initialization |
| `OnSessionEnd` | Reason (complete/error/abort/timeout/user_exit) | Cleanup actions, session summary | Session teardown |
| `OnErrorOccurred` | Error message, context (model_call/tool_execution/system) | Error handling (retry/skip/abort) | Custom error handling |

Source: `go/types.go:197-322`[^17]

### Pre-Tool Use Hook Example

```go
type PreToolUseHookOutput struct {
    PermissionDecision       string // "allow", "deny", "ask"
    PermissionDecisionReason string
    ModifiedArgs             any
    AdditionalContext        string
    SuppressOutput           bool
}
```

The `PermissionDecision` field enables hooks to make inline permission decisions without going through the full permission handler flow[^17].

## Streaming Events

When `Streaming: true` is set in the session config, the SDK receives real-time delta events as the LLM generates responses.

### Event Dispatch Architecture

Events flow through a serialized dispatch pipeline:

```go
// go/session.go:85-97
func newSession(sessionID string, client *jsonrpc2.Client, workspacePath string) *Session {
    s := &Session{
        // ...
        eventCh: make(chan SessionEvent, 128),  // buffered FIFO channel
    }
    go s.processEvents()  // single goroutine for ordered dispatch
    return s
}
```

The 128-buffered channel ensures events are dispatched in order without blocking the JSON-RPC reader thread[^18].

### Key Event Types

Events are defined in generated code (`nodejs/src/generated/session-events.ts`, `go/generated_session_events.go`) from a shared schema[^19]:

- `assistant.message` — Complete assistant message
- `assistant.message_delta` — Streaming text chunk
- `assistant.reasoning_delta` — Streaming reasoning chunk
- `tool.executing` / `tool.executed` — Tool lifecycle
- `permission.requested` / `permission.completed` — Permission flow
- `session.usage_info` — Token usage statistics
- `session.idle` — Agent finished processing
- `external_tool.requested` — Custom tool invocation (v3)

## JSON-RPC Transport Layer

### Python Implementation

The Python SDK implements a custom async JSON-RPC 2.0 client using threading for blocking I/O with an async interface[^5]:

```python
# python/copilot/jsonrpc.py — Architecture overview
class JsonRpcClient:
    def __init__(self, process):
        self.pending_requests: dict[str, asyncio.Future] = {}
        self.request_handlers: dict[str, RequestHandler] = {}
        self._read_thread: threading.Thread   # background reader
        self._stderr_thread: threading.Thread  # stderr capture
        self._write_lock = threading.Lock()
        self._pending_lock = threading.Lock()
```

Key design decisions:
- **Threading + asyncio bridge**: Blocking `stdout.readline()` runs in a background thread; results are dispatched to the asyncio event loop via `call_soon_threadsafe`[^5]
- **Content-Length framing**: Messages use `Content-Length: N\r\n\r\n{json}` format (LSP-compatible)[^5]
- **Bidirectional RPC**: The client handles both outgoing requests/notifications and incoming server requests (for tool calls, permission prompts)[^5]

### Go Implementation

The Go SDK uses an internal `jsonrpc2` package at `go/internal/jsonrpc2/`. The client supports both stdio pipes and TCP connections. The Go client additionally supports an `embeddedcli` package for embedding the CLI binary directly[^20].

### Node.js Implementation

Uses `vscode-jsonrpc` (version ^8.2.1) as a dependency for JSON-RPC transport[^21].

## Generated Code

A significant portion of the SDK is auto-generated from a shared schema:

| Language | Generated Files | Description |
|----------|----------------|-------------|
| TypeScript | `nodejs/src/generated/rpc.ts` (17KB), `session-events.ts` (93KB) | RPC method types, event types |
| Python | `python/copilot/generated/` | Session event types |
| Go | `go/generated_session_events.go` (61KB), `go/rpc/generated_rpc.go` (26KB) | Event types, typed RPC |
| .NET | `dotnet/src/Generated/` | Event types, RPC methods |

Source: directory listings across all SDK paths[^19][^22]

The code generation tooling lives in `scripts/codegen/` and ensures type parity across all SDK languages[^23].

## Authentication

The SDK supports four authentication methods, in priority order[^24]:

### 1. Explicit `githubToken`

Pass a user access token directly. Supports `gho_`, `ghu_`, and `github_pat_` prefixed tokens.

### 2. Environment Variables

`COPILOT_GITHUB_TOKEN` → `GH_TOKEN` → `GITHUB_TOKEN` (checked in order).

### 3. Stored OAuth Credentials

From previous `copilot` CLI login (stored in system keychain).

### 4. BYOK (Bring Your Own Key)

Use your own API keys from Azure AI Foundry, OpenAI, Anthropic, or any OpenAI-compatible endpoint. No GitHub Copilot subscription required[^25].

```typescript
// BYOK example
const client = new CopilotClient({
    provider: {
        type: "openai",
        apiKey: process.env.OPENAI_API_KEY,
    },
    useLoggedInUser: false,
});
```

### Full Priority Order

1. Explicit `githubToken` option
2. HMAC key (`CAPI_HMAC_KEY` / `COPILOT_HMAC_KEY`)
3. Direct API token (`GITHUB_COPILOT_API_TOKEN` + `COPILOT_API_URL`)
4. Environment variable tokens
5. Stored OAuth credentials
6. GitHub CLI (`gh auth`) credentials

Source: `docs/auth/index.md`[^24]

## Observability (OpenTelemetry)

The SDK has built-in OpenTelemetry integration[^26]:

```go
// go/telemetry.go — W3C Trace Context propagation
func getTraceContext(ctx context.Context) (traceparent, tracestate string) {
    carrier := propagation.MapCarrier{}
    otel.GetTextMapPropagator().Inject(ctx, carrier)
    return carrier.Get("traceparent"), carrier.Get("tracestate")
}
```

The `TelemetryConfig` supports[^8]:
- **OTLP HTTP export**: via `OTLPEndpoint`
- **File export**: JSON-lines trace output via `FilePath`
- **Content capture**: Optional capture of prompts/responses via `CaptureContent`
- **Trace propagation**: W3C traceparent/tracestate headers propagated into tool invocations via `ToolInvocation.TraceContext`[^26]

## Infinite Sessions & Context Management

The `InfiniteSessionConfig` enables automatic context window management[^27]:

```go
type InfiniteSessionConfig struct {
    Enabled                       *bool    // default: true
    BackgroundCompactionThreshold *float64 // default: 0.80
    BufferExhaustionThreshold     *float64 // default: 0.95
}
```

- At **80% context utilization**: background compaction starts (summarizing older conversation)
- At **95% context utilization**: session blocks new messages until compaction completes
- The `WorkspacePath` provides persistent storage with `checkpoints/`, `plan.md`, and `files/` subdirectories[^18]

## MCP Server Integration

The SDK supports connecting to Model Context Protocol (MCP) servers, both local (stdio) and remote (HTTP/SSE)[^28]:

```go
type MCPLocalServerConfig struct {
    Tools   []string          `json:"tools"`
    Type    string            `json:"type,omitempty"` // "local" or "stdio"
    Command string            `json:"command"`
    Args    []string          `json:"args"`
    Env     map[string]string `json:"env,omitempty"`
}

type MCPRemoteServerConfig struct {
    Tools   []string          `json:"tools"`
    Type    string            `json:"type"` // "http" or "sse"
    URL     string            `json:"url"`
    Headers map[string]string `json:"headers,omitempty"`
}
```

MCP servers are configured per-session and can also be scoped to specific custom agents[^28].

## Custom Agents

Custom agents are specialized sub-agents with their own tool sets, prompts, and MCP server configurations[^29]:

```go
type CustomAgentConfig struct {
    Name        string                     `json:"name"`
    DisplayName string                     `json:"displayName,omitempty"`
    Description string                     `json:"description,omitempty"`
    Tools       []string                   `json:"tools,omitempty"`
    Prompt      string                     `json:"prompt"`
    MCPServers  map[string]MCPServerConfig `json:"mcpServers,omitempty"`
    Infer       *bool                      `json:"infer,omitempty"`
}
```

Agents can be activated at session creation via the `Agent` field in `SessionConfig`, or invoked by the main agent during conversation[^29].

## Language SDK Parity

### Source File Comparison

| Component | TypeScript | Python | Go | .NET |
|-----------|------------|--------|-----|------|
| Client | `src/client.ts` (60KB) | `copilot/client.py` (65KB) | `client.go` (48KB) | `src/Client.cs` (70KB) |
| Session | `src/session.ts` (28KB) | `copilot/session.py` (30KB) | `session.go` (26KB) | `src/Session.cs` (36KB) |
| Types | `src/types.ts` (32KB) | `copilot/types.py` (38KB) | `types.go` (39KB) | `src/Types.cs` (70KB) |
| Tool Definition | via `types.ts` | `copilot/tools.py` (7KB) | `definetool.go` (4KB) | via `AIFunctionFactory` |
| JSON-RPC | `vscode-jsonrpc` dep | `copilot/jsonrpc.py` (14KB) | `internal/jsonrpc2/` | StreamJsonRpc dep |
| Generated Events | `generated/session-events.ts` (93KB) | `copilot/generated/` | `generated_session_events.go` (61KB) | `src/Generated/` |
| Telemetry | `src/telemetry.ts` | `copilot/telemetry.py` | `telemetry.go` | `src/Telemetry.cs` |

### Idiomatic Patterns Per Language

| Pattern | TypeScript | Python | Go | .NET | Java |
|---------|------------|--------|-----|------|------|
| Tool schema | Zod schemas | Pydantic models | Struct reflection + generics | `AIFunctionFactory.Create()` | Annotations |
| Async model | `async/await` (Promises) | `async/await` (asyncio) | Goroutines + channels | `async/await` (Tasks) | `CompletableFuture` |
| Permission helper | `approveAll` function | `PermissionHandler.approve_all` | `PermissionHandler.ApproveAll` | `PermissionHandlers.ApproveAll` | `PermissionHandler.APPROVE_ALL` |
| Event subscription | `session.on(handler)` | `session.on(handler)` | `session.On(handler)` | `session.OnEvent += handler` | `session.on(EventClass, handler)` |

## Related Repositories

| Repository | Purpose | Language | Stars |
|-----------|---------|----------|-------|
| [github/copilot-sdk](https://github.com/github/copilot-sdk) | Main SDK (TypeScript, Python, Go, .NET) | TypeScript (primary) | ~7,900 |
| [github/copilot-sdk-java](https://github.com/github/copilot-sdk-java) | Java SDK (separate repo, Maven-based) | Java 17+ | 18 |
| [github/copilot-engine-sdk](https://github.com/github/copilot-engine-sdk) | SDK for building Copilot Agent Engines (platform-side) | TypeScript | 3 |
| [github/awesome-copilot](https://github.com/github/awesome-copilot) | Cookbook, instructions, community resources | — | — |

### Unofficial Community SDKs

| SDK | Repository |
|-----|-----------|
| Rust | [copilot-community-sdk/copilot-sdk-rust](https://github.com/copilot-community-sdk/copilot-sdk-rust) |
| Clojure | [copilot-community-sdk/copilot-sdk-clojure](https://github.com/copilot-community-sdk/copilot-sdk-clojure) |
| C++ | [0xeb/copilot-sdk-cpp](https://github.com/0xeb/copilot-sdk-cpp) |

Source: `README.md` (root)[^1]

## Copilot Engine SDK (Distinct from Copilot SDK)

The [copilot-engine-sdk](https://github.com/github/copilot-engine-sdk) is a separate, complementary SDK for building **Copilot Agent Engines** — server-side agents that run on the GitHub Copilot platform. It provides[^30]:

- **PlatformClient** — send events (assistant messages, tool executions, progress) to the platform API
- **Git Utilities** — clone repos, commit/push with secure credential handling
- **MCP Server** — `report_progress` and `reply_to_comment` tools
- **CLI Testing Harness** — local development simulation of the platform

This is for building the *server-side* of Copilot agent experiences, while `copilot-sdk` is for *embedding* Copilot in client applications.

## Package Distribution

| SDK | Package Registry | Package Name | Version |
|-----|-----------------|--------------|---------|
| Node.js | npm | `@github/copilot-sdk` | 0.1.8 |
| Python | PyPI | `github-copilot-sdk` | 0.1.0 |
| Go | Go modules | `github.com/github/copilot-sdk/go` | v0.1.32 |
| .NET | NuGet | `GitHub.Copilot.SDK` | — |
| Java | Maven Central | `com.github:copilot-sdk-java` | 0.1.32-java.0 |

Sources: `nodejs/package.json`[^21], `python/pyproject.toml`[^31], `go/go.mod`[^32]

### Key Dependencies

| SDK | Notable Dependencies |
|-----|---------------------|
| Node.js | `@github/copilot` (^1.0.4), `vscode-jsonrpc` (^8.2.1), `zod` (^4.3.6) |
| Python | `pydantic` (>=2.0), `python-dateutil`, optional: `opentelemetry-api` |
| Go | `google/jsonschema-go`, `klauspost/compress`, `google/uuid`, `opentelemetry/otel` |
| .NET | StreamJsonRpc, Microsoft.Extensions.AI |
| Java | Maven-based, Java 17+, Checkstyle/SpotBugs |

## Recent Changelog Highlights

### v0.1.32 (2026-03-07)
- **Backward compatibility with v2 CLI servers**: SDKs now auto-adapt when connected to v2 servers[^7]

### v0.1.31 (2026-03-07)
- **Protocol v3**: Multi-client tool and permission broadcasts via session events[^7]
- **Strongly-typed `PermissionRequestResultKind`** for .NET and Go[^33]
- **`get_last_session_id()`** for Python and Go (was already in Node.js/.NET)[^33]

### v0.1.30 (2026-03-03)
- **Override built-in tools** with `overridesBuiltInTool` flag[^14]
- **`session.setModel()`** convenience method across all SDKs[^14]

Source: `CHANGELOG.md`[^33]

## Billing Model

SDK usage is billed through the same model as Copilot CLI: each prompt counts toward the user's **premium request quota**. BYOK mode bypasses this, billing directly through the model provider[^1].

## Confidence Assessment

| Aspect | Confidence | Notes |
|--------|------------|-------|
| Architecture (JSON-RPC + CLI server) | ✅ High | Confirmed in README, source code, and docs |
| Multi-language SDK structure | ✅ High | Directly verified all 5 language implementations |
| Type definitions and APIs | ✅ High | Read complete source files for Go, Python, TypeScript |
| Protocol v3 multi-client support | ✅ High | Changelog and source code confirm |
| BYOK authentication | ✅ High | Documented in `docs/auth/byok.md` |
| Hooks system | ✅ High | Full type definitions verified in `go/types.go` |
| MCP integration | ✅ High | Config types verified in source |
| Billing model | ⚠️ Medium | Based on README FAQ; no internal billing code visible |
| Production readiness | ⚠️ Medium | README states "Technical Preview"; rapid iteration visible |
| copilot-engine-sdk relationship | ✅ High | Separate repo with distinct purpose verified |

## Footnotes

[^1]: `README.md` (root) — [github/copilot-sdk](https://github.com/github/copilot-sdk) main README
[^2]: `README.md` (root) — Architecture section: "All SDKs communicate with the Copilot CLI server via JSON-RPC"
[^3]: `sdk-protocol-version.json` — `{"version": 3}`
[^4]: GitHub repository metadata — created 2026-01-14, 7,902 stars, 163 open issues as of 2026-03-19
[^5]: `python/copilot/jsonrpc.py` — Full JSON-RPC 2.0 implementation (14KB)
[^6]: `go/types.go:28-35` — `UseStdio` and `CLIUrl` options
[^7]: `CHANGELOG.md` — v0.1.31/v0.1.32 entries on protocol v3 and backward compatibility
[^8]: `go/types.go:8-92` — `ConnectionState`, `ClientOptions`, `TelemetryConfig` definitions
[^9]: `go/client.go:121-209` — `NewClient()` implementation with option validation
[^10]: `go/client.go:261-296` — `Start()` method: startCLIServer → connectToServer → verifyProtocolVersion
[^11]: `go/types.go:381-443` — `SessionConfig` struct definition
[^12]: `go/definetool.go` — Complete `DefineTool` generic function implementation
[^13]: `python/copilot/tools.py` — `define_tool()` decorator with Pydantic schema generation
[^14]: `CHANGELOG.md` — v0.1.30: built-in tool override and `setModel()` convenience method
[^15]: `go/types.go:139-158` — `PermissionRequestResultKind` constants
[^16]: `go/permissions.go` — `PermissionHandler.ApproveAll` implementation
[^17]: `go/types.go:197-322` — Hook types: Pre/Post tool use, UserPromptSubmitted, SessionStart/End, ErrorOccurred
[^18]: `go/session.go:85-97` — `newSession()` with 128-buffered event channel
[^19]: `nodejs/src/generated/session-events.ts` (93KB), `go/generated_session_events.go` (61KB)
[^20]: `go/internal/` — Internal packages: `jsonrpc2/`, `embeddedcli/`, `flock/`
[^21]: `nodejs/package.json` — Package name `@github/copilot-sdk`, version 0.1.8, dependencies
[^22]: `dotnet/src/Generated/` directory, `python/copilot/generated/` directory
[^23]: `nodejs/package.json` — `"generate": "cd ../scripts/codegen && npm run generate"` script
[^24]: `docs/auth/index.md` — Authentication methods documentation with priority order
[^25]: `docs/auth/byok.md` — BYOK documentation (referenced in auth index)
[^26]: `go/telemetry.go` — W3C Trace Context propagation via OpenTelemetry
[^27]: `go/types.go:367-378` — `InfiniteSessionConfig` struct
[^28]: `go/types.go:324-346` — `MCPLocalServerConfig`, `MCPRemoteServerConfig`
[^29]: `go/types.go:349-364` — `CustomAgentConfig` struct
[^30]: [github/copilot-engine-sdk](https://github.com/github/copilot-engine-sdk) — `README.md`
[^31]: `python/pyproject.toml` — Package name `github-copilot-sdk`, Python >=3.11
[^32]: `go/go.mod` — Module `github.com/github/copilot-sdk/go`, Go 1.24
[^33]: `CHANGELOG.md` — Full changelog with v0.1.30 through v0.1.32 entries
