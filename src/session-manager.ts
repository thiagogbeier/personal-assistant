/**
 * Session Manager — maps Telegram chat IDs to Copilot session IDs
 * and manages session lifecycle.
 */

import { CopilotClient, CopilotSession, approveAll } from "@github/copilot-sdk";
import type { SessionConfig, Tool } from "@github/copilot-sdk";

export interface SessionManagerOptions {
    systemPrompt: string;
    tools: Tool<any>[];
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

        // Try to resume an existing session first, fall back to creating a new one
        let session: CopilotSession;
        try {
            session = await this.client.resumeSession(sessionId, {
                tools: this.options.tools,
                onPermissionRequest: approveAll,
            });
            console.log(`♻️  Resumed session for chat ${chatId}`);
        } catch {
            session = await this.client.createSession({
                sessionId,
                tools: this.options.tools,
                onPermissionRequest: approveAll,
                systemMessage: {
                    type: "append",
                    content: this.options.systemPrompt,
                },
            } as SessionConfig);
            console.log(`🆕 Created session for chat ${chatId}`);
        }

        this.sessions.set(chatId, session);
        return session;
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
