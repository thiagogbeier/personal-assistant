/**
 * Session Manager — maps Telegram chat IDs to Copilot session IDs
 * and manages session lifecycle.
 */

import { CopilotClient, CopilotSession, approveAll } from "@github/copilot-sdk";
import type { SessionConfig, Tool } from "@github/copilot-sdk";
import type { McpServerConfig } from "./config.js";
import type { UsageTracker } from "./usage-tracker.js";

export interface SessionManagerOptions {
    systemPrompt: string;
    tools: Tool<any>[];
    mcpServers?: Record<string, McpServerConfig>;
    usageTracker?: UsageTracker;
}

export class SessionManager {
    private client: CopilotClient;
    private sessions = new Map<number, CopilotSession>();
    private options: SessionManagerOptions;

    constructor(options: SessionManagerOptions) {
        this.client = new CopilotClient();
        this.options = options;
    }

    /**
     * Get or create a persistent Copilot session for a Telegram chat.
     */
    async getSession(chatId: number): Promise<CopilotSession> {
        const existing = this.sessions.get(chatId);
        if (existing) {
            return existing;
        }

        const sessionId = `telegram-${chatId}`;

        const sessionConfig = {
            sessionId,
            tools: this.options.tools,
            onPermissionRequest: approveAll,
            systemMessage: {
                type: "append",
                content: this.options.systemPrompt,
            },
        } as SessionConfig;

        // Attach MCP servers if configured
        if (this.options.mcpServers && Object.keys(this.options.mcpServers).length > 0) {
            (sessionConfig as any).mcpServers = this.options.mcpServers;
        }

        // Try to resume an existing session first, fall back to creating a new one
        let session: CopilotSession;
        try {
            session = await this.client.resumeSession(sessionId, {
                tools: this.options.tools,
                onPermissionRequest: approveAll,
            });
            console.log(`♻️  Resumed session for chat ${chatId}`);
        } catch {
            session = await this.client.createSession(sessionConfig);
            console.log(`🆕 Created session for chat ${chatId}`);
        }

        // Wire up token usage tracking
        this.attachUsageTracking(session, chatId);

        this.sessions.set(chatId, session);
        return session;
    }

    /**
     * Attach token usage event listener to a session.
     */
    private attachUsageTracking(session: CopilotSession, chatId: number): void {
        if (!this.options.usageTracker) return;

        const tracker = this.options.usageTracker;
        session.on((event: any) => {
            if (event?.type === "assistant.usage" || event?.type?.value === "assistant.usage") {
                const data = event.data;
                if (data?.inputTokens != null && data?.outputTokens != null) {
                    tracker.record(chatId, data.inputTokens, data.outputTokens);
                }
            }
        });
    }

    /**
     * Reset a chat's session (used by /reset command).
     */
    async resetSession(chatId: number): Promise<void> {
        const existing = this.sessions.get(chatId);
        if (existing) {
            try {
                await existing.disconnect();
            } catch {
                // Ignore disconnect errors
            }
            this.sessions.delete(chatId);
        }
    }

    /**
     * Clean up all sessions on shutdown.
     */
    async shutdown(): Promise<void> {
        console.log("🔄 Disconnecting all sessions...");
        const disconnects = Array.from(this.sessions.values()).map((s) =>
            s.disconnect().catch(() => {}),
        );
        await Promise.all(disconnects);
        this.sessions.clear();

        try {
            await this.client.stop();
        } catch {
            // Ignore stop errors
        }
        console.log("✅ All sessions disconnected.");
    }
}
