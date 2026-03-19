# Personal Assistant — Setup & Usage Guide

## Prerequisites

1. **Node.js 20+** installed
2. **GitHub Copilot CLI** installed and signed in
   ```bash
   # Install the Copilot CLI (see https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli)
   # Then sign in:
   copilot auth login
   ```
3. **A Telegram Bot Token** from [@BotFather](https://t.me/BotFather)

---

## Step 1: Get a Telegram Bot Token

1. Open Telegram and message [@BotFather](https://t.me/BotFather)
2. Send `/newbot`
3. Choose a name (e.g., "My Personal Assistant")
4. Choose a username (e.g., `my_copilot_assistant_bot`)
5. Copy the token BotFather gives you (looks like `123456789:ABCdefGhIjKlmNoPQRstuVWXyz`)

## Step 2: Configure Environment

```bash
cd C:\GitHub\personal-assistant
copy .env.example .env
```

Open `.env` and fill in:

```env
# Paste your bot token from BotFather
TELEGRAM_BOT_TOKEN=123456789:ABCdefGhIjKlmNoPQRstuVWXyz

# Your Telegram user ID (optional but recommended for security)
# Find it by messaging @userinfobot on Telegram
ALLOWED_USER_IDS=123456789

# Customize the assistant's personality (optional)
SYSTEM_PROMPT=You are a helpful personal assistant. Be concise and practical. You have access to the user's local file system and can run commands when asked.
```

### Finding Your Telegram User ID

1. Message [@userinfobot](https://t.me/userinfobot) on Telegram
2. It replies with your user ID (a number like `123456789`)
3. Add it to `ALLOWED_USER_IDS` in `.env`
4. For multiple users: `ALLOWED_USER_IDS=111111,222222,333333`
5. Leave empty to allow anyone (not recommended)

## Step 3: Install & Run

```bash
cd C:\GitHub\personal-assistant

# Install dependencies (already done, but just in case)
npm install

# Run in development mode (auto-restarts on changes)
npm run dev

# Or build and run in production mode
npm run build
npm start
```

You should see:

```
🚀 Starting Personal Assistant...

📋 System prompt: "You are a helpful personal assistant. Be conci..."
🔧 Custom tools: get_current_time, set_reminder, list_reminders, run_local_command
🔒 Allowed users: 123456789

✅ Bot is running! Send a message on Telegram to start chatting.
```

## Step 4: Chat with Your Bot

1. Open Telegram and find your bot by the username you chose
2. Send `/start` to see the welcome message
3. Just type any message to start chatting!

### Available Commands

| Command | Description |
|---------|-------------|
| `/start` | Show welcome message |
| `/reset` | Clear conversation and start fresh |
| `/status` | Check if bot is connected |

---

## Project Structure

```
personal-assistant/
├── src/
│   ├── index.ts            # Entry point — wires everything together
│   ├── config.ts           # Loads .env config
│   ├── bot.ts              # Telegram bot (grammy framework)
│   ├── copilot-bridge.ts   # Sends messages to Copilot, collects responses
│   ├── session-manager.ts  # Maps Telegram chats → persistent Copilot sessions
│   └── tools/
│       └── index.ts        # Custom tools (time, reminders, shell commands)
├── memory-bank/            # Project documentation
├── .env.example            # Environment template
├── .env                    # Your config (git-ignored)
├── package.json
└── tsconfig.json
```

---

## Adding Custom Tools

Edit `src/tools/index.ts`. Each tool uses `defineTool()` with a Zod schema:

```typescript
import { defineTool } from "@github/copilot-sdk";
import { z } from "zod/v4";

const myNewTool = defineTool("my_tool_name", {
    description: "What this tool does (shown to the AI)",
    parameters: z.object({
        input: z.string().describe("Description of this parameter"),
    }),
    handler: async (params) => {
        // Your logic here
        return `Result: ${params.input}`;
    },
});

// Don't forget to add it to the exports array at the bottom:
export const allTools = [
    getCurrentTime,
    setReminder,
    listReminders,
    runCommand,
    myNewTool,        // ← add here
];
```

### Built-in Copilot Tools

Your assistant also has access to all built-in Copilot CLI tools automatically:

- **File operations**: read, write, edit files
- **Git**: status, diff, commit, log
- **Grep/search**: find text in files
- **Web requests**: fetch URLs
- **Shell commands**: via the built-in tool and your custom `run_local_command`

---

## How It Works

```
You (Telegram) → grammy Bot → Copilot SDK Session → Copilot CLI → AI Model
                                    ↕
                            Custom Tools (time, reminders, shell)
                            Built-in Tools (files, git, web)
```

1. **You send a message** on Telegram
2. **grammy** receives it, checks your user ID against the allowlist
3. **Session Manager** finds or creates a persistent Copilot session for your chat
4. **Copilot Bridge** sends your message to the session and waits for a response
5. **Copilot CLI** processes the message — may call tools, read files, run commands
6. **Response** is sent back to you on Telegram (split into chunks if too long)

### Session Persistence

Each Telegram chat gets a Copilot session named `telegram-{chatId}`. Sessions are persisted by the Copilot CLI to `~/.copilot/session-state/`, so your conversation history survives bot restarts. Use `/reset` to start fresh.

---

## Troubleshooting

### "TELEGRAM_BOT_TOKEN not set"
→ Copy `.env.example` to `.env` and add your bot token.

### "Failed to process your message. The Copilot CLI might not be running."
→ Make sure `copilot` is in your PATH and you're signed in. Run `copilot auth login` if needed.

### Bot doesn't respond at all
→ Check the terminal for error messages. Common causes:
- Invalid bot token
- Bot is not started (`npm run dev`)
- Network issues

### "Sorry, you're not authorized"
→ Your Telegram user ID isn't in `ALLOWED_USER_IDS`. Add it or leave the field empty.

### Long responses get cut off
→ The bot automatically splits messages over 4096 characters. If you see issues, try `/reset`.

---

## Next Steps (Future Enhancements)

- **Streaming responses**: Edit Telegram messages as chunks arrive for a "typing" effect
- **Image/document support**: Send images to the assistant via Copilot SDK attachments
- **More tools**: Web search, calendar integration, note-taking
- **Inline keyboards**: Quick-action buttons in Telegram
- **Server deployment**: Run with Copilot CLI in headless mode (`copilot --headless --port 4321`)
- **Multi-model support**: Switch models mid-session with `session.setModel()`
