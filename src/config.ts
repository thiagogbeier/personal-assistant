import "dotenv/config";

export interface Config {
    telegramBotToken: string;
    allowedUserIds: number[];
    systemPrompt: string;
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

    return { telegramBotToken: token, allowedUserIds, systemPrompt };
}
