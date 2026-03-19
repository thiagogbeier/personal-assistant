/**
 * Personal Assistant — Entry Point
 *
 * Wires together the Telegram bot, Copilot SDK sessions, and custom tools.
 * Run with: npm run dev (development) or npm start (production)
 */

import { loadConfig } from "./config.js";
import { SessionManager } from "./session-manager.js";
import { UsageTracker } from "./usage-tracker.js";
import { createBot } from "./bot.js";
import { allTools } from "./tools/index.js";

async function main() {
    console.log("🚀 Starting Personal Assistant...\n");

    // Load configuration
    const config = loadConfig();
    console.log(`📋 System prompt: "${config.systemPrompt.substring(0, 60)}..."`);
    console.log(`🔧 Custom tools: ${allTools.map((t) => t.name).join(", ")}`);
    const mcpNames = Object.keys(config.mcpServers);
    if (mcpNames.length > 0) {
        console.log(`🔌 MCP servers: ${mcpNames.join(", ")}`);
    }
    if (config.allowedUserIds.length > 0) {
        console.log(`🔒 Allowed users: ${config.allowedUserIds.join(", ")}`);
    } else {
        console.log(`⚠️  No user allowlist — anyone can use this bot!`);
    }

    // Create usage tracker
    const usageTracker = new UsageTracker();

    // Create session manager with tools, MCP servers, and usage tracking
    const sessionManager = new SessionManager({
        systemPrompt: config.systemPrompt,
        tools: allTools,
        mcpServers: config.mcpServers,
        usageTracker,
    });

    // Create and start bot
    const bot = createBot(config, sessionManager, usageTracker);

    // Graceful shutdown
    const shutdown = async (signal: string) => {
        console.log(`\n📴 Received ${signal}, shutting down...`);
        bot.stop();
        await sessionManager.shutdown();
        process.exit(0);
    };

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));

    // Start polling
    console.log("\n✅ Bot is running! Send a message on Telegram to start chatting.\n");
    await bot.start();
}

main().catch((err) => {
    console.error("💥 Fatal error:", err);
    process.exit(1);
});
