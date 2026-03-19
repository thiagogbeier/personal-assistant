/**
 * Usage Tracker — tracks token consumption per Telegram chat.
 */

export interface UsageStats {
    inputTokens: number;
    outputTokens: number;
    requests: number;
    lastRequestAt: Date;
}

export class UsageTracker {
    private stats = new Map<number, UsageStats>();

    record(chatId: number, inputTokens: number, outputTokens: number): void {
        const existing = this.stats.get(chatId) ?? {
            inputTokens: 0,
            outputTokens: 0,
            requests: 0,
            lastRequestAt: new Date(),
        };

        existing.inputTokens += inputTokens;
        existing.outputTokens += outputTokens;
        existing.requests += 1;
        existing.lastRequestAt = new Date();

        this.stats.set(chatId, existing);

        const total = inputTokens + outputTokens;
        console.log(
            `📊 [${chatId}] Tokens: ${inputTokens} in + ${outputTokens} out = ${total} (cumulative: ${existing.inputTokens + existing.outputTokens})`,
        );
    }

    getStats(chatId: number): UsageStats | undefined {
        return this.stats.get(chatId);
    }

    getGlobalStats(): { totalInput: number; totalOutput: number; totalRequests: number } {
        let totalInput = 0;
        let totalOutput = 0;
        let totalRequests = 0;

        for (const stats of this.stats.values()) {
            totalInput += stats.inputTokens;
            totalOutput += stats.outputTokens;
            totalRequests += stats.requests;
        }

        return { totalInput, totalOutput, totalRequests };
    }

    resetStats(chatId: number): void {
        this.stats.delete(chatId);
    }
}
