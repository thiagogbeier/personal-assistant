/**
 * Telegram Bot — handles incoming messages and commands.
 */

import { Bot, Context } from "grammy";
import type { Config } from "./config.js";
import type { SessionManager } from "./session-manager.js";
import { sendAndCollect } from "./copilot-bridge.js";

// Max Telegram message length
const MAX_MESSAGE_LENGTH = 4096;

export function createBot(config: Config, sessionManager: SessionManager): Bot {
    const bot = new Bot(config.telegramBotToken);

    // --- Middleware: auth check ---
    bot.use(async (ctx, next) => {
        if (config.allowedUserIds.length > 0) {
            const userId = ctx.from?.id;
            if (!userId || !config.allowedUserIds.includes(userId)) {
                await ctx.reply("🚫 Sorry, you're not authorized to use this bot.");
                return;
            }
        }
        await next();
    });

    // --- Commands ---
    bot.command("start", async (ctx) => {
        await ctx.reply(
            "👋 Hi! I'm your personal assistant powered by GitHub Copilot.\n\n" +
                "Just send me a message and I'll help you out.\n\n" +
                "Commands:\n" +
                "/reset — Start a fresh conversation\n" +
                "/status — Check connection status",
        );
    });

    bot.command("reset", async (ctx) => {
        const chatId = ctx.chat.id;
        await sessionManager.resetSession(chatId);
        await ctx.reply("🔄 Session reset. Starting fresh!");
    });

    bot.command("status", async (ctx) => {
        await ctx.reply("✅ Bot is running and connected to Copilot CLI.");
    });

    // --- Message handler ---
    bot.on("message:text", async (ctx) => {
        const chatId = ctx.chat.id;
        const userMessage = ctx.message.text;

        console.log(`📩 [${chatId}] ${userMessage.substring(0, 80)}...`);

        // Show typing indicator
        await ctx.replyWithChatAction("typing");

        // Keep typing indicator alive during long operations
        const typingInterval = setInterval(async () => {
            try {
                await ctx.replyWithChatAction("typing");
            } catch {
                // Ignore errors from typing indicator
            }
        }, 4000);

        try {
            const session = await sessionManager.getSession(chatId);
            const response = await sendAndCollect(session, userMessage);

            // Split long messages to fit Telegram's limit
            await sendLongMessage(ctx, response.text);

            console.log(`📤 [${chatId}] Response sent (${response.text.length} chars)`);
        } catch (err) {
            console.error(`❌ [${chatId}] Error:`, err);
            await ctx.reply(
                "⚠️ Failed to process your message. The Copilot CLI might not be running.\n\n" +
                    "Make sure you've run `copilot` and signed in, then try again.",
            );
        } finally {
            clearInterval(typingInterval);
        }
    });

    // --- Photo/document handler (inform user) ---
    bot.on(["message:photo", "message:document"], async (ctx) => {
        await ctx.reply("📎 I can't process files yet — just send me text messages for now!");
    });

    // --- Error handler ---
    bot.catch((err) => {
        console.error("❌ Bot error:", err.error);
    });

    return bot;
}

/**
 * Split and send messages that exceed Telegram's 4096 char limit.
 */
async function sendLongMessage(ctx: Context, text: string): Promise<void> {
    if (text.length <= MAX_MESSAGE_LENGTH) {
        await ctx.reply(text, { parse_mode: undefined });
        return;
    }

    // Split on newlines, keeping chunks under the limit
    const chunks: string[] = [];
    let current = "";

    for (const line of text.split("\n")) {
        if (current.length + line.length + 1 > MAX_MESSAGE_LENGTH) {
            if (current) chunks.push(current);
            current = line;
        } else {
            current = current ? current + "\n" + line : line;
        }
    }
    if (current) chunks.push(current);

    for (const chunk of chunks) {
        await ctx.reply(chunk, { parse_mode: undefined });
    }
}
