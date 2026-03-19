import { CopilotClient, CopilotSession, approveAll, type SessionEvent } from "@github/copilot-sdk";
import fs from "node:fs";
import path from "node:path";

const SESSION_FILE = path.join(process.cwd(), ".session-id");

export class Assistant {
    private client: CopilotClient;
    private session: CopilotSession | null = null;

    constructor() {
        this.client = new CopilotClient();
    }

    async start(): Promise<void> {
        await this.client.start();
        await this.resumeOrCreateSession();
    }

    async stop(): Promise<void> {
        await this.client.stop();
    }

    /** Send a user message and wait for the full response */
    async send(prompt: string): Promise<string> {
        if (!this.session) {
            await this.resumeOrCreateSession();
        }

        try {
            // sendAndWait blocks until the agent is idle and returns the final message
            // Use a promise race to enforce a timeout if the agent takes too long
            const timeoutPromise = new Promise<never>((_, reject) => {
                setTimeout(() => reject(new Error("Response timeout (120s) — agent may be stuck")), 120000);
            });

            const result = await Promise.race([
                this.session!.sendAndWait({ prompt }),
                timeoutPromise,
            ]);

            return (result as any)?.data?.content ?? "(no response)";
        } catch (err) {
            // If sendAndWait fails, try to recover by recreating the session
            console.error("sendAndWait failed:", err);
            try {
                await this.resumeOrCreateSession();
            } catch (recoveryErr) {
                console.error("Failed to recover session:", recoveryErr);
            }
            throw err;
        }
    }

    /** Create a fresh session (for /new command) */
    async newSession(): Promise<void> {
        this.session = await this.client.createSession({
            streaming: true,
            onPermissionRequest: approveAll,
            infiniteSessions: { enabled: true },
        });
        this.saveSessionId(this.session.sessionId);
    }

    /** Switch model mid-session */
    async setModel(model: string): Promise<void> {
        if (!this.session) throw new Error("No active session");
        await this.session.setModel(model);
    }

    /** List available models */
    async listModels(): Promise<string[]> {
        const models = await this.client.listModels();
        return models.map((m) => m.id);
    }

    get sessionId(): string | null {
        return this.session?.sessionId ?? null;
    }

    // --- private ---

    private async resumeOrCreateSession(): Promise<void> {
        const savedId = this.loadSessionId();
        if (savedId) {
            try {
                this.session = await this.client.resumeSession(savedId, {
                    streaming: true,
                    onPermissionRequest: approveAll,
                });
                return;
            } catch {
                // session expired or invalid — create new
            }
        }
        await this.newSession();
    }

    private saveSessionId(id: string): void {
        try {
            fs.writeFileSync(SESSION_FILE, id, "utf-8");
        } catch { /* ignore */ }
    }

    private loadSessionId(): string | null {
        try {
            return fs.readFileSync(SESSION_FILE, "utf-8").trim() || null;
        } catch {
            return null;
        }
    }
}
