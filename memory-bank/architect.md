# MemoriPilot: System Architect

## Overview
Personal assistant built on GitHub Copilot SDK with Telegram as the user interface.

## Architectural Decisions

1. **Copilot SDK over raw LLM API**: Uses the full Copilot agent runtime (planning, tool invocation, file edits) instead of a bare chat completion API. This gives us all built-in CLI tools for free.
2. **grammy over telegraf**: Better TypeScript support, active maintenance, middleware-based architecture.
3. **Local CLI mode (stdio)**: SDK spawns Copilot CLI as a child process. Simplest setup — user just needs `copilot` installed and signed in.
4. **Session persistence via named IDs**: Each Telegram chat maps to `telegram-{chatId}`. Sessions resume across bot restarts because Copilot CLI persists state to `~/.copilot/session-state/`.
5. **approveAll permissions**: Personal-use bot auto-approves all tool executions. No interactive permission prompts.
6. **Plugin-style tools**: Custom tools are defined in `src/tools/index.ts` and exported as an array. Adding a new tool = define it and add to the array.

