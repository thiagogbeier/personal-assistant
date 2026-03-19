import "dotenv/config";
import { Assistant } from "./assistant.js";
import { createBot } from "./bot.js";

async function main() {
    const token = process.env.BOT_TOKEN;
    if (!token) {
        console.error("❌ BOT_TOKEN not set. Create a .env file with your Telegram bot token.");
        console.error("   Get one from https://t.me/BotFather");
        process.exit(1);
    }

    console.log("🚀 Starting personal assistant...");

    // Initialize Copilot
    const assistant = new Assistant();
    console.log("   Connecting to Copilot CLI...");
    await assistant.start();
    console.log(`   ✅ Copilot connected (session: ${assistant.sessionId})`);

    // Initialize Telegram bot
    const bot = createBot(token, assistant);

    // Graceful shutdown
    const shutdown = async () => {
        console.log("\n🛑 Shutting down...");
        bot.stop();
        await assistant.stop();
        process.exit(0);
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);

    // Start polling
    console.log("   Starting Telegram bot (polling)...");
    bot.start({
        onStart: () => {
            console.log("   ✅ Bot is running! Send a message to your bot on Telegram.");
        },
    });
}

main().catch((err) => {
    console.error("❌ Fatal error:", err);
    process.exit(1);
});
