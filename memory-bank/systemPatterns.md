# System Patterns

## Architectural Patterns

- **Bridge Pattern**: `copilot-bridge.ts` translates between Telegram message semantics and Copilot SDK session semantics
- **Session-per-User**: Each Telegram chat ID maps to a persistent Copilot session, managed by `SessionManager`

## Design Patterns

- **Middleware Chain**: grammy's middleware pipeline handles auth check → command routing → message handling
- **Plugin Registry**: Custom tools are defined independently and aggregated in `src/tools/index.ts`

## Common Idioms

- Long Telegram messages are split at newline boundaries to fit the 4096 char limit
- Typing indicators are kept alive with `setInterval` during long Copilot responses
- Session resume-or-create: try `resumeSession()` first, catch and `createSession()` on failure