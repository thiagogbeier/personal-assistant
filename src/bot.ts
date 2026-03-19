import { Bot, Context } from "grammy";
import { Assistant } from "./assistant.js";

const MAX_TELEGRAM_MSG = 4096;

export function createBot(token: string, assistant: Assistant): Bot {
    const bot = new Bot(token);

    // Track which chats are currently processing a message
    const busy = new Set<number>();

    bot.command("start", (ctx) =>
        ctx.reply(
            "👋 Hi! I'm your personal AI assistant powered by GitHub Copilot.\n\n" +
            "Just send me a message and I'll help you out.\n\n" +
            "Commands:\n" +
            "/new — Start a fresh conversation\n" +
            "/model <name> — Switch LLM model\n" +
            "/models — List available models\n" +
            "/status — Show session info"
        )
    );

    bot.command("new", async (ctx) => {
        await ctx.reply("🔄 Starting a new session...");
        try {
            await assistant.newSession();
            await ctx.reply("✅ New session created. Send me a message!");
        } catch (err) {
            await ctx.reply(`❌ Failed to create session: ${errorMessage(err)}`);
        }
    });

    bot.command("model", async (ctx) => {
        const model = ctx.match?.trim();
        if (!model) {
            return ctx.reply("Usage: /model <model-name>\nExample: /model gpt-4.1");
        }
        try {
            await assistant.setModel(model);
            await ctx.reply(`✅ Switched to model: ${model}`);
        } catch (err) {
            await ctx.reply(`❌ Failed to switch model: ${errorMessage(err)}`);
        }
    });

    bot.command("models", async (ctx) => {
        try {
            const models = await assistant.listModels();
            const list = models.slice(0, 30).join("\n• ");
            await ctx.reply(`Available models:\n• ${list}`);
        } catch (err) {
            await ctx.reply(`❌ Failed to list models: ${errorMessage(err)}`);
        }
    });

    bot.command("status", (ctx) =>
        ctx.reply(
            `🤖 Session: ${assistant.sessionId ?? "none"}\n` +
            `📡 Status: running`
        )
    );

    // Main message handler
    bot.on("message:text", async (ctx) => {
        const chatId = ctx.chat.id;

        if (busy.has(chatId)) {
            await ctx.reply("⏳ Still working on your previous message...");
            return;
        }

        busy.add(chatId);

        try {
            // Show typing indicator
            await ctx.replyWithChatAction("typing");

            // Keep typing indicator alive while waiting (every 4 seconds)
            const typingInterval = setInterval(() => {
                ctx.replyWithChatAction("typing").catch(() => {});
            }, 4000);

            const response = await assistant.send(ctx.message.text);

            clearInterval(typingInterval);

            // Split long messages for Telegram's 4096 char limit
            await sendLongMessage(ctx, response);
        } catch (err) {
            console.error("Error processing message:", err);
            const msg = errorMessage(err);
            // Handle timeout gracefully
            if (msg.includes("timeout") || msg.includes("stuck")) {
                await ctx.reply(
                    "⏱️ Request took too long. The agent may be stuck.\n\n" +
                    "Try:\n" +
                    "• /new — Create a fresh session\n" +
                    "• Send a simpler question"
                );
            } else {
                await ctx.reply(`❌ Error: ${msg}`);
            }
        } finally {
            busy.delete(chatId);
        }
    });

    return bot;
}

async function sendLongMessage(ctx: Context, text: string): Promise<void> {
    if (!text.trim()) {
        await ctx.reply("(empty response)");
        return;
    }

    // Split by paragraphs, respecting the 4096 char limit
    const chunks = splitMessage(text, MAX_TELEGRAM_MSG);
    for (const chunk of chunks) {
        await ctx.reply(chunk, { parse_mode: undefined });
    }
}

function splitMessage(text: string, maxLen: number): string[] {
    if (text.length <= maxLen) return [text];

    const chunks: string[] = [];
    let remaining = text;

    while (remaining.length > 0) {
        if (remaining.length <= maxLen) {
            chunks.push(remaining);
            break;
        }

        // Try to split at a newline
        let splitIdx = remaining.lastIndexOf("\n", maxLen);
        if (splitIdx < maxLen * 0.3) {
            // Newline too early — split at space instead
            splitIdx = remaining.lastIndexOf(" ", maxLen);
        }
        if (splitIdx < maxLen * 0.3) {
            // No good split point — hard cut
            splitIdx = maxLen;
        }

        chunks.push(remaining.slice(0, splitIdx));
        remaining = remaining.slice(splitIdx).trimStart();
    }

    return chunks;
}

function errorMessage(err: unknown): string {
    if (err instanceof Error) return err.message;
    return String(err);
}
