import "dotenv/config";

export interface McpServerConfig {
    type?: "local" | "http";
    command?: string;
    args?: string[];
    env?: Record<string, string | undefined>;
    url?: string;
    headers?: Record<string, string>;
    tools?: string[];
    timeout?: number;
}

export interface Config {
    telegramBotToken: string;
    allowedUserIds: number[];
    systemPrompt: string;
    mcpServers: Record<string, McpServerConfig>;
}

export function loadConfig(): Config {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token || token === "your-telegram-bot-token-here") {
        console.error("❌ TELEGRAM_BOT_TOKEN not set. Copy .env.example to .env and add your token.");
        process.exit(1);
    }

    const allowedRaw = process.env.ALLOWED_USER_IDS ?? "";
    const allowedUserIds = allowedRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map(Number)
        .filter((n) => !isNaN(n));

    const systemPrompt =
        process.env.SYSTEM_PROMPT ??
        "You are a helpful personal assistant. Be concise and practical.";

    // Parse MCP server configs from JSON env var
    let mcpServers: Record<string, McpServerConfig> = {};
    const mcpRaw = process.env.MCP_SERVERS;
    if (mcpRaw) {
        try {
            mcpServers = JSON.parse(mcpRaw);
            console.log(`🔌 MCP servers configured: ${Object.keys(mcpServers).join(", ")}`);
        } catch (err) {
            console.error("⚠️  MCP_SERVERS is not valid JSON — ignoring. Error:", err);
        }
    }

    return { telegramBotToken: token, allowedUserIds, systemPrompt, mcpServers };
}
