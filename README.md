# Personal Assistant

A Telegram bot powered by the [GitHub Copilot SDK](https://github.com/github/copilot-sdk). Chat with Copilot's full agentic AI — including code generation, file operations, web search, and more — right from Telegram.

## Prerequisites

1. **Node.js 20+** — [nodejs.org](https://nodejs.org)
2. **GitHub Copilot CLI** — installed and logged in:
   ```bash
   # Install the CLI (see https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli)
   copilot auth login
   ```
3. **Telegram Bot Token** — create a bot via [@BotFather](https://t.me/BotFather) on Telegram

## Setup

```bash
# Install dependencies
npm install

# Create your .env file
cp .env.example .env
# Edit .env and add your Telegram bot token
```

## Run

```bash
# Development (auto-reload)
npm run dev

# Production
npm run build
npm start
```

## Commands

| Command | Description |
|---------|-------------|
| `/start` | Welcome message and help |
| `/new` | Start a fresh conversation |
| `/model <name>` | Switch LLM model (e.g., `/model gpt-4.1`) |
| `/models` | List available models |
| `/status` | Show current session info |

Any other text message is sent to Copilot and the response is relayed back.

## Architecture

```
Telegram ←→ grammY Bot ←→ CopilotClient ←→ Copilot CLI (stdio) ←→ LLM Providers
```

- **grammY** handles the Telegram Bot API (long polling)
- **@github/copilot-sdk** manages the Copilot CLI process and JSON-RPC communication
- **Infinite sessions** are enabled by default — the conversation context is automatically compacted so chats can run indefinitely
- **Session persistence** — the session ID is saved to `.session-id` so conversations survive bot restarts

## Project Structure

```
src/
├── index.ts       # Entry point — starts Copilot + Telegram bot
├── assistant.ts   # Copilot SDK wrapper (client, session, send/receive)
└── bot.ts         # Telegram bot (grammY commands + message handler)
```

## License

MIT
