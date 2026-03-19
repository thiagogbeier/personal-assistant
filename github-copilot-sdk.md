# GitHub Copilot SDK — Technical Deep-Dive Research Report

*Research date: 2026-03-19*

## Executive Summary

The **GitHub Copilot SDK** ([github/copilot-sdk](https://github.com/github/copilot-sdk)) is an open-source, MIT-licensed, multi-language SDK that provides programmatic access to the same agent runtime powering Copilot CLI. Currently in **Technical Preview** (v0.1.32), it offers first-class SDKs for **TypeScript/Node.js**, **Python**, **Go**, and **.NET** within a monorepo, plus a separate **Java** SDK in [github/copilot-sdk-java](https://github.com/github/copilot-sdk-java). All SDKs communicate with the Copilot CLI process via **JSON-RPC** over stdio or TCP, using a versioned protocol (currently **v3**). Key capabilities include custom tool registration, session hooks, MCP server integration, custom sub-agents, BYOK (Bring Your Own Key) provider support, streaming events, session persistence, and OpenTelemetry observability. The SDK code is partly hand-written and partly auto-generated from a shared schema via TypeScript codegen scripts.

---

## Architecture / System Overview

### High-Level Communication Model

```
┌───────────────────────────┐
│    Your Application       │
│  (TypeScript/Python/Go/   │
│     .NET/Java)            │
└───────────┬───────────────┘
            │  JSON-RPC (stdio or TCP)
            ▼
┌───────────────────────────┐
│  Copilot CLI              │
│  (Server Mode / Headless) │
│  ┌─────────────────────┐  │
│  │ Session Manager     │  │
│  │ Tool Executor       │  │
│  │ Model Router        │  │
│  │ Permission System   │  │
│  └─────────────────────┘  │
└───────────┬───────────────┘
            │  HTTPS
            ▼
┌───────────────────────────┐
│  GitHub Copilot API       │
│  (or BYOK Model Provider) │
│  - OpenAI, Azure, etc.    │
└───────────────────────────┘
```

The SDK manages the CLI process lifecycle automatically when running locally (spawning it as a child process communicating over stdio), or can connect to an external CLI server running in headless mode over TCP[^1]. The protocol version is tracked in `sdk-protocol-version.json` at the repo root[^2].

### Protocol Versioning

The SDK and CLI negotiate a shared protocol version. As of v0.1.32, the protocol is at **version 3**, which introduced multi-client tool and permission broadcasts as session events[^3]. The SDK maintains backward compatibility with v2 CLI servers — the SDK detects the server's protocol version and automatically adapts messages[^4].

Each language SDK reads the protocol version from a generated constant:
- **TypeScript**: `nodejs/src/sdkProtocolVersion.ts`[^5]
- **Go**: `go/sdk_protocol_version.go` — `const SdkProtocolVersion = 3`[^6]
- **Python**: `python/copilot/sdk_protocol_version.py`[^7]
- **.NET**: `dotnet/src/SdkProtocolVersion.cs`[^8]

### Code Generation Pipeline

A significant portion of each SDK is **auto-generated** from a shared schema. The codegen scripts live in `scripts/codegen/`[^9] and produce:

| Generator | Output | Purpose |
|-----------|--------|---------|
| `typescript.ts` | `nodejs/src/generated/rpc.ts`, `session-events.ts` | RPC methods, event types |
| `python.ts` | `python/copilot/generated/` | RPC methods, event types |
| `go.ts` | `go/rpc/generated_rpc.go`, `go/generated_session_events.go` | RPC methods, event types |
| `csharp.ts` | `dotnet/src/Generated/` | RPC methods, event types |

This ensures **type parity** across all four in-repo SDKs. The TypeScript SDK serves as the "source of truth" from which the code generators derive types[^10].

---

## Node.js / TypeScript SDK

**Package**: `@github/copilot-sdk` on npm (v0.1.8)[^11]  
**Location**: [`nodejs/`](https://github.com/github/copilot-sdk/tree/main/nodejs)  
**Runtime**: Node.js ≥ 20.0.0  

### Key Source Files

| File | Size | Purpose |
|------|------|---------|
| `nodejs/src/client.ts` | ~60KB | `CopilotClient` — manages CLI process lifecycle, JSON-RPC connection |
| `nodejs/src/session.ts` | ~28KB | `CopilotSession` — session management, event handling, message sending |
| `nodejs/src/types.ts` | ~32KB | All type definitions, `defineTool()`, `approveAll()` |
| `nodejs/src/extension.ts` | ~1.6KB | `joinSession()` for CLI child-process extensions |
| `nodejs/src/telemetry.ts` | ~0.9KB | Trace context provider helper |
| `nodejs/src/generated/rpc.ts` | ~17KB | Generated RPC method stubs |
| `nodejs/src/generated/session-events.ts` | ~93KB | Generated session event type definitions |

### Public API Surface

Exported from `nodejs/src/index.ts`[^12]:

```typescript
export { CopilotClient } from "./client.js";
export { CopilotSession, type AssistantMessageEvent } from "./session.js";
export { defineTool, approveAll } from "./types.js";
// Plus ~40 type exports (SessionConfig, Tool, PermissionHandler, etc.)
```

### Dependencies

| Dependency | Purpose |
|------------|---------|
| `@github/copilot` (^1.0.4) | The Copilot CLI binary (bundled) |
| `vscode-jsonrpc` (^8.2.1) | JSON-RPC protocol implementation |
| `zod` (^4.3.6) | Runtime type validation |

### Tool Definition

Tools are defined using the `defineTool()` helper with Zod schemas for parameter validation:

```typescript
import { defineTool } from "@github/copilot-sdk";

const weatherTool = defineTool("get_weather", {
    description: "Get weather for a city",
    parameters: z.object({
        city: z.string().describe("City name"),
    }),
    handler: async (params) => `Weather in ${params.city}: 72°F`,
});
```

### Extension API

The SDK provides a secondary entry point at `@github/copilot-sdk/extension` that exposes `joinSession()` — for extensions running as child processes of the Copilot CLI that need to join the current foreground session[^13]:

```typescript
import { joinSession } from "@github/copilot-sdk/extension";
const session = await joinSession({ tools: [myTool] });
```

---

## Python SDK

**Package**: `github-copilot-sdk` on PyPI (v0.1.0)[^14]  
**Location**: [`python/`](https://github.com/github/copilot-sdk/tree/main/python)  
**Runtime**: Python ≥ 3.11  

### Key Source Files

| File | Size | Purpose |
|------|------|---------|
| `python/copilot/client.py` | ~65KB | `CopilotClient` — CLI process management, JSON-RPC connection |
| `python/copilot/session.py` | ~30KB | `CopilotSession` — session management, events, message sending |
| `python/copilot/types.py` | ~38KB | All type definitions (Pydantic models) |
| `python/copilot/tools.py` | ~7KB | `define_tool()` decorator with auto-schema generation |
| `python/copilot/jsonrpc.py` | ~14KB | Custom async JSON-RPC 2.0 client over stdio |
| `python/copilot/telemetry.py` | ~1.4KB | OpenTelemetry trace context helpers |

### JSON-RPC Transport

Unlike the TypeScript SDK (which uses the `vscode-jsonrpc` library), the Python SDK implements its own **minimal async JSON-RPC 2.0 client** in `jsonrpc.py`[^15]. This uses threading for blocking stdio I/O while exposing an async interface. Key design:

- **Content-Length framed messages** over stdin/stdout
- **Thread-based read loop** (`_read_loop`) runs in a daemon thread
- **Separate stderr reader thread** to capture CLI error output
- **Pending request tracking** via `asyncio.Future` objects
- **Bidirectional communication**: handles both client→server requests and server→client requests (for tool invocations and permissions)

```python
class JsonRpcClient:
    def __init__(self, process):
        self.process = process
        self.pending_requests: dict[str, asyncio.Future] = {}
        self.request_handlers: dict[str, RequestHandler] = {}
        # ...
    
    async def request(self, method: str, params=None, timeout=None) -> Any:
        # Send JSON-RPC request and await response future
        ...
```

### Tool Definition

Python uses a **decorator-based API** with Pydantic model auto-schema generation[^16]:

```python
from pydantic import BaseModel, Field
from copilot import define_tool

class LookupIssueParams(BaseModel):
    id: str = Field(description="Issue identifier")

@define_tool(description="Fetch issue details")
def lookup_issue(params: LookupIssueParams) -> str:
    return fetch_issue(params.id).summary
```

The `define_tool()` decorator introspects the handler's type hints to:
1. Detect the parameter type (Pydantic model or raw dict)
2. Generate JSON schema via `pydantic.model_json_schema()`
3. Wrap the handler to normalize results into `ToolResult`
4. Support both sync and async handlers

### Dependencies

| Dependency | Purpose |
|------------|---------|
| `python-dateutil` (≥2.9.0) | Date parsing |
| `pydantic` (≥2.0) | Type validation and JSON schema generation |
| `opentelemetry-api` (optional) | Telemetry support (`pip install copilot-sdk[telemetry]`) |

---

## Go SDK

**Package**: `github.com/github/copilot-sdk/go`[^17]  
**Location**: [`go/`](https://github.com/github/copilot-sdk/tree/main/go)  
**Runtime**: Go 1.24+  

### Key Source Files

| File | Size | Purpose |
|------|------|---------|
| `go/client.go` | ~48KB | `Client` — CLI process management, JSON-RPC connection |
| `go/session.go` | ~26KB | `Session` — session management, events, message sending |
| `go/types.go` | ~39KB | All type definitions |
| `go/definetool.go` | ~4KB | `DefineTool[T,U]()` generic tool definition |
| `go/permissions.go` | ~0.4KB | `PermissionHandler.ApproveAll` pre-built handler |
| `go/telemetry.go` | ~0.9KB | OpenTelemetry trace context propagation via `go.opentelemetry.io/otel` |
| `go/rpc/generated_rpc.go` | ~26KB | Generated RPC method stubs |
| `go/generated_session_events.go` | ~61KB | Generated session event types |

### Internal Packages

```
go/internal/
├── e2e/           # End-to-end test utilities
├── embeddedcli/   # Embedded CLI binary management
├── flock/         # File-based locking
└── jsonrpc2/      # Custom JSON-RPC 2.0 implementation
```

The Go SDK also has its own internal JSON-RPC 2.0 implementation (`go/internal/jsonrpc2/`) and embedded CLI support (`go/internal/embeddedcli/`)[^18].

### Tool Definition

Go uses **generics** for type-safe tool definitions with automatic JSON schema generation via `google/jsonschema-go`[^19]:

```go
type GetWeatherParams struct {
    City string `json:"city" jsonschema:"city name"`
    Unit string `json:"unit" jsonschema:"temperature unit"`
}

tool := copilot.DefineTool("get_weather", "Get weather for a city",
    func(params GetWeatherParams, inv copilot.ToolInvocation) (any, error) {
        return fmt.Sprintf("Weather in %s: 22°%s", params.City, params.Unit), nil
    })
```

The `DefineTool[T, U]()` function:
1. Uses `reflect.TypeOf(zero)` to get the parameter type
2. Generates JSON schema via `jsonschema.ForType()`
3. Creates a typed handler that JSON-round-trips invocation arguments into the struct
4. Normalizes results (strings pass through, other types are JSON-serialized)

### Platform-Specific Code

The Go SDK handles platform differences for process management[^20]:
- `go/process_windows.go` — Windows-specific process creation (CREATE_NEW_PROCESS_GROUP)
- `go/process_other.go` — Unix process creation (Setpgid)

### Dependencies

| Dependency | Purpose |
|------------|---------|
| `google/jsonschema-go` (v0.4.2) | JSON schema generation from Go types |
| `klauspost/compress` (v1.18.3) | Compression support |
| `google/uuid` (v1.6.0) | UUID generation |
| `go.opentelemetry.io/otel` (v1.35.0) | Telemetry trace context propagation |

---

## .NET SDK

**Package**: `GitHub.Copilot.SDK` on NuGet (v0.1.0)[^21]  
**Location**: [`dotnet/`](https://github.com/github/copilot-sdk/tree/main/dotnet)  
**Runtime**: .NET (AOT-compatible)[^22]  

### Key Source Files

| File | Size | Purpose |
|------|------|---------|
| `dotnet/src/Client.cs` | ~70KB | `CopilotClient` — CLI process management, JSON-RPC via StreamJsonRpc |
| `dotnet/src/Session.cs` | ~36KB | `CopilotSession` — session management, events |
| `dotnet/src/Types.cs` | ~70KB | All type definitions |
| `dotnet/src/PermissionHandlers.cs` | ~0.7KB | Pre-built permission handlers |
| `dotnet/src/Telemetry.cs` | ~2KB | `System.Diagnostics.Activity`-based trace context |
| `dotnet/src/ActionDisposable.cs` | ~0.6KB | Disposable utility |

### Notable Design Choices

1. **StreamJsonRpc**: Uses Microsoft's `StreamJsonRpc` library (PrivateAssets="compile") for JSON-RPC communication, contrasting with the hand-rolled implementations in Python and Go[^23].

2. **AOT Compatibility**: The `.csproj` declares `<IsAotCompatible>true</IsAotCompatible>`, making it suitable for ahead-of-time compiled deployments[^22].

3. **Microsoft.Extensions.AI.Abstractions**: Integrates with the .NET AI abstractions ecosystem via `AIFunctionFactory.Create()` for tool creation[^24].

4. **System.Diagnostics.Activity for Telemetry**: Rather than depending on OpenTelemetry packages, the .NET SDK uses the built-in `System.Diagnostics.Activity` API for trace context propagation[^25]:

```csharp
internal static Activity? RestoreTraceContext(string? traceparent, string? tracestate)
{
    if (traceparent is not null &&
        ActivityContext.TryParse(traceparent, tracestate, out ActivityContext parent))
    {
        Activity activity = new("copilot.tool_handler");
        activity.SetParentId(parent.TraceId, parent.SpanId, parent.TraceFlags);
        activity.Start();
        return activity;
    }
    return null;
}
```

5. **Event Delegates**: Uses C# event delegates for thread-safe, insertion-ordered event handler dispatch[^26].

### Permission Handlers

Pre-built as a static class[^27]:

```csharp
public static class PermissionHandler
{
    public static PermissionRequestHandler ApproveAll { get; } =
        (_, _) => Task.FromResult(new PermissionRequestResult 
        { Kind = PermissionRequestResultKind.Approved });
}
```

### Dependencies

| Dependency | Purpose |
|------------|---------|
| `Microsoft.Extensions.AI.Abstractions` | AI function abstractions |
| `Microsoft.Extensions.Logging.Abstractions` | Logging |
| `StreamJsonRpc` (PrivateAssets=compile) | JSON-RPC protocol |
| `System.Text.Json` | JSON serialization |
| `Microsoft.SourceLink.GitHub` | Source link for debugging |

---

## Java SDK

**Repository**: [github/copilot-sdk-java](https://github.com/github/copilot-sdk-java) (separate repo)  
**Build**: Maven  
**Location**: Standard Maven `src/` layout  

The Java SDK lives in its own repository and is built with Maven. It follows the same architectural pattern — JSON-RPC communication with the Copilot CLI — but has a separate release cadence. Installation is via Maven or Gradle[^28].

---

## Features Deep-Dive

### Session Hooks

Hooks are callbacks registered when creating a session that intercept and customize behavior at every stage[^29]:

| Hook | When It Fires | Capabilities |
|------|--------------|-------------|
| `onPreToolUse` | Before a tool is executed | Approve, deny, or modify tool calls |
| `onPostToolUse` | After a tool returns | Transform tool results |
| `onUserPromptSubmitted` | When user sends a message | Modify or filter user messages |
| `onSessionStart` / `onSessionEnd` | Session lifecycle | Initialization, cleanup |
| `onError` | On errors | Custom error handling |
| `onPermissionRequest` | When agent needs permission | Approve/deny tool execution |

### Custom Agents & Sub-Agent Orchestration

Custom agents are lightweight agent definitions attached to a session. Each has its own system prompt, tool restrictions, and optional MCP servers. When a user's request matches an agent's expertise, the Copilot runtime automatically delegates to it[^30].

### MCP Server Integration

The SDK integrates with **Model Context Protocol** servers to extend capabilities. Supports both local/stdio and remote HTTP/SSE server types[^31]:

```typescript
const session = await client.createSession({
    mcpServers: {
        "filesystem": {
            type: "local",
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
            tools: ["*"],
        },
        "github": {
            type: "http",
            url: "https://api.githubcopilot.com/mcp/",
            headers: { "Authorization": "Bearer ${TOKEN}" },
            tools: ["*"],
        },
    },
});
```

### Streaming Events

When `streaming: true` is set, the SDK emits real-time events for every action the agent takes — thinking, writing code, running tools. Event types include assistant messages, tool calls, permission requests, session lifecycle events, and more. The event types are auto-generated and total ~93KB in TypeScript alone[^32].

### Session Persistence

Sessions can be resumed across restarts using named session IDs. The CLI persists session state to `~/.copilot/session-state/`. The SDK supports infinite sessions with background compaction[^33]:

```typescript
const session = await client.createSession({
    sessionId: "my-persistent-session",
    infiniteSessions: {
        enabled: true,
        backgroundCompactionThreshold: 0.80,
    },
});
```

### Steering & Queueing

The SDK supports different message delivery modes for controlling how messages are processed — useful for multi-turn conversations and batch operations[^34].

### Image Input

Images can be sent as attachments to sessions for vision-capable models[^35].

---

## Authentication

The SDK supports a layered authentication model with the following priority order[^36]:

| Priority | Method | Token Prefix | Copilot Subscription Required |
|----------|--------|-------------|-------------------------------|
| 1 | Explicit `githubToken` | `gho_`, `ghu_`, `github_pat_` | Yes |
| 2 | HMAC key env vars | `CAPI_HMAC_KEY` / `COPILOT_HMAC_KEY` | Yes |
| 3 | Direct API token | `GITHUB_COPILOT_API_TOKEN` | Yes |
| 4 | Environment variables | `COPILOT_GITHUB_TOKEN` → `GH_TOKEN` → `GITHUB_TOKEN` | Yes |
| 5 | Stored OAuth credentials | From CLI login | Yes |
| 6 | GitHub CLI | `gh auth` | Yes |
| — | **BYOK** | Provider-specific API key | **No** |

### BYOK (Bring Your Own Key)

BYOK allows using the SDK without any GitHub authentication by configuring your own API keys from supported LLM providers[^37]:

| Provider | Type Value | Notes |
|----------|------------|-------|
| OpenAI | `"openai"` | OpenAI API and compatible endpoints |
| Azure OpenAI / Azure AI Foundry | `"azure"` | Azure-hosted models |
| Anthropic | `"anthropic"` | Claude models |
| Ollama | `"openai"` | Local models via OpenAI-compatible API |
| Microsoft Foundry Local | `"openai"` | Local models on device |

BYOK supports both `"completions"` (Chat Completions API) and `"responses"` (Responses API for GPT-5 series) wire formats[^38].

---

## Deployment Patterns

### Local CLI (Default)

SDK spawns the CLI as a child process communicating over stdio. Simplest setup — no separate infrastructure needed[^1].

### Backend Services (Headless Mode)

The CLI runs as a persistent server process in headless mode. The SDK connects over TCP. Multiple SDK clients can share one CLI server[^39]:

```bash
# Start CLI in headless mode
copilot --headless --port 4321
```

```typescript
const client = new CopilotClient({
    cliUrl: "localhost:4321",
});
```

### Scaling Patterns

Three session isolation patterns are supported for multi-tenant deployments[^40]:

1. **Isolated CLI Per User** — Strongest isolation; one CLI server instance per user
2. **Shared CLI with Session Isolation** — Multiple users share one CLI; sessions isolated by unique IDs
3. **Shared Sessions (Collaborative)** — Multiple users interact with the same session (requires application-level locking)

Horizontal scaling is achieved via multiple CLI servers behind a load balancer, with shared storage for session state[^40].

---

## Observability

### OpenTelemetry Integration

The SDK has built-in support for OpenTelemetry tracing. Provide a `TelemetryConfig` when creating the client[^41]:

```typescript
const client = new CopilotClient({
    telemetry: {
        otlpEndpoint: "http://localhost:4318",
    },
});
```

**TelemetryConfig options**: `otlpEndpoint`, `filePath`, `exporterType` (`"otlp-http"` or `"file"`), `sourceName`, `captureContent`.

Trace context propagation works in both directions:
- **SDK → CLI**: W3C `traceparent`/`tracestate` injected into JSON-RPC payloads
- **CLI → SDK**: Tool invocations carry trace context so handler spans are properly parented

Each language handles this differently[^41]:
- **Node.js**: No OTel dependency; callback-based `onGetTraceContext`
- **Python**: Automatic via `opentelemetry-api` (optional dependency)
- **Go**: Uses `go.opentelemetry.io/otel` propagation API
- **.NET**: Uses built-in `System.Diagnostics.Activity`

---

## Build System & Development

### Monorepo Structure

```
copilot-sdk/
├── nodejs/          # TypeScript SDK (@github/copilot-sdk)
│   ├── src/         # Source code
│   ├── test/        # Unit tests (Vitest)
│   ├── examples/    # Example apps
│   └── samples/     # Sample code
├── python/          # Python SDK (github-copilot-sdk)
│   ├── copilot/     # Package source
│   ├── e2e/         # End-to-end tests
│   └── samples/     # Sample code
├── go/              # Go SDK (github.com/github/copilot-sdk/go)
│   ├── cmd/         # Command-line tools
│   ├── internal/    # Internal packages (jsonrpc2, embeddedcli, flock)
│   ├── rpc/         # Generated RPC code
│   └── samples/     # Sample code
├── dotnet/          # .NET SDK (GitHub.Copilot.SDK)
│   ├── src/         # Source code
│   ├── test/        # Unit tests
│   └── samples/     # Sample code
├── docs/            # Cross-SDK documentation
├── scripts/
│   ├── codegen/     # Cross-language code generation
│   └── docs-validation/  # Documentation code example validation
├── test/
│   ├── harness/     # Cross-language test harness
│   ├── scenarios/   # Integration test scenarios
│   └── snapshots/   # Test snapshots
└── justfile         # Task runner (format, lint, test, etc.)
```

### Task Runner

The project uses `just` (justfile) for cross-language tasks[^42]:

```bash
just format    # Format all languages
just lint      # Lint all languages
just test      # Test all languages
just install   # Install all dependencies
just validate-docs  # Validate documentation code examples
just scenario-build # Build all scenario samples
```

### Testing

Each SDK has its own test suite:
- **TypeScript**: Vitest (`npm test`)
- **Python**: pytest with asyncio support
- **Go**: standard `go test`
- **.NET**: `dotnet test`

Cross-language integration tests live in `test/scenarios/` with a shared test harness[^43]. Documentation code examples are also validated (`just validate-docs`) to ensure they compile/parse correctly[^42].

---

## Community & Ecosystem

### Community SDKs

Unofficial, community-maintained SDKs exist for additional languages[^44]:

| SDK | Repository |
|-----|-----------|
| **Rust** | [copilot-community-sdk/copilot-sdk-rust](https://github.com/copilot-community-sdk/copilot-sdk-rust) |
| **Clojure** | [copilot-community-sdk/copilot-sdk-clojure](https://github.com/copilot-community-sdk/copilot-sdk-clojure) |
| **C++** | [0xeb/copilot-sdk-cpp](https://github.com/0xeb/copilot-sdk-cpp) |

### Cookbook & Resources

- **Cookbook**: [github/awesome-copilot/cookbook/copilot-sdk](https://github.com/github/awesome-copilot/blob/main/cookbook/copilot-sdk) — practical recipes across all languages
- **Custom Instructions**: Available for each SDK to speed up development with Copilot
- **Microsoft Agent Framework Integration**: Documented for MAF multi-agent workflows[^45]

---

## Key Repositories Summary

| Repository | Purpose | Package | Key Files |
|-----------|---------|---------|-----------|
| [github/copilot-sdk](https://github.com/github/copilot-sdk) | Monorepo: TS, Python, Go, .NET SDKs | Multiple | `nodejs/src/client.ts`, `python/copilot/client.py`, `go/client.go`, `dotnet/src/Client.cs` |
| [github/copilot-sdk-java](https://github.com/github/copilot-sdk-java) | Java SDK | Maven/Gradle | `src/`, `pom.xml` |
| [github/awesome-copilot](https://github.com/github/awesome-copilot) | Cookbook, instructions, resources | — | `cookbook/copilot-sdk/`, `instructions/` |

---

## Release History (Recent)

| Version | Date | Key Changes |
|---------|------|------------|
| v0.1.32 | 2026-03-07 | Backward compatibility with v2 CLI servers[^4] |
| v0.1.31 | 2026-03-07 | Protocol v3: multi-client tool/permission broadcasts; typed `PermissionRequestResultKind` for .NET/Go; `get_last_session_id()` parity[^3] |
| v0.1.30 | 2026-03-03 | Override built-in tools (`overridesBuiltInTool`); `session.setModel()` convenience method[^46] |

---

## Confidence Assessment

| Aspect | Confidence | Notes |
|--------|-----------|-------|
| Architecture (JSON-RPC, CLI communication) | ✅ High | Directly verified from source code and documentation |
| SDK API surface (all 4 languages) | ✅ High | Verified from `index.ts`, `__init__.py`, Go exports, .NET public API |
| Code generation pipeline | ✅ High | Codegen scripts examined in `scripts/codegen/` |
| Protocol versioning | ✅ High | Verified from `sdk-protocol-version.json` and language-specific constants |
| BYOK provider support | ✅ High | Detailed documentation reviewed |
| Authentication priority order | ✅ High | From `docs/auth/index.md` |
| Deployment patterns | ✅ High | From `docs/setup/backend-services.md` and `scaling.md` |
| Java SDK internals | ⚠️ Medium | Separate repo; only directory structure examined |
| Internal CLI implementation | ⚠️ Low | CLI is a separate closed binary (`@github/copilot`); SDK only interfaces with it |
| Performance characteristics | ⚠️ Low | No benchmarks or performance data found in the repository |

---

## Footnotes

[^1]: `README.md` — Architecture section describing JSON-RPC communication pattern
[^2]: `sdk-protocol-version.json` — `{"version": 3}`
[^3]: `CHANGELOG.md` — v0.1.31 entry: "multi-client tool and permission broadcasts (protocol v3)"
[^4]: `CHANGELOG.md` — v0.1.32 entry: "backward compatibility with v2 CLI servers"
[^5]: `nodejs/src/sdkProtocolVersion.ts` — Generated protocol version constant
[^6]: `go/sdk_protocol_version.go` — `const SdkProtocolVersion = 3`
[^7]: `python/copilot/sdk_protocol_version.py` — Generated protocol version
[^8]: `dotnet/src/SdkProtocolVersion.cs` — Generated protocol version for .NET
[^9]: `scripts/codegen/` — Contains `typescript.ts`, `python.ts`, `go.ts`, `csharp.ts`, `utils.ts`
[^10]: `scripts/codegen/package.json` and generator scripts derive from TypeScript types
[^11]: `nodejs/package.json` — `"name": "@github/copilot-sdk", "version": "0.1.8"`
[^12]: `nodejs/src/index.ts` — Public API exports
[^13]: `nodejs/src/extension.ts` — `joinSession()` implementation using `SESSION_ID` env var
[^14]: `python/pyproject.toml` — `name = "github-copilot-sdk", version = "0.1.0"`
[^15]: `python/copilot/jsonrpc.py` — `class JsonRpcClient` with Content-Length framing over stdio
[^16]: `python/copilot/tools.py` — `define_tool()` decorator with Pydantic model auto-schema generation
[^17]: `go/go.mod` — `module github.com/github/copilot-sdk/go`
[^18]: `go/internal/` — Contains `e2e/`, `embeddedcli/`, `flock/`, `jsonrpc2/`
[^19]: `go/definetool.go` — `DefineTool[T, U]()` using `google/jsonschema-go`
[^20]: `go/process_windows.go` and `go/process_other.go` — Platform-specific process creation
[^21]: `dotnet/src/GitHub.Copilot.SDK.csproj` — NuGet package configuration
[^22]: `dotnet/src/GitHub.Copilot.SDK.csproj` — `<IsAotCompatible>true</IsAotCompatible>`
[^23]: `dotnet/src/GitHub.Copilot.SDK.csproj` — `<PackageReference Include="StreamJsonRpc" PrivateAssets="compile" />`
[^24]: `dotnet/src/GitHub.Copilot.SDK.csproj` — `<PackageReference Include="Microsoft.Extensions.AI.Abstractions" />`
[^25]: `dotnet/src/Telemetry.cs` — `RestoreTraceContext()` using `System.Diagnostics.Activity`
[^26]: `CHANGELOG.md` — v0.1.30: "use event delegate for thread-safe, insertion-ordered event handler dispatch"
[^27]: `dotnet/src/PermissionHandlers.cs` — `PermissionHandler.ApproveAll` static property
[^28]: [github/copilot-sdk-java](https://github.com/github/copilot-sdk-java) — Java SDK with Maven/Gradle
[^29]: `docs/features/hooks.md` — Working with Hooks guide
[^30]: `docs/features/custom-agents.md` — Custom Agents & Sub-Agent Orchestration
[^31]: `docs/features/mcp.md` — Using MCP Servers with the GitHub Copilot SDK
[^32]: `nodejs/src/generated/session-events.ts` — 92KB generated event types
[^33]: `docs/features/session-persistence.md` — Session Persistence documentation
[^34]: `docs/features/steering-and-queueing.md` — Steering & Queueing documentation
[^35]: `docs/features/image-input.md` — Image Input documentation
[^36]: `docs/auth/index.md` — Authentication priority order
[^37]: `docs/auth/byok.md` — BYOK provider configuration
[^38]: `docs/auth/byok.md` — Wire API format (`"completions"` vs `"responses"`)
[^39]: `docs/setup/backend-services.md` — Backend Services Setup
[^40]: `docs/setup/scaling.md` — Scaling & Multi-Tenancy patterns
[^41]: `docs/observability/opentelemetry.md` — OpenTelemetry Instrumentation
[^42]: `justfile` — Cross-language task runner with format, lint, test, validate-docs
[^43]: `test/` — Cross-language test harness, scenarios, snapshots
[^44]: `README.md` — Unofficial, Community-maintained SDKs section
[^45]: `docs/integrations/microsoft-agent-framework.md` — MAF integration
[^46]: `CHANGELOG.md` — v0.1.30 entry: override built-in tools, `session.setModel()`
